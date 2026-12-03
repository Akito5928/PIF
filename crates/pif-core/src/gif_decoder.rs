//! Self-contained GIF structure scanner and LZW decoder (spec section 7).
//!
//! Two phases:
//! 1. [`scan`] walks the block structure without decompressing pixels. It validates
//!    the file, collects frame descriptors, delays, loop information and detects
//!    truncation. This is cheap and drives `analyze_gif`.
//! 2. [`decode_frame_indices`] decompresses one frame at a time (colour indices).

use crate::error::{PifError, Result};
use crate::input::{check_signature, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposal {
    Unspecified,
    Keep,
    Background,
    Previous,
}

impl Disposal {
    fn from_bits(v: u8) -> Self {
        match v {
            1 => Disposal::Keep,
            2 => Disposal::Background,
            3 => Disposal::Previous,
            _ => Disposal::Unspecified,
        }
    }
}

#[derive(Debug, Clone)]
pub struct FrameInfo {
    pub left: u16,
    pub top: u16,
    pub width: u16,
    pub height: u16,
    pub delay_cs: u16,
    pub disposal: Disposal,
    pub transparent: Option<u8>,
    pub interlaced: bool,
    /// (byte offset, byte length) of the local colour table.
    pub local_palette: Option<(usize, usize)>,
    pub min_code_size: u8,
    /// Offset of the first data sub-block length byte.
    pub data_start: usize,
}

#[derive(Debug, Clone)]
pub struct GifScan {
    pub width: u16,
    pub height: u16,
    /// (byte offset, byte length) of the global colour table.
    pub global_palette: Option<(usize, usize)>,
    pub frames: Vec<FrameInfo>,
    pub loop_count: Option<u16>,
    pub missing_trailer: bool,
}

#[derive(Clone, Copy)]
struct Gce {
    delay_cs: u16,
    disposal: Disposal,
    transparent: Option<u8>,
}

fn invalid(msg: &str) -> PifError {
    PifError::InvalidGif(msg.to_string())
}

fn u16le(data: &[u8], pos: usize) -> u16 {
    u16::from(data[pos]) | (u16::from(data[pos + 1]) << 8)
}

/// Skips a chain of data sub-blocks and returns the offset after the terminator.
fn skip_sub_blocks(data: &[u8], mut pos: usize) -> Result<usize> {
    loop {
        if pos >= data.len() {
            return Err(invalid("The file ends inside a data block."));
        }
        let size = usize::from(data[pos]);
        pos += 1;
        if size == 0 {
            return Ok(pos);
        }
        if pos + size > data.len() {
            return Err(invalid("A data block is truncated."));
        }
        pos += size;
    }
}

pub fn scan(data: &[u8], max_frames: u32) -> Result<GifScan> {
    check_signature(data)?;
    if data.len() < 13 {
        return Err(invalid("The logical screen descriptor is truncated."));
    }
    let width = u16le(data, 6);
    let height = u16le(data, 8);
    let flags = data[10];
    if width == 0 || height == 0 {
        return Err(invalid("The logical screen has zero size."));
    }
    if u32::from(width) > MAX_CANVAS_SIDE
        || u32::from(height) > MAX_CANVAS_SIDE
        || u64::from(width) * u64::from(height) > MAX_CANVAS_PIXELS
    {
        return Err(PifError::DimensionsTooLarge {
            width: u32::from(width),
            height: u32::from(height),
        });
    }
    let mut pos = 13usize;
    let mut global_palette = None;
    if flags & 0x80 != 0 {
        let size = 3 * (1usize << ((flags & 0x07) + 1));
        if pos + size > data.len() {
            return Err(invalid("The global colour table is truncated."));
        }
        global_palette = Some((pos, size));
        pos += size;
    }

    let mut frames: Vec<FrameInfo> = Vec::new();
    let mut loop_count: Option<u16> = None;
    let mut pending: Option<Gce> = None;
    let mut missing_trailer = false;

    loop {
        if pos >= data.len() {
            if frames.is_empty() {
                return Err(invalid("The file ends before any frame."));
            }
            // All frames are complete; only the trailer byte is missing.
            missing_trailer = true;
            break;
        }
        match data[pos] {
            0x3B => break,
            0x21 => {
                if pos + 2 > data.len() {
                    return Err(invalid("An extension block is truncated."));
                }
                let label = data[pos + 1];
                pos += 2;
                match label {
                    0xF9 => {
                        if pos >= data.len() {
                            return Err(invalid("A graphic control block is truncated."));
                        }
                        let bsz = usize::from(data[pos]);
                        if bsz >= 4 {
                            if pos + 1 + bsz > data.len() {
                                return Err(invalid("A graphic control block is truncated."));
                            }
                            let packed = data[pos + 1];
                            pending = Some(Gce {
                                delay_cs: u16le(data, pos + 2),
                                disposal: Disposal::from_bits((packed >> 2) & 0x07),
                                transparent: if packed & 1 != 0 { Some(data[pos + 4]) } else { None },
                            });
                        }
                        pos = skip_sub_blocks(data, pos)?;
                    }
                    0xFF => {
                        if pos >= data.len() {
                            return Err(invalid("An application block is truncated."));
                        }
                        let bsz = usize::from(data[pos]);
                        if pos + 1 + bsz > data.len() {
                            return Err(invalid("An application block is truncated."));
                        }
                        let id = &data[pos + 1..pos + 1 + bsz];
                        let after_id = pos + 1 + bsz;
                        if (id == b"NETSCAPE2.0" || id == b"ANIMEXTS1.0") && after_id < data.len() {
                            let sub = usize::from(data[after_id]);
                            if sub >= 3 && after_id + 1 + sub <= data.len() && data[after_id + 1] == 1 {
                                loop_count = Some(u16le(data, after_id + 2));
                            }
                        }
                        pos = skip_sub_blocks(data, after_id)?;
                    }
                    _ => {
                        pos = skip_sub_blocks(data, pos)?;
                    }
                }
            }
            0x2C => {
                if frames.len() as u32 >= max_frames {
                    return Err(PifError::TooManyFrames { max: max_frames });
                }
                if pos + 10 > data.len() {
                    return Err(invalid("An image descriptor is truncated."));
                }
                let left = u16le(data, pos + 1);
                let top = u16le(data, pos + 3);
                let fw = u16le(data, pos + 5);
                let fh = u16le(data, pos + 7);
                let packed = data[pos + 9];
                pos += 10;
                if fw == 0 || fh == 0 {
                    return Err(invalid("A frame has zero size."));
                }
                let mut local_palette = None;
                if packed & 0x80 != 0 {
                    let size = 3 * (1usize << ((packed & 0x07) + 1));
                    if pos + size > data.len() {
                        return Err(invalid("A local colour table is truncated."));
                    }
                    local_palette = Some((pos, size));
                    pos += size;
                }
                if local_palette.is_none() && global_palette.is_none() {
                    return Err(invalid("The GIF has no colour table."));
                }
                if pos >= data.len() {
                    return Err(invalid("Frame data is missing."));
                }
                let min_code = data[pos];
                if !(1..=8).contains(&min_code) {
                    return Err(invalid("The LZW code size is invalid."));
                }
                pos += 1;
                let data_start = pos;
                pos = skip_sub_blocks(data, pos)?;
                let gce = pending.take().unwrap_or(Gce {
                    delay_cs: 0,
                    disposal: Disposal::Unspecified,
                    transparent: None,
                });
                frames.push(FrameInfo {
                    left,
                    top,
                    width: fw,
                    height: fh,
                    delay_cs: gce.delay_cs,
                    disposal: gce.disposal,
                    transparent: gce.transparent,
                    interlaced: packed & 0x40 != 0,
                    local_palette,
                    min_code_size: min_code,
                    data_start,
                });
            }
            other => {
                return Err(PifError::InvalidGif(format!(
                    "Unknown block 0x{other:02X} at byte {pos}."
                )));
            }
        }
    }

    if frames.is_empty() {
        return Err(PifError::NoFrames);
    }
    Ok(GifScan {
        width,
        height,
        global_palette,
        frames,
        loop_count,
        missing_trailer,
    })
}

/// RGB triplets valid for this frame (local table wins over the global one).
pub fn frame_palette<'a>(data: &'a [u8], scan: &GifScan, info: &FrameInfo) -> Result<&'a [u8]> {
    let (off, len) = info
        .local_palette
        .or(scan.global_palette)
        .ok_or_else(|| invalid("The GIF has no colour table."))?;
    data.get(off..off + len)
        .ok_or_else(|| invalid("A colour table is out of range."))
}

/// Decodes one frame into colour indices in natural (de-interlaced) row order.
pub fn decode_frame_indices(data: &[u8], info: &FrameInfo) -> Result<Vec<u8>> {
    let w = usize::from(info.width);
    let h = usize::from(info.height);
    let expected = w * h;
    let mut blob: Vec<u8> = Vec::new();
    let mut pos = info.data_start;
    loop {
        if pos >= data.len() {
            return Err(invalid("Frame data is truncated."));
        }
        let size = usize::from(data[pos]);
        pos += 1;
        if size == 0 {
            break;
        }
        if pos + size > data.len() {
            return Err(invalid("Frame data is truncated."));
        }
        blob.extend_from_slice(&data[pos..pos + size]);
        pos += size;
    }
    let indices = lzw_decode(&blob, info.min_code_size, expected)?;
    if indices.len() < expected {
        return Err(invalid("Frame pixel data is incomplete."));
    }
    if info.interlaced {
        Ok(deinterlace(&indices, w, h))
    } else {
        Ok(indices)
    }
}

fn expand(mut code: u32, eoi: u32, prefix: &[u16; 4096], suffix: &[u8; 4096], stack: &mut Vec<u8>) {
    stack.clear();
    while code > eoi {
        stack.push(suffix[code as usize]);
        code = u32::from(prefix[code as usize]);
    }
    stack.push(code as u8);
}

fn lzw_decode(blob: &[u8], min_code: u8, expected: usize) -> Result<Vec<u8>> {
    let min = u32::from(min_code);
    let clear: u32 = 1 << min;
    let eoi: u32 = clear + 1;
    let mut size: u32 = min + 1;
    let mut next: u32 = eoi + 1;
    let mut prev: Option<u32> = None;
    let mut prefix = [0u16; 4096];
    let mut suffix = [0u8; 4096];
    let mut out: Vec<u8> = Vec::with_capacity(expected);
    let mut stack: Vec<u8> = Vec::with_capacity(4096);
    let mut acc: u32 = 0;
    let mut nacc: u32 = 0;
    let mut pos = 0usize;

    while out.len() < expected {
        while nacc < size && pos < blob.len() {
            acc |= u32::from(blob[pos]) << nacc;
            pos += 1;
            nacc += 8;
        }
        if nacc < size {
            break;
        }
        let code = acc & ((1u32 << size) - 1);
        acc >>= size;
        nacc -= size;

        if code == clear {
            size = min + 1;
            next = eoi + 1;
            prev = None;
            continue;
        }
        if code == eoi {
            break;
        }
        match prev {
            None => {
                if code >= clear {
                    return Err(invalid("The LZW stream is corrupt."));
                }
                out.push(code as u8);
                prev = Some(code);
            }
            Some(p) => {
                let first: u8;
                if code < next {
                    expand(code, eoi, &prefix, &suffix, &mut stack);
                    first = stack[stack.len() - 1];
                    out.extend(stack.iter().rev());
                } else if code == next {
                    expand(p, eoi, &prefix, &suffix, &mut stack);
                    first = stack[stack.len() - 1];
                    out.extend(stack.iter().rev());
                    out.push(first);
                } else {
                    return Err(invalid("The LZW stream is corrupt."));
                }
                if next < 4096 {
                    prefix[next as usize] = p as u16;
                    suffix[next as usize] = first;
                    next += 1;
                    if next == (1u32 << size) && size < 12 {
                        size += 1;
                    }
                }
                prev = Some(code);
            }
        }
    }
    out.truncate(expected);
    Ok(out)
}

fn deinterlace(src: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let mut row = 0usize;
    for (start, step) in [(0usize, 8usize), (4, 8), (2, 4), (1, 2)] {
        let mut y = start;
        while y < h {
            out[y * w..(y + 1) * w].copy_from_slice(&src[row * w..(row + 1) * w]);
            row += 1;
            y += step;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Smallest valid GIF: 1x1, one colour table of two entries, one frame.
    fn tiny_gif() -> Vec<u8> {
        let mut g = b"GIF89a".to_vec();
        g.extend_from_slice(&[1, 0, 1, 0, 0x80, 0, 0]);
        g.extend_from_slice(&[255, 0, 0, 0, 0, 255]);
        g.extend_from_slice(&[0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0]);
        // min code 2, clear(4) 0 eoi(5) => bits: 100 000 101 (3 bits each)
        g.extend_from_slice(&[2, 2, 0x44, 0x01, 0]);
        g.push(0x3B);
        g
    }

    #[test]
    fn scans_tiny_gif() {
        let g = tiny_gif();
        let s = scan(&g, 500).unwrap();
        assert_eq!((s.width, s.height), (1, 1));
        assert_eq!(s.frames.len(), 1);
        assert!(!s.missing_trailer);
        assert_eq!(s.loop_count, None);
        let idx = decode_frame_indices(&g, &s.frames[0]).unwrap();
        assert_eq!(idx, vec![0]);
    }

    #[test]
    fn rejects_bad_headers() {
        assert_eq!(scan(b"", 500).unwrap_err().code(), "invalid_gif");
        assert_eq!(scan(b"GIF89a", 500).unwrap_err().code(), "invalid_gif");
        assert_eq!(scan(b"not a gif at all", 500).unwrap_err().code(), "invalid_gif");
        let mut zero = tiny_gif();
        zero[6] = 0;
        zero[7] = 0;
        assert_eq!(scan(&zero, 500).unwrap_err().code(), "invalid_gif");
    }

    #[test]
    fn detects_truncation_and_missing_trailer() {
        let g = tiny_gif();
        let cut = &g[..g.len() - 3];
        assert_eq!(scan(cut, 500).unwrap_err().code(), "invalid_gif");
        let no_trailer = &g[..g.len() - 1];
        let s = scan(no_trailer, 500).unwrap();
        assert!(s.missing_trailer);
    }

    #[test]
    fn header_only_gif_has_no_frames() {
        let mut g = b"GIF89a".to_vec();
        g.extend_from_slice(&[1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
        g.push(0x3B);
        assert_eq!(scan(&g, 500).unwrap_err().code(), "no_frames");
    }

    #[test]
    fn enforces_frame_limit() {
        let g = tiny_gif();
        // build a GIF with 3 frames and a limit of 2
        let mut multi = g[..g.len() - 1].to_vec();
        let frame = g[19..g.len() - 1].to_vec();
        multi.extend_from_slice(&frame);
        multi.extend_from_slice(&frame);
        multi.push(0x3B);
        assert_eq!(scan(&multi, 3).unwrap().frames.len(), 3);
        assert_eq!(scan(&multi, 2).unwrap_err().code(), "too_many_frames");
    }

    #[test]
    fn deinterlace_follows_four_passes() {
        let src: Vec<u8> = (0..10u8).collect();
        // h = 10, w = 1: pass order rows 0,8 | 4 | 2,6 | 1,3,5,7,9
        let out = deinterlace(&src, 1, 10);
        assert_eq!(out[0], 0);
        assert_eq!(out[8], 1);
        assert_eq!(out[4], 2);
        assert_eq!(out[2], 3);
        assert_eq!(out[6], 4);
        assert_eq!(out[1], 5);
        assert_eq!(out[9], 9);
    }
}
