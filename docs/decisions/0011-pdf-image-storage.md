# ADR 0011: PNG-style Flate with predictor 15 plus soft mask; `/Group` on pages

Status: accepted
**Decision.** Lossless frames are zlib streams of PNG-filtered rows (`/Predictor 15`), the exact format PNG's IDAT uses, with per-row best-of-five filter selection. Transparent frames carry an 8-bit gray `/SMask` and a page-level transparency `/Group`. JPEG is used only for opaque frames and only when ≥ 15 % smaller. Page size is `px x 0.75` pt; resizing happens before encoding; the XMP canvas size is the GIF's logical screen, the page size is the output size.

**Consequences.** Verified with qpdf, pikepdf, poppler and PDF.js on the reference layout (bit-exact decode, exact cairo render).
