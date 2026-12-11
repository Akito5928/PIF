# PIF Web v1.1 — Implementation Specification

**Version:** 1.1.0  
**Status:** Approved / implementation in progress  
**Baseline:** PIF Web 1.0

## Product definition

PIF converts an animated GIF into a regular multi-page PDF. PIF Web v1.1 keeps the PDF as the real output and adds continuous vertical playback using the actual PDF.js document in the built-in Viewer.

**A real PDF. A real viewer. A scrolling animation.**

## Approved decisions

| Decision | Approved behavior |
|---|---|
| Initial playback mode | Scroll |
| Manual scrolling during playback | Pause automatic playback and give control to the user |
| Resume after manual scrolling | Resume from the selected document position |
| End of document | Restart according to the selected Loop setting |
| Alternative playback mode | Instant remains available |
| Flipbook | Removed, including its effects and effect-length controls |

When `prefers-reduced-motion: reduce` is active, Instant is selected initially and a notice explains that automatic scrolling was reduced. The user may explicitly select Scroll.

## 1. Scope

### Included

- Continuous vertical rendering of the actual PDF pages in the built-in PDF.js Viewer.
- Scroll Playback as the default mode.
- Instant Playback as an alternative.
- Source GIF frame durations as the authoritative timeline.
- Variable frame durations.
- Play, Pause, Previous, Next, Restart, Fullscreen, Speed and Loop controls.
- Manual scrolling with automatic pause and position synchronization.
- PDF page virtualization and bounded render concurrency.
- Existing Pages view and external PDF opening.
- Chromium, Microsoft Edge, Firefox and WebKit verification.

### Not included

- Changes to GIF decoding, compositing, image encoding, PDF writing or PIF metadata.
- Native PDF animation or JavaScript embedded in the PDF.
- Server uploads, accounts, analytics or remote rendering dependencies.
- A CLI.

## 2. Playback modes

### Scroll (default)

- Render real PDF pages vertically in a continuous document.
- Preserve each page's intrinsic aspect ratio and dimensions.
- Center pages horizontally with consistent spacing.
- Automatically progress from the top of one page toward the next.
- Use the source frame duration to determine the time spent traversing that page interval.
- The last page traverses to the end of its own page interval before the loop/end rule is applied.
- Do not apply artificial page-flip, fade or slide effects.

### Instant

- Show one PDF page at a time.
- Switch according to the existing absolute playback timeline and source frame durations.
- Retain the existing bitmap cache and bounded look-ahead behavior.

### Flipbook removal

Remove the Flipbook mode and all related effect selectors, transition duration selectors, effect render paths and obsolete tests. Do not leave dead UI controls.

## 3. Timeline-to-document mapping

Let each source frame have duration (D_i), cumulative start time (T_i), and corresponding PDF page vertical offset (Y_i).

For elapsed playback time (t), find the active frame (i) and its within-frame fraction:

[
p = rac{t - T_i}{D_i}
]

The scroll target moves from (Y_i) toward (Y_{i+1}) over that frame's duration. For the final page, the target moves through the remaining page interval to its end.

- Use the existing timeline as the timing authority.
- Use `performance.now()` and the existing absolute-time PlaybackController.
- Drive visual scroll position with animation-frame updates.
- Do not rely solely on CSS smooth scrolling.
- Preserve elapsed-time correctness after delayed frames, tab visibility changes and speed changes.
- Playback speed scales elapsed timeline time without changing the current visual position.

## 4. Manual scrolling and resume

When the user scrolls by wheel, touch, keyboard or scrollbar:

1. Pause automatic playback immediately.
2. Stop programmatic scroll updates.
3. Preserve the user's resulting scroll position.
4. Map the document position back to a frame and within-frame timeline offset.
5. Update the displayed frame/progress state.

When Play is pressed again:

- Resume from the selected document position.
- Do not jump to the previous playback location or the beginning.
- Retain speed and loop settings.
- Re-enable automatic scrolling.

Programmatic playback scrolling must not be mistaken for manual input. Previous, Next and Restart are explicit navigation actions and must update both the timeline and document position without creating feedback loops.

## 5. Controls and loop behavior

Keep:

- Play / Pause
- Previous / Next
- Restart
- Fullscreen
- Speed: 0.25x, 0.5x, 1x, 1.5x, 2x
- Loop: Follow source, Loop forever, Play once
- Transparent areas background: Checkerboard, White, Black

At the end:

- Loop forever returns to the first page and continues.
- Follow source obeys the source GIF loop metadata.
- Play once stops on the final page.

Restart returns to the first page and starts playback, consistent with the existing Restart behavior.

## 6. PDF.js rendering and virtualization

- Use the bundled local PDF.js integration; no CDN.
- Render the PDF itself, not flattened frame images from a separate preview pipeline.
- Read intrinsic dimensions for each page; do not assume all pages in an externally opened PDF share dimensions.
- Keep only visible and nearby pages mounted/rendered.
- Preserve placeholder geometry for off-screen pages to prevent scroll jumps.
- Bound concurrent rendering.
- Cancel obsolete render tasks and call page cleanup when pages leave the render window.
- Cap device-pixel-ratio rendering to avoid unnecessary memory growth.
- Maintain stable scroll geometry across resize and page-render completion.

## 7. Pages view and external PDFs

- Pages remains a static page-inspection view.
- Selecting a page opens Playback at that page.
- Switching to Pages pauses playback.
- Returning to Playback preserves the selected position.
- Existing PDFs without valid PIF metadata remain viewable.
- PDFs without PIF metadata use the existing fallback preview timing.
- Variable page sizes in external PDFs must be supported by Scroll layout.

## 8. Accessibility

- Respect `prefers-reduced-motion: reduce` by initially selecting Instant.
- Show a clear notice when reduced-motion preference selects Instant.
- Allow an explicit user choice of Scroll.
- Keep controls keyboard accessible with visible focus.
- Space/K toggles playback; arrow keys step through pages when the Viewer has keyboard focus.
- Do not intercept keys while the user is interacting with form controls.

## 9. Privacy and compatibility

All v1.0 guarantees remain unchanged:

- GIF and PDF processing stays in the browser.
- No upload, account or analytics.
- No new network dependency.
- GitHub Pages remains supported.
- The generated PDF remains a normal multi-page PDF with no native animation requirement.

## 10. Testing and acceptance

### Unit tests

- Existing timeline and playback controller tests.
- Scroll target mapping for equal and variable durations.
- First, intermediate and final page positions.
- Mixed PDF page sizes.
- Manual scroll to timeline mapping and clamping.
- Pause/resume and speed changes.
- Loop forever, Follow source and Play once.

### Browser tests

- Scroll is the default mode.
- Instant remains selectable and functional.
- Scroll view renders actual PDF pages continuously.
- Manual wheel/touch/keyboard/scrollbar interaction pauses playback.
- Play resumes from the manually selected position.
- Programmatic scrolling does not self-pause.
- Previous, Next and Restart synchronize the page and timeline.
- Fullscreen works in both modes.
- Pages mode and external PDF opening continue to work.
- Reduced-motion selects Instant but allows explicit Scroll.
- Long documents remain virtualized.

### Browser matrix

All required E2E jobs must pass:

- Chromium
- Microsoft Edge on Windows
- Firefox
- WebKit

All existing Rust, WASM, conversion, PDF validation, download and privacy regression tests must continue to pass.

## 11. Release acceptance

PIF Web 1.1 is ready when:

1. Scroll is the default playback mode except under reduced-motion preference.
2. Flipbook and its effect controls are removed.
3. Instant playback remains functional.
4. Scroll displays the actual PDF.js document continuously.
5. Scroll timing follows the source GIF's variable frame durations.
6. Manual scrolling pauses playback and resume starts from the selected position.
7. End behavior follows the selected Loop setting.
8. Pages view and external PDFs remain functional.
9. Rendering is virtualized and memory remains bounded.
10. The full browser matrix and existing regression suite pass.
11. The deployed GitHub Pages application is verified.

## 12. Release phases

1. Continuous PDF.js page layout and virtualization.
2. Timeline-to-scroll synchronization.
3. Manual interaction, pause/resume and navigation.
4. Remove Flipbook UI and update accessibility behavior.
5. Unit, E2E, performance and regression verification.
6. Update documentation/version and publish the verified v1.1 release.

**Final definition:** PIF Web v1.1 plays a GIF by scrolling through the actual PDF pages in its built-in PDF Viewer. Each frame remains an ordinary PDF page; the document itself is the animation.
