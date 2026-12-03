//! WASM boundary. Everything crosses as bytes or JSON strings so the contract is small,
//! explicit and independent of wasm-bindgen's object marshalling.
//!
//! * `analyze_gif(bytes, options_json) -> analysis_json`
//! * `PifConversion` is a stepwise converter: the Web Worker calls `step()` once per
//!   frame and yields to its event loop in between, which is what makes cancellation
//!   possible even though WASM itself cannot be interrupted.
//! * Errors are thrown as JSON strings: `{"code","message","detail"}`.

use pif_core::{
    BackgroundPolicy, Conversion, ConversionResult, ConvertOptions, PifError,
};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct OptionsJson {
    max_width: u32,
    background: Option<BackgroundJson>,
    original_file_name: Option<String>,
    created_unix_ms: Option<f64>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum BackgroundJson {
    Transparent,
    Solid { color: [u8; 3] },
}

fn error_to_js(e: &PifError) -> JsValue {
    let v = serde_json::json!({
        "code": e.code(),
        "message": e.to_string(),
        "detail": e.detail(),
    });
    JsValue::from_str(&v.to_string())
}

fn parse_options(json: &str) -> Result<ConvertOptions, JsValue> {
    let o: OptionsJson = if json.trim().is_empty() {
        OptionsJson::default()
    } else {
        serde_json::from_str(json)
            .map_err(|e| error_to_js(&PifError::InvalidOptions(format!("options JSON: {e}"))))?
    };
    let mut c = ConvertOptions::default();
    c.max_width = o.max_width;
    c.background = match o.background {
        None | Some(BackgroundJson::Transparent) => BackgroundPolicy::Transparent,
        Some(BackgroundJson::Solid { color }) => BackgroundPolicy::Solid(color),
    };
    c.original_file_name = o.original_file_name;
    c.created_unix_ms = o.created_unix_ms.filter(|v| v.is_finite()).map(|v| v as i64);
    c.validate().map_err(|e| error_to_js(&e))?;
    Ok(c)
}

/// Shared limits so the UI never hard-codes numbers that the core enforces.
#[wasm_bindgen]
pub fn limits_json() -> String {
    serde_json::json!({
        "maxInputBytes": pif_core::input::MAX_INPUT_BYTES,
        "maxFrames": pif_core::input::MAX_FRAMES,
        "maxOutputWidth": pif_core::input::MAX_OUTPUT_WIDTH,
        "safeMemoryLimitBytes": pif_core::input::SAFE_MEMORY_LIMIT_BYTES,
        "defaultJpegQuality": pif_core::input::DEFAULT_JPEG_QUALITY,
        "largePageCount": pif_core::input::LARGE_PAGE_COUNT_WARNING,
    })
    .to_string()
}

#[wasm_bindgen]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn analyze_gif(bytes: &[u8], options_json: &str) -> Result<String, JsValue> {
    let options = parse_options(options_json)?;
    let analysis = pif_core::analyze_gif(bytes, &options).map_err(|e| error_to_js(&e))?;
    serde_json::to_string(&analysis)
        .map_err(|e| error_to_js(&PifError::PdfGeneration(format!("analysis JSON: {e}"))))
}

#[wasm_bindgen]
pub struct PifConversion {
    inner: Option<Conversion>,
}

#[wasm_bindgen]
impl PifConversion {
    /// Validates the input and prepares a conversion. Fails before any pixel is decoded
    /// for invalid files and for inputs whose estimated memory use is unsafe.
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8], options_json: &str) -> Result<PifConversion, JsValue> {
        let options = parse_options(options_json)?;
        let inner = Conversion::begin(bytes.to_vec(), options).map_err(|e| error_to_js(&e))?;
        Ok(PifConversion { inner: Some(inner) })
    }

    #[wasm_bindgen(js_name = totalFrames)]
    pub fn total_frames(&self) -> u32 {
        self.inner.as_ref().map(|c| c.total_frames()).unwrap_or(0)
    }

    #[wasm_bindgen(js_name = completedFrames)]
    pub fn completed_frames(&self) -> u32 {
        self.inner.as_ref().map(|c| c.completed_frames()).unwrap_or(0)
    }

    /// Processes one frame. Returns `true` once every frame has been processed.
    pub fn step(&mut self) -> Result<bool, JsValue> {
        match self.inner.as_mut() {
            Some(c) => c.step().map_err(|e| error_to_js(&e)),
            None => Err(error_to_js(&PifError::Cancelled)),
        }
    }

    /// Builds and validates the PDF. The converter is consumed.
    pub fn finish(&mut self) -> Result<PifResult, JsValue> {
        let conv = self.inner.take().ok_or_else(|| error_to_js(&PifError::Cancelled))?;
        let ConversionResult { pdf, summary } = conv.finish().map_err(|e| error_to_js(&e))?;
        let summary_json = serde_json::to_string(&summary)
            .map_err(|e| error_to_js(&PifError::PdfGeneration(format!("summary JSON: {e}"))))?;
        Ok(PifResult {
            pdf: Some(pdf),
            summary_json,
        })
    }

    /// Drops every internal buffer immediately (cancel / reset).
    pub fn dispose(&mut self) {
        self.inner = None;
    }
}

#[wasm_bindgen]
pub struct PifResult {
    pdf: Option<Vec<u8>>,
    summary_json: String,
}

#[wasm_bindgen]
impl PifResult {
    #[wasm_bindgen(js_name = summaryJson)]
    pub fn summary_json(&self) -> String {
        self.summary_json.clone()
    }

    /// Moves the PDF out of WASM memory (one copy into a JS `Uint8Array`).
    #[wasm_bindgen(js_name = takePdf)]
    pub fn take_pdf(&mut self) -> Vec<u8> {
        self.pdf.take().unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_json_defaults() {
        let o = parse_options("").unwrap();
        assert_eq!(o.max_width, 0);
        assert_eq!(o.background, BackgroundPolicy::Transparent);
    }

    #[test]
    fn options_json_parses_background_and_name() {
        let o = parse_options(
            r#"{"maxWidth":640,"background":{"type":"solid","color":[1,2,3]},"originalFileName":"a.gif","createdUnixMs":1764547200000}"#,
        )
        .unwrap();
        assert_eq!(o.max_width, 640);
        assert_eq!(o.background, BackgroundPolicy::Solid([1, 2, 3]));
        assert_eq!(o.original_file_name.as_deref(), Some("a.gif"));
        assert_eq!(o.created_unix_ms, Some(1_764_547_200_000));
    }
}
