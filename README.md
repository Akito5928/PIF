# PIF

**Turn a GIF into a PDF that plays.**

PIF converts an animated GIF into a regular multi-page PDF: **one frame is one page**. The generated PDF is a normal document that can be opened in any PDF reader. PIF's built-in Viewer reads its timing metadata and plays the real PDF pages with continuous vertical scrolling or instant page changes.

**Live demo:** https://akito5928.github.io/PIF/  
**Latest release:** [PIF Web 1.1.0](https://github.com/Akito5928/PIF/releases/tag/v1.1.0)  
**License:** MIT

![PIF Viewer desktop screenshot](docs/img/viewer-desktop.png)

## Why PIF?

A GIF is a sequence of images with timing information. A PDF is a sequence of pages. PIF connects the two: each GIF frame becomes a PDF page, and the original frame timing is stored in the PDF. The result is a standards-based PDF—not a video wrapped in a document.

The built-in Viewer can then play that PDF as an animation. In **Scroll** mode, the actual PDF.js document moves continuously through its pages. In **Instant** mode, the displayed page changes immediately at each frame boundary.

## Features

- **GIF to PDF:** one frame per page, with original frame timing preserved.
- **Browser-only processing:** GIF data is processed locally; it is not uploaded to a server.
- **Rust + WebAssembly core:** GIF decoding, compositing, image encoding, PDF generation and validation run in the browser.
- **Web Worker processing:** conversion stays off the UI thread; progress and cancellation are supported.
- **PDF-first output:** the downloaded file is an ordinary multi-page PDF with page images and timing metadata.
- **Continuous Scroll playback:** the real PDF.js document is rendered as a vertical page stack and follows the source GIF timeline.
- **Instant playback:** an alternative mode that switches pages without scrolling.
- **Pages view:** browse a virtualized list of PDF pages and jump to a selected page.
- **External PDFs:** open an existing PDF in the Viewer; without valid PIF timing metadata it is treated as an ordinary document.
- **Reduced-motion support:** the Viewer initially selects Instant when `prefers-reduced-motion` is enabled.

## The Viewer

- Play / Pause, Previous / Next, Restart and progress.
- Playback speed: 0.25x, 0.5x, 1x, 1.5x and 2x.
- Loop: Follow source, Loop forever or Play once.
- Fullscreen and keyboard controls (Space / K and arrow keys).
- Transparent-area backgrounds: checkerboard, white or black.
- Manual scrolling pauses automatic playback; pressing Play resumes from the selected document position.
- Page rendering is virtualized to keep large documents manageable.

Scroll is the default playback mode. Instant remains available as an alternative. The Viewer follows the source timeline, including variable frame durations and loop behaviour.

## How conversion works

```text
GIF bytes
  -> parse blocks and decode each frame
  -> composite partial frames, transparency and disposal
  -> resize without enlarging
  -> encode page image (PNG or JPEG)
  -> write one PDF page per frame
  -> store timing and loop metadata
  -> reopen and validate the generated PDF
  -> download
```

The Rust core is compiled to WebAssembly. The web application and its bundled dependencies run locally in the browser. See [Architecture](docs/architecture.md), [GIF handling](docs/gif-handling.md) and [PIF format](docs/pif-format.md).

## Input limits

| Setting | Limit / behaviour |
|---|---|
| Input | GIF87a / GIF89a |
| File size | 25 MB |
| Frames | Up to 500 |
| Canvas | Up to 25 megapixels and 16,384 px per side |
| Output width | Auto (up to 1280 px), or 320 / 640 / 960 / 1280 px; never enlarged |
| Transparency | Preserve, or flatten onto white / black / a custom colour |
| Timing | Preserved to 10 ms; zero-delay frames are normalized to 100 ms with a warning |

Damaged or unsafe inputs are rejected rather than partially converted. See [Known limitations](docs/limitations.md) for details.

## Privacy

**Your GIF stays in your browser.** PIF does not upload source files to a server and does not use analytics. The application bundles its runtime dependencies and applies a Content Security Policy. See [Privacy](docs/privacy.md).

## Development

You do not need to install Rust or Node globally just to use PIF. Development can be done in GitHub Codespaces or the repository's VS Code Dev Container.

Requirements for local development: Rust stable, Node.js 20 or newer, npm and `wasm-pack`.

```bash
npm install
npm run wasm
npm run dev

# Quality checks
npm run typecheck
npm test
npm run build
cargo test --workspace
npx playwright test
```

GitHub Actions runs the fixture, Rust, WebAssembly, frontend and browser test suites. The deployment workflow builds the app for the GitHub Pages repository path, deploys it, then runs a live smoke test that loads the app and performs a conversion.

See [Development](docs/development.md) and [Testing](docs/testing.md).

## Project status

**PIF Web 1.1.0 is complete for its defined feature scope.** The v1.1 implementation is merged into `main`. The main-branch CI run passed, and the GitHub Pages deployment and live conversion smoke test passed.

This is a maintenance-ready release: future work can focus on bug fixes, compatibility improvements and user feedback rather than unfinished v1.1 features.

The compatibility of native third-party PDF readers is a separate matter: automatic playback is not guaranteed, and the matrix in [Compatibility](docs/compatibility.md) distinguishes verified behaviour from unknown behaviour.

## Documentation

- [Architecture](docs/architecture.md)
- [GIF handling](docs/gif-handling.md)
- [PIF PDF format](docs/pif-format.md)
- [Viewer](docs/viewer.md)
- [Privacy](docs/privacy.md)
- [Compatibility](docs/compatibility.md)
- [Testing](docs/testing.md)
- [Development](docs/development.md)
- [Known limitations](docs/limitations.md)
- [PIF Web 1.1 implementation specification](docs/PIF-Web-v1.1-Implementation-Specification.md)

## License

MIT. See [LICENSE](LICENSE). Dependency license information is maintained in [Compatibility](docs/compatibility.md).
