# Compatibility

Status words: **Verified** (measured, see "Evidence"), **Best effort**, **Unsupported**, **Unknown**. Anything not measured is *Unknown*.
`TBD` marks a manual check that has not been done.

> **Important scope note.** The authoring environment could not run `pif-core`. Everything marked *Verified* below was measured on PDFs
> written by `tools/verify_pdfs.py`'s **reference writer**, which produces the same layout as `pdf_builder.rs` but shares no code with it
> (`fixtures/pdfs/reference/`). CI verifies the real `pif-core` output with the same checks (`rust` job) and uploads the PDFs as the
> `rust-outputs` artifact. Until a CI run is green, no claim here covers pif-core's own bytes.

## Matrix

| Viewer | Open | All pages render | Transparency | `/Dur` respected | `/Trans` respected | Auto advance | Fractional durations | Page dimensions | File size | Visible warnings |
|---|---|---|---|---|---|---|---|---|---|---|
| PIF Viewer (PDF.js 6.2.108 in Chromium 157, reference PDFs) | Verified | Verified | Verified | Unsupported by design: uses XMP `durationsMs` | Unsupported by design: draws its own effects | Verified (own scheduler) | Verified | Verified | TBD | Verified (invalid-metadata and reduced-motion notices) |
| PIF Viewer with the pinned PDF.js 4.10.38 | TBD (first CI run) | TBD | TBD | n/a | n/a | TBD | TBD | TBD | TBD | TBD |
| poppler 24.02 `pdftocairo` (reference PDFs) | Verified | Verified | Verified | Unknown | Unknown | Unknown | Unknown | Verified | n/a | n/a |
| poppler 24.02 `pdftoppm` / Splash (reference PDFs) | Verified | Verified | Best effort: blurs soft-masked images even at 1:1 | Unknown | Unknown | Unknown | Unknown | Verified | n/a | n/a |
| qpdf 11.9.0 `--check` (reference PDFs) | Verified (no syntax or stream errors) | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| Adobe Acrobat Reader | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD |
| Chrome built-in PDF viewer | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD |
| Microsoft Edge built-in PDF viewer | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD |
| Firefox built-in PDF.js | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD |
| macOS Preview | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD | TBD |

**Native automatic playback is not guaranteed in ordinary PDF viewers.** `/Dur` and `/Trans` are standard presentation keys
that some viewers honour in presentation mode; nothing is claimed until a row above says so.

### Evidence

* `pdfimages` decoded every embedded image of all 17 reference PDFs and matched the independent reference frames **bit for bit** (lossless pages and soft masks); the one JPEG fixture matched within the JPEG threshold (4x4-averaged error ≤ 4).
* `pdftocairo` at 96 dpi matched the reference frames over white with mean error 0.00 on the 16 lossless fixtures (the JPEG one within its own threshold).
* `pikepdf` read page count, `MediaBox`, `/Dur`, `/Trans` and the XMP namespace on all 17.
* A JPEG (`/DCTDecode`) page with a shared, de-duplicated image passed `qpdf --check`, was reported as `jpeg` by `pdfimages`, rendered with 2.66 mean error (the JPEG's own loss) in `pdftocairo`, and was parsed by PDF.js.
* Poppler's Splash renderer (`pdftoppm`) smoothed 1-pixel details and soft masks even at 1:1: a property of that renderer, not of the PDF (cairo renders the same file exactly).
* PDF.js 6.2.108 returns the PIF XMP through `getMetadata().metadata.getRaw()` (Node and Chromium).

### Manual procedure (to fill the TBD cells)

1. Take a PDF from CI (`rust-outputs`) or `fixtures/pdfs/reference/` (`transparent.pdf`, `variable-duration.pdf`, `high-frame-count.pdf`).
2. In each viewer record: does it open; do all pages render; is transparency right (page 1 of `transparent.pdf` has a see-through corner); do `/Dur` or `/Trans` do anything in presentation mode; does it auto-advance; is a 0.05 s page treated as 0.05 s; page size 12 x 12 pt for the 16 px fixtures; file size; any warning dialog.
3. Write only what you saw. Leave the rest `Unknown` or `TBD`.

## Browsers for the web app

| Browser | Status |
|---|---|
| Chromium 157 (Playwright, Viewer-level checks with reference PDFs) | Verified for the Viewer |
| Chrome (Chromium), Firefox: full app incl. WASM conversion | Verified in CI by the project owner (Playwright 1.49.1) |
| WebKit (Playwright build) | TBD: environment fixed (ADR 0014), awaiting a CI run |
| Microsoft Edge on Windows | TBD: browser crash worked around (ADR 0015) and one app race fixed (ADR 0013), awaiting a CI run |
| Safari | Unknown. Playwright's WebKit is not Safari; test by hand on macOS / iOS |

## Dependency licenses

Expected from the upstream projects (to be confirmed with `cargo deny`/`license-checker` at the first release, as required by the release checklist):
miniz_oxide (MIT / Zlib / Apache-2.0), serde and thiserror (MIT / Apache-2.0), wasm-bindgen (MIT / Apache-2.0),
pdfjs-dist (Apache-2.0), React and React DOM (MIT), Vite, Vitest and Playwright (MIT / Apache-2.0).
