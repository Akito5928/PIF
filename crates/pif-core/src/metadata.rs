//! PIF XMP metadata: serialisation, strict parsing and validation (spec section 12).

use crate::error::{PifError, Result};
use crate::image_encoder::ImageFormat;
use crate::timing::{LoopInfo, LoopMode};

pub const NAMESPACE: &str = "https://akitopdf.dev/ns/pif/1.0/";
pub const FORMAT_ID: &str = "AkitoPDF/PIF";
pub const SCHEMA_VERSION: &str = "1.0";
pub const MAX_XMP_BYTES: usize = 256 * 1024;
pub const MAX_DURATION_MS: u32 = 3_600_000;
pub const MAX_CANVAS_DIMENSION: u32 = 16_384;

#[derive(Debug, Clone, PartialEq)]
pub struct PifMetadata {
    pub frame_count: u32,
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub page_width_pt: f64,
    pub page_height_pt: f64,
    pub loop_info: LoopInfo,
    pub durations_ms: Vec<u32>,
    pub image_formats: Vec<ImageFormat>,
    pub original_file_name: Option<String>,
    pub creation_timestamp: Option<String>,
}

pub fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

pub fn fmt_num(v: f64) -> String {
    let s = format!("{v:.3}");
    let t = s.trim_end_matches('0').trim_end_matches('.');
    if t.is_empty() || t == "-" {
        "0".to_string()
    } else {
        t.to_string()
    }
}

/// (year, month, day, hour, minute, second) in UTC.
pub fn unix_ms_to_utc(ms: i64) -> (i64, u32, u32, u32, u32, u32) {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Howard Hinnant's civil-from-days algorithm
    let z = days + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = if m <= 2 { y + 1 } else { y };
    (
        year,
        m,
        d,
        (rem / 3600) as u32,
        ((rem % 3600) / 60) as u32,
        (rem % 60) as u32,
    )
}

pub fn iso8601(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = unix_ms_to_utc(ms);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
}

pub fn pdf_date(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = unix_ms_to_utc(ms);
    format!("D:{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}Z")
}

impl PifMetadata {
    pub fn to_xmp(&self) -> String {
        let mut x = String::new();
        x.push_str("<?xpacket begin=\"\u{FEFF}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n");
        x.push_str("<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n");
        x.push_str(" <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n");
        x.push_str(&format!(
            "  <rdf:Description rdf:about=\"\" xmlns:pif=\"{NAMESPACE}\" xmlns:xmp=\"http://ns.adobe.com/xap/1.0/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n"
        ));
        x.push_str("   <dc:format>application/pdf</dc:format>\n");
        x.push_str("   <xmp:CreatorTool>PIF Web</xmp:CreatorTool>\n");
        x.push_str(&format!("   <pif:format>{FORMAT_ID}</pif:format>\n"));
        x.push_str(&format!("   <pif:version>{SCHEMA_VERSION}</pif:version>\n"));
        x.push_str("   <pif:generator>PIF Web</pif:generator>\n");
        x.push_str("   <pif:sourceFormat>image/gif</pif:sourceFormat>\n");
        x.push_str(&format!("   <pif:frameCount>{}</pif:frameCount>\n", self.frame_count));
        x.push_str(&format!("   <pif:canvasWidth>{}</pif:canvasWidth>\n", self.canvas_width));
        x.push_str(&format!("   <pif:canvasHeight>{}</pif:canvasHeight>\n", self.canvas_height));
        x.push_str(&format!("   <pif:pageWidthPt>{}</pif:pageWidthPt>\n", fmt_num(self.page_width_pt)));
        x.push_str(&format!("   <pif:pageHeightPt>{}</pif:pageHeightPt>\n", fmt_num(self.page_height_pt)));
        match self.loop_info.mode {
            LoopMode::Infinite => x.push_str("   <pif:loopMode>infinite</pif:loopMode>\n"),
            LoopMode::Finite => {
                x.push_str("   <pif:loopMode>finite</pif:loopMode>\n");
                x.push_str(&format!(
                    "   <pif:loopTotalPlays>{}</pif:loopTotalPlays>\n",
                    self.loop_info.total_plays.unwrap_or(1)
                ));
            }
        }
        if let Some(name) = &self.original_file_name {
            x.push_str(&format!(
                "   <pif:originalFileName>{}</pif:originalFileName>\n",
                xml_escape(name)
            ));
        }
        if let Some(ts) = &self.creation_timestamp {
            x.push_str(&format!(
                "   <pif:creationTimestamp>{}</pif:creationTimestamp>\n",
                xml_escape(ts)
            ));
        }
        x.push_str("   <pif:durationsMs>\n    <rdf:Seq>\n");
        for d in &self.durations_ms {
            x.push_str(&format!("     <rdf:li>{d}</rdf:li>\n"));
        }
        x.push_str("    </rdf:Seq>\n   </pif:durationsMs>\n");
        x.push_str("   <pif:imageFormats>\n    <rdf:Seq>\n");
        for f in &self.image_formats {
            x.push_str(&format!("     <rdf:li>{}</rdf:li>\n", f.as_str()));
        }
        x.push_str("    </rdf:Seq>\n   </pif:imageFormats>\n");
        x.push_str("  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end=\"w\"?>");
        x
    }

    /// Spec 12.6 validation against the actual PDF page count.
    pub fn validate(&self, page_count: u32) -> Result<()> {
        let bad = |m: &str| Err(PifError::MetadataInvalid(m.to_string()));
        if self.frame_count == 0 || self.frame_count != page_count {
            return bad("frameCount does not match the PDF page count");
        }
        if self.durations_ms.len() != self.frame_count as usize {
            return bad("durationsMs length does not match frameCount");
        }
        if self.durations_ms.iter().any(|&d| d == 0 || d > MAX_DURATION_MS) {
            return bad("a frame duration is out of range");
        }
        if !(1..=MAX_CANVAS_DIMENSION).contains(&self.canvas_width)
            || !(1..=MAX_CANVAS_DIMENSION).contains(&self.canvas_height)
        {
            return bad("canvas size is out of range");
        }
        if !self.image_formats.is_empty() && self.image_formats.len() != self.frame_count as usize {
            return bad("imageFormats length does not match frameCount");
        }
        if self.loop_info.mode == LoopMode::Finite && self.loop_info.total_plays.unwrap_or(0) == 0 {
            return bad("finite loop needs totalPlays >= 1");
        }
        if !(self.page_width_pt > 0.0 && self.page_height_pt > 0.0) {
            return bad("page size must be positive");
        }
        Ok(())
    }
}

fn tag_text<'a>(xmp: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xmp.find(&open)? + open.len();
    let end = xmp[start..].find(&close)? + start;
    Some(xmp[start..end].trim())
}

fn seq_items(xmp: &str, tag: &str) -> Option<Vec<String>> {
    let block = tag_text(xmp, tag)?;
    let mut items = Vec::new();
    let mut rest = block;
    while let Some(s) = rest.find("<rdf:li>") {
        let after = &rest[s + "<rdf:li>".len()..];
        let e = after.find("</rdf:li>")?;
        items.push(after[..e].trim().to_string());
        rest = &after[e + "</rdf:li>".len()..];
        if items.len() > 100_000 {
            return None;
        }
    }
    Some(items)
}

/// Parses XMP produced by [`PifMetadata::to_xmp`]. Only a *safe subset* is understood;
/// DOCTYPE / ENTITY declarations are refused and nothing external is ever resolved.
pub fn parse_xmp(xmp: &str) -> Result<PifMetadata> {
    let bad = |m: &str| PifError::MetadataInvalid(m.to_string());
    if xmp.len() > MAX_XMP_BYTES {
        return Err(bad("the XMP packet is too large"));
    }
    if xmp.contains("<!DOCTYPE") || xmp.contains("<!ENTITY") {
        return Err(bad("DTD declarations are not allowed"));
    }
    if tag_text(xmp, "pif:format") != Some(FORMAT_ID) {
        return Err(bad("pif:format is missing or unknown"));
    }
    if tag_text(xmp, "pif:version") != Some(SCHEMA_VERSION) {
        return Err(bad("unsupported pif:version"));
    }
    let num = |tag: &str| -> Result<u32> {
        tag_text(xmp, tag)
            .and_then(|t| t.parse::<u32>().ok())
            .ok_or_else(|| bad(&format!("{tag} is missing or invalid")))
    };
    let float = |tag: &str| -> Result<f64> {
        tag_text(xmp, tag)
            .and_then(|t| t.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .ok_or_else(|| bad(&format!("{tag} is missing or invalid")))
    };
    let durations = seq_items(xmp, "pif:durationsMs").ok_or_else(|| bad("durationsMs is missing"))?;
    let durations_ms: Vec<u32> = durations
        .iter()
        .map(|s| s.parse::<u32>().map_err(|_| bad("a duration is not an integer")))
        .collect::<Result<_>>()?;
    let formats = match seq_items(xmp, "pif:imageFormats") {
        Some(items) => items
            .iter()
            .map(|s| match s.as_str() {
                "png" => Ok(ImageFormat::Png),
                "jpeg" => Ok(ImageFormat::Jpeg),
                _ => Err(bad("unknown image format")),
            })
            .collect::<Result<Vec<_>>>()?,
        None => Vec::new(),
    };
    let loop_info = match tag_text(xmp, "pif:loopMode") {
        Some("infinite") => LoopInfo::infinite(),
        Some("finite") => {
            let n = num("pif:loopTotalPlays")?;
            if n == 0 {
                return Err(bad("loopTotalPlays must be >= 1"));
            }
            LoopInfo::finite(n)
        }
        _ => return Err(bad("loopMode is missing or invalid")),
    };
    Ok(PifMetadata {
        frame_count: num("pif:frameCount")?,
        canvas_width: num("pif:canvasWidth")?,
        canvas_height: num("pif:canvasHeight")?,
        page_width_pt: float("pif:pageWidthPt")?,
        page_height_pt: float("pif:pageHeightPt")?,
        loop_info,
        durations_ms,
        image_formats: formats,
        original_file_name: tag_text(xmp, "pif:originalFileName").map(xml_unescape),
        creation_timestamp: tag_text(xmp, "pif:creationTimestamp").map(xml_unescape),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> PifMetadata {
        PifMetadata {
            frame_count: 3,
            canvas_width: 640,
            canvas_height: 360,
            page_width_pt: 480.0,
            page_height_pt: 270.0,
            loop_info: LoopInfo::finite(3),
            durations_ms: vec![100, 80, 120],
            image_formats: vec![ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::Png],
            original_file_name: Some("a & b <c>.gif".to_string()),
            creation_timestamp: Some(iso8601(1_764_547_200_000)),
        }
    }

    #[test]
    fn xmp_round_trip() {
        let m = sample();
        let xmp = m.to_xmp();
        assert!(xmp.contains(NAMESPACE));
        assert!(xmp.contains("<pif:frameCount>3</pif:frameCount>"));
        assert_eq!(parse_xmp(&xmp).unwrap(), m);
    }

    #[test]
    fn infinite_loop_round_trip() {
        let mut m = sample();
        m.loop_info = LoopInfo::infinite();
        assert_eq!(parse_xmp(&m.to_xmp()).unwrap().loop_info, LoopInfo::infinite());
    }

    #[test]
    fn validation_catches_mismatches() {
        let m = sample();
        assert!(m.validate(3).is_ok());
        assert_eq!(m.validate(4).unwrap_err().code(), "metadata_invalid");
        let mut short = sample();
        short.durations_ms.pop();
        assert!(short.validate(3).is_err());
        let mut zero = sample();
        zero.durations_ms[0] = 0;
        assert!(zero.validate(3).is_err());
        let mut huge = sample();
        huge.durations_ms[1] = MAX_DURATION_MS + 1;
        assert!(huge.validate(3).is_err());
        let mut canvas = sample();
        canvas.canvas_width = 0;
        assert!(canvas.validate(3).is_err());
    }

    #[test]
    fn parser_rejects_hostile_or_broken_input() {
        assert!(parse_xmp("").is_err());
        assert!(parse_xmp("<pif:format>Other</pif:format>").is_err());
        let xmp = sample().to_xmp();
        let with_dtd = format!("<!DOCTYPE foo [<!ENTITY x SYSTEM \"file:///etc/passwd\">]>{xmp}");
        assert!(parse_xmp(&with_dtd).is_err());
        let huge = "a".repeat(MAX_XMP_BYTES + 1);
        assert!(parse_xmp(&huge).is_err());
        let broken = xmp.replace("<pif:frameCount>3</pif:frameCount>", "<pif:frameCount>x</pif:frameCount>");
        assert!(parse_xmp(&broken).is_err());
    }

    #[test]
    fn time_formatting() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso8601(1_764_547_200_000), "2025-12-01T00:00:00Z");
        assert_eq!(pdf_date(1_000_000_000_000), "D:20010909014640Z");
        assert_eq!(unix_ms_to_utc(951_782_400_000).0, 2000);
    }

    #[test]
    fn number_formatting() {
        assert_eq!(fmt_num(12.0), "12");
        assert_eq!(fmt_num(12.75), "12.75");
        assert_eq!(fmt_num(0.1), "0.1");
    }
}
