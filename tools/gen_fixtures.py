#!/usr/bin/env python3
"""Deterministic GIF fixture generator with an INDEPENDENT reference compositor.

Standard library only. The expected RGBA frames written to fixtures/expected are
computed here from the GIF *specification semantics*, not by pif-core, so the Rust
decoder/compositor is checked against a separate implementation.
"""
import json, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
GIF_DIR = os.path.join(ROOT, "fixtures", "gifs")
EXP_DIR = os.path.join(ROOT, "fixtures", "expected")
SAMPLE_DIR = os.path.join(ROOT, "web", "pif-web", "public", "samples")

P16 = [(0, 0, 0), (255, 255, 255), (230, 40, 40), (40, 180, 70), (40, 90, 230),
       (250, 210, 30), (190, 60, 200), (30, 200, 210), (255, 140, 0), (120, 120, 120),
       (240, 160, 190), (110, 70, 30), (20, 60, 40), (170, 220, 255), (80, 0, 60), (200, 200, 60)]

KEEP, BG, PREV = 1, 2, 3


# ---------------------------------------------------------------- LZW
def lzw_encode(data, min_code):
    clear, eoi = 1 << min_code, (1 << min_code) + 1
    out, acc, nacc = bytearray(), 0, 0
    size, nxt, table = min_code + 1, eoi + 1, {}

    def emit(code, nbits):
        nonlocal acc, nacc
        acc |= code << nacc
        nacc += nbits
        while nacc >= 8:
            out.append(acc & 0xFF)
            acc >>= 8
            nacc -= 8

    emit(clear, size)
    if len(data):
        prefix = data[0]
        for b in data[1:]:
            key = (prefix, b)
            if key in table:
                prefix = table[key]
                continue
            emit(prefix, size)
            if nxt < 4096:
                table[key] = nxt
                nxt += 1
                if nxt - 1 == (1 << size) and size < 12:
                    size += 1
            else:
                emit(clear, size)
                table, nxt, size = {}, eoi + 1, min_code + 1
            prefix = b
        emit(prefix, size)
    emit(eoi, size)
    if nacc:
        out.append(acc & 0xFF)
    return bytes(out)


def lzw_decode(blob, min_code, expected):
    """Mirror of the algorithm used by pif-core (used only for the round-trip self test)."""
    clear, eoi = 1 << min_code, (1 << min_code) + 1
    size, nxt, prev = min_code + 1, eoi + 1, None
    prefix, suffix = [0] * 4096, [0] * 4096
    out, acc, nacc, pos = [], 0, 0, 0

    def expand(code):
        st = []
        while code > eoi:
            st.append(suffix[code])
            code = prefix[code]
        st.append(code)
        return st

    while len(out) < expected:
        while nacc < size and pos < len(blob):
            acc |= blob[pos] << nacc
            pos += 1
            nacc += 8
        if nacc < size:
            break
        code = acc & ((1 << size) - 1)
        acc >>= size
        nacc -= size
        if code == clear:
            size, nxt, prev = min_code + 1, eoi + 1, None
            continue
        if code == eoi:
            break
        if prev is None:
            assert code < clear
            out.append(code)
            prev = code
            continue
        if code < nxt:
            st = expand(code)
            first = st[-1]
            out.extend(reversed(st))
        else:
            assert code == nxt
            st = expand(prev)
            first = st[-1]
            out.extend(reversed(st))
            out.append(first)
        if nxt < 4096:
            prefix[nxt], suffix[nxt] = prev, first
            nxt += 1
            if nxt == (1 << size) and size < 12:
                size += 1
        prev = code
    return out[:expected]


# ---------------------------------------------------------------- GIF writer
def interlace_order(h):
    return list(range(0, h, 8)) + list(range(4, h, 8)) + list(range(2, h, 4)) + list(range(1, h, 2))


def table_bits(n):
    bits = max(1, (n - 1).bit_length())
    assert (1 << bits) == n, "palette size must be a power of two"
    return bits


def subblocks(data):
    out = bytearray()
    for i in range(0, len(data), 255):
        chunk = data[i:i + 255]
        out.append(len(chunk))
        out += chunk
    out.append(0)
    return bytes(out)


def build_gif(width, height, palette, frames, loop):
    bits = table_bits(len(palette))
    g = bytearray(b"GIF89a")
    g += width.to_bytes(2, "little") + height.to_bytes(2, "little")
    g += bytes([0x80 | (7 << 4) | (bits - 1), 0, 0])
    for r, gg, b in palette:
        g += bytes([r, gg, b])
    if loop is not None:
        g += b"\x21\xff\x0bNETSCAPE2.0\x03\x01" + loop.to_bytes(2, "little") + b"\x00"
    for f in frames:
        trans = f.get("transparent")
        packed = (f["dispose"] << 2) | (1 if trans is not None else 0)
        g += b"\x21\xf9\x04" + bytes([packed]) + f["delay"].to_bytes(2, "little")
        g += bytes([trans if trans is not None else 0, 0])
        pal = f.get("palette")
        ipack = 0x40 if f.get("interlaced") else 0
        lbits = bits
        if pal:
            lbits = table_bits(len(pal))
            ipack |= 0x80 | (lbits - 1)
        g += b"\x2c" + f["left"].to_bytes(2, "little") + f["top"].to_bytes(2, "little")
        g += f["w"].to_bytes(2, "little") + f["h"].to_bytes(2, "little") + bytes([ipack])
        if pal:
            for r, gg, b in pal:
                g += bytes([r, gg, b])
        idx = f["idx"]
        if f.get("interlaced"):
            rows = [idx[r * f["w"]:(r + 1) * f["w"]] for r in interlace_order(f["h"])]
            idx = [v for row in rows for v in row]
        mc = max(2, lbits)
        enc = lzw_encode(bytes(idx), mc)
        assert lzw_decode(enc, mc, len(idx)) == list(idx), "LZW round trip failed"
        g += bytes([mc]) + subblocks(enc)
    g += b"\x3b"
    return bytes(g)


# ---------------------------------------------------------------- reference compositor
def composite(width, height, palette, frames):
    canvas = bytearray(width * height * 4)
    saved, prev, out = None, None, []
    for f in frames:
        if prev is not None:
            if prev["dispose"] == BG:
                for y in range(prev["top"], min(prev["top"] + prev["h"], height)):
                    for x in range(prev["left"], min(prev["left"] + prev["w"], width)):
                        o = (y * width + x) * 4
                        canvas[o:o + 4] = b"\x00\x00\x00\x00"
            elif prev["dispose"] == PREV:
                canvas[:] = saved
        saved = bytes(canvas) if f["dispose"] == PREV else None
        pal = f.get("palette") or palette
        for y in range(f["h"]):
            for x in range(f["w"]):
                cx, cy = f["left"] + x, f["top"] + y
                if cx >= width or cy >= height:
                    continue
                i = f["idx"][y * f["w"] + x]
                if f.get("transparent") == i:
                    continue
                r, g, b = pal[i]
                o = (cy * width + cx) * 4
                canvas[o:o + 4] = bytes((r, g, b, 255))
        out.append(bytes(canvas))
        prev = f
    return out


# ---------------------------------------------------------------- pattern helpers
def solid(w, h, i): return [i] * (w * h)
def checker(w, h, a, b, s=2): return [a if ((x // s) + (y // s)) % 2 == 0 else b for y in range(h) for x in range(w)]
def diag(w, h, n=14): return [1 + (x + y) % n for y in range(h) for x in range(w)]
def frame(left, top, w, h, idx, delay, dispose=KEEP, **kw):
    d = dict(left=left, top=top, w=w, h=h, idx=idx, delay=delay, dispose=dispose)
    d.update(kw)
    return d
def full(w, h, idx, delay, dispose=KEEP, **kw): return frame(0, 0, w, h, idx, delay, dispose, **kw)


def cube_palette():
    """6 x 7 x 6 colour cube + 4 greys = 256 entries (GIF maximum)."""
    pal = [(r * 51, (g * 255 + 3) // 6, b * 51) for r in range(6) for g in range(7) for b in range(6)]
    return pal + [(0, 0, 0), (85, 85, 85), (170, 170, 170), (255, 255, 255)]


def photo_frame(phase, w=160, h=120):
    """Noisy colour ramps: PNG compresses badly, JPEG well, so pif-core must pick JPEG.
    Integer arithmetic only, so the fixture is bit-identical on every platform."""
    state = 12345 + phase * 7919
    idx = []
    for y in range(h):
        for x in range(w):
            state = (state * 1103515245 + 12345) & 0x7FFFFFFF
            n1 = (state >> 8) % 61 - 30
            state = (state * 1103515245 + 12345) & 0x7FFFFFFF
            n2 = (state >> 8) % 61 - 30
            noise = n1 + n2
            r = (x * 2 + y + phase * 5) % 200 + 28 + noise
            g = (y * 2 + x // 2 + phase * 3) % 200 + 28 + n2 * 2 // 3 + n1 // 3
            b = (x + y + phase * 7) % 200 + 28 + n1
            r, g, b = (min(255, max(0, c)) for c in (r, g, b))
            idx.append(((r + 25) // 51 * 7 + (g * 6 + 127) // 255) * 6 + (b + 25) // 51)
    return idx


def fixtures():
    fx = {}
    fx["simple-two-frame"] = (16, 16, [full(16, 16, solid(16, 16, 2), 10), full(16, 16, solid(16, 16, 4), 20)], 0)
    fx["single-frame"] = (20, 12, [full(20, 12, diag(20, 12), 10)], None)
    ring = [2 if (x in (0, 15) or y in (0, 15)) else (5 if (x == y) else 0) for y in range(16) for x in range(16)]
    ring2 = [4 if (x in (0, 15) or y in (0, 15)) else (6 if (x + y == 15) else 0) for y in range(16) for x in range(16)]
    fx["transparent"] = (16, 16, [full(16, 16, ring, 10, BG, transparent=0), full(16, 16, ring2, 10, BG, transparent=0)], 0)
    local_pal = [(0, 0, 0), (255, 0, 255), (0, 255, 255), (255, 255, 0)]
    fx["partial-frame"] = (32, 32, [
        full(32, 32, checker(32, 32, 1, 9), 10),
        frame(4, 6, 8, 8, solid(8, 8, 2), 10),
        frame(20, 18, 10, 6, [1 + (x % 2) for y in range(6) for x in range(10)], 10, palette=local_pal)], 0)
    fx["offset-frame"] = (24, 24, [full(24, 24, solid(24, 24, 13), 10), frame(10, 5, 6, 6, diag(6, 6), 10)], 0)
    fx["disposal-background"] = (24, 24, [
        full(24, 24, solid(24, 24, 3), 10),
        frame(4, 4, 10, 10, solid(10, 10, 5), 10, BG),
        frame(16, 16, 6, 6, solid(6, 6, 2), 10)], 0)
    fx["disposal-previous"] = (24, 24, [
        full(24, 24, checker(24, 24, 1, 13, 3), 10),
        frame(6, 6, 12, 12, solid(12, 12, 2), 10, PREV),
        frame(0, 0, 4, 4, solid(4, 4, 4), 10)], 0)
    fx["variable-duration"] = (12, 12, [full(12, 12, solid(12, 12, i), d) for i, d in zip((2, 3, 4, 5), (5, 10, 3, 25))], 0)
    fx["zero-delay"] = (12, 12, [full(12, 12, solid(12, 12, i), d) for i, d in zip((2, 3, 4), (0, 0, 5))], 0)
    two = [full(8, 8, solid(8, 8, 2), 10), full(8, 8, solid(8, 8, 4), 10)]
    fx["repeated-frames"] = (16, 16, [full(16, 16, solid(16, 16, i), 5) for i in (2, 2, 4, 4, 4, 2)], 0)
    fx["infinite-loop"] = (8, 8, two, 0)
    fx["finite-loop"] = (8, 8, two, 2)
    rows = [1 + (y % 14) for y in range(20) for x in range(16)]
    fx["interlaced"] = (16, 20, [full(16, 20, rows, 10, interlaced=True),
                                 frame(4, 4, 8, 10, [1 + (y % 14) for y in range(10) for x in range(8)], 10, interlaced=True)], 0)
    hf = [full(24, 24, solid(24, 24, 13), 5)]
    for k in range(1, 120):
        hf.append(frame(k % 20, (k * 3) % 20, 4, 4, solid(4, 4, 2), 5, PREV))
    fx["high-frame-count"] = (24, 24, hf, 0)
    fx["unusual-aspect"] = (200, 20, [full(200, 20, [1 + ((x + s * 20) // 10) % 14 for y in range(20) for x in range(200)], 8) for s in range(3)], 0)
    # bright demo animation used by the in-app "Open sample"
    bw, bh, frs = 160, 90, []
    for k in range(16):
        bx = 6 + k * 8
        by = 8 + abs(((k * 10) % 70) - 35)
        idx = [13 if ((y // 6) % 2 == 0) else 1 for y in range(bh) for x in range(bw)]
        for y in range(20):
            for x in range(20):
                idx[(by + y) * bw + bx + x] = 4 if (x in (0, 19) or y in (0, 19)) else 2
        frs.append(full(bw, bh, idx, 4 if k % 2 == 0 else 6))
    fx["sample-bounce"] = (bw, bh, frs, 0)
    fx["photo-jpeg"] = (160, 120, [full(160, 120, photo_frame(0), 10), full(160, 120, photo_frame(1), 10)], 0)
    return fx


def loop_model(loop):
    if loop is None:
        return {"mode": "finite", "totalPlays": 1}
    if loop == 0:
        return {"mode": "infinite"}
    return {"mode": "finite", "totalPlays": loop + 1}


PALETTES = {"photo-jpeg": cube_palette}


def main():
    for d in (GIF_DIR, EXP_DIR, SAMPLE_DIR):
        os.makedirs(d, exist_ok=True)
    manifest = []
    for name, (w, h, frames, loop) in sorted(fixtures().items()):
        palette = PALETTES[name]() if name in PALETTES else P16
        blob = build_gif(w, h, palette, frames, loop)
        exp = composite(w, h, palette, frames)
        with open(os.path.join(GIF_DIR, name + ".gif"), "wb") as fh:
            fh.write(blob)
        with open(os.path.join(EXP_DIR, name + ".rgba"), "wb") as fh:
            for fr in exp:
                fh.write(fr)
        raw = [f["delay"] for f in frames]
        meta = {"name": name, "width": w, "height": h, "frameCount": len(frames),
                "rawDelaysCs": raw, "delaysMs": [d * 10 if d > 0 else 100 for d in raw],
                "zeroDelayFrames": sum(1 for d in raw if d == 0),
                "loop": loop_model(loop),
                "hasTransparency": any(fr[i + 3] < 255 for fr in exp for i in range(0, len(fr), 4)),
                "expectError": None, "expectJpeg": name == "photo-jpeg"}
        with open(os.path.join(EXP_DIR, name + ".json"), "w") as fh:
            json.dump(meta, fh, indent=2, sort_keys=True)
            fh.write("\n")
        manifest.append(meta)
    # malformed / truncated GIF (cut inside the second frame's pixel data)
    w, h, frames, loop = fixtures()["simple-two-frame"]
    blob = build_gif(w, h, P16, frames, loop)
    with open(os.path.join(GIF_DIR, "malformed-truncated.gif"), "wb") as fh:
        fh.write(blob[:-9])
    mal = {"name": "malformed-truncated", "expectError": "invalid_gif"}
    with open(os.path.join(EXP_DIR, "malformed-truncated.json"), "w") as fh:
        json.dump(mal, fh, indent=2, sort_keys=True)
        fh.write("\n")
    manifest.append(mal)
    with open(os.path.join(ROOT, "fixtures", "manifest.json"), "w") as fh:
        json.dump({"fixtures": [m["name"] for m in manifest]}, fh, indent=2)
        fh.write("\n")
    for name in ("sample-bounce", "transparent", "partial-frame", "variable-duration", "high-frame-count"):
        with open(os.path.join(GIF_DIR, name + ".gif"), "rb") as src, open(os.path.join(SAMPLE_DIR, name + ".gif"), "wb") as dst:
            dst.write(src.read())
    print("generated", len(manifest), "fixtures")


if __name__ == "__main__":
    main()
