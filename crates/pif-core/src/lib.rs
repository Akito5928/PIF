//! PIF core: converts an animated GIF into a regular multi-page PDF, one page per frame.
//!
//! The crate knows nothing about the DOM, workers or any UI. It exposes a stepwise
//! [`Conversion`] so a host can yield between frames (cancellation, progress), plus the
//! one-shot [`convert_gif`] and [`analyze_gif`] entry points from the specification.
#![forbid(unsafe_code)]

pub mod compositor;
pub mod error;
pub mod frame_processor;
pub mod gif_decoder;
pub mod image_encoder;
pub mod input;
pub mod jpeg;
pub mod metadata;
pub mod pdf_builder;
pub mod timing;
pub mod validation;

use serde::Serialize;

pub use error::{PifError, Result};
pub use image_encoder::ImageFormat;
pub use input::{BackgroundPolicy, ConvertOptions, MemoryEstimate};
pub use metadata::PifMetadata;
pub use timing::{LoopInfo, LoopMode};

use compositor::Compositor;
use gif_decoder::GifScan;
use pdf_builder::PdfBuilder;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    pub code: &'static str,
    pub message: String,
    pub count: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    Validating,
    Decoding,
    Encoding,
    BuildingPdf,
    ValidatingPdf,
}

impl Stage {
    pub fn as_str(&self) -> &'static str {
        match self {
            Stage::Validating => "validating",
            Stage::Decoding => "decoding",
            Stage::Encoding => "encoding",
            Stage::BuildingPdf => "building",
            Stage::ValidatingPdf => "validating-pdf",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Progress {
    pub stage: Stage,
    pub completed: u32,
    pub total: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifAnalysis {
    pub file_size: u64,
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub frame_count: u32,
    pub total_duration_ms: u64,
    pub average_fps: f64,
    #[serde(rename = "loop")]
    pub loop_info: LoopInfo,
    pub zero_delay_frames: u32,
    pub short_delay_frames: u32,
    pub out_of_bounds_frames: u32,
    pub has_transparency_hint: bool,
    pub estimated_pages: u32,
    pub output_width: u32,
    pub output_height: u32,
    pub memory: MemoryEstimate,
    pub warnings: Vec<Warning>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PifSummary {
    pub frame_count: u32,
    pub total_duration_ms: u64,
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub output_width: u32,
    pub output_height: u32,
    pub page_width_pt: f64,
    pub page_height_pt: f64,
    #[serde(rename = "loop")]
    pub loop_info: LoopInfo,
    pub output_size_bytes: u64,
    pub png_frames: u32,
    pub jpeg_frames: u32,
    pub transparent_frames: u32,
    pub warnings: Vec<Warning>,
}

pub struct ConversionResult {
    pub pdf: Vec<u8>,
    pub summary: PifSummary,
}

fn analyze_scan(file_size: u64, scan: &GifScan, options: &ConvertOptions) -> GifAnalysis {
    let cw = u32::from(scan.width);
    let ch = u32::from(scan.height);
    let (ow, oh) = frame_processor::plan_output_size(cw, ch, options.effective_max_width());
    let frame_count = scan.frames.len() as u32;
    let mut total_ms: u64 = 0;
    let mut zero = 0u32;
    let mut short = 0u32;
    let mut oob = 0u32;
    let mut transparency = false;
    for f in &scan.frames {
        let (ms, fallback) = timing::delay_cs_to_ms(f.delay_cs, options.zero_delay_fallback_ms);
        total_ms += u64::from(ms);
        if fallback {
            zero += 1;
        }
        if ms < timing::SHORT_DELAY_THRESHOLD_MS {
            short += 1;
        }
        if u32::from(f.left) + u32::from(f.width) > cw || u32::from(f.top) + u32::from(f.height) > ch {
            oob += 1;
        }
        if f.transparent.is_some() {
            transparency = true;
        }
    }
    let memory = input::estimate_memory(file_size, cw, ch, ow, oh, frame_count);
    let mut warnings = Vec::new();
    if zero > 0 {
        warnings.push(Warning {
            code: "zero_delay",
            message: format!(
                "A frame had a zero or invalid delay. {} ms was used.",
                options.zero_delay_fallback_ms
            ),
            count: zero,
        });
    }
    if short > 0 {
        warnings.push(Warning {
            code: "short_delay",
            message: "Some frame timings may be too short to display accurately on this device.".into(),
            count: short,
        });
    }
    if oob > 0 {
        warnings.push(Warning {
            code: "frame_out_of_bounds",
            message: "Some frames extend past the GIF canvas and were clipped.".into(),
            count: oob,
        });
    }
    if scan.missing_trailer {
        warnings.push(Warning {
            code: "missing_trailer",
            message: "The GIF has no end marker, but all frames were complete.".into(),
            count: 1,
        });
    }
    if frame_count > input::LARGE_PAGE_COUNT_WARNING {
        warnings.push(Warning {
            code: "large_page_count",
            message: "This PDF contains a large number of pages and may take longer to open.".into(),
            count: frame_count,
        });
    }
    GifAnalysis {
        file_size,
        canvas_width: cw,
        canvas_height: ch,
        frame_count,
        total_duration_ms: total_ms,
        average_fps: timing::average_fps(frame_count, total_ms),
        loop_info: LoopInfo::from_netscape(scan.loop_count),
        zero_delay_frames: zero,
        short_delay_frames: short,
        out_of_bounds_frames: oob,
        has_transparency_hint: transparency,
        estimated_pages: frame_count,
        output_width: ow,
        output_height: oh,
        memory,
        warnings,
    }
}

fn precheck(input: &[u8], options: &ConvertOptions) -> Result<GifScan> {
    options.validate()?;
    if input.len() > input::MAX_INPUT_BYTES {
        return Err(PifError::FileTooLarge {
            max_mb: (input::MAX_INPUT_BYTES / (1024 * 1024)) as u32,
        });
    }
    gif_decoder::scan(input, input::MAX_FRAMES)
}

/// Cheap structural analysis; no pixel is decoded. Memory problems are reported through
/// `memory.exceeds_limit` so the UI can still show the file and offer a smaller width.
pub fn analyze_gif(input: &[u8], options: &ConvertOptions) -> Result<GifAnalysis> {
    let scan = precheck(input, options)?;
    Ok(analyze_scan(input.len() as u64, &scan, options))
}

/// A fully composed frame at the GIF's logical screen size (before any resize).
pub struct CompositedFrame<'a> {
    pub index: usize,
    pub rgba: &'a [u8],
    pub delay_ms: u32,
    pub delay_fallback: bool,
}

pub struct CompositeInfo {
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    pub loop_info: LoopInfo,
}

/// Decodes and composes every frame, handing each full-canvas RGBA image to `f`.
/// Only one canvas (plus one snapshot) is alive at a time.
pub fn composite_frames(
    input: &[u8],
    zero_delay_fallback_ms: u32,
    mut f: impl FnMut(&CompositedFrame) -> Result<()>,
) -> Result<CompositeInfo> {
    let scan = gif_decoder::scan(input, input::MAX_FRAMES)?;
    let mut comp = Compositor::new(usize::from(scan.width), usize::from(scan.height));
    for (i, info) in scan.frames.iter().enumerate() {
        let palette = gif_decoder::frame_palette(input, &scan, info)?;
        let indices = gif_decoder::decode_frame_indices(input, info)?;
        comp.push_frame(info, &indices, palette);
        let (ms, fb) = timing::delay_cs_to_ms(info.delay_cs, zero_delay_fallback_ms);
        f(&CompositedFrame {
            index: i,
            rgba: comp.canvas(),
            delay_ms: ms,
            delay_fallback: fb,
        })?;
    }
    Ok(CompositeInfo {
        width: u32::from(scan.width),
        height: u32::from(scan.height),
        frame_count: scan.frames.len() as u32,
        loop_info: LoopInfo::from_netscape(scan.loop_count),
    })
}

/// Stepwise conversion. Call [`Conversion::step`] until it returns `true`, then
/// [`Conversion::finish`]. Dropping the value releases every buffer (cancellation).
pub struct Conversion {
    data: Vec<u8>,
    scan: GifScan,
    options: ConvertOptions,
    analysis: GifAnalysis,
    comp: Compositor,
    builder: PdfBuilder,
    next: usize,
    durations_ms: Vec<u32>,
    formats: Vec<ImageFormat>,
    transparent_frames: u32,
}

impl Conversion {
    pub fn begin(input: Vec<u8>, options: ConvertOptions) -> Result<Conversion> {
        let scan = precheck(&input, &options)?;
        let analysis = analyze_scan(input.len() as u64, &scan, &options);
        if analysis.memory.exceeds_limit {
            return Err(PifError::MemoryLimit {
                estimated_bytes: analysis.memory.total_bytes,
                limit_bytes: analysis.memory.limit_bytes,
            });
        }
        let comp = Compositor::new(usize::from(scan.width), usize::from(scan.height));
        let builder = PdfBuilder::new(analysis.output_width, analysis.output_height);
        let n = scan.frames.len();
        Ok(Conversion {
            data: input,
            scan,
            options,
            analysis,
            comp,
            builder,
            next: 0,
            durations_ms: Vec::with_capacity(n),
            formats: Vec::with_capacity(n),
            transparent_frames: 0,
        })
    }

    pub fn analysis(&self) -> &GifAnalysis {
        &self.analysis
    }

    pub fn total_frames(&self) -> u32 {
        self.scan.frames.len() as u32
    }

    pub fn completed_frames(&self) -> u32 {
        self.next as u32
    }

    /// Decodes, composes, resizes, encodes and appends one frame. Returns `true` when
    /// every frame has been processed.
    pub fn step(&mut self) -> Result<bool> {
        if self.next >= self.scan.frames.len() {
            return Ok(true);
        }
        let info = self.scan.frames[self.next].clone();
        {
            let palette = gif_decoder::frame_palette(&self.data, &self.scan, &info)?;
            let indices = gif_decoder::decode_frame_indices(&self.data, &info)?;
            self.comp.push_frame(&info, &indices, palette);
        }
        let (ow, oh) = (self.analysis.output_width, self.analysis.output_height);
        let mut rgba = frame_processor::resize_rgba(
            self.comp.canvas(),
            self.comp.width(),
            self.comp.height(),
            ow as usize,
            oh as usize,
        );
        if let BackgroundPolicy::Solid(bg) = self.options.background {
            frame_processor::flatten_onto(&mut rgba, bg);
        }
        let img = image_encoder::encode_frame(
            &rgba,
            ow,
            oh,
            self.options.jpeg_quality,
            self.options.jpeg_savings_threshold_percent,
        )?;
        drop(rgba);
        let (ms, _) = timing::delay_cs_to_ms(info.delay_cs, self.options.zero_delay_fallback_ms);
        self.builder.add_frame(&img, ms)?;
        if img.smask.is_some() {
            self.transparent_frames += 1;
        }
        self.formats.push(img.format);
        self.durations_ms.push(ms);
        self.next += 1;
        Ok(self.next >= self.scan.frames.len())
    }

    /// Writes the PDF, re-opens it with the structural validator and returns it.
    pub fn finish(self) -> Result<ConversionResult> {
        let frames = self.scan.frames.len();
        if self.next != frames {
            return Err(PifError::PdfGeneration("not every frame was processed".into()));
        }
        let created = self.options.created_unix_ms.unwrap_or(0);
        let (wpt, hpt) = self.builder.page_size_pt();
        let file_name = self
            .options
            .original_file_name
            .as_deref()
            .map(pdf_builder::sanitize_file_name)
            .filter(|n| !n.is_empty());
        let meta = PifMetadata {
            frame_count: frames as u32,
            canvas_width: self.analysis.canvas_width,
            canvas_height: self.analysis.canvas_height,
            page_width_pt: wpt,
            page_height_pt: hpt,
            loop_info: self.analysis.loop_info,
            durations_ms: self.durations_ms.clone(),
            image_formats: self.formats.clone(),
            original_file_name: file_name.clone(),
            creation_timestamp: self.options.created_unix_ms.map(metadata::iso8601),
        };
        meta.validate(frames as u32)?;
        let title = pdf_builder::title_from_file_name(file_name.as_deref());
        let mut warnings = self.analysis.warnings.clone();
        let output_width = self.analysis.output_width;
        let output_height = self.analysis.output_height;
        let canvas_width = self.analysis.canvas_width;
        let canvas_height = self.analysis.canvas_height;
        let total_ms: u64 = self.durations_ms.iter().map(|&d| u64::from(d)).sum();
        let png = self.formats.iter().filter(|f| **f == ImageFormat::Png).count() as u32;
        let jpeg = self.formats.len() as u32 - png;
        let transparent = self.transparent_frames;
        let loop_info = self.analysis.loop_info;
        let pdf = self.builder.finish(&meta, &title, created)?;
        validation::validate_pdf(&pdf, &meta)?;
        if self.comp.out_of_bounds_frames == 0 {
            warnings.retain(|w| w.code != "frame_out_of_bounds");
        }
        Ok(ConversionResult {
            summary: PifSummary {
                frame_count: frames as u32,
                total_duration_ms: total_ms,
                canvas_width,
                canvas_height,
                output_width,
                output_height,
                page_width_pt: wpt,
                page_height_pt: hpt,
                loop_info,
                output_size_bytes: pdf.len() as u64,
                png_frames: png,
                jpeg_frames: jpeg,
                transparent_frames: transparent,
                warnings,
            },
            pdf,
        })
    }
}

/// One-shot conversion matching the specification's conceptual API.
pub fn convert_gif(
    input: &[u8],
    options: ConvertOptions,
    mut progress: impl FnMut(Progress),
) -> Result<ConversionResult> {
    progress(Progress {
        stage: Stage::Validating,
        completed: 0,
        total: 1,
    });
    let mut conv = Conversion::begin(input.to_vec(), options)?;
    let total = conv.total_frames();
    progress(Progress {
        stage: Stage::Decoding,
        completed: 0,
        total,
    });
    loop {
        let done = conv.step()?;
        progress(Progress {
            stage: Stage::Encoding,
            completed: conv.completed_frames(),
            total,
        });
        if done {
            break;
        }
    }
    progress(Progress {
        stage: Stage::BuildingPdf,
        completed: total,
        total,
    });
    let result = conv.finish()?;
    progress(Progress {
        stage: Stage::ValidatingPdf,
        completed: total,
        total,
    });
    Ok(result)
}
