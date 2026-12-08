# ADR 0015: Attach to Edge over --remote-debugging-port; keep real downloads to two tests

Status: accepted; the launch part was corrected by [ADR 0016](0016-edge-launch-flags-match-playwright.md) after the first Edge run (the transport alone was not enough: the hand-written flag list lacked Playwright's Edge-specific switches)

**Symptom (Edge job).** 26 passed, 2 failed, 14 flaky; `TargetClosedError: Target page, context or browser has been closed` in `high-frame-count`; the
17-fixture test timed out; later tests failed with `TargetClosedError`.

**Findings.**
1. The failing and flaky tests are the ones that download a PDF. Of about 44 tests, about 19 use `downloadPdf` (6 conversion tests, 12 visual-regression tests,
   the 17-conversion loop); about 25 do not and passed. Chromium, Firefox and (headless-shell) Chromium on Linux are unaffected.
2. Playwright issue **microsoft/playwright#42506**: Edge 152 (and later) crashes the browser process natively (0xC0000005, use-after-free) when a download is handled over
   Playwright's default `--remote-debugging-pipe` transport, from the second download on; reporters find `--remote-debugging-port` + `connectOverCDP` stable.
   Reported symptom matches: the browser disappears, Playwright reports `TargetClosedError`; a retry starts a fresh browser whose first download works, so the test shows as "flaky".
3. This is a browser bug, independent of the Playwright version (bundled Chromium 153 is reported too), so upgrading Playwright is not the fix.
4. Separately, the Start-over race of ADR 0013 explains the `input-info` timeout of the 17-fixture loop.

**Decision.**
* The Edge job attaches over `--remote-debugging-port`: `tests/e2e/cdp-browser.ts` starts Edge (headless=new, own temporary profile, port 0, `DevToolsActivePort`), `tests/e2e/fixtures.ts`
  overrides the worker-scoped `browser` fixture with `chromium.connectOverCDP` when `PIF_BROWSER_TRANSPORT=port`. All other browsers keep `launch()`.
* Downloads are used only where the download is the subject (`converts ... downloads a valid PDF`, `the downloaded file has a sensible name`). Everything else reads the PDF
  the app is holding through a test hook (`?pifTest`, `window.__pifPdfBlob` plus `window.__pif.currentPdfBase64()`), which returns the very same bytes.
* The 17-conversion test is split into one test per fixture; the visual-regression helper opens the PDF once (`loadPdf`) and renders pages from it (0.44 s instead of 2.5 s for 18 pages)
  and transfers pixels as base64 instead of `number[]`.
* No test was removed, skipped or loosened, no timeout or retry count was raised.

**What is and is not verified.** Verified here in real Chromium 153 on Linux: the port transport (start, attach, new contexts, `emulateMedia`, 6 of 6 valid PDF downloads over three contexts,
clean shutdown), the hooks, the reset race fix, the split tests' logic. **Not** verified: Edge on Windows itself (the crash is Windows-specific and could not be reproduced here), so
the claim "this removes the Edge failures" rests on the issue's evidence and the 16-of-19 correlation, and needs one CI run. If an Edge failure remains, the job now uploads the report and
traces, prints the Edge version, and the fixture prints the attached browser version; the next step would be to drop the two remaining real-download tests in Edge only.

**Revisit** when Edge/Chromium ship the fix; then `PIF_BROWSER_TRANSPORT` can be removed.