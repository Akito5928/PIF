//! Per-frame image encoding with automatic PNG/JPEG selection (spec section 9).
//!
//! "PNG" frames are stored as zlib streams of PNG-filtered rows and referenced from the
//! PDF with `/FlateDecode` + `/Predictor 15`, which is exactly the PNG IDAT payload
//! format. Transparency uses a separate 8-bit gray image used as `/SMask`.
//! JPEG frames are baseline JFIF streams stored with `/DCTDecode`.

use crate::error::{PifError, Result};
use crate::frame_processor::has_transparency;
use miniz_oxide::deflate::compress_to_vec_zlib;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Jpeg,
}

impl ImageFormat {
    pub fn as_str(&self) -> &'static str {
        match self {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpeg",
        }
    }
}

#[derive(Debug, Clone)]
pub struct EncodedImage {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
    /// Png: zlib(filtered RGB rows). Jpeg: JFIF bytes.
    pub data: Vec<u8>,
    /// zlib(filtered 8-bit alpha rows) for frames with transparency.
    pub smask: Option<Vec<u8>>,
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let (ia, ib, ic) = (i32::from(a), i32::from(b), i32::from(c));
    let p = ia + ib - ic;
    let (pa, pb, pc) = ((p - ia).abs(), (p - ib).abs(), (p - ic).abs());
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

fn filter_row(kind: u8, cur: &[u8], prev: &[u8], bpp: usize, out: &mut [u8]) {
    for i in 0..cur.len() {
        let a = if i >= bpp { cur[i - bpp] } else { 0 };
        let b = prev[i];
        let c = if i >= bpp { prev[i - bpp] } else { 0 };
        let predicted = match kind {
            0 => 0,
            1 => a,
            2 => b,
            3 => ((u16::from(a) + u16::from(b)) / 2) as u8,
            _ => paeth(a, b, c),
        };
        out[i] = cur[i].wrapping_sub(predicted);
    }
}

/// PNG row filtering with the usual "minimum sum of absolute differences" heuristic.
/// Output: for each row one filter-type byte followed by the filtered row.
pub fn png_filter_rows(data: &[u8], width: usize, height: usize, bpp: usize) -> Vec<u8> {
    let row_len = width * bpp;
    let mut out = Vec::with_capacity(height * (row_len + 1));
    let zero = vec![0u8; row_len];
    let mut buf = vec![0u8; row_len];
    let mut best = vec![0u8; row_len];
    for y in 0..height {
        let cur = &data[y * row_len..(y + 1) * row_len];
        let prev: &[u8] = if y == 0 { &zero } else { &data[(y - 1) * row_len..y * row_len] };
        let mut best_kind = 0u8;
        let mut best_score = u64::MAX;
        for kind in 0..5u8 {
            filter_row(kind, cur, prev, bpp, &mut buf);
            let score: u64 = buf.iter().map(|&v| u64::from((v as i8).unsigned_abs())).sum();
            if score < best_score {
                best_score = score;
                best_kind = kind;
                best.copy_from_slice(&buf);
            }
        }
        out.push(best_kind);
        out.extend_from_slice(&best);
    }
    out
}

/// Inverse of [`png_filter_rows`]; used by tests and the structural validator.
pub fn png_unfilter_rows(filtered: &[u8], width: usize, height: usize, bpp: usize) -> Result<Vec<u8>> {
    let row_len = width * bpp;
    if filtered.len() != height * (row_len + 1) {
        return Err(PifError::PdfValidation("filtered data has the wrong length".into()));
    }
    let mut out = vec![0u8; height * row_len];
    for y in 0..height {
        let kind = filtered[y * (row_len + 1)];
        let src = &filtered[y * (row_len + 1) + 1..(y + 1) * (row_len + 1)];
        for i in 0..row_len {
            let a = if i >= bpp { out[y * row_len + i - bpp] } else { 0 };
            let b = if y > 0 { out[(y - 1) * row_len + i] } else { 0 };
            let c = if y > 0 && i >= bpp { out[(y - 1) * row_len + i - bpp] } else { 0 };
            let predicted = match kind {
                0 => 0,
                1 => a,
                2 => b,
                3 => ((u16::from(a) + u16::from(b)) / 2) as u8,
                4 => paeth(a, b, c),
                _ => return Err(PifError::PdfValidation("unknown PNG filter type".into())),
            };
            out[y * row_len + i] = src[i].wrapping_add(predicted);
        }
    }
    Ok(out)
}

fn flate_filtered(data: &[u8], width: usize, height: usize, bpp: usize) -> Vec<u8> {
    let filtered = png_filter_rows(data, width, height, bpp);
    compress_to_vec_zlib(&filtered, 6)
}

fn encode_jpeg(rgb: &[u8], width: u32, height: u32, quality: u8) -> Result<Vec<u8>> {
    if width == 0 || height == 0 || width > 65_535 || height > 65_535 {
        return Err(PifError::PdfGeneration("invalid JPEG dimensions".into()));
    }
    let mut out: Vec<u8> = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut out, quality);
    encoder
        .encode(rgb, width as u16, height as u16, jpeg_encoder::ColorType::Rgb)
        .map_err(|e| PifError::PdfGeneration(format!("JPEG encoding failed: {e}")))?;
    Ok(out)
}

/// Spec 9.2 step 5: JPEG only when it is at least `threshold_percent` smaller.
pub fn choose_format(png_len: usize, jpeg_len: usize, threshold_percent: u8) -> ImageFormat {
    let keep = 100u64 - u64::from(threshold_percent.min(99));
    if (jpeg_len as u64) * 100 <= (png_len as u64) * keep {
        ImageFormat::Jpeg
    } else {
        ImageFormat::Png
    }
}

pub fn encode_frame(
    rgba: &[u8],
    width: u32,
    height: u32,
    jpeg_quality: u8,
    savings_threshold_percent: u8,
) -> Result<EncodedImage> {
    let w = width as usize;
    let h = height as usize;
    if rgba.len() != w * h * 4 || w == 0 || h == 0 {
        return Err(PifError::PdfGeneration("frame buffer has the wrong size".into()));
    }

    let mut rgb = Vec::with_capacity(w * h * 3);
    for p in rgba.chunks_exact(4) {
        rgb.extend_from_slice(&p[..3]);
    }

    // Transparent frames always use lossless colour plus a soft mask.
    if has_transparency(rgba) {
        let alpha: Vec<u8> = rgba.chunks_exact(4).map(|p| p[3]).collect();
        let data = flate_filtered(&rgb, w, h, 3);
        let smask = flate_filtered(&alpha, w, h, 1);
        return Ok(EncodedImage {
            format: ImageFormat::Png,
            width,
            height,
            data,
            smask: Some(smask),
        });
    }

    let png = flate_filtered(&rgb, w, h, 3);
    let chosen = match encode_jpeg(&rgb, width, height, jpeg_quality) {
        Ok(jpeg) => {
            if choose_format(png.len(), jpeg.len(), savings_threshold_percent) == ImageFormat::Jpeg {
                Some(jpeg)
            } else {
                None
            }
        }
        Err(_) => None,
    };
    // The candidate that was not chosen is dropped at the end of this expression.
    Ok(match chosen {
        Some(jpeg) => EncodedImage {
            format: ImageFormat::Jpeg,
            width,
            height,
            data: jpeg,
            smask: None,
        },
        None => EncodedImage {
            format: ImageFormat::Png,
            width,
            height,
            data: png,
            smask: None,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use miniz_oxide::inflate::decompress_to_vec_zlib;

    fn pseudo(w: usize, h: usize, bpp: usize) -> Vec<u8> {
        let mut s: u32 = 12345;
        (0..w * h * bpp)
            .map(|i| {
                s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                ((s >> 24) as u8).wrapping_add((i % 7) as u8)
            })
            .collect()
    }

    #[test]
    fn png_filter_round_trips() {
        for bpp in [1usize, 3] {
            let data = pseudo(13, 9, bpp);
            let filtered = png_filter_rows(&data, 13, 9, bpp);
            assert_eq!(filtered.len(), 9 * (13 * bpp + 1));
            assert_eq!(png_unfilter_rows(&filtered, 13, 9, bpp).unwrap(), data);
        }
    }

    #[test]
    fn format_threshold_is_fifteen_percent() {
        assert_eq!(choose_format(1000, 850, 15), ImageFormat::Jpeg);
        assert_eq!(choose_format(1000, 851, 15), ImageFormat::Png);
        assert_eq!(choose_format(1000, 1200, 15), ImageFormat::Png);
        assert_eq!(choose_format(1000, 999, 0), ImageFormat::Jpeg);
    }

    #[test]
    fn flat_opaque_frame_is_png() {
        let rgba: Vec<u8> = (0..32 * 32).flat_map(|_| [30u8, 120, 200, 255]).collect();
        let img = encode_frame(&rgba, 32, 32, 88, 15).unwrap();
        assert_eq!(img.format, ImageFormat::Png);
        assert!(img.smask.is_none());
        let raw = decompress_to_vec_zlib(&img.data).unwrap();
        let rgb = png_unfilter_rows(&raw, 32, 32, 3).unwrap();
        assert_eq!(&rgb[..3], &[30, 120, 200]);
    }

    #[test]
    fn transparency_is_preserved_with_soft_mask() {
        let mut rgba: Vec<u8> = (0..16 * 16).flat_map(|_| [255u8, 0, 0, 255]).collect();
        rgba[3] = 0; // first pixel fully transparent
        rgba[7] = 128; // second pixel half transparent
        let img = encode_frame(&rgba, 16, 16, 88, 15).unwrap();
        assert_eq!(img.format, ImageFormat::Png);
        let sm = img.smask.expect("soft mask expected");
        let alpha = png_unfilter_rows(&decompress_to_vec_zlib(&sm).unwrap(), 16, 16, 1).unwrap();
        assert_eq!(alpha[0], 0);
        assert_eq!(alpha[1], 128);
        assert_eq!(alpha[2], 255);
    }

    #[test]
    fn jpeg_quality_changes_size() {
        let w = 64usize;
        let h = 64usize;
        let mut rgb = Vec::new();
        for y in 0..h {
            for x in 0..w {
                rgb.extend_from_slice(&[(x * 4) as u8, (y * 4) as u8, ((x + y) * 2) as u8]);
            }
        }
        let hi = encode_jpeg(&rgb, w as u32, h as u32, 95).unwrap();
        let lo = encode_jpeg(&rgb, w as u32, h as u32, 30).unwrap();
        assert!(hi.len() > lo.len());
        assert_eq!(&hi[..2], &[0xFF, 0xD8]);
    }

    #[test]
    fn rejects_wrong_buffer_size() {
        assert!(encode_frame(&[0u8; 7], 2, 2, 88, 15).is_err());
    }
}
