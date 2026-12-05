#!/usr/bin/env python3
"""Reference baseline JPEG encoder: the specification for pif-core's `jpeg.rs`.

Why it exists: the jpeg-encoder crate produced files that decode ~2.3x worse than libjpeg at the
same nominal quality (CI: pooled error 5.1 to 5.6 instead of 2.2). This encoder is small, uses
only integer colour conversion, the Annex K quantisation tables scaled like libjpeg, the standard
Huffman tables and 4:2:0 chroma, and a fixed-order float DCT with a literal cosine table, so the Rust
port can be (and is) required to produce **byte-identical** output (golden vectors, see
`golden_vectors()`).  Pure Python, standard library only.
"""
import math

ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
          35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]
LUMA_Q = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
          18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
CHROMA_Q = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99] + [99] * 32
# Standard Huffman tables (JPEG Annex K.3), taken verbatim from a libjpeg-written file.
DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
DC_LUMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125]
AC_LUMA_VALS = [1, 2, 3, 0, 4, 17, 5, 18, 33, 49, 65, 6, 19, 81, 97, 7, 34, 113, 20, 50, 129, 145, 161, 8, 35, 66, 177, 193, 21, 82, 209, 240, 36, 51, 98, 114, 130, 9, 10, 22, 23, 24, 25, 26, 37, 38, 39, 40, 41, 42, 52, 53, 54, 55, 56, 57, 58, 67, 68, 69, 70, 71, 72, 73, 74, 83, 84, 85, 86, 87, 88, 89, 90, 99, 100, 101, 102, 103, 104, 105, 106, 115, 116, 117, 118, 119, 120, 121, 122, 131, 132, 133, 134, 135, 136, 137, 138, 146, 147, 148, 149, 150, 151, 152, 153, 154, 162, 163, 164, 165, 166, 167, 168, 169, 170, 178, 179, 180, 181, 182, 183, 184, 185, 186, 194, 195, 196, 197, 198, 199, 200, 201, 202, 210, 211, 212, 213, 214, 215, 216, 217, 218, 225, 226, 227, 228, 229, 230, 231, 232, 233, 234, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250]
DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
DC_CHROMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119]
AC_CHROMA_VALS = [0, 1, 2, 3, 17, 4, 5, 33, 49, 6, 18, 65, 81, 7, 97, 113, 19, 34, 50, 129, 8, 20, 66, 145, 161, 177, 193, 9, 35, 51, 82, 240, 21, 98, 114, 209, 10, 22, 36, 52, 225, 37, 241, 23, 24, 25, 26, 38, 39, 40, 41, 42, 53, 54, 55, 56, 57, 58, 67, 68, 69, 70, 71, 72, 73, 74, 83, 84, 85, 86, 87, 88, 89, 90, 99, 100, 101, 102, 103, 104, 105, 106, 115, 116, 117, 118, 119, 120, 121, 122, 130, 131, 132, 133, 134, 135, 136, 137, 138, 146, 147, 148, 149, 150, 151, 152, 153, 154, 162, 163, 164, 165, 166, 167, 168, 169, 170, 178, 179, 180, 181, 182, 183, 184, 185, 186, 194, 195, 196, 197, 198, 199, 200, 201, 202, 210, 211, 212, 213, 214, 215, 216, 217, 218, 226, 227, 228, 229, 230, 231, 232, 233, 234, 242, 243, 244, 245, 246, 247, 248, 249, 250]
# c(u)/2 * cos((2x+1) u pi / 16), written out as literals so that no libm call can differ between languages.
COS = [
    [0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738],
    [0.4903926402016152, 0.4157348061512726, 0.27778511650980114, 0.09754516100806417, -0.0975451610080641, -0.277785116509801, -0.4157348061512727, -0.4903926402016152],
    [0.46193976625564337, 0.19134171618254492, -0.19134171618254486, -0.46193976625564337, -0.4619397662556434, -0.19134171618254517, 0.191341716182545, 0.46193976625564326],
    [0.4157348061512726, -0.0975451610080641, -0.4903926402016152, -0.2777851165098011, 0.2777851165098009, 0.4903926402016152, 0.09754516100806439, -0.41573480615127256],
    [0.3535533905932738, -0.35355339059327373, -0.35355339059327384, 0.3535533905932737, 0.35355339059327384, -0.35355339059327334, -0.35355339059327356, 0.3535533905932733],
    [0.27778511650980114, -0.4903926402016152, 0.09754516100806415, 0.41573480615127273, -0.41573480615127256, -0.09754516100806401, 0.4903926402016153, -0.27778511650980076],
    [0.19134171618254492, -0.4619397662556434, 0.46193976625564326, -0.19134171618254495, -0.19134171618254528, 0.46193976625564337, -0.4619397662556432, 0.19134171618254478],
    [0.09754516100806417, -0.2777851165098011, 0.41573480615127273, -0.4903926402016153, 0.4903926402016152, -0.4157348061512725, 0.27778511650980076, -0.09754516100806429],
]


def scaled_table(base, quality):
    q = max(1, min(100, quality))
    scale = 5000 // q if q < 50 else 200 - q * 2
    return [max(1, min(255, (b * scale + 50) // 100)) for b in base]


def build_codes(bits, vals):
    """Canonical Huffman codes -> {symbol: (code, length)}."""
    codes, code, k = {}, 0, 0
    for length in range(1, 17):
        for _ in range(bits[length - 1]):
            codes[vals[k]] = (code, length)
            code += 1
            k += 1
        code <<= 1
    return codes


class BitWriter:
    def __init__(self):
        self.out, self.acc, self.n = bytearray(), 0, 0

    def put(self, code, length):
        self.acc = (self.acc << length) | code
        self.n += length
        while self.n >= 8:
            self.n -= 8
            byte = (self.acc >> self.n) & 0xFF
            self.out.append(byte)
            if byte == 0xFF:
                self.out.append(0x00)
        self.acc &= (1 << self.n) - 1

    def finish(self):
        if self.n:
            self.put((1 << (8 - self.n)) - 1, 8 - self.n)  # pad with 1 bits
        return bytes(self.out)


def rgb_to_ycc(r, g, b):
    y = (19595 * r + 38470 * g + 7471 * b + 32768) >> 16
    cb = (-11059 * r - 21709 * g + 32768 * b + (128 << 16) + 32767) >> 16
    cr = (32768 * r - 27439 * g - 5329 * b + (128 << 16) + 32767) >> 16
    return y, cb, cr


def round_half_away(x):
    return int(math.floor(x + 0.5)) if x >= 0 else -int(math.floor(-x + 0.5))


def fdct_quant(block, qtab):
    """block: 64 ints (level shifted), natural order. Returns 64 quantised ints, natural order."""
    tmp = [0.0] * 64
    for x in range(8):                       # rows
        for v in range(8):
            s = 0.0
            for y in range(8):
                s += block[x * 8 + y] * COS[v][y]
            tmp[x * 8 + v] = s
    out = [0] * 64
    for u in range(8):
        for v in range(8):
            s = 0.0
            for x in range(8):
                s += COS[u][x] * tmp[x * 8 + v]
            out[u * 8 + v] = round_half_away(s / qtab[u * 8 + v])
    return out


def encode_rgb(rgb, width, height, quality=88):
    """rgb: bytes/bytearray of width*height*3. Baseline JPEG, JFIF, 4:2:0."""
    assert len(rgb) == width * height * 3 and 1 <= width <= 65535 and 1 <= height <= 65535
    pw, ph = (width + 15) // 16 * 16, (height + 15) // 16 * 16
    Y = [0] * (pw * ph); CB = [0] * (pw * ph); CR = [0] * (pw * ph)
    for y in range(ph):
        sy = min(y, height - 1)
        for x in range(pw):
            sx = min(x, width - 1)
            o = (sy * width + sx) * 3
            Y[y * pw + x], CB[y * pw + x], CR[y * pw + x] = rgb_to_ycc(rgb[o], rgb[o + 1], rgb[o + 2])
    cw, chh = pw // 2, ph // 2
    def down(p):
        return [(p[(2 * y) * pw + 2 * x] + p[(2 * y) * pw + 2 * x + 1] + p[(2 * y + 1) * pw + 2 * x] + p[(2 * y + 1) * pw + 2 * x + 1] + 2) >> 2
                for y in range(chh) for x in range(cw)]
    CB, CR = down(CB), down(CR)

    lq, cq = scaled_table(LUMA_Q, quality), scaled_table(CHROMA_Q, quality)
    tabs = [(build_codes(DC_LUMA_BITS, DC_LUMA_VALS), build_codes(AC_LUMA_BITS, AC_LUMA_VALS)),
            (build_codes(DC_CHROMA_BITS, DC_CHROMA_VALS), build_codes(AC_CHROMA_BITS, AC_CHROMA_VALS))]
    bw = BitWriter()
    last_dc = [0, 0, 0]

    def block_at(plane, stride, bx, by):
        return [plane[(by * 8 + r) * stride + bx * 8 + c] - 128 for r in range(8) for c in range(8)]

    def emit(comp, block, qtab, tab):
        dc_codes, ac_codes = tab
        q = fdct_quant(block, qtab)
        zz = [q[ZIGZAG[k]] for k in range(64)]
        diff = zz[0] - last_dc[comp]
        last_dc[comp] = zz[0]
        mag = abs(diff); size = mag.bit_length()
        bw.put(*dc_codes[size])
        if size:
            bw.put(diff if diff >= 0 else diff + (1 << size) - 1, size)
        run = 0
        for k in range(1, 64):
            c = zz[k]
            if c == 0:
                run += 1
                continue
            while run > 15:
                bw.put(*ac_codes[0xF0]); run -= 16
            size = abs(c).bit_length()
            bw.put(*ac_codes[(run << 4) | size])
            bw.put(c if c >= 0 else c + (1 << size) - 1, size)
            run = 0
        if run:
            bw.put(*ac_codes[0x00])

    for my in range(ph // 16):
        for mx in range(pw // 16):
            for (dy, dx) in ((0, 0), (0, 1), (1, 0), (1, 1)):
                emit(0, block_at(Y, pw, mx * 2 + dx, my * 2 + dy), lq, tabs[0])
            emit(1, block_at(CB, cw, mx, my), cq, tabs[1])
            emit(2, block_at(CR, cw, mx, my), cq, tabs[1])
    scan = bw.finish()

    def seg(marker, payload):
        return bytes([0xFF, marker]) + (len(payload) + 2).to_bytes(2, "big") + payload
    def dht(tc_th, bits, vals):
        return bytes([tc_th]) + bytes(bits) + bytes(vals)
    out = bytearray(b"\xff\xd8")
    out += seg(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00")
    out += seg(0xDB, b"\x00" + bytes(lq[ZIGZAG[k]] for k in range(64)))
    out += seg(0xDB, b"\x01" + bytes(cq[ZIGZAG[k]] for k in range(64)))
    out += seg(0xC0, bytes([8]) + height.to_bytes(2, "big") + width.to_bytes(2, "big") + bytes([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]))
    out += seg(0xC4, dht(0x00, DC_LUMA_BITS, DC_LUMA_VALS) + dht(0x10, AC_LUMA_BITS, AC_LUMA_VALS)
               + dht(0x01, DC_CHROMA_BITS, DC_CHROMA_VALS) + dht(0x11, AC_CHROMA_BITS, AC_CHROMA_VALS))
    out += seg(0xDA, bytes([3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]))
    out += scan + b"\xff\xd9"
    return bytes(out)


def golden_image(w, h):
    """Deterministic test picture, mirrored by the Rust golden test."""
    px = bytearray()
    for y in range(h):
        for x in range(w):
            for c in range(3):
                px.append((x * 7 + y * 13 + c * 50 + ((x * y) % 11) * 9) % 256)
    return bytes(px)


GOLDEN_CASES = [(20, 13, 88), (33, 17, 50), (16, 16, 95)]


def golden_vectors():
    return {f"{w}x{h}q{q}": encode_rgb(golden_image(w, h), w, h, q) for (w, h, q) in GOLDEN_CASES}


if __name__ == "__main__":
    for k, v in golden_vectors().items():
        print(k, len(v), "bytes")
