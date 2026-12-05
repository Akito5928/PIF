//! Baseline JPEG encoder (JFIF, 4:2:0, standard Huffman tables).
//!
//! Why this exists instead of a crate: the `jpeg-encoder` output decoded about 2.3x worse than
//! libjpeg at the same nominal quality on the `photo-jpeg` fixture (CI: pooled error 5.1 to 5.6
//! against 2.2), and its internals could not be inspected where this code was written.
//! This encoder is small and fully specified:
//!
//! * integer RGB to YCbCr (libjpeg's fixed-point constants), JFIF full range;
//! * 4:2:0 chroma by 2x2 averaging, edges padded by replication to whole 16 x 16 MCUs;
//! * forward DCT as two fixed-order f64 passes over a literal cosine table (no libm call, no FMA),
//!   so the result is identical on every platform;
//! * Annex K quantisation tables scaled exactly like libjpeg, round-half-away quantisation;
//! * the standard Annex K Huffman tables (copied from a libjpeg-written file), EOB/ZRL, byte stuffing.
//!
//! `tools/ref_jpeg.py` is the specification: it implements the same algorithm in Python, its
//! output decodes with libjpeg, poppler and Chromium with the same error as libjpeg's own encoder,
//! and the `golden_vectors_match_the_reference_encoder` test requires **byte-identical** output.

use crate::error::{PifError, Result};

const ZIGZAG: [usize; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
    12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const LUMA_Q: [u16; 64] = [
    16, 11, 10, 16, 24, 40, 51, 61,
    12, 12, 14, 19, 26, 58, 60, 55,
    14, 13, 16, 24, 40, 57, 69, 56,
    14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77,
    24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101,
    72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA_Q: [u16; 64] = [
    17, 18, 24, 47, 99, 99, 99, 99,
    18, 21, 26, 66, 99, 99, 99, 99,
    24, 26, 56, 99, 99, 99, 99, 99,
    47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99,
];
const DC_LUMA_BITS: [u8; 16] = [
    0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0,
];
const DC_LUMA_VALS: [u8; 12] = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
];
const AC_LUMA_BITS: [u8; 16] = [
    0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125,
];
const AC_LUMA_VALS: [u8; 162] = [
    1, 2, 3, 0, 4, 17, 5, 18, 33, 49, 65, 6, 19, 81, 97, 7,
    34, 113, 20, 50, 129, 145, 161, 8, 35, 66, 177, 193, 21, 82, 209, 240,
    36, 51, 98, 114, 130, 9, 10, 22, 23, 24, 25, 26, 37, 38, 39, 40,
    41, 42, 52, 53, 54, 55, 56, 57, 58, 67, 68, 69, 70, 71, 72, 73,
    74, 83, 84, 85, 86, 87, 88, 89, 90, 99, 100, 101, 102, 103, 104, 105,
    106, 115, 116, 117, 118, 119, 120, 121, 122, 131, 132, 133, 134, 135, 136, 137,
    138, 146, 147, 148, 149, 150, 151, 152, 153, 154, 162, 163, 164, 165, 166, 167,
    168, 169, 170, 178, 179, 180, 181, 182, 183, 184, 185, 186, 194, 195, 196, 197,
    198, 199, 200, 201, 202, 210, 211, 212, 213, 214, 215, 216, 217, 218, 225, 226,
    227, 228, 229, 230, 231, 232, 233, 234, 241, 242, 243, 244, 245, 246, 247, 248,
    249, 250,
];
const DC_CHROMA_BITS: [u8; 16] = [
    0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0,
];
const DC_CHROMA_VALS: [u8; 12] = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
];
const AC_CHROMA_BITS: [u8; 16] = [
    0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119,
];
const AC_CHROMA_VALS: [u8; 162] = [
    0, 1, 2, 3, 17, 4, 5, 33, 49, 6, 18, 65, 81, 7, 97, 113,
    19, 34, 50, 129, 8, 20, 66, 145, 161, 177, 193, 9, 35, 51, 82, 240,
    21, 98, 114, 209, 10, 22, 36, 52, 225, 37, 241, 23, 24, 25, 26, 38,
    39, 40, 41, 42, 53, 54, 55, 56, 57, 58, 67, 68, 69, 70, 71, 72,
    73, 74, 83, 84, 85, 86, 87, 88, 89, 90, 99, 100, 101, 102, 103, 104,
    105, 106, 115, 116, 117, 118, 119, 120, 121, 122, 130, 131, 132, 133, 134, 135,
    136, 137, 138, 146, 147, 148, 149, 150, 151, 152, 153, 154, 162, 163, 164, 165,
    166, 167, 168, 169, 170, 178, 179, 180, 181, 182, 183, 184, 185, 186, 194, 195,
    196, 197, 198, 199, 200, 201, 202, 210, 211, 212, 213, 214, 215, 216, 217, 218,
    226, 227, 228, 229, 230, 231, 232, 233, 234, 242, 243, 244, 245, 246, 247, 248,
    249, 250,
];
const COS: [[f64; 8]; 8] = [
    [0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738],
    [0.4903926402016152, 0.4157348061512726, 0.27778511650980114, 0.09754516100806417, -0.0975451610080641, -0.277785116509801, -0.4157348061512727, -0.4903926402016152],
    [0.46193976625564337, 0.19134171618254492, -0.19134171618254486, -0.46193976625564337, -0.4619397662556434, -0.19134171618254517, 0.191341716182545, 0.46193976625564326],
    [0.4157348061512726, -0.0975451610080641, -0.4903926402016152, -0.2777851165098011, 0.2777851165098009, 0.4903926402016152, 0.09754516100806439, -0.41573480615127256],
    [0.3535533905932738, -0.35355339059327373, -0.35355339059327384, 0.3535533905932737, 0.35355339059327384, -0.35355339059327334, -0.35355339059327356, 0.3535533905932733],
    [0.27778511650980114, -0.4903926402016152, 0.09754516100806415, 0.41573480615127273, -0.41573480615127256, -0.09754516100806401, 0.4903926402016153, -0.27778511650980076],
    [0.19134171618254492, -0.4619397662556434, 0.46193976625564326, -0.19134171618254495, -0.19134171618254528, 0.46193976625564337, -0.4619397662556432, 0.19134171618254478],
    [0.09754516100806417, -0.2777851165098011, 0.41573480615127273, -0.4903926402016153, 0.4903926402016152, -0.4157348061512725, 0.27778511650980076, -0.09754516100806429],
];

struct Codes {
    code: [u16; 256],
    len: [u8; 256],
}

fn build_codes(bits: &[u8; 16], vals: &[u8]) -> Codes {
    let mut c = Codes {
        code: [0; 256],
        len: [0; 256],
    };
    let mut code: u32 = 0;
    let mut k = 0usize;
    for length in 1..=16u8 {
        for _ in 0..bits[usize::from(length) - 1] {
            let sym = usize::from(vals[k]);
            c.code[sym] = code as u16;
            c.len[sym] = length;
            code += 1;
            k += 1;
        }
        code <<= 1;
    }
    c
}

struct BitWriter {
    out: Vec<u8>,
    acc: u32,
    n: u32,
}

impl BitWriter {
    fn put(&mut self, code: u32, length: u32) {
        self.acc = (self.acc << length) | code;
        self.n += length;
        while self.n >= 8 {
            self.n -= 8;
            let byte = ((self.acc >> self.n) & 0xFF) as u8;
            self.out.push(byte);
            if byte == 0xFF {
                self.out.push(0x00);
            }
        }
        self.acc &= (1u32 << self.n) - 1;
    }

    fn finish(mut self) -> Vec<u8> {
        if self.n > 0 {
            let pad = 8 - self.n;
            self.put((1u32 << pad) - 1, pad); // pad with 1 bits
        }
        self.out
    }
}

fn scaled_table(base: &[u16; 64], quality: u8) -> [u16; 64] {
    let q = u32::from(quality.clamp(1, 100));
    let scale = if q < 50 { 5000 / q } else { 200 - q * 2 };
    let mut out = [0u16; 64];
    for (o, &b) in out.iter_mut().zip(base.iter()) {
        *o = ((u32::from(b) * scale + 50) / 100).clamp(1, 255) as u16;
    }
    out
}

fn rgb_to_ycc(r: i32, g: i32, b: i32) -> (i32, i32, i32) {
    let y = (19595 * r + 38470 * g + 7471 * b + 32768) >> 16;
    let cb = (-11059 * r - 21709 * g + 32768 * b + (128 << 16) + 32767) >> 16;
    let cr = (32768 * r - 27439 * g - 5329 * b + (128 << 16) + 32767) >> 16;
    (y, cb, cr)
}

fn round_half_away(x: f64) -> i32 {
    if x >= 0.0 {
        (x + 0.5).floor() as i32
    } else {
        -((-x + 0.5).floor() as i32)
    }
}

fn fdct_quant(block: &[i32; 64], qtab: &[u16; 64]) -> [i32; 64] {
    let mut tmp = [0f64; 64];
    for x in 0..8 {
        for v in 0..8 {
            let mut s = 0.0f64;
            for y in 0..8 {
                s += f64::from(block[x * 8 + y]) * COS[v][y];
            }
            tmp[x * 8 + v] = s;
        }
    }
    let mut out = [0i32; 64];
    for u in 0..8 {
        for v in 0..8 {
            let mut s = 0.0f64;
            for x in 0..8 {
                s += COS[u][x] * tmp[x * 8 + v];
            }
            out[u * 8 + v] = round_half_away(s / f64::from(qtab[u * 8 + v]));
        }
    }
    out
}

fn block_at(plane: &[i32], stride: usize, bx: usize, by: usize) -> [i32; 64] {
    let mut b = [0i32; 64];
    for r in 0..8 {
        for c in 0..8 {
            b[r * 8 + c] = plane[(by * 8 + r) * stride + bx * 8 + c] - 128;
        }
    }
    b
}

fn emit_block(
    comp: usize,
    block: &[i32; 64],
    qtab: &[u16; 64],
    dc: &Codes,
    ac: &Codes,
    last_dc: &mut [i32; 3],
    bw: &mut BitWriter,
) {
    let q = fdct_quant(block, qtab);
    let mut zz = [0i32; 64];
    for k in 0..64 {
        zz[k] = q[ZIGZAG[k]];
    }
    let diff = zz[0] - last_dc[comp];
    last_dc[comp] = zz[0];
    let size = 32 - diff.unsigned_abs().leading_zeros();
    bw.put(u32::from(dc.code[size as usize]), u32::from(dc.len[size as usize]));
    if size > 0 {
        let v = if diff >= 0 { diff } else { diff + (1 << size) - 1 };
        bw.put(v as u32, size);
    }
    let mut run = 0usize;
    for k in 1..64 {
        let c = zz[k];
        if c == 0 {
            run += 1;
            continue;
        }
        while run > 15 {
            bw.put(u32::from(ac.code[0xF0]), u32::from(ac.len[0xF0]));
            run -= 16;
        }
        let size = 32 - c.unsigned_abs().leading_zeros();
        let sym = (run << 4) | size as usize;
        bw.put(u32::from(ac.code[sym]), u32::from(ac.len[sym]));
        let v = if c >= 0 { c } else { c + (1 << size) - 1 };
        bw.put(v as u32, size);
        run = 0;
    }
    if run > 0 {
        bw.put(u32::from(ac.code[0x00]), u32::from(ac.len[0x00]));
    }
}

fn segment(out: &mut Vec<u8>, marker: u8, payload: &[u8]) {
    out.extend_from_slice(&[0xFF, marker]);
    out.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
    out.extend_from_slice(payload);
}

/// Encodes `width * height` RGB pixels (3 bytes each) as a baseline JPEG.
pub fn encode_rgb(rgb: &[u8], width: usize, height: usize, quality: u8) -> Result<Vec<u8>> {
    if width == 0 || height == 0 || width > 65_535 || height > 65_535 || rgb.len() != width * height * 3 {
        return Err(PifError::PdfGeneration("invalid JPEG dimensions or buffer".into()));
    }
    let pw = (width + 15) / 16 * 16;
    let ph = (height + 15) / 16 * 16;
    let mut yp = vec![0i32; pw * ph];
    let mut cbp = vec![0i32; pw * ph];
    let mut crp = vec![0i32; pw * ph];
    for y in 0..ph {
        let sy = y.min(height - 1);
        for x in 0..pw {
            let sx = x.min(width - 1);
            let o = (sy * width + sx) * 3;
            let (yy, cb, cr) = rgb_to_ycc(i32::from(rgb[o]), i32::from(rgb[o + 1]), i32::from(rgb[o + 2]));
            yp[y * pw + x] = yy;
            cbp[y * pw + x] = cb;
            crp[y * pw + x] = cr;
        }
    }
    let cw = pw / 2;
    let ch = ph / 2;
    let down = |p: &[i32]| -> Vec<i32> {
        let mut o = Vec::with_capacity(cw * ch);
        for y in 0..ch {
            for x in 0..cw {
                o.push((p[2 * y * pw + 2 * x] + p[2 * y * pw + 2 * x + 1] + p[(2 * y + 1) * pw + 2 * x] + p[(2 * y + 1) * pw + 2 * x + 1] + 2) >> 2);
            }
        }
        o
    };
    let cbd = down(&cbp);
    let crd = down(&crp);
    drop(cbp);
    drop(crp);

    let lq = scaled_table(&LUMA_Q, quality);
    let cq = scaled_table(&CHROMA_Q, quality);
    let dc_l = build_codes(&DC_LUMA_BITS, &DC_LUMA_VALS);
    let ac_l = build_codes(&AC_LUMA_BITS, &AC_LUMA_VALS);
    let dc_c = build_codes(&DC_CHROMA_BITS, &DC_CHROMA_VALS);
    let ac_c = build_codes(&AC_CHROMA_BITS, &AC_CHROMA_VALS);

    let mut bw = BitWriter {
        out: Vec::with_capacity(width * height / 4 + 1024),
        acc: 0,
        n: 0,
    };
    let mut last_dc = [0i32; 3];
    for my in 0..ph / 16 {
        for mx in 0..pw / 16 {
            for (dy, dx) in [(0usize, 0usize), (0, 1), (1, 0), (1, 1)] {
                let b = block_at(&yp, pw, mx * 2 + dx, my * 2 + dy);
                emit_block(0, &b, &lq, &dc_l, &ac_l, &mut last_dc, &mut bw);
            }
            let b = block_at(&cbd, cw, mx, my);
            emit_block(1, &b, &cq, &dc_c, &ac_c, &mut last_dc, &mut bw);
            let b = block_at(&crd, cw, mx, my);
            emit_block(2, &b, &cq, &dc_c, &ac_c, &mut last_dc, &mut bw);
        }
    }
    let scan = bw.finish();

    let mut out: Vec<u8> = Vec::with_capacity(scan.len() + 700);
    out.extend_from_slice(&[0xFF, 0xD8]);
    segment(&mut out, 0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00");
    let mut dqt = vec![0x00u8];
    dqt.extend(ZIGZAG.iter().map(|&z| lq[z] as u8));
    segment(&mut out, 0xDB, &dqt);
    let mut dqt = vec![0x01u8];
    dqt.extend(ZIGZAG.iter().map(|&z| cq[z] as u8));
    segment(&mut out, 0xDB, &dqt);
    let mut sof = vec![8u8];
    sof.extend_from_slice(&(height as u16).to_be_bytes());
    sof.extend_from_slice(&(width as u16).to_be_bytes());
    sof.extend_from_slice(&[3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    segment(&mut out, 0xC0, &sof);
    let mut dht = Vec::new();
    for (tc_th, bits, vals) in [
        (0x00u8, &DC_LUMA_BITS[..], &DC_LUMA_VALS[..]),
        (0x10, &AC_LUMA_BITS[..], &AC_LUMA_VALS[..]),
        (0x01, &DC_CHROMA_BITS[..], &DC_CHROMA_VALS[..]),
        (0x11, &AC_CHROMA_BITS[..], &AC_CHROMA_VALS[..]),
    ] {
        dht.push(tc_th);
        dht.extend_from_slice(bits);
        dht.extend_from_slice(vals);
    }
    segment(&mut out, 0xC4, &dht);
    segment(&mut out, 0xDA, &[3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
    out.extend_from_slice(&scan);
    out.extend_from_slice(&[0xFF, 0xD9]);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

const GOLDEN: [(usize, usize, u8, &str); 3] = [
    (20, 13, 88, "ffd8ffe000104a46494600010100000100010000ffdb0043000403030303020403030304040405060a06060505060c0809070a0e0c0f0e0e0c0d0d0f1116130f1015110d0d131a131517181919190f121b1d1b181d16181918ffdb0043010404040605060b06060b18100d101818181818181818181818181818181818181818181818181818181818181818181818181818181818181818181818181818ffc0001108000d001403012200021101031101ffc401a20000010501010101010100000000000000000102030405060708090a0b100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa0100030101010101010101010000000000000102030405060708090a0b1100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f00d1f08fc35f0e689e14b6bfd474e80af948d2ccf0f98e5c95c246a410cc72aa14062c5c28008cd75b7b2f83b42bdd2eee28f4844ba98dbaf9d18851bca999252aa4aa9767db1805801bb7e4a23631fe246a53785b49b0be7d4b589a3bcb5bad9159cb6d68f04710898c62516ece55be4ea7f8067757886adacdcdde8ba4457334f369d69712269f6cec81edd2676958348a83cdc945cee183d801c578d82ccb35e23b6230f53928b934a71ded6925ca9a524eebaad9ddbbc628efcbf86703430b0c5e2ea5db4e7cbad9c2378c9fc2fde8cecececa4934bcfd0ae3e2e594f74f0c7e0cb9d722b63e4477b6dadcba4ef51c8dd12150cc739de550b0232898d8b1ff00c2d3b4ff00a25baa7fe16b71ff00c5d61697e06bebed396e2db5f8ece16625214b218519cf243804f3c9c0cd5cff008575aaff00d0d7ff00927ffdb2bea63c1d4125fbc97fe0cacbf08d58c57a28a5e479b3e25c12768d3aa97f76ac611f947d8cadf7fddb2fffd9"),
    (33, 17, 50, "ffd8ffe000104a46494600010100000100010000ffdb004300100b0c0e0c0a100e0d0e1211101318281a181616183123251d283a333d3c3933383740485c4e404457453738506d51575f626768673e4d71797064785c656763ffdb0043011112121815182f1a1a2f634238426363636363636363636363636363636363636363636363636363636363636363636363636363636363636363636363636363ffc00011080011002103012200021101031101ffc401a20000010501010101010100000000000000000102030405060708090a0b100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa0100030101010101010101010000000000000102030405060708090a0b1100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f0092cb4c820b6579235e809257273e83dffc6ae486d207898088076dbc8c038241e3d7381d7be7a0aa57b7c893b42924ecca0ab6d2a9b7a700edce3fc3bd661792e04519ddb23c9556e0a027a138e4e45669d7aeeeb45dca8d0a74e29d47af6feba971f5971731b431ef54ca939203f1c657dbaf6ce7b76aecf7b744abcd23292095dd8524f4e3a60f6f4fcf1247a64870e587eed8154d9c1f9beb5ad05a88d82b3c6ad900855276e73efc6791ef5d1ece8d1f7a5fe6653ace7eec119bf665fee8fca8fb32ff00747e54cfed2ffa77ff00c7ff00fad47f697fd3bffe3fff00d6ad7dad33a3ea58decfef5fe665c7f70fd0ff00ecf5afa5ff00c7c49f87fe8c35911fdc3f43ff00b3d6be97ff001f127e1ffa30d6b1d91c157e397ab3563ff563e83ff64acfb4ff00963ff00ffda35a11ff00ab1f41ff00b2567da7fcb1ff00807fed1af2730f8d7a1df80da5f232e8a28ab3ea8fffd9"),
    (16, 16, 95, "ffd8ffe000104a46494600010100000100010000ffdb0043000201010101010201010102020202020403020202020504040304060506060605060606070908060709070606080b08090a0a0a0a0a06080b0c0b0a0c090a0a0affdb004301020202020202050303050a0706070a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0affc00011080010001003012200021101031101ffc401a20000010501010101010100000000000000000102030405060708090a0b100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa0100030101010101010101010000000000000102030405060708090a0b1100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f00e8bf675fd883e0bfc2ef855a6f8b3c69e0cb1743636f2df6a1369a679de77688adbdb2346c92ca43c7188c24af2bdc2c68a8cbbabd6bc51a87ecd9f0a35af0bf882c2cfc210c3acea4da745f6eb34b38251677b2c176d1c4c638da6927115b20795153ce3396686de523c6ff00693fdab3c39e17f88d79f0abc33e34f1edfdfe936f79a6ea4ba45c691a2ae991c6f6aad6b15d0d3a4bb92212a2acacca085b5490f9c8c921f996efc49e35f8b967e1bf024f26a6fa3f857edd79a168fab04826d02ceeaf9a4961b8b88add1ef257b88914c4d19dee8408e3cac6df3d83c6f8a7e23626389a12786c24a7270ab0f767eca509a84a9c671854836eda548abc66a726a50a717eae5fc01c13c2f9652c67116322abbf7fd8c9cd2953e5b3b254e52f6b4ea4e9cb924a31a918d482d612bfffd9"),
];

    fn golden_image(w: usize, h: usize) -> Vec<u8> {
        let mut px = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                for c in 0..3usize {
                    px.push(((x * 7 + y * 13 + c * 50 + ((x * y) % 11) * 9) % 256) as u8);
                }
            }
        }
        px
    }

    fn unhex(s: &str) -> Vec<u8> {
        (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap()).collect()
    }

    #[test]
    fn golden_vectors_match_the_reference_encoder() {
        for (w, h, q, hex) in GOLDEN {
            let got = encode_rgb(&golden_image(w, h), w, h, q).unwrap();
            let want = unhex(hex);
            assert_eq!(got.len(), want.len(), "{w}x{h} q{q}: length");
            let first = got.iter().zip(want.iter()).position(|(a, b)| a != b);
            assert_eq!(first, None, "{w}x{h} q{q}: first differing byte");
        }
    }

    #[test]
    fn structure_is_a_valid_baseline_jfif() {
        let j = encode_rgb(&golden_image(20, 13), 20, 13, 88).unwrap();
        assert_eq!(&j[..4], &[0xFF, 0xD8, 0xFF, 0xE0]);
        assert_eq!(&j[6..11], b"JFIF\0");
        assert_eq!(&j[j.len() - 2..], &[0xFF, 0xD9]);
        let sof = j.windows(2).position(|w| w == [0xFF, 0xC0]).expect("SOF0");
        assert_eq!(u16::from_be_bytes([j[sof + 5], j[sof + 6]]), 13, "height");
        assert_eq!(u16::from_be_bytes([j[sof + 7], j[sof + 8]]), 20, "width");
        assert_eq!(j[sof + 9], 3, "three components");
        assert_eq!(j[sof + 11], 0x22, "luma is 2x2, i.e. 4:2:0");
    }

    #[test]
    fn quantisation_scaling_matches_libjpeg() {
        // quality 88 -> scale 24: 16 * 24 / 100 rounds to 4, 11 -> 3 (libjpeg gives the same)
        let t = scaled_table(&LUMA_Q, 88);
        assert_eq!((t[0], t[1], t[63]), (4, 3, 24));
        let low = scaled_table(&LUMA_Q, 10);
        assert_eq!(low[0], 80);
        assert!(scaled_table(&LUMA_Q, 100).iter().all(|&v| v == 1));
    }

    #[test]
    fn colour_conversion_is_exact_on_the_corners() {
        assert_eq!(rgb_to_ycc(0, 0, 0), (0, 128, 128));
        assert_eq!(rgb_to_ycc(255, 255, 255), (255, 128, 128));
        let (y, _, cr) = rgb_to_ycc(255, 0, 0);
        assert_eq!((y, cr), (76, 255));
    }

    #[test]
    fn invalid_input_is_rejected_not_panicked_on() {
        assert!(encode_rgb(&[], 0, 0, 88).is_err());
        assert!(encode_rgb(&[0; 5], 2, 2, 88).is_err());
        assert!(encode_rgb(&[0; 3], 65_536, 1, 88).is_err());
    }

    #[test]
    fn flat_and_odd_sizes_do_not_panic() {
        for (w, h) in [(1usize, 1usize), (17, 3), (3, 17), (31, 33)] {
            let j = encode_rgb(&vec![200u8; w * h * 3], w, h, 88).unwrap();
            assert_eq!(&j[..2], &[0xFF, 0xD8]);
        }
    }
}
