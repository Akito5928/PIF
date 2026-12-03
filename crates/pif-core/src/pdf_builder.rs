//! Minimal, purpose-built PDF 1.4 writer (spec section 11).
//!
//! One Page object per frame, one image XObject (+ optional /SMask) per distinct image,
//! `/Dur` and `/Trans << /S /R >>` on every page, XMP metadata stream, classic xref table.
//! Objects are appended to the output buffer as frames arrive, so no second copy of the
//! pixel data is ever kept. No JavaScript, no attachments, no external references and
//! no video streams are ever emitted.

use crate::error::{PifError, Result};
use crate::image_encoder::{EncodedImage, ImageFormat};
use crate::metadata::{fmt_num, pdf_date, PifMetadata};
use std::collections::HashMap;

const CATALOG_ID: u32 = 1;
const PAGES_ID: u32 = 2;
/// 1 px = 0.75 pt (96 dpi basis, spec 10.2).
pub const PT_PER_PX: f64 = 0.75;

/// PDF seconds string for a millisecond duration: 100 -> "0.1", 2500 -> "2.5".
pub fn ms_to_seconds(ms: u32) -> String {
    let s = ms / 1000;
    let f = ms % 1000;
    if f == 0 {
        s.to_string()
    } else {
        let frac = format!("{f:03}");
        format!("{s}.{}", frac.trim_end_matches('0'))
    }
}

/// PDF text string: literal for printable ASCII, UTF-16BE hex otherwise.
pub fn pdf_text_string(s: &str) -> String {
    if s.chars().all(|c| (' '..='~').contains(&c)) {
        let mut out = String::from("(");
        for c in s.chars() {
            if matches!(c, '(' | ')' | '\\') {
                out.push('\\');
            }
            out.push(c);
        }
        out.push(')');
        out
    } else {
        let mut out = String::from("<FEFF");
        for u in s.encode_utf16() {
            out.push_str(&format!("{u:04X}"));
        }
        out.push('>');
        out
    }
}

/// Keeps only the file name (never a local path) and removes control characters.
pub fn sanitize_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base.chars().filter(|c| !c.is_control()).collect();
    cleaned.chars().take(200).collect::<String>().trim().to_string()
}

pub fn title_from_file_name(name: Option<&str>) -> String {
    let clean = name.map(sanitize_file_name).unwrap_or_default();
    let stem = match clean.rfind('.') {
        Some(i) if clean[i..].eq_ignore_ascii_case(".gif") => clean[..i].to_string(),
        _ => clean,
    };
    if stem.trim().is_empty() {
        "PIF animation".to_string()
    } else {
        format!("{} (PIF)", stem.trim())
    }
}

fn hash_pair(data: &[u8], extra: &[u8]) -> (u64, u64) {
    let mut a: u64 = 0xcbf2_9ce4_8422_2325;
    let mut b: u64 = 0x9e37_79b9_7f4a_7c15;
    for &x in data.iter().chain(extra.iter()) {
        a ^= u64::from(x);
        a = a.wrapping_mul(0x0000_0100_0000_01b3);
        b = b.rotate_left(5) ^ u64::from(x);
        b = b.wrapping_mul(0xff51_afd7_ed55_8ccd);
    }
    (a, b)
}

type DedupKey = (u64, u64, usize, usize, u8);

pub struct PdfBuilder {
    out: Vec<u8>,
    offsets: Vec<usize>,
    page_ids: Vec<u32>,
    next_id: u32,
    width_pt: f64,
    height_pt: f64,
    cache: HashMap<DedupKey, (u32, u32)>,
}

impl PdfBuilder {
    pub fn new(width_px: u32, height_px: u32) -> Self {
        let mut out = Vec::with_capacity(1 << 16);
        out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
        PdfBuilder {
            out,
            offsets: vec![0, 0, 0],
            page_ids: Vec::new(),
            next_id: 3,
            width_pt: f64::from(width_px) * PT_PER_PX,
            height_pt: f64::from(height_px) * PT_PER_PX,
            cache: HashMap::new(),
        }
    }

    pub fn page_count(&self) -> u32 {
        self.page_ids.len() as u32
    }

    pub fn page_size_pt(&self) -> (f64, f64) {
        (self.width_pt, self.height_pt)
    }

    fn alloc(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.offsets.push(0);
        id
    }

    fn begin_obj(&mut self, id: u32) {
        self.offsets[id as usize] = self.out.len();
        self.out.extend_from_slice(format!("{id} 0 obj\n").as_bytes());
    }

    fn end_obj(&mut self) {
        self.out.extend_from_slice(b"endobj\n");
    }

    fn write_dict_obj(&mut self, id: u32, dict: &str) {
        self.begin_obj(id);
        self.out.extend_from_slice(dict.as_bytes());
        self.out.push(b'\n');
        self.end_obj();
    }

    fn write_stream_obj(&mut self, id: u32, dict_entries: &str, data: &[u8]) {
        self.begin_obj(id);
        self.out
            .extend_from_slice(format!("<< {dict_entries} /Length {} >>\nstream\n", data.len()).as_bytes());
        self.out.extend_from_slice(data);
        self.out.extend_from_slice(b"\nendstream\n");
        self.end_obj();
    }

    /// Adds one frame as one page.
    pub fn add_frame(&mut self, img: &EncodedImage, duration_ms: u32) -> Result<()> {
        if duration_ms == 0 {
            return Err(PifError::PdfGeneration("a frame duration of zero is not allowed".into()));
        }
        let fmt_tag = match img.format {
            ImageFormat::Png => 0u8,
            ImageFormat::Jpeg => 1u8,
        };
        let sm_bytes: &[u8] = img.smask.as_deref().unwrap_or(&[]);
        let (h1, h2) = hash_pair(&img.data, sm_bytes);
        let key: DedupKey = (h1, h2, img.data.len(), sm_bytes.len(), fmt_tag);

        let (image_id, content_id) = if let Some(&ids) = self.cache.get(&key) {
            ids
        } else {
            let smask_id = match &img.smask {
                Some(sm) => {
                    let id = self.alloc();
                    let dict = format!(
                        "/Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns {} >>",
                        img.width, img.height, img.width
                    );
                    self.write_stream_obj(id, &dict, sm);
                    Some(id)
                }
                None => None,
            };
            let image_id = self.alloc();
            let mut dict = format!(
                "/Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8",
                img.width, img.height
            );
            match img.format {
                ImageFormat::Jpeg => dict.push_str(" /Filter /DCTDecode"),
                ImageFormat::Png => dict.push_str(&format!(
                    " /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns {} >>",
                    img.width
                )),
            }
            if let Some(sid) = smask_id {
                dict.push_str(&format!(" /SMask {sid} 0 R"));
            }
            self.write_stream_obj(image_id, &dict, &img.data);

            let content_id = self.alloc();
            let content = format!(
                "q\n{} 0 0 {} 0 0 cm\n/Im0 Do\nQ\n",
                fmt_num(self.width_pt),
                fmt_num(self.height_pt)
            );
            self.write_stream_obj(content_id, "", content.as_bytes());
            self.cache.insert(key, (image_id, content_id));
            (image_id, content_id)
        };

        let page_id = self.alloc();
        let w = fmt_num(self.width_pt);
        let h = fmt_num(self.height_pt);
        let dict = format!(
            "<< /Type /Page /Parent {PAGES_ID} 0 R /MediaBox [0 0 {w} {h}] /CropBox [0 0 {w} {h}] /Resources << /XObject << /Im0 {image_id} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents {content_id} 0 R /Dur {} /Trans << /Type /Trans /S /R >> /Group << /S /Transparency /CS /DeviceRGB >> >>",
            ms_to_seconds(duration_ms)
        );
        self.write_dict_obj(page_id, &dict);
        self.page_ids.push(page_id);
        Ok(())
    }

    /// Writes Pages, XMP, Info, Catalog and the cross-reference table.
    pub fn finish(mut self, meta: &PifMetadata, title: &str, created_unix_ms: i64) -> Result<Vec<u8>> {
        if self.page_ids.is_empty() {
            return Err(PifError::PdfGeneration("a PDF needs at least one page".into()));
        }
        let kids: Vec<String> = self.page_ids.iter().map(|id| format!("{id} 0 R")).collect();
        let pages = format!(
            "<< /Type /Pages /Kids [{}] /Count {} >>",
            kids.join(" "),
            self.page_ids.len()
        );
        self.write_dict_obj(PAGES_ID, &pages);

        let xmp = meta.to_xmp();
        let xmp_id = self.alloc();
        self.write_stream_obj(xmp_id, "/Type /Metadata /Subtype /XML", xmp.as_bytes());

        let info_id = self.alloc();
        let info = format!(
            "<< /Title {} /Creator (PIF Web) /Producer (PIF Core) /CreationDate ({}) >>",
            pdf_text_string(title),
            pdf_date(created_unix_ms)
        );
        self.write_dict_obj(info_id, &info);

        self.write_dict_obj(
            CATALOG_ID,
            &format!("<< /Type /Catalog /Pages {PAGES_ID} 0 R /Metadata {xmp_id} 0 R >>"),
        );

        let xref_pos = self.out.len();
        let size = self.next_id;
        let mut xref = format!("xref\n0 {size}\n0000000000 65535 f \n");
        for id in 1..size {
            let off = self.offsets[id as usize];
            if off == 0 {
                return Err(PifError::PdfGeneration(format!("object {id} was never written")));
            }
            xref.push_str(&format!("{off:010} 00000 n \n"));
        }
        xref.push_str(&format!(
            "trailer\n<< /Size {size} /Root {CATALOG_ID} 0 R /Info {info_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n"
        ));
        self.out.extend_from_slice(xref.as_bytes());
        Ok(self.out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seconds_formatting_keeps_fractions() {
        assert_eq!(ms_to_seconds(100), "0.1");
        assert_eq!(ms_to_seconds(50), "0.05");
        assert_eq!(ms_to_seconds(10), "0.01");
        assert_eq!(ms_to_seconds(1), "0.001");
        assert_eq!(ms_to_seconds(2500), "2.5");
        assert_eq!(ms_to_seconds(3000), "3");
        assert_eq!(ms_to_seconds(1234), "1.234");
    }

    #[test]
    fn text_strings() {
        assert_eq!(pdf_text_string("abc (1)"), "(abc \\(1\\))");
        assert_eq!(pdf_text_string("あ"), "<FEFF3042>");
    }

    #[test]
    fn file_names_never_leak_paths() {
        assert_eq!(sanitize_file_name("C:\\Users\\me\\cat.gif"), "cat.gif");
        assert_eq!(sanitize_file_name("/home/me/cat.gif"), "cat.gif");
        assert_eq!(title_from_file_name(Some("C:\\x\\Cat.GIF")), "Cat (PIF)");
        assert_eq!(title_from_file_name(None), "PIF animation");
        assert_eq!(title_from_file_name(Some("   ")), "PIF animation");
    }

    #[test]
    fn zero_duration_is_rejected() {
        let img = EncodedImage {
            format: ImageFormat::Png,
            width: 1,
            height: 1,
            data: vec![0],
            smask: None,
        };
        let mut b = PdfBuilder::new(1, 1);
        assert!(b.add_frame(&img, 0).is_err());
    }

    #[test]
    fn empty_document_is_rejected() {
        let b = PdfBuilder::new(1, 1);
        let meta = PifMetadata {
            frame_count: 0,
            canvas_width: 1,
            canvas_height: 1,
            page_width_pt: 0.75,
            page_height_pt: 0.75,
            loop_info: crate::timing::LoopInfo::infinite(),
            durations_ms: vec![],
            image_formats: vec![],
            original_file_name: None,
            creation_timestamp: None,
        };
        assert!(b.finish(&meta, "t", 0).is_err());
    }
}
