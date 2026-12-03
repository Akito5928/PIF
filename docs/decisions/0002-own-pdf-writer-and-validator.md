# ADR 0002: Own PDF writer and validator instead of `lopdf`

Status: accepted
**Context.** Spec 4.3: use `lopdf`, or a small dedicated writer when the library cannot guarantee the required structure. We need exact control of `/Dur`, `/Trans`, `/SMask`, `/Predictor 15`, one uncompressed XMP stream, and incremental appending so pages are not held twice in memory. `lopdf`'s WASM feature set and API could not be verified offline.

**Decision.** `pdf_builder.rs` writes PDF 1.4 objects straight into the output buffer as frames arrive and finishes with a classic xref table. `validation.rs` is a separate minimal reader that re-opens the bytes and checks structure, forbidden features and metadata equality.

**Consequences.** + Predictable bytes (reproducible output), no second copy of page data; + the validator can reject anything outside PIF's own subset. - Only classic xref and direct `/Length` are understood by the validator (deliberate: it verifies PIF output, it is not a general reader). - Third-party tools therefore matter: `tools/verify_pdfs.py` checks the output with qpdf, pikepdf and poppler, and the browser tests use PDF.js.
