# Testing

## Layers

| Layer | Where | Run with | What it proves |
|---|---|---|---|
| Rust unit tests | inside `crates/pif-core/src/*.rs` | `cargo test --workspace` | LZW, disposal, resize, PNG filters, format threshold, XMP, time maths, error codes |
| Rust fixture tests | `crates/pif-core/tests/fixtures.rs` | same | decoder + compositor equal the **independent Python reference** for 17 GIFs; delays, loops, malformed GIF rejection |
| Rust pipeline / PDF structure tests | `tests/pipeline.rs` | same | 1 frame = 1 page, `/Dur` and `/Trans` on every page, no forbidden features, SMask, resize, limits, memory block, dedupe, damaged-PDF and injected-script detection |
| PDF emission | `tests/emit_pdfs.rs` | same | writes every fixture's PDF to `target/pif-pdfs`; output is byte-reproducible |
| Third-party PDF verification | `tools/verify_pdfs.py` | CI `rust` job | qpdf, pikepdf and poppler (`pdfimages` bit-exact, `pdftocairo` render) agree with the reference frames |
| Frontend unit tests | `web/pif-web/tests` | `npm test` | timeline, scheduler (fake clock), effects, metadata validation, state machine, formatting, layout, error copy |
| Browser tests | `tests/e2e` | `npx playwright test` | the specified list (spec 20.5) plus pixel-level visual regression |
| JPEG diagnostics | `tools/inspect_jpeg.py`, `jpeg.rs` golden vectors, `embedded_jpeg_has_the_expected_quality_tables_and_sampling` | CI | where a JPEG failure comes from: encoder (tables, sampling), embedding, or renderer |
| Deployed smoke test | `tests/e2e-deployed` | `deploy.yml` | live page, WASM load, one conversion, no third-party request |

## Browser matrix and how the jobs run

| Job | OS | Browser | Notes |
|---|---|---|---|
| `e2e (chromium)`, `e2e (firefox)`, `e2e (webkit)` | `ubuntu-24.04` (pinned, ADR 0014) | Playwright 1.49.1 builds | WebKit is Playwright's WebKit, not Safari |
| `e2e-edge` | `windows-2025` (pinned) | the Edge installed on the image, version printed in the log | started with Playwright 1.49.1's own flags (incl. `--enable-automation`) and attached over `--remote-debugging-port` (ADR 0015 to 0017); the two real-download tests each get a fresh Edge; evidence artifacts `edge-diagnostics` |
| deploy smoke test | `ubuntu-24.04` | Chromium | against the live URL |

Every browser job prints OS and Playwright version first. Downloads are real only in two tests; the other tests read the PDF from the page (`?pifTest`).
The 17-fixture end-to-end test is one test per fixture. A regression test covers "choose a file straight after Start over" (ADR 0013).

### Reproducing the app-level tests without WASM

The real `App`, converter worker, client and Viewer can be bundled with esbuild and run in Chromium with `crates/pif-wasm` replaced by a stub that has the same exports and JSON
shapes and returns pre-made PDFs. That is how the reset race was reproduced (11 of 17 fixtures reached `input-info` before the fix, 17 of 17 after, at 0, 150 and 400 ms of delayed
PDF.js termination). It does not replace the real E2E suite; it exists to debug app logic without a Rust toolchain.

## Independent oracles

A test that compares code with itself proves little. Expected pixels come from `tools/gen_fixtures.py`, which implements GIF
composition separately and also encodes the GIFs (LZW round trip asserted at generation). PDFs are checked by software that
shares no code with `pif-core`. The Viewer's pixels are compared with the same expected frames.

## Visual regression

For each fixture the browser test converts through the UI, downloads the PDF, renders each page with PDF.js at 4/3 scale (1 px per
GIF pixel) over white, and compares with the expected frame composited over white. A lossless page passes when ≥ 98 % of pixels are within 12 levels per channel and the mean error is ≤ 3. **JPEG pages have their own threshold** (spec 20.4): both images are averaged in 4 x 4 blocks and the mean error must be ≤ 4 (the per-pixel mean may be up to 20). The `photo-jpeg` fixture exists to force the JPEG path: a 256-colour GIF with heavy noise, where JPEG is about 40 % smaller. A finding worth knowing: because GIF has at most 256 colours, JPEG is chosen only for noisy, dithered pictures, and then its per-pixel error against the paletted source is large (about 13) while the 4 x 4-averaged error stays around 2. These are **initial thresholds**; adjust only with evidence from a real run.

## What was actually executed while writing this

| Check | Result |
|---|---|
| `gen_fixtures.py` twice, md5 of every GIF | identical (deterministic); LZW encode/decode round trip for every frame |
| `tsc` (6.0.3) over all TypeScript and TSX with stubs for React, PDF.js, Vitest and Playwright | no errors other than stub artefacts |
| `verify_pdfs.py --self-test` (qpdf 11.9.0, pikepdf 10.16.0, poppler 24.02) | 17 / 17 PDFs verified (16 lossless bit-exact, 1 JPEG within threshold) |
| Real Chromium 157: the actual `Viewer`, `FrameStore`, `PlaybackController`, `PagesView` bundled with esbuild, reference PDFs, CSP active | 41 / 41 checks (metadata read-back, fallbacks, controls, 4 effects, one-shot step effect, reduced motion, 500-page virtualisation, stage pixels incl. transparency, 390 px layout) |
| Python mirrors of the Rust time conversion and duration formatting | equal on all samples |

Three real bugs were found and fixed by those runs (the third, `doc.destroy()` missing in PDF.js 6.x, when the JPEG investigation re-ran the harness; see `jpeg-investigation.md`): a floor of 64 px on the render width blurred small GIFs, and a store created in
`useMemo` was disposed by React StrictMode's double effect (empty thumbnails).

## Findings from the Edge / WebKit investigation

* WebKit: environment mismatch (OS newer than the pinned Playwright), not an app problem. Fixed by pinning the OS.
* Edge: a native browser crash on downloads over the pipe transport (external, documented in Playwright issue 42506) plus one real app bug (Start over race). Both addressed.

## What was **not** executed

`cargo build` / `cargo test` / clippy / rustfmt (no toolchain), the WASM build, Vite build, Vitest, the full Playwright suite
(needs the WASM build), the Edge / Firefox / WebKit runs, and the GitHub Pages deploy. The first CI run decides these.

## Running tests without installing anything

Use GitHub Actions (push a branch) or open a Codespace / Dev Container (`.devcontainer`). On the first CI run expect small
fix-ups (formatting patch, lint nits, possibly a crate API detail); `docs/limitations.md` lists the likeliest ones.
