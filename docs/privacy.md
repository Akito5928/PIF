# Privacy and security

> Your GIF is processed entirely in this browser. The file is not uploaded to a server.

## What happens to your file

* Reading, decoding, composing, encoding, PDF generation, PDF validation and viewing all run in your browser (a Web Worker and WebAssembly, plus PDF.js).
* No upload, no analysis API, no analytics, advertising or tracking script, no third-party fonts. WASM, PDF.js, JS and CSS are part of the site.
* GitHub Pages only serves the static files; it sees the same requests as for any static page and never receives file contents.
* A Content-Security-Policy in `index.html` limits scripts, workers, images, fonts and connections to the site's own origin (`connect-src 'self'`; `'wasm-unsafe-eval'` is needed to run WebAssembly).
* CI fails the build if a CDN or analytics host appears in the bundle, and the post-deploy smoke test fails if the page contacts any other origin.

## Files and names

* The file name is only ever shown as text (React escapes it) and is reduced to its base name: no directory, no control characters, at most 200 characters.
* The PDF contains no local absolute path and no author field. The title is the file stem plus ` (PIF)`.
* The download name is `<stem>.pif.pdf`.

## Parsing untrusted data

* GIF: size, frame count, canvas size and block structure are validated before decoding; every read is bounds-checked; nothing is converted from a damaged file.
* PDF handed to PDF.js: `isEvalSupported: false`, XFA disabled. pif-core re-reads its own output before returning it, and the Viewer checks the page count again.
* XMP: size limit 256 KB, `DOCTYPE` / `ENTITY` rejected before parsing, namespace-aware reading with `DOMParser`; no external entity or resource is ever fetched.
* Blob URLs created for downloads are revoked after 10 seconds; the PDF document, frame cache and worker are released on **Start over**.

## Test hooks

Two switches exist for the automated tests and do nothing to your data: `?pifTestStepDelayMs=N` slows conversion so Cancel can be exercised, and `?pifTest` installs a function that renders a PDF page to pixels for the visual-regression test.
