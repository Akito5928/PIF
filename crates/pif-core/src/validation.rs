//! Re-opens a generated PDF with an independent, minimal parser and verifies the PIF
//! structure (spec 20.3). The parser only understands what PIF itself writes (classic
//! xref table, direct `/Length`), which is deliberate: it is a verifier, not a reader.

use crate::error::{PifError, Result};
use crate::image_encoder::ImageFormat;
use crate::metadata::{parse_xmp, PifMetadata};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub enum Obj {
    Null,
    Bool(bool),
    Int(i64),
    Real(f64),
    Name(String),
    Str(Vec<u8>),
    Array(Vec<Obj>),
    Dict(Dict),
    Ref(u32),
}

pub type Dict = BTreeMap<String, Obj>;

#[derive(Debug, Clone)]
pub struct PdfObject {
    pub obj: Obj,
    /// Byte range of the stream payload inside the file.
    pub stream: Option<(usize, usize)>,
}

#[derive(Debug, Clone)]
pub struct PdfReport {
    pub page_count: u32,
    pub object_count: usize,
    pub transparent_pages: u32,
    pub image_formats: Vec<ImageFormat>,
    pub durations_ms: Vec<u32>,
    pub media_box: [f64; 4],
}

fn fail<T>(msg: impl Into<String>) -> Result<T> {
    Err(PifError::PdfValidation(msg.into()))
}

fn is_ws(b: u8) -> bool {
    matches!(b, 0 | 9 | 10 | 12 | 13 | 32)
}

fn is_delim(b: u8) -> bool {
    matches!(b, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%')
}

struct Lexer<'a> {
    d: &'a [u8],
    pos: usize,
}

impl<'a> Lexer<'a> {
    fn skip_ws(&mut self) {
        while self.pos < self.d.len() {
            let b = self.d[self.pos];
            if is_ws(b) {
                self.pos += 1;
            } else if b == b'%' {
                while self.pos < self.d.len() && self.d[self.pos] != b'\n' && self.d[self.pos] != b'\r' {
                    self.pos += 1;
                }
            } else {
                break;
            }
        }
    }

    fn token(&mut self) -> &'a [u8] {
        let start = self.pos;
        while self.pos < self.d.len() && !is_ws(self.d[self.pos]) && !is_delim(self.d[self.pos]) {
            self.pos += 1;
        }
        &self.d[start..self.pos]
    }

    fn starts_with(&self, s: &[u8]) -> bool {
        self.d[self.pos..].starts_with(s)
    }

    fn parse_obj(&mut self, depth: u32) -> Result<Obj> {
        if depth > 32 {
            return fail("object nesting is too deep");
        }
        self.skip_ws();
        if self.pos >= self.d.len() {
            return fail("unexpected end of data");
        }
        let b = self.d[self.pos];
        if self.starts_with(b"<<") {
            self.pos += 2;
            let mut dict = Dict::new();
            loop {
                self.skip_ws();
                if self.starts_with(b">>") {
                    self.pos += 2;
                    break;
                }
                let key = match self.parse_obj(depth + 1)? {
                    Obj::Name(n) => n,
                    _ => return fail("dictionary key is not a name"),
                };
                let val = self.parse_obj(depth + 1)?;
                dict.insert(key, val);
            }
            return Ok(Obj::Dict(dict));
        }
        match b {
            b'[' => {
                self.pos += 1;
                let mut arr = Vec::new();
                loop {
                    self.skip_ws();
                    if self.pos >= self.d.len() {
                        return fail("unterminated array");
                    }
                    if self.d[self.pos] == b']' {
                        self.pos += 1;
                        break;
                    }
                    arr.push(self.parse_obj(depth + 1)?);
                }
                Ok(Obj::Array(arr))
            }
            b'/' => {
                self.pos += 1;
                let t = self.token();
                Ok(Obj::Name(String::from_utf8_lossy(t).into_owned()))
            }
            b'(' => {
                self.pos += 1;
                let mut nest = 1;
                let mut out = Vec::new();
                while self.pos < self.d.len() {
                    let c = self.d[self.pos];
                    self.pos += 1;
                    match c {
                        b'\\' => {
                            if self.pos < self.d.len() {
                                out.push(self.d[self.pos]);
                                self.pos += 1;
                            }
                        }
                        b'(' => {
                            nest += 1;
                            out.push(c);
                        }
                        b')' => {
                            nest -= 1;
                            if nest == 0 {
                                return Ok(Obj::Str(out));
                            }
                            out.push(c);
                        }
                        _ => out.push(c),
                    }
                }
                fail("unterminated string")
            }
            b'<' => {
                self.pos += 1;
                let mut out = Vec::new();
                while self.pos < self.d.len() && self.d[self.pos] != b'>' {
                    out.push(self.d[self.pos]);
                    self.pos += 1;
                }
                self.pos += 1;
                Ok(Obj::Str(out))
            }
            _ => {
                let t = self.token();
                if t.is_empty() {
                    return fail("unexpected character in PDF data");
                }
                match t {
                    b"true" => return Ok(Obj::Bool(true)),
                    b"false" => return Ok(Obj::Bool(false)),
                    b"null" => return Ok(Obj::Null),
                    _ => {}
                }
                let s = std::str::from_utf8(t).map_err(|_| PifError::PdfValidation("bad token".into()))?;
                if let Ok(i) = s.parse::<i64>() {
                    // possible indirect reference: "n g R"
                    let save = self.pos;
                    self.skip_ws();
                    let g = self.token();
                    if !g.is_empty() && g.iter().all(u8::is_ascii_digit) {
                        self.skip_ws();
                        if self.pos < self.d.len()
                            && self.d[self.pos] == b'R'
                            && (self.pos + 1 >= self.d.len()
                                || is_ws(self.d[self.pos + 1])
                                || is_delim(self.d[self.pos + 1]))
                        {
                            self.pos += 1;
                            return Ok(Obj::Ref(i as u32));
                        }
                    }
                    self.pos = save;
                    return Ok(Obj::Int(i));
                }
                match s.parse::<f64>() {
                    Ok(f) if f.is_finite() => Ok(Obj::Real(f)),
                    _ => fail(format!("unparseable token {s:?}")),
                }
            }
        }
    }
}

fn num(o: &Obj) -> Option<f64> {
    match o {
        Obj::Int(i) => Some(*i as f64),
        Obj::Real(r) => Some(*r),
        _ => None,
    }
}

fn dict_of(o: &Obj) -> Option<&Dict> {
    match o {
        Obj::Dict(d) => Some(d),
        _ => None,
    }
}

fn name_of(o: Option<&Obj>) -> Option<&str> {
    match o {
        Some(Obj::Name(n)) => Some(n.as_str()),
        _ => None,
    }
}

fn find_last(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).rev().find(|&i| &hay[i..i + needle.len()] == needle)
}

fn parse_indirect(bytes: &[u8], offset: usize, expect_id: u32) -> Result<PdfObject> {
    if offset >= bytes.len() {
        return fail(format!("object {expect_id}: offset is outside the file"));
    }
    let mut lx = Lexer { d: bytes, pos: offset };
    lx.skip_ws();
    let id: u32 = std::str::from_utf8(lx.token()).ok().and_then(|s| s.parse().ok()).unwrap_or(u32::MAX);
    lx.skip_ws();
    let _gen = lx.token();
    lx.skip_ws();
    if lx.token() != b"obj" || id != expect_id {
        return fail(format!("object {expect_id}: header does not match the cross-reference table"));
    }
    let obj = lx.parse_obj(0)?;
    lx.skip_ws();
    let mut stream = None;
    if lx.starts_with(b"stream") {
        let dict = match &obj {
            Obj::Dict(d) => d,
            _ => return fail("a stream must have a dictionary"),
        };
        lx.pos += 6;
        if lx.pos < bytes.len() && bytes[lx.pos] == b'\r' {
            lx.pos += 1;
        }
        if lx.pos < bytes.len() && bytes[lx.pos] == b'\n' {
            lx.pos += 1;
        }
        let len = match dict.get("Length") {
            Some(Obj::Int(n)) if *n >= 0 => *n as usize,
            _ => return fail(format!("object {expect_id}: /Length must be a direct integer")),
        };
        let start = lx.pos;
        if start + len > bytes.len() {
            return fail(format!("object {expect_id}: stream is truncated"));
        }
        let tail = &bytes[start + len..bytes.len().min(start + len + 16)];
        let trimmed: Vec<u8> = tail.iter().copied().skip_while(|b| is_ws(*b)).collect();
        if !trimmed.starts_with(b"endstream") {
            return fail(format!("object {expect_id}: missing endstream"));
        }
        stream = Some((start, start + len));
    }
    Ok(PdfObject { obj, stream })
}

fn get_obj<'a>(objects: &'a BTreeMap<u32, PdfObject>, id: u32) -> Result<&'a PdfObject> {
    objects
        .get(&id)
        .ok_or_else(|| PifError::PdfValidation(format!("object {id} is missing")))
}

fn scan_forbidden(o: &Obj) -> Option<String> {
    match o {
        Obj::Dict(d) => {
            for (k, v) in d {
                if matches!(
                    k.as_str(),
                    "Movie" | "RichMedia" | "JS" | "JavaScript" | "Launch" | "EmbeddedFiles" | "EmbeddedFile" | "AA" | "OpenAction" | "Sound"
                ) {
                    return Some(format!("forbidden key /{k}"));
                }
                if k == "Subtype" {
                    if let Obj::Name(n) = v {
                        if matches!(n.as_str(), "Movie" | "Video" | "Sound" | "RichMedia" | "3D" | "Screen") {
                            return Some(format!("forbidden subtype /{n}"));
                        }
                    }
                }
                if let Some(m) = scan_forbidden(v) {
                    return Some(m);
                }
            }
            None
        }
        Obj::Array(a) => a.iter().find_map(scan_forbidden),
        _ => None,
    }
}

/// Verifies `bytes` as a PIF PDF against the metadata the converter intended to write.
pub fn validate_pdf(bytes: &[u8], expected: &PifMetadata) -> Result<PdfReport> {
    if !bytes.starts_with(b"%PDF-1.") {
        return fail("missing %PDF header");
    }
    let end = bytes.len() - bytes.iter().rev().take_while(|b| is_ws(**b)).count();
    if !bytes[..end].ends_with(b"%%EOF") {
        return fail("missing %%EOF marker");
    }
    let sx = find_last(bytes, b"startxref").ok_or_else(|| PifError::PdfValidation("missing startxref".into()))?;
    let mut lx = Lexer { d: bytes, pos: sx + 9 };
    lx.skip_ws();
    let xref_off: usize = std::str::from_utf8(lx.token())
        .ok()
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| PifError::PdfValidation("bad startxref value".into()))?;
    if xref_off >= bytes.len() || !bytes[xref_off..].starts_with(b"xref") {
        return fail("startxref does not point at an xref table");
    }
    let mut lx = Lexer { d: bytes, pos: xref_off + 4 };
    lx.skip_ws();
    let first: u32 = std::str::from_utf8(lx.token()).ok().and_then(|s| s.parse().ok()).unwrap_or(u32::MAX);
    lx.skip_ws();
    let count: usize = std::str::from_utf8(lx.token()).ok().and_then(|s| s.parse().ok()).unwrap_or(usize::MAX);
    if first != 0 || count == 0 || count > 1_000_000 {
        return fail("unsupported xref subsection");
    }
    lx.skip_ws();
    let mut offsets: Vec<Option<usize>> = Vec::with_capacity(count);
    for _ in 0..count {
        let off = std::str::from_utf8(lx.token()).ok().and_then(|s| s.parse::<usize>().ok());
        lx.skip_ws();
        let _gen = lx.token();
        lx.skip_ws();
        let kind = lx.token();
        lx.skip_ws();
        match (off, kind) {
            (Some(o), b"n") => offsets.push(Some(o)),
            (_, b"f") => offsets.push(None),
            _ => return fail("malformed xref entry"),
        }
    }
    lx.skip_ws();
    if lx.token() != b"trailer" {
        return fail("missing trailer");
    }
    let trailer = match lx.parse_obj(0)? {
        Obj::Dict(d) => d,
        _ => return fail("trailer is not a dictionary"),
    };
    if trailer.get("Size") != Some(&Obj::Int(count as i64)) {
        return fail("trailer /Size does not match the xref table");
    }
    let root_id = match trailer.get("Root") {
        Some(Obj::Ref(r)) => *r,
        _ => return fail("trailer has no /Root"),
    };

    // load every in-use object
    let mut objects: BTreeMap<u32, PdfObject> = BTreeMap::new();
    for (id, off) in offsets.iter().enumerate().skip(1) {
        if let Some(o) = off {
            let po = parse_indirect(bytes, *o, id as u32)?;
            if let Some(m) = scan_forbidden(&po.obj) {
                return fail(format!("object {id}: {m}"));
            }
            objects.insert(id as u32, po);
        }
    }
    let get = |id: u32| get_obj(&objects, id);
    let resolve_dict = |o: &Obj| -> Result<Dict> {
        match o {
            Obj::Dict(d) => Ok(d.clone()),
            Obj::Ref(r) => match &get(*r)?.obj {
                Obj::Dict(d) => Ok(d.clone()),
                _ => fail("expected a dictionary"),
            },
            _ => fail("expected a dictionary"),
        }
    };

    let catalog = match &get(root_id)?.obj {
        Obj::Dict(d) => d.clone(),
        _ => return fail("catalog is not a dictionary"),
    };
    if name_of(catalog.get("Type")) != Some("Catalog") {
        return fail("catalog has the wrong /Type");
    }
    let pages_id = match catalog.get("Pages") {
        Some(Obj::Ref(r)) => *r,
        _ => return fail("catalog has no /Pages"),
    };
    let pages = resolve_dict(&Obj::Ref(pages_id))?;
    if name_of(pages.get("Type")) != Some("Pages") {
        return fail("page tree root has the wrong /Type");
    }
    let kids = match pages.get("Kids") {
        Some(Obj::Array(k)) => k.clone(),
        _ => return fail("pages has no /Kids"),
    };
    let count_field = pages.get("Count").and_then(num).unwrap_or(-1.0);
    if kids.len() as u32 != expected.frame_count || count_field as i64 != i64::from(expected.frame_count) {
        return fail(format!(
            "page count {} does not match frameCount {}",
            kids.len(),
            expected.frame_count
        ));
    }

    let mut durations = Vec::new();
    let mut formats = Vec::new();
    let mut transparent_pages = 0u32;
    let mut media_box = [0.0f64; 4];
    for (i, kid) in kids.iter().enumerate() {
        let page_ref = match kid {
            Obj::Ref(r) => *r,
            _ => return fail("a /Kids entry is not a reference"),
        };
        let page = resolve_dict(kid)?;
        if name_of(page.get("Type")) != Some("Page") {
            return fail(format!("page {} has the wrong /Type", i + 1));
        }
        if page.get("Parent") != Some(&Obj::Ref(pages_id)) {
            return fail(format!("page {} has the wrong /Parent", i + 1));
        }
        let mb: Vec<f64> = match page.get("MediaBox") {
            Some(Obj::Array(a)) => a.iter().filter_map(num).collect(),
            _ => return fail(format!("page {} has no /MediaBox", i + 1)),
        };
        if mb.len() != 4 {
            return fail(format!("page {} has a malformed /MediaBox", i + 1));
        }
        let arr = [mb[0], mb[1], mb[2], mb[3]];
        if i == 0 {
            media_box = arr;
        } else if arr != media_box {
            return fail("pages do not share one MediaBox");
        }
        if (arr[2] - expected.page_width_pt).abs() > 0.01 || (arr[3] - expected.page_height_pt).abs() > 0.01 {
            return fail("MediaBox does not match the metadata page size");
        }
        if page.get("CropBox").is_none() {
            return fail(format!("page {} has no /CropBox", i + 1));
        }
        match page.get("Dur").and_then(num) {
            Some(d) => {
                let ms = (d * 1000.0).round() as i64;
                if (d * 1000.0 - ms as f64).abs() > 1e-6 || ms <= 0 {
                    return fail(format!("page {} has an invalid /Dur", i + 1));
                }
                durations.push(ms as u32);
            }
            None => return fail(format!("page {} has no /Dur", i + 1)),
        }
        match page.get("Trans").and_then(dict_of) {
            Some(t) if name_of(t.get("S")) == Some("R") => {}
            _ => return fail(format!("page {} must use /Trans << /S /R >>", i + 1)),
        }
        // contents
        match page.get("Contents") {
            Some(Obj::Ref(c)) => {
                if get(*c)?.stream.is_none() {
                    return fail(format!("page {} /Contents is not a stream", i + 1));
                }
            }
            _ => return fail(format!("page {} has no /Contents", i + 1)),
        }
        // image resource
        let res = match page.get("Resources") {
            Some(r) => resolve_dict(r)?,
            None => return fail(format!("page {} has no /Resources", i + 1)),
        };
        let xobjs = match res.get("XObject").and_then(dict_of) {
            Some(x) if !x.is_empty() => x.clone(),
            _ => return fail(format!("page {} has no image XObject", i + 1)),
        };
        let img_id = match xobjs.values().next() {
            Some(Obj::Ref(r)) => *r,
            _ => return fail("XObject entry is not a reference"),
        };
        let img_obj = get(img_id)?;
        let img = match &img_obj.obj {
            Obj::Dict(d) => d,
            _ => return fail("image is not a dictionary"),
        };
        if img_obj.stream.is_none() || name_of(img.get("Subtype")) != Some("Image") {
            return fail(format!("page {} does not reference an image XObject", i + 1));
        }
        let iw = img.get("Width").and_then(num).unwrap_or(0.0);
        let ih = img.get("Height").and_then(num).unwrap_or(0.0);
        if iw <= 0.0 || ih <= 0.0 {
            return fail("image has no size");
        }
        let fmt = match name_of(img.get("Filter")) {
            Some("DCTDecode") => ImageFormat::Jpeg,
            Some("FlateDecode") => ImageFormat::Png,
            _ => return fail("image uses an unexpected filter"),
        };
        match img.get("SMask") {
            Some(Obj::Ref(s)) => {
                let sm = get(*s)?;
                let smd = match &sm.obj {
                    Obj::Dict(d) => d,
                    _ => return fail("SMask is not a dictionary"),
                };
                if sm.stream.is_none()
                    || name_of(smd.get("Subtype")) != Some("Image")
                    || name_of(smd.get("ColorSpace")) != Some("DeviceGray")
                {
                    return fail("SMask is not a gray image stream");
                }
                transparent_pages += 1;
            }
            Some(_) => return fail("SMask is not a reference"),
            None => {}
        }
        if !expected.image_formats.is_empty() && expected.image_formats[i] != fmt {
            return fail(format!("page {} image format differs from the metadata", i + 1));
        }
        if (iw * 0.75 - arr[2]).abs() > 0.01 || (ih * 0.75 - arr[3]).abs() > 0.01 {
            return fail("image size does not match the page size");
        }
        formats.push(fmt);
        let _ = page_ref;
    }
    if durations != expected.durations_ms {
        return fail("page /Dur values differ from durationsMs");
    }

    // XMP metadata
    let meta_id = match catalog.get("Metadata") {
        Some(Obj::Ref(m)) => *m,
        _ => return fail("catalog has no /Metadata"),
    };
    let meta_obj = get(meta_id)?;
    let (s, e) = meta_obj
        .stream
        .ok_or_else(|| PifError::PdfValidation("metadata is not a stream".into()))?;
    let xmp = std::str::from_utf8(&bytes[s..e])
        .map_err(|_| PifError::PdfValidation("XMP is not valid UTF-8".into()))?;
    let parsed = parse_xmp(xmp).map_err(|e| PifError::PdfValidation(format!("XMP: {}", e.detail())))?;
    parsed
        .validate(kids.len() as u32)
        .map_err(|e| PifError::PdfValidation(format!("XMP: {}", e.detail())))?;
    if parsed.frame_count != expected.frame_count
        || parsed.durations_ms != expected.durations_ms
        || parsed.canvas_width != expected.canvas_width
        || parsed.canvas_height != expected.canvas_height
        || parsed.loop_info != expected.loop_info
        || parsed.image_formats != expected.image_formats
    {
        return fail("XMP contents differ from the intended metadata");
    }

    Ok(PdfReport {
        page_count: kids.len() as u32,
        object_count: objects.len(),
        transparent_pages,
        image_formats: formats,
        durations_ms: durations,
        media_box,
    })
}
