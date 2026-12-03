# ADR 0009: Content-Security-Policy and test hooks

Status: accepted
**Decision.** A meta CSP allows only same-origin scripts (plus `'wasm-unsafe-eval'`), workers (plus `blob:`), connections, images and fonts. Two query switches exist for tests only (`?pifTestStepDelayMs`, `?pifTest`); both are inert for users.

**Consequences.** The Viewer was exercised under this CSP in Chromium. The WASM worker under the CSP is first exercised in CI. A meta tag cannot set `frame-ancestors`; that needs an HTTP header, which GitHub Pages does not offer.
