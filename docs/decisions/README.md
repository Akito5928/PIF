# Decision records

Each file records one decision, why, and what it costs. Added whenever the specification left a choice open or a deviation was needed (spec 0, item 12).

* [0001-own-gif-decoder-and-compositor](0001-own-gif-decoder-and-compositor.md): Own GIF decoder and compositor instead of `gif` + `gif-dispose`
* [0002-own-pdf-writer-and-validator](0002-own-pdf-writer-and-validator.md): Own PDF writer and validator instead of `lopdf`
* [0003-stepwise-conversion-for-cancellation](0003-stepwise-conversion-for-cancellation.md): Stepwise conversion API
* [0004-compositing-semantics](0004-compositing-semantics.md): Transparent canvas; background disposal clears to transparent
* [0005-loop-semantics](0005-loop-semantics.md): Loop count mapping and the no-extension case
* [0006-effect-model](0006-effect-model.md): How the four effects are defined and kept subordinate to the timeline
* [0007-tooling-status](0007-tooling-status.md): Lock files, formatter and linter on the first CI runs
* [0008-reduced-motion-and-performance](0008-reduced-motion-and-performance.md): Reduced motion and automatic fallback
* [0009-csp-and-test-hooks](0009-csp-and-test-hooks.md): Content-Security-Policy and test hooks
* [0010-verification-strategy](0010-verification-strategy.md): Independent verification instead of self-comparison
* [0011-pdf-image-storage](0011-pdf-image-storage.md): PNG-style Flate with predictor 15 plus soft mask; `/Group` on pages
* [0013-synchronous-state-transitions](0013-synchronous-state-transitions.md): Start over / file selection race
* [0014-pin-ci-operating-systems](0014-pin-ci-operating-systems.md): why the browser jobs are pinned (WebKit install failure)
* [0015-edge-download-crash-and-cdp-port-transport](0015-edge-download-crash-and-cdp-port-transport.md): Edge download crash and the port transport
* [0016-edge-launch-flags-match-playwright](0016-edge-launch-flags-match-playwright.md): Edge started with Playwright's own flags; failure diagnostics
* [0017-edge-enable-automation-and-download-isolation](0017-edge-enable-automation-and-download-isolation.md): what run 48164328766 showed; --enable-automation, stderr port discovery, one browser per real-download test
