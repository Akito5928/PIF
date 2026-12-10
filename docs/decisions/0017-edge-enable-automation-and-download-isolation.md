# ADR 0017: Restore --enable-automation, read the DevTools port from stderr, one browser per real-download test

Status: accepted. Corrects ADR 0016 (its "relaunch" explanation was not what the logs show).

**Evidence: CI run 48164328766** (Edge 158.0.4370.45, Windows Server 2025, Playwright 1.49.1, 60 tests: 57 passed, 2 failed, 1 flaky).

| Observation | Meaning |
|---|---|
| Test 10 (first real download): a page target with an **empty URL** appears right after the click, three targets are destroyed, `DevTools connection closed`, then `browser process exited (code 1, signal null)` | Edge ended **by itself** with exit code 1. Not a crash, not a relaunch (a relaunch would leave a process running), not the test closing the browser |
| Test 12 (second download test, its own fresh Edge): the same empty-URL page, connection closed 1.8 s later, `exited (code 3221225477)` = 0xC0000005 | Edge died; no Application Error / WER event because `--disable-breakpad` lets Chromium end the process itself |
| Both happen on the **first download of a fresh browser** | The earlier pipe-transport run did not do that: its flaky tests passed on retry, i.e. a fresh browser's first download worked there |
| Retries failed with `EBUSY ... DevToolsActivePort`, and so did the start of the flaky test | A launcher bug that made retries meaningless and hid the real result |
| 57 other tests pass over the same connection, including conversion, JPEG, `high-frame-count`, all 17 fixtures | Transport, contexts, workers, WASM and PDF.js are fine; only the download path breaks |

**Cause (most probable, not proven on Windows).**
1. The flag list copied from Playwright 1.63 lacks **`--enable-automation`**. Playwright up to 1.59, including the pinned 1.49.1, always passes it; 1.60 removed it, and Edge on Windows then
   closes pages or the browser unexpectedly (microsoft/playwright#42379, "adding --enable-automation fixes regression"). The earlier pipe runs, started by Playwright 1.49.1, had it; our port runs did not.
   That is the one launch difference that fits "first download works with Playwright's launch, fails with ours", and "Edge exits by itself" fits the issue's "closes page".
2. Separately, Edge 152+ has a documented crash on downloads after the first in a browser (microsoft/playwright#42506). That is what produced the "flaky" tests in the pipe run.

**Decision.**
* `--enable-automation` is in `PLAYWRIGHT_CHROMIUM_ARGS`, with the evidence in the comment, so Edge starts exactly as Playwright 1.49.1 would start it, apart from the transport.
* `launchWithDebugPort` takes the port from the `DevTools listening on ws://...` line on stderr (as Playwright does). `DevToolsActivePort` is a fallback read inside `try/catch` and retried, so a file Edge still holds open
  no longer aborts a launch.
* The two tests whose subject is a real browser download use a `downloadPage` fixture: over the port transport each gets its **own fresh Edge** (own profile, connection and trace), so no real download depends on how many downloads ran
  before it in the same browser. On every other browser `downloadPage` is just `page`. All assertions, both real downloads, and the test count (60) are unchanged.
* Kept from ADR 0016: Playwright's other flags, the exit-code log (0xC0000005 is called out), the target timeline, stderr files, the Windows event collection and the `edge-diagnostics` artifact. They are what made this analysis possible.

**Verified here (real Chromium 153, Linux, the same code):** `--enable-automation` is in the list; the port is discovered from stderr in about 200 ms; three consecutive `downloadPage`-style tests each start their own browser, convert, download a valid `%PDF-1.4` file with the right
name and clean up (no browser process and no profile directory left behind).
**Not verified:** Edge on Windows. The Windows-only failure cannot be reproduced where this was written, so "the two tests now pass" is a prediction until the next run.

**If they still fail**, the new log lines separate the cases: `exited (code 1)` again after the empty-URL page means Edge still closes itself on download (next step: run the two real-download tests headed under a virtual display or, as a last resort, cover the download in Edge by capturing the anchor click in the page while keeping the real downloads in Chromium, Firefox and WebKit);
`exited (code 3221225477)` means the documented native crash, in which case the isolation above is already the mitigation and the version of Edge is the thing to report upstream.