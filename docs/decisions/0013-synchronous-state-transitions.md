# ADR 0013: UI state transitions are synchronous; late work is discarded by an epoch

Status: accepted

**Symptom (Edge on Windows CI).** `every decodable fixture converts end to end` timed out waiting for `input-info`; 14 tests were flaky; failures cascaded as
`TargetClosedError` after the timeout tore the page down.

**Root cause (reproduced).** `reset()` (Start over) was `async`: it awaited the PDF.js teardown (`dropSession()`) and only then dispatched the reset.
A file chosen in that window was accepted by `handleBlob`, and the late `reset` then wiped it, leaving the empty start screen: the selection was lost silently.
Same shape in `handleBlob`, `openSample`, `openExternalPdf` and `changeSettings`. It is a real user-facing bug (drop a file right after "Start over"); a slower
machine only widens the window.

Reproduced with the real `App`, worker, client and Viewer code in real Chromium (only the WASM replaced by a stub with identical JSON shapes, `/tmp`-style harness described
in `docs/testing.md`): the 17-fixture loop reached `input-info` for **11 of 17** fixtures at 0 ms extra teardown delay (6 lost) and **17 of 17** after the fix at 0, 150 and 400 ms of
delayed PDF.js termination; the loop dropped from 29 s to 7 s.

**Decision.** Every action that replaces what is on screen takes a new `epoch` and performs all its state changes synchronously in the event handler. PDF.js is released
in the background (`releaseSession()`), never awaited before the UI state changes. Work that finishes after a newer action started (a sample download, a PDF opening) is
discarded by comparing its epoch. A Playwright regression test (`choosing a file straight after Start over keeps that file`) runs three convert/reset cycles and
selects the next file immediately.

**Consequences.** No behaviour change for users except that the bug is gone; PDF.js teardown may now overlap with the next analysis (harmless: separate documents).