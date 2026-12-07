# Known limitations and deviations

Spec 0 asks that anything not implemented exactly as specified is **recorded with its reason and an alternative**, never dropped silently.

## A. Things that could not be done in the authoring environment

| # | Limitation | Why | What to do |
|---|---|---|---|
| 1 | The Rust crates were **never compiled or run** | no Rust toolchain, no network | first CI run; fix what it reports (see C) |
| 2 | `Cargo.lock` and `package-lock.json` are absent | cannot be generated offline | CI uploads them; commit; switch to `npm ci` / `--locked` (ADR 0007) |
| 3 | The WASM build, Vite build, Vitest and the full Playwright suite were not executed | need the above | CI `web` and `e2e` jobs |
| 4 | Sample **pif-core** PDFs are not in `fixtures/pdfs` | only pif-core can write them | CI uploads `target/pif-pdfs`; commit the ones you like. Until then `fixtures/pdfs/reference/` holds six PDFs in the same layout written by the reference writer (labelled as such) |
| 5 | GitHub Pages deployment and the live URL | needs your repository | follow `docs/development.md`; the demo URL in the README is a placeholder |
| 6 | The pinned PDF.js (4.10.38) was not the version used for the browser checks (6.2.108 was available offline) | offline | CI runs the pinned one; the APIs used (`getDocument`, `getPage`, `render({canvasContext, viewport, background})`, `getMetadata().metadata.getRaw()`) exist in both |
| 7 | WebKit and Edge runs | not available here (no WebKit build, no Windows) | CI: WebKit on `ubuntu-24.04`, Edge on `windows-2025` over `--remote-debugging-port` (ADR 0014, 0015). The fixes were reasoned from evidence and tested for mechanics in Chromium; only a CI run proves them. Safari needs a manual pass |
| 8 | PDF viewer compatibility (Acrobat, Chrome/Edge/Firefox built-ins, Preview) | cannot be run here | manual procedure in `compatibility.md`; cells stay `TBD` |

## B. Design limits and deviations

* **Own GIF/PDF code instead of `gif`, `gif-dispose`, `lopdf`**: ADR 0001, 0002. Alternative: swap in the libraries behind `decode_frame_indices` / `PdfBuilder`.
* **No in-place interruption of a frame**: cancellation latency is one frame; the worker is terminated after 1.5 s as the last resort (ADR 0003).
* **GIF**: plain-text extensions are not rendered; the GIF background colour is ignored (browser behaviour); out-of-range colour indices draw black; frames beyond the canvas are clipped with a warning.
* **No loop extension means play once**, as in browsers.
* **Sub-20 ms delays** are kept exactly but cannot be shown accurately on 60 Hz displays; the Viewer always follows the timeline by skipping, never by stretching.
* **Output width** never enlarges, so "1280" on a 640 px GIF stays 640.
* **Viewer effects** (shapes, 3D degradation under 240 px, the 10 x 50 ms fallback rule, the 4 ahead / 2 behind window) are design choices (ADR 0006, 0008) that have not been tuned on weak hardware.
* **Visual-regression tolerances** (≥ 98 % within 12 levels, mean ≤ 3) are initial values.
* **Memory estimate** is a deliberately pessimistic heuristic, not a guarantee; a browser that has less memory than assumed can still fail, and then reports *"This browser could not allocate enough memory."*
* **Viewer requirements**: a current evergreen browser (module workers, `createImageBitmap`, `OffscreenCanvas`-free; PDF.js 4 needs recent engines).
* **`tools/`** contains Python and Node scripts for fixtures and verification. They are test infrastructure and the only command-line scripts in the repository; they never convert a GIF. If you read "no CLI" as "no scripts at all", delete `tools/` and run the generation and verification in CI only (the CI jobs call them, so replace those steps).

## C. Likeliest first-CI fix-ups (written without a compiler)

1. `jpeg.rs` (own encoder, ADR 0012) was ported from the Python reference without a compiler; its `golden_vectors_match_the_reference_encoder` test requires byte-identical output, so a logic slip is caught immediately and a compile slip is local to one file.
2. Borrow-checker details in `validation.rs` (closures over `objects`) and `pdf_builder.rs` (`cache.get` followed by `alloc` in the `else` branch).
3. `str::rsplit([char; 2])` needs a recent stable Rust (fine on current stable).
4. clippy style lints (for example `needless_range_loop`, `field_reassign_with_default`) and rustfmt differences: advisory in CI at first.
5. TypeScript against the real React 18 and PDF.js 4 type packages (checked here only against stubs).
6. Playwright expectations that depend on real timing (cancel, effects) may need a longer wait on slow runners.
