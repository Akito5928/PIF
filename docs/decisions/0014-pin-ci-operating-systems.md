# ADR 0014: Pin the OS of the browser jobs (ubuntu-24.04, windows-2025)

Status: accepted

**Symptom (WebKit job).** `npx playwright install --with-deps webkit` failed with `Package 'libicu74' has no installation candidate`,
`Unable to locate package libvpx9`, `Unable to locate package libx264-164`, `Failed to install browsers`; WebKit never started.

**Root cause.** GitHub's `ubuntu-latest` now resolves to **Ubuntu 26.04** (the runner label moved in 2026; public reports of exactly this error set:
`Predivo-GmbH/jass-tour-ui-kit#15`, `keephq/keep#6975`, `seriousent-ai/WorkSheets#34`). The pinned Playwright 1.49.1 predates 26.04: it falls back to its Ubuntu 24.04
dependency list. Chromium and Firefox need libraries that still exist on 26.04, so they installed and passed; WebKit's list names the 24.04 sonames
(`libicu74`, `libvpx9`, `libx264-164`), which do not exist there. Playwright added Ubuntu 26.04 support in 1.61.0.

**Decision.** Run the browser jobs on `ubuntu-24.04` (Playwright's reference platform for the pinned version, supported by GitHub until 2029) and the Edge job on
`windows-2025`. The deploy smoke test uses `ubuntu-24.04` too. Every browser job prints OS and Playwright version, the Edge job also the Edge version, so a log always shows what ran.
The Rust, fixtures and web jobs stay on `ubuntu-latest`: they do not install browsers and were green; the web job's `dist` is OS independent.

**Not chosen.** Upgrading Playwright to >= 1.61 to keep `ubuntu-latest`: it also moves Chromium/Firefox/WebKit by many versions (risking the green Chromium and Firefox
jobs) and its bundled Chromium 153 is in the range affected by the Edge/Chromium download crash of ADR 0015.

**Maintenance rule.** Bump the OS label and Playwright together, in one change, after reading the Playwright release notes for supported platforms.