# PIF Viewer

The Viewer is part of the conversion screen (no separate app). It renders the finished PDF with the bundled PDF.js
and plays it; it also opens any existing PDF through *Open an existing PDF in the Viewer*.

## Modes

**Playback** shows one stage with a progress bar and the controls: Play / Pause, Previous, Next, Restart, Fullscreen,
Speed (0.25x, 0.5x, 1x, 1.5x, 2x), Loop (*Follow source*, *Loop forever*, *Play once*), the Instant / Flipbook switch,
the effect, the effect length (50 to 500 ms) and the preview background for transparent areas (checkerboard, white, black).
The frame counter shows `Frame n / total` and the frame's duration. Keys: Space or K toggle, arrows step.

**Pages** lists every page, virtualised: only visible rows (plus two of overscan) exist in the DOM and only their
bitmaps are kept. Selecting a page opens it in Playback, paused on that page. No effect is ever applied in Pages.

## Scheduler

Time is a single absolute timeline (the cumulative source durations). `PlaybackController` keeps an anchor
`(timeline time, clock time)` and computes the position from `performance.now()` on each `requestAnimationFrame`:

* the frame is looked up by binary search, so dropped frames are **skipped, not delayed**;
* pausing freezes the timeline; paused time is never added;
* speed changes re-anchor, so the frame does not jump;
* after a hidden tab the first tick lands on the correct frame of the correct loop;
* Loop = *Follow source* uses the XMP loop model (finite loops end on the last frame), *forever* and *once* override it;
* only one animation-frame request exists at a time and none while paused.

## Effects

All four are applied in the Viewer by moving two already-rendered bitmaps (outgoing on top, incoming below). The PDF is untouched.

| Effect | What happens |
|---|---|
| Flip | the outgoing frame is hinged at its top edge and flips up/away like a notepad page (≤ 100°, slight darkening) |
| Fade | the outgoing frame fades out over an opaque incoming frame, so no flash |
| Slide | the incoming frame slides in from the right while the old one leaves to the left, clipped to the stage |
| Page Flip | the outgoing frame turns around its left edge like a book page (≤ 110°) with a travelling shadow |

Timeline rule: `effective length = min(chosen length, duration of the frame that is appearing)`. A 150 ms effect on a 40 ms frame lasts 40 ms.
If the outgoing bitmap is not ready the effect is skipped for that change. With a stage narrower than 240 px, Flip and Page Flip become a cross fade.

## Performance and accessibility

* `prefers-reduced-motion: reduce` starts in Instant and shows *"Flipbook effects were reduced because of performance or accessibility settings."* Choosing Flipbook explicitly is honoured.
* If ten effect frames in a row take longer than 50 ms, the Viewer switches to Instant for the session and shows the same notice.
* While paused, Previous / Next in Flipbook mode run a single short effect.
* Controls are real buttons and selects with labels; the stage is focusable; focus outlines are visible.

## Memory

A `FrameStore` renders pages at the needed pixel width (screen width × device pixel ratio, never above the page's native size
and never above 1920 px) into `ImageBitmap`s. It keeps the current page, 4 ahead and 2 behind (wrapping around loops),
cancels render tasks that left the window, closes evicted bitmaps and renders at most two pages at a time.
Small GIFs scaled up on screen are drawn with `image-rendering: pixelated`.

## Metadata trust

See [`pif-format.md`](pif-format.md#validation). Missing metadata, invalid metadata and a frame count that differs from the page
count all produce a visible notice and 100 ms ordinary-PDF timing; the Viewer never throws on them.
