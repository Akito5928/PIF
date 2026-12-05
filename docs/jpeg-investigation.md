# JPEG investigation (CI: `photo-jpeg` pooled error above 4)

## Symptom

| Where | Measured | Limit |
|---|---|---|
| CI, Rust PDF verification (poppler decode of the embedded JPEG) | pooled 5.12 (page 1), 5.58 (page 2) | 4 |
| CI, Chromium E2E (PDF.js render) | pooled 6.34 (page 1) | 4 |

"Pooled" = mean absolute error after 4 x 4 block averaging against the fixture's expected frame.

## 1. Source frame vs encoded JPEG (everything below measured on `photo-jpeg` frame 1, 160 x 120, PNG-style size 18,803 B)

| Encoder | Chroma | Quality | Bytes | JPEG/PNG | Per-pixel error | Pooled error |
|---|---|---|---|---|---|---|
| Pillow (libjpeg-turbo) | 4:2:0 | 88 | 11,259 | 0.60 | 13.04 | **2.23** |
| ImageMagick (libjpeg) | 4:2:0 | 88 | 10,631 | 0.57 | 13.05 | **2.26** |
| Pillow | 4:4:4 | 88 | 19,905 | 1.06 | 7.44 | 0.87 |
| Pillow | 4:2:0 | 40 / 25 | 3,936 / 2,823 | 0.21 / 0.15 | n/a | 4.30 / 5.33 |
| **jpeg-encoder via pif-core (CI)** | unknown | 88 | unknown | unknown | unknown | **5.12 / 5.58** |
| pif-core `jpeg.rs` (this fix, reference implementation) | 4:2:0 | 88 | 11,485 | 0.61 | n/a | **2.22** |

Two independent libjpeg-family encoders agree on 2.2 to 2.3 at the specified quality. A pooled error of 5.1 is what libjpeg gives at quality 25.
Most of the error lives in chroma (pooled: Y 0.40, Cb 1.62, Cr 1.73) because the fixture's colour noise is independent per channel.

## 2. Quality setting vs result

Quality 88 is fixed by the specification and was passed correctly. Raising quality is not a fix: at 4:2:0 quality 95 still costs 0.88 of the PNG size, and
4:4:4 at 88 costs 1.06, so the 15 % rule would stop choosing JPEG for this fixture (and for noisy GIFs in general).

## 3. How JPEG is embedded in the PDF

`/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, no `/DecodeParms`, no `/Decode`, JFIF stream. This is the standard
form. Proof it is not the cause: libjpeg-written JPEGs in this exact layout are decoded identically by poppler `pdfimages`, `pdftocairo`, Pillow (2.23 / 2.23 / 2.23)
and render in PDF.js at 2.14 (Viewer) / 2.11 (direct render); `qpdf --check` is clean; `pdfimages` reports `rgb 3 8 jpeg`.

## 4. PDF.js / Chromium vs the source

| | ENCODER FIDELITY (browser decode vs source) | RENDERER (PDF.js render vs browser decode of the same bytes) | END TO END (PDF.js vs source) |
|---|---|---|---|
| libjpeg-quality file in this layout | 2.22 | **1.26** | 2.11 |

PDF.js decodes JPEG with its own decoder, so its pixels differ from the browser's by about 1.3 even on a good file. The *errors against the source* nearly cancel
(2.11 vs 2.22) on this file.

## 5. Why Rust-side (poppler) and Chromium disagree in CI (5.12 vs 6.34)

Not fully explained. Established: decoders differ pixel-wise (item 4), and they differ more as the base error grows (q25: libjpeg 5.33, PDF.js 5.56, +0.23).
That reproduces the direction but only a fifth of the +1.2 gap seen in CI. The CI run also used the pinned PDF.js 4.10.38 (not available offline; 6.2.108 was measured here).
What the evidence does support is that the dominant term is the JPEG bytes themselves: with libjpeg-quality bytes every pipeline gives about 2.2.

## 6. Is the reference image and the comparison valid?

* Reference: expected RGBA written by an independent Python compositor from the GIF rules; the PNG path matches it bit for bit through every tool, so the frame is right.
* Comparison: pooled (4 x 4) error is the right kind of metric for a lossy codec, and every pipeline agrees to the second decimal on libjpeg bytes (item 3).
* Weakness found: the threshold 4 was chosen from one encoder's result (2.2) without a cross-encoder baseline, and the fixture is chroma-noise dominated, which makes it
  very sensitive to subsampling and quantisation choices. The measurements above now give that baseline; the threshold itself was **not** raised.
* Weakness found: the E2E check mixed three things (encoder quality, PDF.js decoding, embedding). It now reports them as three separately named assertions.

## Conclusion and change

The verification path and the PDF embedding are not at fault. The JPEG bytes produced by the `jpeg-encoder` crate are the most probable cause (the only differing input);
the precise mechanism inside the crate is **not proven** here. Fix: ADR 0012 (own encoder with a byte-exact reference). Confirmation still needs one CI run; if it
still fails, upload `target/pif-pdfs/photo-jpeg.pdf` (artifact `rust-outputs`) or read the "JPEG inspection" job summary.

### Other defects found while doing this

* `PdfSession` closed documents with `doc.destroy()`, which no longer exists in PDF.js 6.x; the error was swallowed. It now destroys the loading task (`task.destroy()`), which works in every version.
* My earlier statement "decoders differ by at most 0.23" compared errors against the source, not pixels of the same bytes (item 4). Corrected above.
