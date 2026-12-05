//! End-to-end conversion and PDF structure tests (spec 20.1 / 20.3).

mod common;
use common::*;
use pif_core::image_encoder::{EncodedImage, ImageFormat};
use pif_core::metadata::{parse_xmp, PifMetadata};
use pif_core::pdf_builder::PdfBuilder;
use pif_core::timing::LoopInfo;
use pif_core::validation::validate_pdf;
use pif_core::{analyze_gif, convert_gif, BackgroundPolicy, Conversion, ConvertOptions, Stage};

fn opts() -> ConvertOptions {
    ConvertOptions {
        original_file_name: Some("C:\\Users\\someone\\fixture.gif".to_string()),
        created_unix_ms: Some(1_764_547_200_000),
        ..ConvertOptions::default()
    }
}

fn convert(name: &str, o: ConvertOptions) -> pif_core::ConversionResult {
    convert_gif(&gif(name), o, |_| {}).unwrap_or_else(|e| panic!("{name}: {e} ({})", e.detail()))
}

#[test]
fn every_fixture_converts_to_a_valid_pif_pdf() {
    for name in fixture_names() {
        let m = manifest(&name);
        if !m["expectError"].is_null() {
            continue;
        }
        let frames = m["frameCount"].as_u64().unwrap() as usize;
        let r = convert(&name, opts());
        assert!(r.pdf.starts_with(b"%PDF-1.4"), "{name}");
        // one page per frame
        assert_eq!(count(&r.pdf, b"/Type /Page /Parent"), frames, "{name}: page objects");
        assert_eq!(r.summary.frame_count as usize, frames);
        assert_eq!(r.summary.output_size_bytes as usize, r.pdf.len());
        // metadata survives a round trip through the PDF itself
        let meta = parse_xmp(&extract_xmp(&r.pdf)).unwrap();
        assert_eq!(meta.frame_count as usize, frames, "{name}");
        assert_eq!(meta.durations_ms.len(), frames, "{name}");
        let want: Vec<u32> = m["delaysMs"].as_array().unwrap().iter().map(|d| d.as_u64().unwrap() as u32).collect();
        assert_eq!(meta.durations_ms, want, "{name}: durations");
        // independent re-validation of the final bytes
        let report = validate_pdf(&r.pdf, &meta).unwrap_or_else(|e| panic!("{name}: {e} ({})", e.detail()));
        assert_eq!(report.page_count as usize, frames);
        assert_eq!(report.durations_ms, want);
        // PDF First: nothing but static images
        for forbidden in [&b"/Movie"[..], b"/RichMedia", b"/JavaScript", b"/JS ", b"/Launch", b"/EmbeddedFile", b"/Subtype /Video"] {
            assert_eq!(count(&r.pdf, forbidden), 0, "{name}: found {}", String::from_utf8_lossy(forbidden));
        }
        assert_eq!(count(&r.pdf, b"/Trans << /Type /Trans /S /R >>"), frames, "{name}: /Trans per page");
        assert_eq!(count(&r.pdf, b"/Dur "), frames, "{name}: /Dur per page");
    }
}

#[test]
fn frame_order_and_numbering_follow_the_source() {
    let r = convert("variable-duration", opts());
    let meta = parse_xmp(&extract_xmp(&r.pdf)).unwrap();
    assert_eq!(meta.durations_ms, vec![50, 100, 30, 250]);
    let text = String::from_utf8_lossy(&r.pdf).into_owned();
    let p = |s: &str| text.find(s).unwrap_or_else(|| panic!("missing {s}"));
    assert!(p("/Dur 0.05") < p("/Dur 0.1 "));
    assert!(p("/Dur 0.1 ") < p("/Dur 0.03"));
    assert!(p("/Dur 0.03") < p("/Dur 0.25"));
}

#[test]
fn durations_are_written_as_fractional_seconds() {
    let r = convert("zero-delay", opts());
    assert!(count(&r.pdf, b"/Dur 0.1 ") == 2);
    assert!(count(&r.pdf, b"/Dur 0.05 ") == 1);
}

#[test]
fn jpeg_is_chosen_only_when_it_is_much_smaller() {
    // "photo-jpeg": noisy colour ramps, PNG-style encoding is ~1.7x larger than JPEG
    let r = convert("photo-jpeg", opts());
    assert_eq!(r.summary.jpeg_frames, 2);
    assert_eq!(r.summary.png_frames, 0);
    assert_eq!(count(&r.pdf, b"/Filter /DCTDecode"), 2);
    assert_eq!(count(&r.pdf, b"/SMask "), 0);
    let meta = parse_xmp(&extract_xmp(&r.pdf)).unwrap();
    assert_eq!(meta.image_formats, vec![ImageFormat::Jpeg, ImageFormat::Jpeg]);
    // flat colours must stay lossless
    let flat = convert("simple-two-frame", opts());
    assert_eq!(flat.summary.jpeg_frames, 0);
    assert_eq!(count(&flat.pdf, b"/DCTDecode"), 0);
}

#[test]
fn embedded_jpeg_has_the_expected_quality_tables_and_sampling() {
    // Regression for the CI failure "photo-jpeg pooled 5.1 instead of 2.2": look inside the DCT stream.
    let r = convert("photo-jpeg", opts());
    let start = {
        let at = r.pdf.windows(10).position(|w| w == b"/DCTDecode").expect("a DCT image");
        let rel = r.pdf[at..].windows(7).position(|w| w == b"stream\n").expect("stream keyword");
        at + rel + 7
    };
    let jpeg = &r.pdf[start..];
    assert_eq!(&jpeg[..2], &[0xFF, 0xD8], "SOI");
    let dqt: Vec<usize> = (0..jpeg.len() - 1).filter(|&i| jpeg[i] == 0xFF && jpeg[i + 1] == 0xDB).take(2).collect();
    assert_eq!(dqt.len(), 2, "luma and chroma quantisation tables");
    // quality 88: luma table starts 4, 3, ...; chroma table starts 4, 4, ... (libjpeg scaling of Annex K)
    assert_eq!(&jpeg[dqt[0] + 5..dqt[0] + 7], &[4, 3]);
    assert_eq!(&jpeg[dqt[1] + 5..dqt[1] + 7], &[4, 4]);
    let sof = (0..jpeg.len() - 1).find(|&i| jpeg[i] == 0xFF && jpeg[i + 1] == 0xC0).expect("baseline SOF0");
    assert_eq!(jpeg[sof + 11], 0x22, "luma sampling 2x2 (4:2:0)");
    assert_eq!(jpeg[sof + 14], 0x11, "Cb sampling 1x1");
}

#[test]
fn transparent_frames_use_a_soft_mask() {
    let r = convert("transparent", opts());
    assert_eq!(r.summary.transparent_frames, 2);
    assert_eq!(r.summary.png_frames, 2);
    assert_eq!(count(&r.pdf, b"/SMask "), 2);
    assert_eq!(count(&r.pdf, b"/ColorSpace /DeviceGray"), 2);
}

#[test]
fn solid_background_flattens_and_drops_the_soft_mask() {
    let o = ConvertOptions {
        background: BackgroundPolicy::Solid([255, 255, 255]),
        ..opts()
    };
    let r = convert("transparent", o);
    assert_eq!(r.summary.transparent_frames, 0);
    assert_eq!(count(&r.pdf, b"/SMask "), 0);
}

#[test]
fn resize_keeps_aspect_ratio_and_page_geometry() {
    let o = ConvertOptions {
        max_width: 100,
        ..opts()
    };
    let r = convert("unusual-aspect", o);
    assert_eq!((r.summary.output_width, r.summary.output_height), (100, 10));
    assert_eq!((r.summary.canvas_width, r.summary.canvas_height), (200, 20));
    assert_eq!(count(&r.pdf, b"/MediaBox [0 0 75 7.5]"), 3);
    // never enlarges
    let big = ConvertOptions {
        max_width: 1280,
        ..opts()
    };
    let r2 = convert("unusual-aspect", big);
    assert_eq!(r2.summary.output_width, 200);
    assert_eq!(count(&r2.pdf, b"/MediaBox [0 0 150 15]"), 3);
}

#[test]
fn metadata_never_contains_local_paths() {
    let r = convert("simple-two-frame", opts());
    let text = String::from_utf8_lossy(&r.pdf).into_owned();
    assert!(!text.contains("C:\\"));
    assert!(!text.contains("Users"));
    assert!(text.contains("<pif:originalFileName>fixture.gif</pif:originalFileName>"));
    assert!(text.contains("/Title (fixture \\(PIF\\))"));
    assert!(text.contains("/Creator (PIF Web)"));
    assert!(text.contains("/Producer (PIF Core)"));
    assert!(!text.contains("/Author"));
}

#[test]
fn loop_information_round_trips() {
    let inf = convert("infinite-loop", opts());
    assert_eq!(parse_xmp(&extract_xmp(&inf.pdf)).unwrap().loop_info, LoopInfo::infinite());
    let fin = convert("finite-loop", opts());
    assert_eq!(parse_xmp(&extract_xmp(&fin.pdf)).unwrap().loop_info, LoopInfo::finite(3));
    let single = convert("single-frame", opts());
    assert_eq!(parse_xmp(&extract_xmp(&single.pdf)).unwrap().loop_info, LoopInfo::finite(1));
}

#[test]
fn progress_is_reported_in_stage_order() {
    let mut stages: Vec<(Stage, u32, u32)> = Vec::new();
    convert_gif(&gif("simple-two-frame"), opts(), |p| stages.push((p.stage, p.completed, p.total))).unwrap();
    assert_eq!(stages.first().unwrap().0, Stage::Validating);
    assert_eq!(stages.last().unwrap().0, Stage::ValidatingPdf);
    let encoding: Vec<u32> = stages.iter().filter(|s| s.0 == Stage::Encoding).map(|s| s.1).collect();
    assert_eq!(encoding, vec![1, 2]);
}

#[test]
fn stepwise_conversion_can_be_abandoned_midway() {
    let mut c = Conversion::begin(gif("high-frame-count"), opts()).unwrap();
    assert_eq!(c.total_frames(), 120);
    for _ in 0..10 {
        assert!(!c.step().unwrap());
    }
    assert_eq!(c.completed_frames(), 10);
    // finishing early must not produce a "complete" file
    assert!(c.finish().is_err());
}

fn tiny_frames_gif(width: u16, height: u16, frames: usize) -> Vec<u8> {
    let mut g = b"GIF89a".to_vec();
    g.extend_from_slice(&width.to_le_bytes());
    g.extend_from_slice(&height.to_le_bytes());
    g.extend_from_slice(&[0x80, 0, 0, 255, 0, 0, 0, 0, 255]);
    for _ in 0..frames {
        g.extend_from_slice(&[0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]);
    }
    g.push(0x3B);
    g
}

#[test]
fn frame_limit_is_enforced() {
    let ok = tiny_frames_gif(4, 4, 500);
    assert_eq!(analyze_gif(&ok, &ConvertOptions::default()).unwrap().frame_count, 500);
    let too_many = tiny_frames_gif(4, 4, 501);
    let e = analyze_gif(&too_many, &ConvertOptions::default()).unwrap_err();
    assert_eq!(e.code(), "too_many_frames");
    assert_eq!(e.to_string(), "The GIF contains more than 500 frames.");
}

#[test]
fn huge_canvas_is_rejected_before_decoding() {
    let g = tiny_frames_gif(16_000, 16_000, 1);
    let e = analyze_gif(&g, &ConvertOptions::default()).unwrap_err();
    assert_eq!(e.code(), "dimensions_too_large");
}

#[test]
fn memory_estimate_blocks_dangerous_inputs() {
    let g = tiny_frames_gif(5000, 5000, 500);
    let a = analyze_gif(&g, &ConvertOptions::default()).unwrap();
    assert!(a.memory.exceeds_limit);
    let err = match Conversion::begin(g.clone(), ConvertOptions::default()) {
        Ok(_) => panic!("conversion must be refused"),
        Err(e) => e,
    };
    assert_eq!(err.code(), "memory_limit");
    // a smaller output width makes the same file acceptable for analysis
    let small = ConvertOptions {
        max_width: 320,
        ..ConvertOptions::default()
    };
    assert!(!analyze_gif(&g, &small).unwrap().memory.exceeds_limit);
}

#[test]
fn oversized_input_is_refused() {
    let big = vec![0u8; 25 * 1024 * 1024 + 1];
    assert_eq!(analyze_gif(&big, &ConvertOptions::default()).unwrap_err().code(), "file_too_large");
}

#[test]
fn identical_frames_share_one_image_but_keep_their_pages() {
    fn build(same: bool) -> (Vec<u8>, PifMetadata) {
        let a = EncodedImage { format: ImageFormat::Png, width: 4, height: 4, data: vec![1, 2, 3, 4], smask: None };
        let b = EncodedImage { format: ImageFormat::Png, width: 4, height: 4, data: vec![9, 9, 9, 9], smask: None };
        let mut builder = PdfBuilder::new(4, 4);
        builder.add_frame(&a, 100).unwrap();
        builder.add_frame(if same { &a } else { &b }, 100).unwrap();
        let (w, h) = builder.page_size_pt();
        let meta = PifMetadata {
            frame_count: 2,
            canvas_width: 4,
            canvas_height: 4,
            page_width_pt: w,
            page_height_pt: h,
            loop_info: LoopInfo::infinite(),
            durations_ms: vec![100, 100],
            image_formats: vec![ImageFormat::Png, ImageFormat::Png],
            original_file_name: None,
            creation_timestamp: None,
        };
        (builder.finish(&meta, "t", 0).unwrap(), meta)
    }
    let (same, meta_same) = build(true);
    let (diff, _) = build(false);
    assert_eq!(count(&same, b"/Type /Page /Parent"), 2);
    assert_eq!(count(&same, b"/Subtype /Image"), 1, "shared image XObject");
    assert_eq!(count(&diff, b"/Subtype /Image"), 2);
    assert!(same.len() < diff.len());
    // the raw 4x4 test payload is not a decodable image, but the structure must be sound
    assert!(validate_pdf(&same, &meta_same).is_ok());
}

#[test]
fn validator_rejects_damaged_files() {
    let r = convert("simple-two-frame", opts());
    let meta = parse_xmp(&extract_xmp(&r.pdf)).unwrap();
    assert!(validate_pdf(&r.pdf, &meta).is_ok());

    // truncated file
    let cut = &r.pdf[..r.pdf.len() - 30];
    assert_eq!(validate_pdf(cut, &meta).unwrap_err().code(), "pdf_validation_failed");

    // changed duration of the first page
    let mut dur = r.pdf.clone();
    let at = dur.windows(9).position(|w| w == b"/Dur 0.1 ").unwrap();
    dur[at + 5] = b'0';
    dur[at + 6] = b'.';
    dur[at + 7] = b'2';
    assert!(validate_pdf(&dur, &meta).is_err());

    // a wrong expectation about the page count
    let mut wrong = meta.clone();
    wrong.frame_count = 3;
    wrong.durations_ms.push(100);
    wrong.image_formats.push(ImageFormat::Png);
    assert!(validate_pdf(&r.pdf, &wrong).is_err());

    // not a PDF at all
    assert!(validate_pdf(b"hello", &meta).is_err());
}

#[test]
fn injected_scripts_are_detected() {
    let r = convert("simple-two-frame", opts());
    let meta = parse_xmp(&extract_xmp(&r.pdf)).unwrap();
    // swap the harmless /Group key for a forbidden /JS key of the same length (byte level,
    // so every xref offset stays valid and only the forbidden key can cause the failure)
    let mut evil = r.pdf.clone();
    let at = evil.windows(6).position(|w| w == b"/Group").unwrap();
    evil[at..at + 6].copy_from_slice(b"/JS   ");
    let err = validate_pdf(&evil, &meta).unwrap_err();
    assert!(err.detail().contains("forbidden"), "unexpected failure: {}", err.detail());
}

#[test]
fn analysis_is_serializable_data_only() {
    let a = analyze_gif(&gif("partial-frame"), &ConvertOptions::default()).unwrap();
    assert_eq!(a.output_width, 32);
    assert_eq!((a.canvas_width, a.canvas_height), (32, 32));
    assert_eq!(a.loop_info.mode, pif_core::LoopMode::Infinite);
}
