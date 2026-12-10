# ADR 0016: Start Edge with Playwright's own flags (only the transport differs)

Status: accepted, but its explanation (an Edge relaunch) was disproved by the next run's logs; see [ADR 0017](0017-edge-enable-automation-and-download-isolation.md), which also found the flag this one missed (`--enable-automation`). Supersedes the "launch" part of ADR 0015; the transport decision of 0015 stays.

**Symptom (CI run 47811179737, Edge 158.0.4370.45, Windows Server 2025, Playwright 1.49.1).** After ADR 0015, 58 of 60 tests passed. The two tests that perform a real
browser download failed with `TargetClosedError: Target page, context or browser has been closed`, including on retry (so in a fresh browser, on its first download).
Conversion, JPEG visual regression, `high-frame-count` and all 17 fixture conversions passed over the same connection.

**What the evidence says.**
* Before ADR 0015 (Playwright's own `launch()`, pipe transport) a fresh browser's *first* download succeeded and later ones crashed (the "flaky" tests passed on retry). After
  ADR 0015 even the first download failed. So the failure is not the known second-download crash; something in *how we started Edge* changed.
* The change was the command line. `cdp-browser.ts` used a short hand-written flag list. Playwright's own list (playwright-core `chromiumSwitches`) contains Edge-specific
  switches that ours lacked. One carries this comment in Playwright's source: `--edge-skip-compat-layer-relaunch`: "Edge can potentially restart on Windows (msRelaunchNoCompatLayer)
  which loses its file descriptors (stdout/stderr) and CDP". A restarted Edge drops the DevTools connection, which Playwright reports exactly as "Target page, context or browser has been closed".
  Others disable forced sign-in, the Edge updater and optimisation hints (`msForceBrowserSignIn`, `--disable-edgeupdater`, `OptimizationHints`, `msEdgeUpdateLaunchServicesPreferredVersion`), and
  `--no-startup-window`, `--no-sandbox`, `--disable-breakpad`, `--disable-field-trial-config` were missing too.
* Not proven: that Edge actually relaunched or crashed in that run. No Windows machine, no logs of the run and no event log were available where this was written, so the claim is
  "the most specific explanation supported by Playwright's own source and by the pipe-versus-port difference", not an observed fact.

**Decision.**
* `PLAYWRIGHT_CHROMIUM_ARGS` in `tests/e2e/cdp-browser.ts` reproduces Playwright's headless Chromium-family command line (copied from 1.63, a superset of what 1.49.1 passes and
  closer to Edge 158), with `--remote-debugging-port=0` in place of `--remote-debugging-pipe`, plus `--no-startup-window` like Playwright's non-persistent launch.
* The failure becomes diagnosable instead of a bare `TargetClosedError`: the moment the browser process exits is printed with its exit code (0xC0000005 is called out), the DevTools
  disconnect and every target created / destroyed / crashed are logged with timestamps, the browser's stderr is written to `test-results/browser-logs`, and the Edge job collects Windows
  Application Error / Windows Error Reporting events and the list of running `msedge` processes into the `edge-diagnostics` artifact (always) and the Playwright report with traces (on failure).
* Both download tests keep their real downloads and every assertion; nothing is skipped, loosened or retried more often.

**What is and is not verified.** Verified in real Chromium 153 with exactly this flag list and transport: attach, contexts, `emulateMedia`, 6 of 6 valid PDF downloads, the timeline logging, clean shutdown.
Not verified: Edge on Windows (the platform where it fails).

**If the two tests still fail**, the artifacts decide the next step: a log line `browser process exited ... 0xC0000005` or an Application Error event for `msedge.exe` means a native crash on download
(then drop real downloads in Edge only and cover the download path with an in-page capture of the anchor click, keeping the real-download tests in Chromium, Firefox and WebKit);
`DevTools connection closed` with the process still running points at the transport; neither points back at the test.
