//! Decoder / compositor checked against the INDEPENDENT Python reference output.

mod common;
use common::*;
use pif_core::{analyze_gif, composite_frames, ConvertOptions, LoopMode};

fn json_loop(v: &serde_json::Value) -> (LoopMode, Option<u32>) {
    let mode = match v["mode"].as_str().unwrap() {
        "infinite" => LoopMode::Infinite,
        _ => LoopMode::Finite,
    };
    (mode, v["totalPlays"].as_u64().map(|n| n as u32))
}

#[test]
fn every_fixture_matches_the_reference_compositor() {
    let mut checked = 0;
    for name in fixture_names() {
        let m = manifest(&name);
        if !m["expectError"].is_null() {
            continue;
        }
        let w = m["width"].as_u64().unwrap() as usize;
        let h = m["height"].as_u64().unwrap() as usize;
        let want = expected_rgba(&name);
        let delays: Vec<u64> = m["delaysMs"].as_array().unwrap().iter().map(|d| d.as_u64().unwrap()).collect();
        let frame_bytes = w * h * 4;
        assert_eq!(want.len(), frame_bytes * delays.len(), "{name}: bad expected size");

        let mut seen = 0usize;
        let info = composite_frames(&gif(&name), 100, |f| {
            let exp = &want[f.index * frame_bytes..(f.index + 1) * frame_bytes];
            if f.rgba != exp {
                let first = f.rgba.iter().zip(exp.iter()).position(|(a, b)| a != b).unwrap();
                panic!(
                    "{name}: frame {} differs at byte {} (pixel {}, channel {}): got {} want {}",
                    f.index,
                    first,
                    first / 4,
                    first % 4,
                    f.rgba[first],
                    exp[first]
                );
            }
            assert_eq!(u64::from(f.delay_ms), delays[f.index], "{name}: delay of frame {}", f.index);
            seen += 1;
            Ok(())
        })
        .unwrap_or_else(|e| panic!("{name}: {e} ({})", e.detail()));

        assert_eq!(seen, delays.len(), "{name}: frame count");
        assert_eq!(info.frame_count as usize, delays.len());
        assert_eq!((info.width as usize, info.height as usize), (w, h));
        let (mode, plays) = json_loop(&m["loop"]);
        assert_eq!(info.loop_info.mode, mode, "{name}: loop mode");
        assert_eq!(info.loop_info.total_plays, plays, "{name}: totalPlays");
        checked += 1;
    }
    assert!(checked >= 17, "expected at least 17 decodable fixtures, got {checked}");
}

#[test]
fn analysis_matches_manifest() {
    for name in fixture_names() {
        let m = manifest(&name);
        if !m["expectError"].is_null() {
            continue;
        }
        let a = analyze_gif(&gif(&name), &ConvertOptions::default()).unwrap();
        let total: u64 = m["delaysMs"].as_array().unwrap().iter().map(|d| d.as_u64().unwrap()).sum();
        assert_eq!(u64::from(a.frame_count), m["frameCount"].as_u64().unwrap(), "{name}");
        assert_eq!(a.total_duration_ms, total, "{name}");
        assert_eq!(u64::from(a.zero_delay_frames), m["zeroDelayFrames"].as_u64().unwrap(), "{name}");
        assert_eq!(u64::from(a.canvas_width), m["width"].as_u64().unwrap(), "{name}");
        assert_eq!(a.estimated_pages, a.frame_count);
        assert!(a.memory.total_bytes > 0);
        let expected_fps = f64::from(a.frame_count) * 1000.0 / total as f64;
        assert!((a.average_fps - expected_fps).abs() < 1e-9, "{name}: fps is frameCount/duration");
    }
}

#[test]
fn malformed_gif_is_rejected_not_partially_converted() {
    let data = gif("malformed-truncated");
    let err = analyze_gif(&data, &ConvertOptions::default()).unwrap_err();
    assert_eq!(err.code(), "invalid_gif");
    assert_eq!(err.to_string(), "Invalid GIF file.");
    let mut produced = 0;
    let res = composite_frames(&data, 100, |_| {
        produced += 1;
        Ok(())
    });
    assert!(res.is_err());
}

#[test]
fn single_frame_gif_is_accepted() {
    let a = analyze_gif(&gif("single-frame"), &ConvertOptions::default()).unwrap();
    assert_eq!(a.frame_count, 1);
    assert_eq!(a.estimated_pages, 1);
}

#[test]
fn zero_delay_fixture_reports_a_warning() {
    let a = analyze_gif(&gif("zero-delay"), &ConvertOptions::default()).unwrap();
    assert_eq!(a.zero_delay_frames, 2);
    let w = a.warnings.iter().find(|w| w.code == "zero_delay").expect("warning");
    assert_eq!(w.count, 2);
    assert!(w.message.contains("100 ms"));
}

#[test]
fn very_short_delays_are_kept_and_flagged() {
    // frame delay of 1 cs = 10 ms is preserved, not clamped
    let mut g = gif("single-frame");
    let gce = g.windows(3).position(|w| w == [0x21, 0xF9, 0x04]).unwrap();
    g[gce + 4] = 1;
    g[gce + 5] = 0;
    let a = analyze_gif(&g, &ConvertOptions::default()).unwrap();
    assert_eq!(a.total_duration_ms, 10);
    assert_eq!(a.short_delay_frames, 1);
    assert!(a.warnings.iter().any(|w| w.code == "short_delay"));
}
