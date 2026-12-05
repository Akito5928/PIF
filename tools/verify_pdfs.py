#!/usr/bin/env python3
"""Independent verification of PIF PDFs with third-party tools (qpdf, poppler, pikepdf).

Two modes:

  verify_pdfs.py DIR            verify every <fixture>.pdf in DIR (written by the Rust
                                integration test `emit_pdfs`) against fixtures/expected.
  verify_pdfs.py --self-test    write the same PDF layout with a small Python reference
                                writer and verify THAT, proving that the checks themselves
                                work and that the layout is accepted by real PDF software.

What is checked for every file:
  * qpdf --check passes (structure, xref, streams decode)
  * page count == frame count, every page has /Dur == expected delay and /Trans << /S /R >>
  * MediaBox == 0.75 x canvas size
  * no forbidden features (JavaScript, movies, attachments, launch actions)
  * the embedded images, decoded by poppler's `pdfimages`, equal the reference compositor
    output (bit-exact for lossless pages and soft masks, close for JPEG pages)
  * a render with poppler's cairo backend (pdftocairo, 96 dpi) matches the reference over white
"""
import io
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import zlib

import numpy as np
import pikepdf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ref_jpeg
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EXP = os.path.join(ROOT, "fixtures", "expected")
NS = "https://akitopdf.dev/ns/pif/1.0/"


def manifest_names():
    with open(os.path.join(ROOT, "fixtures", "manifest.json")) as fh:
        return json.load(fh)["fixtures"]


def load_meta(name):
    with open(os.path.join(EXP, name + ".json")) as fh:
        return json.load(fh)


def load_frames(name, meta):
    w, h = meta["width"], meta["height"]
    raw = open(os.path.join(EXP, name + ".rgba"), "rb").read()
    fb = w * h * 4
    return [np.frombuffer(raw[i * fb:(i + 1) * fb], dtype=np.uint8).reshape(h, w, 4) for i in range(meta["frameCount"])]


# ------------------------------------------------------------------ reference writer
def png_filter(data: np.ndarray, bpp: int) -> bytes:
    """data: (h, w*bpp) uint8. Same min-sum-of-abs heuristic as pif-core."""
    h, rl = data.shape
    out = bytearray()
    prev = np.zeros(rl, dtype=np.uint8)
    for y in range(h):
        cur = data[y]
        a = np.concatenate([np.zeros(bpp, np.uint8), cur[:-bpp]]) if rl > bpp else np.zeros(rl, np.uint8)
        c = np.concatenate([np.zeros(bpp, np.uint8), prev[:-bpp]]) if rl > bpp else np.zeros(rl, np.uint8)
        b = prev
        ai, bi, ci = a.astype(np.int32), b.astype(np.int32), c.astype(np.int32)
        p = ai + bi - ci
        pa, pb, pc = abs(p - ai), abs(p - bi), abs(p - ci)
        paeth = np.where((pa <= pb) & (pa <= pc), a, np.where(pb <= pc, b, c)).astype(np.uint8)
        avg = ((ai + bi) // 2).astype(np.uint8)
        cands = [cur, (cur - a).astype(np.uint8), (cur - b).astype(np.uint8),
                 (cur - avg).astype(np.uint8), (cur - paeth).astype(np.uint8)]
        scores = [int(np.abs(x.astype(np.int8).astype(np.int32)).sum()) for x in cands]
        k = int(np.argmin(scores))
        out.append(k)
        out += cands[k].tobytes()
        prev = cur
    return bytes(out)


def fmt_num(v):
    s = f"{v:.3f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-") else "0"


def secs(ms):
    s, f = divmod(ms, 1000)
    return str(s) if f == 0 else f"{s}." + f"{f:03d}".rstrip("0")


def ref_pdf(name, meta, frames):
    w, h = meta["width"], meta["height"]
    wpt, hpt = w * 0.75, h * 0.75
    objs = {}  # id -> bytes (full "N 0 obj ... endobj")
    order = []
    nid = [3]

    def alloc():
        i = nid[0]
        nid[0] += 1
        return i

    def put(i, body):
        objs[i] = body
        order.append(i)

    def stream(i, entries, data):
        put(i, f"<< {entries} /Length {len(data)} >>\nstream\n".encode() + data + b"\nendstream")

    page_ids, formats = [], []
    cache = {}
    for f in frames:
        rgb = f[:, :, :3].reshape(h, w * 3)
        alpha = f[:, :, 3]
        has_a = bool((alpha != 255).any())
        png = zlib.compress(png_filter(rgb, 3), 6)
        img_data, fmt, sm = png, "png", None
        if has_a:
            sm = zlib.compress(png_filter(alpha, 1), 6)
        else:
            # the same encoder that pif-core's jpeg.rs ports (byte-identical, see tools/ref_jpeg.py)
            jpeg = ref_jpeg.encode_rgb(f[:, :, :3].tobytes(), w, h, 88)
            if len(jpeg) * 100 <= len(png) * 85:
                img_data, fmt = jpeg, "jpeg"
        key = (img_data, sm, fmt)
        if key not in cache:
            sid = None
            if sm is not None:
                sid = alloc()
                stream(sid, f"/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns {w} >>", sm)
            iid = alloc()
            d = f"/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8"
            d += " /Filter /DCTDecode" if fmt == "jpeg" else f" /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns {w} >>"
            if sid:
                d += f" /SMask {sid} 0 R"
            stream(iid, d, img_data)
            cid = alloc()
            stream(cid, "", f"q\n{fmt_num(wpt)} 0 0 {fmt_num(hpt)} 0 0 cm\n/Im0 Do\nQ\n".encode())
            cache[key] = (iid, cid)
        iid, cid = cache[key]
        formats.append(fmt)
        pid = alloc()
        put(pid, (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {fmt_num(wpt)} {fmt_num(hpt)}] /CropBox [0 0 {fmt_num(wpt)} {fmt_num(hpt)}] "
                  f"/Resources << /XObject << /Im0 {iid} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents {cid} 0 R "
                  f"/Dur {{DUR}} /Trans << /Type /Trans /S /R >> /Group << /S /Transparency /CS /DeviceRGB >> >>").encode())
        page_ids.append(pid)
    for pid, ms in zip(page_ids, meta["delaysMs"]):
        objs[pid] = objs[pid].replace(b"{DUR}", secs(ms).encode())
    put(2, f"<< /Type /Pages /Kids [{' '.join(f'{p} 0 R' for p in page_ids)}] /Count {len(page_ids)} >>".encode())
    loop = meta["loop"]
    loop_xml = "   <pif:loopMode>infinite</pif:loopMode>\n" if loop["mode"] == "infinite" else (
        f"   <pif:loopMode>finite</pif:loopMode>\n   <pif:loopTotalPlays>{loop['totalPlays']}</pif:loopTotalPlays>\n")
    xmp = ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
           ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
           f'  <rdf:Description rdf:about="" xmlns:pif="{NS}" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
           "   <dc:format>application/pdf</dc:format>\n   <xmp:CreatorTool>PIF Web</xmp:CreatorTool>\n"
           "   <pif:format>AkitoPDF/PIF</pif:format>\n   <pif:version>1.0</pif:version>\n   <pif:generator>PIF Web</pif:generator>\n"
           f"   <pif:sourceFormat>image/gif</pif:sourceFormat>\n   <pif:frameCount>{meta['frameCount']}</pif:frameCount>\n"
           f"   <pif:canvasWidth>{w}</pif:canvasWidth>\n   <pif:canvasHeight>{h}</pif:canvasHeight>\n"
           f"   <pif:pageWidthPt>{fmt_num(wpt)}</pif:pageWidthPt>\n   <pif:pageHeightPt>{fmt_num(hpt)}</pif:pageHeightPt>\n"
           f"{loop_xml}   <pif:durationsMs>\n    <rdf:Seq>\n"
           + "".join(f"     <rdf:li>{d}</rdf:li>\n" for d in meta["delaysMs"])
           + "    </rdf:Seq>\n   </pif:durationsMs>\n   <pif:imageFormats>\n    <rdf:Seq>\n"
           + "".join(f"     <rdf:li>{d}</rdf:li>\n" for d in formats)
           + '    </rdf:Seq>\n   </pif:imageFormats>\n  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>').encode("utf-8")
    mid = alloc()
    stream(mid, "/Type /Metadata /Subtype /XML", xmp)
    info = alloc()
    put(info, b"<< /Title (" + name.encode() + b" \\(PIF\\)) /Creator (PIF Web) /Producer (PIF Core) /CreationDate (D:20251201000000Z) >>")
    put(1, f"<< /Type /Catalog /Pages 2 0 R /Metadata {mid} 0 R >>".encode())

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = {}
    for i in order:
        offsets[i] = len(out)
        out += f"{i} 0 obj\n".encode() + objs[i] + b"\nendobj\n"
    size = nid[0]
    xref = len(out)
    out += f"xref\n0 {size}\n0000000000 65535 f \n".encode()
    for i in range(1, size):
        out += f"{offsets[i]:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {size} /Root 1 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


# ------------------------------------------------------------------ verification
FORBIDDEN = [b"/JavaScript", b"/JS ", b"/Movie", b"/RichMedia", b"/Launch", b"/EmbeddedFile", b"/OpenAction", b"/Subtype /Video"]


def pool(x, k=4):
    """4x4 block average, used for lossy (JPEG) pages: compares what JPEG preserves."""
    h, w = x.shape[:2]
    h, w = (h // k) * k, (w // k) * k
    return x[:h, :w].reshape(h // k, k, w // k, k, x.shape[2]).astype(np.float64).mean(axis=(1, 3))


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def verify(name, pdf_bytes, meta, frames, workdir):
    problems = []
    path = os.path.join(workdir, name + ".pdf")
    with open(path, "wb") as fh:
        fh.write(pdf_bytes)

    q = run(["qpdf", "--check", path])
    if q.returncode not in (0, 3):  # 3 = warnings only
        problems.append(f"qpdf --check failed: {q.stderr.strip() or q.stdout.strip()}")
    elif q.returncode == 3:
        problems.append(f"qpdf warnings: {q.stderr.strip()[:300]}")

    for needle in FORBIDDEN:
        if needle in pdf_bytes:
            problems.append(f"forbidden token {needle!r}")

    w, h = meta["width"], meta["height"]
    with pikepdf.open(path) as pdf:
        if len(pdf.pages) != meta["frameCount"]:
            problems.append(f"page count {len(pdf.pages)} != {meta['frameCount']}")
        for i, page in enumerate(pdf.pages):
            mb = [float(x) for x in page.MediaBox]
            if mb != [0.0, 0.0, w * 0.75, h * 0.75]:
                problems.append(f"page {i + 1}: MediaBox {mb}")
            dur = float(page.obj.get("/Dur", -1))
            if abs(dur * 1000 - meta["delaysMs"][i]) > 1e-6:
                problems.append(f"page {i + 1}: /Dur {dur} != {meta['delaysMs'][i]} ms")
            tr = page.obj.get("/Trans")
            if tr is None or str(tr.get("/S")) != "/R":
                problems.append(f"page {i + 1}: /Trans << /S /R >> missing")
        xmp = pdf.open_metadata()
        pif_frames = xmp.get("{%s}frameCount" % NS) if hasattr(xmp, "get") else None
        if str(pif_frames) != str(meta["frameCount"]):
            problems.append(f"XMP frameCount {pif_frames!r} != {meta['frameCount']}")

    # 1) decode the embedded images exactly (poppler `pdfimages`) and compare with the
    #    reference compositor: lossless pages must match bit for bit, JPEG pages closely.
    step = 7 if meta["frameCount"] > 60 else 1
    worst_mean = 0.0
    with pikepdf.open(path) as pdf:
        for i in range(0, meta["frameCount"], step):
            page = pdf.pages[i]
            im = page.Resources.XObject.Im0
            lossy = str(im.get("/Filter")) == "/DCTDecode"
            if bool(meta.get("expectJpeg")) != lossy:
                problems.append(f"page {i + 1}: expected {'JPEG' if meta.get('expectJpeg') else 'lossless'} image, found {'JPEG' if lossy else 'lossless'}")
            prefix = os.path.join(workdir, f"{name}-img{i}")
            r = run(["pdfimages", "-png", "-f", str(i + 1), "-l", str(i + 1), path, prefix])
            files = sorted(f for f in os.listdir(workdir) if f.startswith(f"{name}-img{i}-"))
            if r.returncode != 0 or not files:
                problems.append(f"pdfimages failed on page {i + 1}: {r.stderr.strip()[:200]}")
                continue
            color = np.asarray(Image.open(os.path.join(workdir, files[0])).convert("RGB")).astype(np.int32)
            ref = frames[i]
            if color.shape[:2] != (h, w):
                problems.append(f"page {i + 1}: embedded image is {color.shape[1]}x{color.shape[0]}, expected {w}x{h}")
                continue
            has_alpha = bool((ref[:, :, 3] != 255).any())
            if has_alpha != ("/SMask" in im):
                problems.append(f"page {i + 1}: soft mask presence {('/SMask' in im)} but transparency is {has_alpha}")
            if lossy:
                raw = float(np.abs(color - ref[:, :, :3]).mean())
                pooled = float(np.abs(pool(color) - pool(ref[:, :, :3])).mean())
                worst_mean = max(worst_mean, pooled)
                # (a) EMBEDDING: poppler's decode of the page image must equal an independent decode of the very
                #     same DCT bytes (Pillow/libjpeg). A difference here means the PDF object, not the encoder.
                stream = Image.open(io.BytesIO(bytes(im.read_raw_bytes()))).convert("RGB")
                embed = float(np.abs(pool(color) - pool(np.asarray(stream).astype(np.int32))).mean())
                if embed > 0.5:
                    problems.append(f"page {i + 1}: EMBEDDING: poppler and libjpeg decode the same JPEG bytes differently (pooled {embed:.2f})")
                # (b) ENCODER FIDELITY (spec 20.4 JPEG threshold, unchanged): 4x4-averaged mean error <= 4, per-pixel <= 20
                if pooled > 4.0 or raw > 20.0:
                    problems.append(f"page {i + 1}: ENCODER FIDELITY: JPEG differs from the source (pooled {pooled:.2f} > 4, per-pixel {raw:.2f})")
            else:
                if not np.array_equal(color, ref[:, :, :3].astype(np.int32)):
                    bad = int((color != ref[:, :, :3]).any(axis=2).sum())
                    problems.append(f"page {i + 1}: lossless image differs in {bad} pixels")
            if has_alpha and len(files) > 1:
                mask = np.asarray(Image.open(os.path.join(workdir, files[1])).convert("L")).astype(np.int32)
                if not np.array_equal(mask, ref[:, :, 3].astype(np.int32)):
                    problems.append(f"page {i + 1}: soft mask differs from the reference alpha")
            elif has_alpha:
                problems.append(f"page {i + 1}: soft mask image was not extracted")

    # 2) render check with poppler's cairo backend (pdftocairo). The Splash backend used by
    #    pdftoppm blurs soft masks even at 1:1, cairo reproduces them exactly.
    for i in range(0, meta["frameCount"], step):
        prefix = os.path.join(workdir, f"{name}-r{i}")
        r = run(["pdftocairo", "-png", "-r", "96", "-f", str(i + 1), "-l", str(i + 1), "-singlefile", path, prefix])
        if r.returncode != 0:
            problems.append(f"pdftocairo failed on page {i + 1}: {r.stderr.strip()[:200]}")
            continue
        img = np.asarray(Image.open(prefix + ".png").convert("RGB")).astype(np.float64)
        if img.shape[:2] != (h, w):
            problems.append(f"page {i + 1}: rendered {img.shape[1]}x{img.shape[0]}, expected {w}x{h}")
            continue
        f = frames[i].astype(np.float64)
        a = f[:, :, 3:4] / 255.0
        want = f[:, :, :3] * a + 255.0 * (1 - a)
        diff = np.abs(img - want)
        with pikepdf.open(path) as pdf2:
            lossy_page = str(pdf2.pages[i].Resources.XObject.Im0.get("/Filter")) == "/DCTDecode"
        if lossy_page:  # JPEG is lossy: compare 4x4 averages
            mean = float(np.abs(pool(img) - pool(want)).mean())
            if mean > 4.0:
                problems.append(f"page {i + 1}: rendered JPEG page differs (pooled mean error {mean:.2f})")
        else:
            within = float((diff.max(axis=2) <= 12).mean())
            mean = float(diff.mean())
            worst_mean = max(worst_mean, mean)
            if within < 0.98 or mean > 3.0:
                problems.append(f"page {i + 1}: rendered page differs (within tolerance {within:.3f}, mean error {mean:.2f})")
    return problems, worst_mean


def main():
    args = sys.argv[1:]
    self_test = "--self-test" in args
    src_dir = next((a for a in args if not a.startswith("--")), None)
    if not self_test and not src_dir:
        print(__doc__)
        return 2
    failed = 0
    with tempfile.TemporaryDirectory() as work:
        for name in manifest_names():
            meta = load_meta(name)
            if meta.get("expectError"):
                continue
            frames = load_frames(name, meta)
            if self_test:
                pdf = ref_pdf(name, meta, frames)
            else:
                p = os.path.join(src_dir, name + ".pdf")
                if not os.path.exists(p):
                    print(f"FAIL {name}: {p} is missing")
                    failed += 1
                    continue
                pdf = open(p, "rb").read()
            problems, mean = verify(name, pdf, meta, frames, work)
            if problems:
                failed += 1
                print(f"FAIL {name}")
                for pr in problems:
                    print("   -", pr)
            else:
                print(f"ok   {name:<22} pages={meta['frameCount']:<4} size={len(pdf):>7} B  mean-error={mean:.2f}")
    print("\nall PDFs verified" if not failed else f"\n{failed} PDF(s) failed verification")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
