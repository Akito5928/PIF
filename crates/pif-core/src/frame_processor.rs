//! Output sizing, area-average resizing and background flattening (spec section 10).

/// Never enlarges. Aspect ratio is preserved (rounded to the nearest pixel).
pub fn plan_output_size(canvas_w: u32, canvas_h: u32, max_width: u32) -> (u32, u32) {
    if canvas_w <= max_width {
        return (canvas_w, canvas_h);
    }
    let h = (u64::from(canvas_h) * u64::from(max_width) + u64::from(canvas_w) / 2) / u64::from(canvas_w);
    (max_width, (h as u32).max(1))
}

/// For every destination index: first source index and the coverage weight of each
/// source pixel it overlaps.
fn axis_weights(src: usize, dst: usize) -> Vec<(usize, Vec<f32>)> {
    let scale = src as f64 / dst as f64;
    let mut out = Vec::with_capacity(dst);
    for d in 0..dst {
        let a = d as f64 * scale;
        let b = (((d + 1) as f64) * scale).min(src as f64);
        let s0 = (a.floor() as usize).min(src - 1);
        let s1 = (b.ceil() as usize).min(src).max(s0 + 1);
        let mut weights = Vec::with_capacity(s1 - s0);
        for s in s0..s1 {
            let overlap = (b.min((s + 1) as f64) - a.max(s as f64)).max(0.0);
            weights.push(overlap as f32);
        }
        out.push((s0, weights));
    }
    out
}

fn to_u8(v: f32) -> u8 {
    (v + 0.5).clamp(0.0, 255.0) as u8
}

/// Area-average resize of straight RGBA using alpha-weighted colour so that transparent
/// pixels do not darken the edges.
pub fn resize_rgba(src: &[u8], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<u8> {
    if sw == dw && sh == dh {
        return src.to_vec();
    }
    let xs = axis_weights(sw, dw);
    let ys = axis_weights(sh, dh);
    let mut out = vec![0u8; dw * dh * 4];
    for (dy, (ystart, yw)) in ys.iter().enumerate() {
        for (dx, (xstart, xw)) in xs.iter().enumerate() {
            let (mut r, mut g, mut b, mut a, mut total) = (0f32, 0f32, 0f32, 0f32, 0f32);
            for (j, wy) in yw.iter().enumerate() {
                let row = (ystart + j) * sw;
                for (i, wx) in xw.iter().enumerate() {
                    let o = (row + xstart + i) * 4;
                    let w = wx * wy;
                    let alpha = f32::from(src[o + 3]) / 255.0 * w;
                    r += f32::from(src[o]) * alpha;
                    g += f32::from(src[o + 1]) * alpha;
                    b += f32::from(src[o + 2]) * alpha;
                    a += alpha;
                    total += w;
                }
            }
            let o = (dy * dw + dx) * 4;
            if a > 0.0 && total > 0.0 {
                out[o] = to_u8(r / a);
                out[o + 1] = to_u8(g / a);
                out[o + 2] = to_u8(b / a);
                out[o + 3] = to_u8(a / total * 255.0);
            }
        }
    }
    out
}

pub fn has_transparency(rgba: &[u8]) -> bool {
    rgba.chunks_exact(4).any(|p| p[3] != 255)
}

/// Composites onto a solid colour and makes every pixel opaque.
pub fn flatten_onto(rgba: &mut [u8], bg: [u8; 3]) {
    for p in rgba.chunks_exact_mut(4) {
        let a = u32::from(p[3]);
        if a == 255 {
            continue;
        }
        for c in 0..3 {
            p[c] = ((u32::from(p[c]) * a + u32::from(bg[c]) * (255 - a) + 127) / 255) as u8;
        }
        p[3] = 255;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_enlarges() {
        assert_eq!(plan_output_size(640, 360, 1280), (640, 360));
        assert_eq!(plan_output_size(1280, 720, 1280), (1280, 720));
    }

    #[test]
    fn keeps_aspect_ratio() {
        assert_eq!(plan_output_size(1920, 1080, 1280), (1280, 720));
        assert_eq!(plan_output_size(2000, 1000, 640), (640, 320));
        let (w, h) = plan_output_size(1000, 333, 320);
        let want = 333.0 / 1000.0;
        let got = f64::from(h) / f64::from(w);
        assert!((want - got).abs() < 0.004, "{want} vs {got}");
        assert_eq!(plan_output_size(10_000, 1, 320).1, 1);
    }

    #[test]
    fn identity_resize_is_a_copy() {
        let src: Vec<u8> = (0..64).collect();
        assert_eq!(resize_rgba(&src, 4, 4, 4, 4), src);
    }

    #[test]
    fn downscale_averages_and_keeps_flat_colour() {
        let mut src = vec![0u8; 4 * 4 * 4];
        for p in src.chunks_exact_mut(4) {
            p.copy_from_slice(&[10, 200, 90, 255]);
        }
        let out = resize_rgba(&src, 4, 4, 2, 2);
        assert_eq!(out.len(), 16);
        for p in out.chunks_exact(4) {
            assert_eq!(p, &[10, 200, 90, 255]);
        }
    }

    #[test]
    fn transparent_pixels_do_not_darken_edges() {
        // left pixel opaque white, right pixel fully transparent black -> 1x1
        let src = vec![255, 255, 255, 255, 0, 0, 0, 0];
        let out = resize_rgba(&src, 2, 1, 1, 1);
        assert_eq!(&out[..3], &[255, 255, 255]);
        assert!((i32::from(out[3]) - 128).abs() <= 1);
    }

    #[test]
    fn flatten_makes_opaque() {
        let mut px = vec![0, 0, 0, 0, 255, 0, 0, 255];
        flatten_onto(&mut px, [255, 255, 255]);
        assert_eq!(px, vec![255, 255, 255, 255, 255, 0, 0, 255]);
        assert!(!has_transparency(&px));
    }
}
