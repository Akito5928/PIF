# Known limitations

PIF Web 1.1.0 is complete for its defined feature scope. The items below are known product boundaries or areas where behaviour depends on the environment; they are not indications that the v1.1 implementation or CI is unfinished.

## Input and conversion

- GIF plain-text extensions are not rendered.
- The GIF logical-screen background colour is not used as a canvas fill; transparent and partial-frame behaviour follows PIF's documented compositor rules.
- Out-of-range colour indices are rendered as black.
- Frames extending beyond the logical canvas are clipped and reported with a warning.
- A GIF without a loop extension plays once.
- Sub-20 ms frame delays are preserved in metadata, but displays with a 60 Hz refresh rate cannot visibly present every such interval. The Viewer follows the timeline and skips frames rather than stretching playback.
- Output dimensions are never enlarged. Selecting a 1280 px output for a smaller source does not upscale it.
- The memory estimate is intentionally conservative but cannot guarantee that every browser/device has enough memory. Allocation failures are reported to the user.

## Viewer and PDF readers

- The Viewer requires a modern browser with module workers and the APIs required by the bundled PDF.js version.
- Scroll playback uses the actual PDF.js page stack. Device performance, page dimensions and browser rendering behaviour can affect the visual smoothness of scrolling.
- `prefers-reduced-motion` selects Instant mode initially. Users can explicitly choose Scroll.
- Native automatic playback is not guaranteed in third-party PDF readers. PIF's timing-aware playback is provided by the built-in Viewer.
- The compatibility matrix records only measured claims. Acrobat, Preview and other native PDF readers may render the pages correctly without automatically advancing them.

## Test and tooling notes

- `tools/` contains fixture generation and PDF verification utilities used by the test suite. These are development/test tools, not a product CLI and do not convert GIFs as a user-facing command.
- The CI workflow validates the Rust core, WebAssembly build, frontend, browser tests and generated PDFs. A successful CI run does not replace manual testing on every device or native PDF reader.
