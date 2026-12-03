//! Input limits, conversion options and memory estimation (spec sections 6, 10, 17).

use crate::error::{PifError, Result};
use serde::Serialize;

pub const MAX_INPUT_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_FRAMES: u32 = 500;
pub const MAX_OUTPUT_WIDTH: u32 = 1280;
pub const MAX_CANVAS_SIDE: u32 = 16_384;
pub const MAX_CANVAS_PIXELS: u64 = 25_000_000;
pub const SAFE_MEMORY_LIMIT_BYTES: u64 = 1024 * 1024 * 1024;
pub const LARGE_PAGE_COUNT_WARNING: u32 = 200;
/// Viewer keeps the current frame plus a small look-ahead window (spec 13.6).
pub const VIEWER_WINDOW_FRAMES: u64 = 8;

pub const DEFAULT_JPEG_QUALITY: u8 = 88;
pub const DEFAULT_JPEG_SAVINGS_PERCENT: u8 = 15;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackgroundPolicy {
    /// Keep transparency (PNG + /SMask).
    Transparent,
    /// Flatten onto a solid colour (White / Black / Custom).
    Solid([u8; 3]),
}

#[derive(Debug, Clone)]
pub struct ConvertOptions {
    /// 0 means "Auto" (up to [`MAX_OUTPUT_WIDTH`]). Never enlarges.
    pub max_width: u32,
    pub jpeg_quality: u8,
    pub jpeg_savings_threshold_percent: u8,
    pub zero_delay_fallback_ms: u32,
    pub background: BackgroundPolicy,
    /// File name only; any directory part is removed.
    pub original_file_name: Option<String>,
    /// Supplied by the host: `SystemTime` is unavailable on wasm32-unknown-unknown.
    pub created_unix_ms: Option<i64>,
}

impl Default for ConvertOptions {
    fn default() -> Self {
        ConvertOptions {
            max_width: 0,
            jpeg_quality: DEFAULT_JPEG_QUALITY,
            jpeg_savings_threshold_percent: DEFAULT_JPEG_SAVINGS_PERCENT,
            zero_delay_fallback_ms: crate::timing::DEFAULT_DELAY_MS,
            background: BackgroundPolicy::Transparent,
            original_file_name: None,
            created_unix_ms: None,
        }
    }
}

impl ConvertOptions {
    pub fn validate(&self) -> Result<()> {
        if self.max_width > MAX_OUTPUT_WIDTH {
            return Err(PifError::InvalidOptions(format!(
                "max_width {} exceeds {}",
                self.max_width, MAX_OUTPUT_WIDTH
            )));
        }
        if !(1..=100).contains(&self.jpeg_quality) {
            return Err(PifError::InvalidOptions("jpeg_quality must be 1..=100".into()));
        }
        if self.jpeg_savings_threshold_percent > 99 {
            return Err(PifError::InvalidOptions(
                "jpeg_savings_threshold_percent must be 0..=99".into(),
            ));
        }
        if !(1..=10_000).contains(&self.zero_delay_fallback_ms) {
            return Err(PifError::InvalidOptions(
                "zero_delay_fallback_ms must be 1..=10000".into(),
            ));
        }
        Ok(())
    }

    pub fn effective_max_width(&self) -> u32 {
        if self.max_width == 0 {
            MAX_OUTPUT_WIDTH
        } else {
            self.max_width
        }
    }
}

pub fn check_signature(data: &[u8]) -> Result<()> {
    if data.len() < 6 || !(data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a")) {
        return Err(PifError::InvalidGif("The GIF signature is missing.".into()));
    }
    Ok(())
}

/// Rough, deliberately pessimistic estimate (spec 17.3). Not a guarantee.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEstimate {
    pub input_bytes: u64,
    pub decode_bytes: u64,
    pub resize_bytes: u64,
    pub encode_bytes: u64,
    pub pdf_bytes: u64,
    pub viewer_bytes: u64,
    /// Everything inside the WASM heap (excludes the viewer).
    pub wasm_total_bytes: u64,
    /// WASM heap plus the viewer look-ahead window.
    pub total_bytes: u64,
    pub limit_bytes: u64,
    pub exceeds_limit: bool,
}

pub fn estimate_memory(
    file_size: u64,
    canvas_w: u32,
    canvas_h: u32,
    out_w: u32,
    out_h: u32,
    frames: u32,
) -> MemoryEstimate {
    let canvas_px = u64::from(canvas_w) * u64::from(canvas_h);
    let out_px = u64::from(out_w) * u64::from(out_h);
    // canvas + disposal snapshot (RGBA) + one index buffer
    let decode_bytes = canvas_px * 4 * 2 + canvas_px;
    // resized RGBA + RGB copy
    let resize_bytes = out_px * 4 + out_px * 3;
    // PNG candidate + JPEG candidate + alpha plane (worst case)
    let encode_bytes = out_px * 3 + out_px * 2 + out_px;
    // every page kept in memory until the PDF is saved; assume 50% of raw RGB
    let pdf_bytes = u64::from(frames) * out_px * 3 / 2;
    let viewer_bytes = VIEWER_WINDOW_FRAMES * out_px * 4;
    let wasm_total_bytes = file_size + decode_bytes + resize_bytes + encode_bytes + pdf_bytes;
    let total_bytes = wasm_total_bytes + viewer_bytes;
    MemoryEstimate {
        input_bytes: file_size,
        decode_bytes,
        resize_bytes,
        encode_bytes,
        pdf_bytes,
        viewer_bytes,
        wasm_total_bytes,
        total_bytes,
        limit_bytes: SAFE_MEMORY_LIMIT_BYTES,
        exceeds_limit: total_bytes > SAFE_MEMORY_LIMIT_BYTES,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signature_check() {
        assert!(check_signature(b"GIF89a....").is_ok());
        assert!(check_signature(b"GIF87a....").is_ok());
        assert!(check_signature(b"GIF88a....").is_err());
        assert!(check_signature(b"PNG").is_err());
        assert!(check_signature(b"").is_err());
    }

    #[test]
    fn options_validation() {
        assert!(ConvertOptions::default().validate().is_ok());
        let bad = ConvertOptions {
            jpeg_quality: 0,
            ..ConvertOptions::default()
        };
        assert_eq!(bad.validate().unwrap_err().code(), "invalid_options");
        let wide = ConvertOptions {
            max_width: 5000,
            ..ConvertOptions::default()
        };
        assert!(wide.validate().is_err());
    }

    #[test]
    fn memory_estimate_flags_huge_inputs() {
        let small = estimate_memory(1000, 100, 100, 100, 100, 10);
        assert!(!small.exceeds_limit);
        assert!(small.total_bytes > small.wasm_total_bytes);
        let huge = estimate_memory(25 << 20, 5000, 5000, 1280, 1280, 500);
        assert!(huge.exceeds_limit);
    }
}
