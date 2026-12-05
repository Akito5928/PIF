#!/usr/bin/env python3
"""Explains a JPEG page of a PIF PDF: markers, sampling, quantisation (-> effective quality), Huffman tables,
and how three independent decoders see it against the source frame. Test infrastructure, not part of the product.

  inspect_jpeg.py FILE.pdf [FIXTURE]     FIXTURE defaults to the file stem (photo-jpeg.pdf -> photo-jpeg)

Writes a Markdown table to $GITHUB_STEP_SUMMARY when it is set (CI).
"""
import io, os, subprocess, sys, tempfile
import numpy as np
import pikepdf
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ref_jpeg as rj
import verify_pdfs as v


def parse(jpeg):
    info = {"size": len(jpeg), "app": [], "dqt": {}, "sof": None, "dht": [], "dri": 0, "progressive": False}
    i = 2
    while i < len(jpeg) - 1:
        if jpeg[i] != 0xFF:
            break
        mk, ln = jpeg[i + 1], int.from_bytes(jpeg[i + 2:i + 4], "big")
        seg = jpeg[i + 4:i + 2 + ln]
        if 0xE0 <= mk <= 0xEF:
            info["app"].append(f"APP{mk - 0xE0} {bytes(seg[:6])!r}")
        elif mk == 0xDB:
            p = 0
            while p < len(seg):
                pq_tq = seg[p]; prec = pq_tq >> 4; tid = pq_tq & 15; n = 128 if prec else 64
                tab = list(seg[p + 1:p + 1 + n]); p += 1 + n
                nat = [0] * 64
                for k in range(64):
                    nat[rj.ZIGZAG[k]] = tab[k]
                info["dqt"][tid] = nat
        elif mk in (0xC0, 0xC1, 0xC2):
            info["progressive"] = mk == 0xC2
            info["sof"] = {"marker": hex(mk), "precision": seg[0], "h": int.from_bytes(seg[1:3], "big"), "w": int.from_bytes(seg[3:5], "big"),
                           "components": [(seg[6 + 3 * c], seg[7 + 3 * c] >> 4, seg[7 + 3 * c] & 15, seg[8 + 3 * c]) for c in range(seg[5])]}
        elif mk == 0xC4:
            p = 0
            while p < len(seg):
                bits = list(seg[p + 1:p + 17]); n = sum(bits)
                info["dht"].append((seg[p], bits, list(seg[p + 17:p + 17 + n]))); p += 17 + n
        elif mk == 0xDD:
            info["dri"] = int.from_bytes(seg[:2], "big")
        elif mk == 0xDA:
            break
        i += 2 + ln
    return info


def effective_quality(nat, base):
    """Smallest libjpeg quality whose scaled table is closest to `nat`."""
    best = min(range(1, 101), key=lambda q: sum(abs(a - b) for a, b in zip(rj.scaled_table(base, q), nat)))
    return best, sum(abs(a - b) for a, b in zip(rj.scaled_table(base, best), nat))


def main():
    pdf_path = sys.argv[1]
    name = sys.argv[2] if len(sys.argv) > 2 else os.path.splitext(os.path.basename(pdf_path))[0]
    meta = v.load_meta(name); frames = v.load_frames(name, meta)
    lines = [f"### JPEG inspection: `{os.path.basename(pdf_path)}` against fixture `{name}`", "",
             "| page | bytes | sampling (Y/Cb/Cr) | DQT effective quality (luma/chroma) | Huffman | markers | libjpeg err (raw / pooled) | poppler err (pooled) | cairo render (pooled) |",
             "|---|---|---|---|---|---|---|---|---|"]
    with pikepdf.open(pdf_path) as pdf, tempfile.TemporaryDirectory() as d:
        for i, page in enumerate(pdf.pages):
            im = page.Resources.XObject.Im0
            if str(im.get("/Filter")) != "/DCTDecode":
                continue
            jb = bytes(im.read_raw_bytes()); info = parse(jb); src = frames[i][:, :, :3]
            sof = info["sof"]; samp = "/".join(f"{h}x{vv}" for (_, h, vv, _) in sof["components"])
            ql = effective_quality(info["dqt"][0], rj.LUMA_Q); qc = effective_quality(info["dqt"][1], rj.CHROMA_Q)
            std = {(0x00): rj.DC_LUMA_BITS, 0x10: rj.AC_LUMA_BITS, 0x01: rj.DC_CHROMA_BITS, 0x11: rj.AC_CHROMA_BITS}
            huff = "standard" if all(std.get(t) == bits for (t, bits, _) in info["dht"]) and len(info["dht"]) == 4 else f"custom/optimised ({len(info['dht'])} tables)"
            lib = np.asarray(Image.open(io.BytesIO(jb)).convert("RGB")).astype(np.int32)
            open(f"{d}/p.pdf", "wb").write(open(pdf_path, "rb").read())
            subprocess.run(["pdfimages", "-png", "-f", str(i + 1), "-l", str(i + 1), f"{d}/p.pdf", f"{d}/i"], check=True)
            pop = np.asarray(Image.open(f"{d}/i-000.png").convert("RGB")).astype(np.int32)
            subprocess.run(["pdftocairo", "-png", "-r", "96", "-f", str(i + 1), "-l", str(i + 1), "-singlefile", f"{d}/p.pdf", f"{d}/c"], check=True)
            cai = np.asarray(Image.open(f"{d}/c.png").convert("RGB")).astype(np.int32)
            P = lambda a: float(np.abs(v.pool(a) - v.pool(src)).mean())
            lines.append(f"| {i + 1} | {info['size']} | {samp} | {ql[0]} (dev {ql[1]}) / {qc[0]} (dev {qc[1]}) | {huff} | {'; '.join(info['app']) or 'none'}{' progressive' if info['progressive'] else ' baseline'} | "
                         f"{float(np.abs(lib - src).mean()):.2f} / {P(lib):.2f} | {P(pop):.2f} | {P(cai):.2f} |")
    out = "\n".join(lines)
    print(out)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as fh:
            fh.write(out + "\n\n")


if __name__ == "__main__":
    main()
