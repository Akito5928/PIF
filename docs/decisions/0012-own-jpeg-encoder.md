# ADR 0012: Own baseline JPEG encoder instead of the `jpeg-encoder` crate

Status: accepted (supersedes the JPEG part of ADR 0011's tooling assumptions)

**Context.** CI failed on the `photo-jpeg` fixture: pooled error 5.12 / 5.58 in the third-party PDF verification and 6.34 in Chromium, against a
threshold of 4. Measurements (see [`../jpeg-investigation.md`](../jpeg-investigation.md)) show the verification path is sound: the same PDF layout carrying
libjpeg-written JPEGs gives 2.2 in poppler, Pillow and cairo and 2.1 in PDF.js, and two independent libjpeg-family encoders agree at quality 88. Only the
bytes produced by the `jpeg-encoder` crate decode about 2.3x worse than they should.

**Decision.** Replace the crate with `crates/pif-core/src/jpeg.rs`, a small fully specified encoder: integer YCbCr, 4:2:0 by averaging, fixed-order f64 DCT
over a literal cosine table, Annex K tables scaled like libjpeg, standard Huffman tables. `tools/ref_jpeg.py` is the specification; Rust must reproduce its
output **byte for byte** (golden vectors). Quality stays 88 (spec 9.2), the 15 % rule is unchanged, no threshold was raised.

**Evidence for the replacement.** The reference decodes with libjpeg, poppler and Chromium; on `photo-jpeg` it gives pooled error 2.22 / 2.18 (libjpeg 2.23) at
11,485 / 11,523 bytes (libjpeg 11,259 / 11,291); its decoded pixels differ from libjpeg's own by 0.07 to 0.8 on test images.

**Not proven.** *Why* jpeg-encoder's output is worse (sampling, tables or DCT) is unknown because its output was not available here. `tools/inspect_jpeg.py`
prints exactly that for any PIF PDF (sampling, effective quality of the quantisation tables, Huffman kind, per-decoder error) and runs in CI.

**Consequences.** + No external API to guess; + deterministic output on every platform; + one dependency less. - About 300 lines to maintain; 4:2:0 only
(4:4:4 at quality 88 makes JPEG about as large as the PNG-style encoding for this fixture, so the 15 % rule would stop choosing JPEG).
