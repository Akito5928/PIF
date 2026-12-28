# Definition of Done — PIF Web 1.1.0

## Release status

**PIF Web 1.1.0 is complete for the defined product scope.**

- [x] PIF Web 1.1 implementation merged into `main` (merge commit: `9d7e0811368786d42be5c4bb2767ff5a55de3226`).
- [x] Main-branch CI passed, including fixture reproducibility, Rust formatting/lints/tests, WebAssembly build, TypeScript checks, frontend tests, production build and browser E2E jobs.
- [x] GitHub Pages deployment completed successfully.
- [x] Live deployment smoke test passed, including page load, WASM load and a conversion.
- [x] Scroll playback is the default; Instant remains available.
- [x] Manual scrolling pauses playback and Play resumes from the selected position.
- [x] The actual PDF.js document is used for continuous Scroll playback.
- [x] Reduced-motion preference selects Instant initially.
- [x] Documentation updated for the v1.1 Viewer behaviour.

Evidence:
- [Main CI run](https://github.com/Akito5928/PIF/actions/runs/48778610491)
- [Deployment and live smoke test](https://github.com/Akito5928/PIF/actions/runs/48779158577)
- [PIF Web 1.1 implementation specification](PIF-Web-v1.1-Implementation-Specification.md)

## Scope of completion

This declaration means the agreed PIF Web 1.1 feature scope has been implemented, merged and passed the repository's automated release checks. It does not claim universal compatibility with every browser, device or third-party PDF reader.

Native PDF-reader behaviour remains separately documented in [compatibility.md](compatibility.md). Known product boundaries are listed in [limitations.md](limitations.md).

## Maintenance

The project is considered feature-complete for v1.1. Future changes should be driven by reproducible bugs, security updates, compatibility findings or concrete user feedback. New feature scope should be planned as a separate version rather than silently expanding the completed v1.1 release.
