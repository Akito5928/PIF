# PIF

**Turn a GIF into a PDF that plays.**  
PIF converts an animated GIF into a regular multi-page PDF: **one frame is one page**. The built-in viewer plays the actual PDF pages with the original timing, either by continuous vertical scrolling or instant page changes. Everything happens in your browser.

> **Status of this repository (read first).** The code is complete for the specified scope, but it was written in an
> environment without a Rust toolchain or network access. The Rust crates have therefore **not been compiled or run
> yet**; the first GitHub Actions run is the real test. What was executed and what was not is recorded honestly in
> [`docs/definition-of-done.md`](docs/definition-of-done.md). Nothing in the compatibility table is claimed without a
> measurement ([`docs/compatibility.md`](docs/compatibility.md)).

Web demo: `https://<your-account>.github.io/<repository>/` (available after the first successful deploy, see [Development](#development)).

![The PIF Viewer playing a frame](docs/img/viewer-desktop.png)

*The Viewer (Playback tab) rendering a PIF-layout PDF in Chromium. The next two pictures show a Page Flip transition caught mid-turn, and the phone layout.*

![Page Flip mid-transition](docs/img/viewer-page-flip.png)

## What makes it fun

A GIF is a stack of pictures with timings. A PDF is a stack of pages. PIF makes the obvious, slightly unreasonable
connection: every frame becomes a page, the timing travels with the file, and the built-in Viewer scrolls through the
actual PDF pages to play the animation. Your GIF has successfully become an unreasonable PDF.

## How GIF → PDF works

```
GIF bytes ─▶ scan blocks ─▶ per frame: LZW decode ─▶ composite on the canvas (disposal, transparency)
          ─▶ resize (never enlarges) ─▶ PNG-or-JPEG choice ─▶ append one PDF page (/Dur, /Trans)
          ─▶ XMP metadata (timings, loop) ─▶ re-open and validate the PDF ─▶ download
```

* The decoder, compositor, image encoder, PDF writer and PDF validator are one Rust crate (`pif-core`) compiled to WebAssembly.
* Work runs in a Web Worker, one frame at a time, so the page stays responsive and **Cancel** works.
* Details: [`docs/architecture.md`](docs/architecture.md), [`docs/gif-handling.md`](docs/gif-handling.md), [`docs/pif-format.md`](docs/pif-format.md).

## Privacy

> Your GIF is processed entirely in this browser. The file is not uploaded to a server.

No upload, no analytics, no CDN: WASM, PDF.js, CSS and JS are bundled, and a Content-Security-Policy limits the page to
its own origin. See [`docs/privacy.md`](docs/privacy.md).

## PDF First

The PDF is the product. It opens in any PDF viewer as a normal document, one page per frame, with real page images.
No video stream, no JavaScript, no attachment. The PIF Viewer is an optional extra that reads the timing metadata
(`/Dur` on every page and an XMP packet) and plays the pages. If the metadata is missing or damaged the Viewer says so
and falls back to ordinary PDF behaviour.

Native automatic playback is not guaranteed in ordinary PDF viewers.

## The Viewer

* **Playback**: Play / Pause, Previous / Next, Restart, speed 0.25x to 2x, Loop (follow source / forever / once), progress, fullscreen, keyboard (Space, arrows).
* **Pages**: every page as a virtualised list; clicking a page opens it in Playback.
* **Scroll** mode (default): the actual PDF.js document is displayed as a continuous vertical page stack. Playback scrolls through the real PDF pages using the source GIF timing; manual scrolling pauses playback and resume continues from that position.
* **Instant** mode: frames switch immediately with the original timing.
* **Pages**: every page as a virtualised list; clicking a page opens it in Playback.
* **The timeline always wins.** Frame positions are derived from the absolute timeline, including variable frame durations, speed changes and loop rules.
* Respects `prefers-reduced-motion` by initially selecting Instant; users can explicitly choose Scroll. See [`docs/PIF-Web-v1.1-Implementation-Specification.md`](docs/PIF-Web-v1.1-Implementation-Specification.md).

## Supported input and limits

| | |
|---|---|
| Input | GIF87a / GIF89a, 25 MB, up to 500 frames |
| Canvas | up to 25 megapixels (and 16,384 px per side) |
| Output width | Auto (up to 1280 px), 320, 640, 960, 1280. Never enlarged |
| Transparency | kept (PNG + soft mask), or flattened onto white / black / a colour |
| Timing | preserved to 10 ms; zero delays become 100 ms with a warning |
| Safety | a damaged GIF is rejected, never converted partially; a memory estimate blocks dangerous inputs before any work starts |

## Development

You do not have to install Rust or Node on your computer.

* **GitHub Actions** builds, tests and deploys everything ([`.github/workflows`](.github/workflows)).
* **GitHub Codespaces / VS Code Dev Containers** use [`.devcontainer`](.devcontainer/devcontainer.json) so tools live in a container, not on your machine.

Commands (inside the container, or on a machine that has Rust stable, Node 22 and `wasm-pack`):

```bash
npm install            # JS dependencies (pdfjs-dist is pinned)
npm run wasm           # builds crates/pif-wasm into web/pif-web/src/wasm/pkg
npm run dev            # Vite dev server
npm run typecheck && npm test && npm run build
cargo test --workspace # Rust unit + integration tests
npx playwright test    # browser tests (needs `npm run build` first)
```

To publish: push to `main`, enable **Settings → Pages → Source: GitHub Actions**. CI runs first; `deploy.yml` then
builds with the repository path as base, deploys, and smoke-tests the live URL (page, WASM load, one conversion).
More in [`docs/development.md`](docs/development.md) and [`docs/testing.md`](docs/testing.md).

There is **no command-line interface**: the repository ships a web app only. (`tools/` holds test infrastructure
that checks PDFs and generates fixtures; it does not convert GIFs and is not part of the product.)

## Testing

Rust unit and integration tests (including pixel comparison against an **independent** reference compositor), PDF
structure tests, a third-party PDF verification step (qpdf, poppler, pikepdf), Vitest unit tests, and Playwright
browser tests with pixel-level visual regression. See [`docs/testing.md`](docs/testing.md).

## Known limitations

See [`docs/limitations.md`](docs/limitations.md). In short: Rust and the full browser suite have not been executed
by the author yet; PDF viewer compatibility is mostly `Unknown`; the Viewer needs a current evergreen browser; GIF
"plain text" extensions are ignored; a GIF without a loop extension plays once.

## License

MIT, see [`LICENSE`](LICENSE). Dependency licenses are listed in [`docs/compatibility.md`](docs/compatibility.md#dependency-licenses).

## Browser tests and CI platform notes

* The browser jobs run on **`ubuntu-24.04`** and **`windows-2025`** on purpose: `ubuntu-latest` is Ubuntu 26.04, which the pinned Playwright 1.49.1 cannot install WebKit on (ADR 0014).
* Microsoft Edge is attached over `--remote-debugging-port` because Edge 152+ crashes on downloads over Playwright's default pipe transport (ADR 0015).
