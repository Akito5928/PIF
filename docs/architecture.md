# Architecture

## Layers and responsibilities

| Layer | Where | Knows about | Does not know about |
|---|---|---|---|
| Core | `crates/pif-core` | GIF, pixels, PDF bytes, XMP | DOM, workers, UI, time zones (`SystemTime` is unavailable on wasm32; the host passes the creation time) |
| WASM boundary | `crates/pif-wasm` | JSON in / JSON out, bytes | conversion logic |
| Worker | `web/pif-web/src/workers` | message protocol, yielding | React |
| Client | `src/converter` | job ids, cancellation, error mapping | PDF.js |
| App state | `src/state`, `src/app` | phases (empty, analyzing, ready, converting, done, error) | pixels |
| Viewer | `src/viewer`, `src/components/Viewer.tsx` | PDF.js, timeline, effects | the converter |
| Fixtures | `fixtures`, `tools/gen_fixtures.py` | expected pixels | pif-core internals |

## pif-core modules

`input` (limits, options, memory estimate) · `gif_decoder` (block scan + LZW) · `compositor` (disposal, transparency) ·
`timing` (delays, loop model) · `frame_processor` (output size, area-average resize, background) · `image_encoder`
(PNG-style Flate with row filters, JPEG, format choice) · `pdf_builder` (PDF 1.4 writer) · `metadata` (XMP) ·
`validation` (independent PDF re-reader) · `error`.

## Conversion flow

1. `analyze_gif` scans block structure only (no pixels): validates, counts frames, sums delays, finds the loop
   extension, estimates memory. Memory problems are returned as data (`memory.exceedsLimit`) so the UI can offer a smaller width.
2. `Conversion::begin` re-validates and refuses unsafe inputs.
3. `Conversion::step` handles **one frame**: decode → compose → resize → flatten (optional) → encode → append page. Only
   one canvas, one disposal snapshot and the current frame's buffers are alive; encoded pages are appended to the output as they are made.
4. `Conversion::finish` writes pages tree, XMP, info, catalog and xref, validates the metadata against the real page
   count, then **re-opens the produced bytes with the independent validator**. Only a file that passes is returned.

## Worker and cancellation

WebAssembly cannot be interrupted. The worker therefore calls `step()` once per frame and yields to its event loop
(`MessageChannel`) between frames, which is when a `cancel` message is seen. Cancel drops the converter (all buffers
freed), and the client terminates the worker if no acknowledgement arrives within 1.5 s. **Start over** terminates the
worker, closes the PDF.js document, releases the frame cache and revokes URLs. Messages: `analyze`, `convert`, `cancel`
→ `analysis`, `progress`, `result` (PDF bytes transferred, not copied), `error`, `cancelled`.

## Memory

* Input limit 25 MB; the estimate (decode working set + resize + encode candidates + pessimistic PDF size + viewer window) must stay under 1 GiB.
* Identical frames share one image XObject (hash plus length), which keeps repeated frames cheap.
* The PDF leaves WASM as one `Uint8Array` copy and is then transferred to the page; the download uses a `Blob` created before PDF.js takes ownership of the bytes.
* The Viewer keeps the current frame, 4 ahead and 2 behind as `ImageBitmap`s and closes the rest. Pages mode keeps only visible rows.

## Build

`wasm-pack build --target web` produces the module; Vite bundles the app, the converter worker (`new Worker(new URL(...))`),
the WASM file and the PDF.js worker (`?url`). `base` comes from `PIF_BASE` (the repository path on Pages) and is relative otherwise.
