# PIF Viewer

The Viewer is part of the conversion screen. It renders the actual PDF through the bundled PDF.js integration and also opens existing PDFs through *Open an existing PDF in the Viewer*.

## Modes

### Playback — Scroll (default)

Scroll displays the real PDF pages as one continuous vertical document. It does not substitute frame images or apply decorative page-turn transitions.

- Pages are rendered by PDF.js with their own intrinsic dimensions.
- The viewer virtualizes the document: visible and nearby pages are rendered; distant pages are not kept in the DOM.
- Automatic playback moves through each page interval according to the source GIF's frame duration.
- Variable frame durations therefore produce variable scroll progression.
- Manual wheel, touch, keyboard or scrollbar scrolling pauses automatic playback.
- Pressing Play resumes from the manually selected document position.
- The final page follows the selected Loop rule.

### Playback — Instant

Instant remains available as an alternative. It shows one PDF page at a time and switches according to the source frame timing.

### Pages

Pages is a static, virtualized page list. Only visible rows (plus overscan) exist in the DOM and only their bitmaps are retained. Selecting a page opens Playback at that page. Switching to Pages pauses playback.

## Controls

- Play / Pause
- Previous / Next
- Restart
- Fullscreen
- Speed: 0.25x, 0.5x, 1x, 1.5x, 2x
- Loop: Follow source, Loop forever, Play once
- Transparent areas background: checkerboard, white, black

Keyboard: Space or K toggles playback; arrows step. Keyboard shortcuts are active when the Playback area has focus and do not intercept form controls.

## Scheduler

Time is a single absolute timeline (the cumulative source durations). `PlaybackController` keeps an anchor (timeline time, clock time) and computes the position from `performance.now()` on each `requestAnimationFrame`:

- The frame is looked up by binary search, so dropped frames are skipped rather than delayed.
- Pausing freezes the timeline; paused time is never added.
- Speed changes re-anchor, so the frame does not jump.
- After a hidden tab, the first tick lands on the correct frame of the correct loop.
- Follow source uses the XMP loop model; Loop forever and Play once override it.
- Only one animation-frame request exists at a time and none while paused.
- Scroll maps the current frame and within-frame fraction to a vertical document offset. Instant uses the same timeline to choose the visible page.

## Manual scroll synchronization

A user-generated scroll pauses the controller and maps the resulting document offset back to a timeline position. Pressing Play starts from that position. Playback-generated scroll offsets are tracked separately so they do not trigger a manual pause.

## Reduced motion

When `prefers-reduced-motion: reduce` is active, the initial mode is Instant and the Viewer explains that automatic scrolling was reduced. The user may explicitly select Scroll. All controls remain keyboard accessible and focus outlines remain visible.

## Rendering and memory

Scroll reads each page's intrinsic dimensions and uses a bounded render window around the viewport. PDF.js render tasks are cancelled when pages leave that window, and page resources are cleaned up. Device pixel ratio is capped to avoid unnecessary canvas memory. The existing Instant and Pages paths retain their bounded bitmap cache.

## Metadata trust

See [pif-format.md](pif-format.md#validation). Missing metadata, invalid metadata and a frame count that differs from the page count produce a visible notice and 100 ms ordinary-PDF timing; the Viewer never assumes that an external PDF contains PIF metadata.
