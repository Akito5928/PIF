# GIF handling

Implemented in `gif_decoder.rs`, `compositor.rs`, `timing.rs`, `frame_processor.rs`. Decisions are recorded in
`docs/decisions/0001`, `0004`, `0005`.

## Reading

* `GIF87a` and `GIF89a` are accepted; any other signature is `Invalid GIF file.`
* A structure scan walks every block without decompressing pixels. It detects truncation inside blocks, unknown block types, zero-sized screens or frames, a missing colour table and invalid LZW code sizes.
* If every frame is complete but the final `;` trailer byte is missing the file is accepted with a warning. Truncation anywhere else is an error: **a damaged GIF is never converted partially.**
* Limits: 25 MB, 500 frames, 16,384 px per side, 25 megapixels.
* Application extensions other than NETSCAPE2.0 / ANIMEXTS1.0, comments and plain-text extensions are skipped (plain text is not rendered).

## LZW and interlacing

Standard variable-width LZW (code size 2..8 minimum, up to 12 bits) written from scratch, including the "code equals next entry" case and clear codes. Interlaced frames are rebuilt from the four passes (rows 0, 8…; 4, 12…; 2, 6…; 1, 3…). A frame with fewer pixels than its rectangle is an error.

## Composition

The canvas is the logical screen, starting **fully transparent**. For each frame, in order:

1. apply the previous frame's disposal: *keep / unspecified* nothing; *restore to background* clears that rectangle to transparent; *restore to previous* restores the canvas as it was before that frame was drawn;
2. take a snapshot if this frame uses *restore to previous*;
3. draw the frame rectangle with its local table (or the global one); the transparent index leaves the canvas untouched.

Frame rectangles beyond the canvas are clipped and counted as a warning. Colour indices beyond the table draw black.
The GIF "background colour index" is ignored, as mainstream browsers do (see ADR 0004).

## Timing and loops

* GIF delays are in 1/100 s. `0` becomes 100 ms with the warning *"A frame had a zero or invalid delay. 100 ms was used."* Delays under 20 ms are kept exactly and raise *"Some frame timings may be too short to display accurately on this device."*
* Total duration is the sum of the (corrected) delays; the average frame rate is shown as a reference only.
* Loop: see [`pif-format.md`](pif-format.md). A GIF without a loop extension plays once, matching browsers.

## Output pixels

Resize is an area average on alpha-weighted colour (transparent pixels do not darken edges), never enlarges, keeps the aspect ratio (rounded to the nearest pixel). Transparent frames stay PNG with a soft mask; opaque frames use JPEG only when it is at least 15 % smaller than the PNG-style encoding (JPEG quality 88). Flattening onto White / Black / Custom is available when transparency is not wanted.

## Test material

`fixtures/gifs` holds 18 GIFs written by `tools/gen_fixtures.py` (simple, single frame, transparent, partial frame with local palette, offset, disposal background and previous, variable and zero delays, infinite and finite loops, interlaced, 120 frames, unusual aspect, repeated frames, a 256-colour noisy "photo" for which JPEG must win, a sample animation, and a truncated file). The generator uses integer arithmetic only, so the files are bit-identical on every platform. The expected full-canvas RGBA frames in `fixtures/expected` are computed **by the Python script from the GIF rules**, not by pif-core, so the Rust decoder is compared with a separate implementation.
