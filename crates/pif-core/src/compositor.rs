//! Full-canvas frame composition with disposal handling (spec section 7.3).
//!
//! Semantics (matching mainstream browsers):
//! * the canvas starts fully transparent;
//! * "restore to background" clears the frame rectangle to transparent;
//! * "restore to previous" restores the canvas as it was before the frame was drawn;
//! * rectangles that exceed the logical screen are clipped.

use crate::gif_decoder::{Disposal, FrameInfo};

pub struct Compositor {
    width: usize,
    height: usize,
    canvas: Vec<u8>,
    saved: Vec<u8>,
    has_saved: bool,
    prev: Option<(Disposal, usize, usize, usize, usize)>,
    pub out_of_bounds_frames: u32,
}

impl Compositor {
    pub fn new(width: usize, height: usize) -> Self {
        Compositor {
            width,
            height,
            canvas: vec![0u8; width * height * 4],
            saved: Vec::new(),
            has_saved: false,
            prev: None,
            out_of_bounds_frames: 0,
        }
    }

    pub fn canvas(&self) -> &[u8] {
        &self.canvas
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    /// Applies the previous frame's disposal, draws `indices` and leaves the finished
    /// full-canvas image readable through [`Compositor::canvas`].
    pub fn push_frame(&mut self, info: &FrameInfo, indices: &[u8], palette: &[u8]) {
        // 1. dispose the previous frame
        if let Some((disposal, x0, y0, x1, y1)) = self.prev {
            match disposal {
                Disposal::Background => {
                    for y in y0..y1 {
                        let a = (y * self.width + x0) * 4;
                        let b = (y * self.width + x1) * 4;
                        self.canvas[a..b].fill(0);
                    }
                }
                Disposal::Previous => {
                    if self.has_saved {
                        self.canvas.copy_from_slice(&self.saved);
                    }
                }
                Disposal::Keep | Disposal::Unspecified => {}
            }
        }

        // 2. snapshot for "restore to previous"
        if info.disposal == Disposal::Previous {
            if self.saved.len() != self.canvas.len() {
                self.saved = vec![0u8; self.canvas.len()];
            }
            self.saved.copy_from_slice(&self.canvas);
            self.has_saved = true;
        } else {
            self.has_saved = false;
        }

        // 3. draw the frame rectangle, clipped to the logical screen
        let left = usize::from(info.left);
        let top = usize::from(info.top);
        let fw = usize::from(info.width);
        let fh = usize::from(info.height);
        if left + fw > self.width || top + fh > self.height {
            self.out_of_bounds_frames += 1;
        }
        let x1 = (left + fw).min(self.width);
        let y1 = (top + fh).min(self.height);
        let cols = x1.saturating_sub(left);
        let rows = y1.saturating_sub(top);
        for y in 0..rows {
            let src_row = &indices[y * fw..y * fw + fw];
            let dst_row = (top + y) * self.width;
            for (x, &idx) in src_row.iter().enumerate().take(cols) {
                if info.transparent == Some(idx) {
                    continue;
                }
                let p = usize::from(idx) * 3;
                let o = (dst_row + left + x) * 4;
                if p + 2 < palette.len() {
                    self.canvas[o] = palette[p];
                    self.canvas[o + 1] = palette[p + 1];
                    self.canvas[o + 2] = palette[p + 2];
                } else {
                    self.canvas[o] = 0;
                    self.canvas[o + 1] = 0;
                    self.canvas[o + 2] = 0;
                }
                self.canvas[o + 3] = 255;
            }
        }

        self.prev = Some((info.disposal, left.min(self.width), top.min(self.height), x1, y1));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(left: u16, top: u16, w: u16, h: u16, disposal: Disposal, transparent: Option<u8>) -> FrameInfo {
        FrameInfo {
            left,
            top,
            width: w,
            height: h,
            delay_cs: 10,
            disposal,
            transparent,
            interlaced: false,
            local_palette: None,
            min_code_size: 2,
            data_start: 0,
        }
    }

    const PAL: [u8; 12] = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];

    fn px(c: &Compositor, x: usize, y: usize) -> [u8; 4] {
        let o = (y * c.width() + x) * 4;
        [c.canvas()[o], c.canvas()[o + 1], c.canvas()[o + 2], c.canvas()[o + 3]]
    }

    #[test]
    fn partial_frame_keeps_previous_pixels() {
        let mut c = Compositor::new(4, 4);
        c.push_frame(&info(0, 0, 4, 4, Disposal::Keep, None), &[1; 16], &PAL);
        c.push_frame(&info(1, 1, 2, 2, Disposal::Keep, None), &[2; 4], &PAL);
        assert_eq!(px(&c, 0, 0), [255, 0, 0, 255]);
        assert_eq!(px(&c, 1, 1), [0, 255, 0, 255]);
        assert_eq!(px(&c, 3, 3), [255, 0, 0, 255]);
    }

    #[test]
    fn transparent_index_leaves_canvas_untouched() {
        let mut c = Compositor::new(2, 1);
        c.push_frame(&info(0, 0, 2, 1, Disposal::Keep, Some(0)), &[0, 1], &PAL);
        assert_eq!(px(&c, 0, 0), [0, 0, 0, 0]);
        assert_eq!(px(&c, 1, 0), [255, 0, 0, 255]);
    }

    #[test]
    fn background_disposal_clears_to_transparent() {
        let mut c = Compositor::new(4, 4);
        c.push_frame(&info(0, 0, 4, 4, Disposal::Keep, None), &[1; 16], &PAL);
        c.push_frame(&info(1, 1, 2, 2, Disposal::Background, None), &[2; 4], &PAL);
        c.push_frame(&info(3, 3, 1, 1, Disposal::Keep, None), &[3], &PAL);
        assert_eq!(px(&c, 1, 1), [0, 0, 0, 0]);
        assert_eq!(px(&c, 0, 0), [255, 0, 0, 255]);
        assert_eq!(px(&c, 3, 3), [0, 0, 255, 255]);
    }

    #[test]
    fn previous_disposal_restores_canvas() {
        let mut c = Compositor::new(4, 4);
        c.push_frame(&info(0, 0, 4, 4, Disposal::Keep, None), &[1; 16], &PAL);
        c.push_frame(&info(1, 1, 2, 2, Disposal::Previous, None), &[2; 4], &PAL);
        assert_eq!(px(&c, 1, 1), [0, 255, 0, 255]);
        c.push_frame(&info(0, 0, 1, 1, Disposal::Keep, None), &[3], &PAL);
        assert_eq!(px(&c, 1, 1), [255, 0, 0, 255]);
        assert_eq!(px(&c, 0, 0), [0, 0, 255, 255]);
    }

    #[test]
    fn out_of_bounds_frames_are_clipped_and_counted() {
        let mut c = Compositor::new(2, 2);
        c.push_frame(&info(1, 1, 3, 3, Disposal::Keep, None), &[1; 9], &PAL);
        assert_eq!(c.out_of_bounds_frames, 1);
        assert_eq!(px(&c, 1, 1), [255, 0, 0, 255]);
        assert_eq!(px(&c, 0, 0), [0, 0, 0, 0]);
    }
}
