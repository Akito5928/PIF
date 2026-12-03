# Development

## Without touching your machine

* **GitHub Actions**: push a branch; `ci.yml` builds, tests and verifies everything. Download artifacts (`dist`, `rust-outputs` with `Cargo.lock`, `fmt.patch` and the generated PDFs, `npm-lock`) from the run page.
* **Codespaces / Dev Containers**: open the repository in a Codespace or "Reopen in Container" in VS Code. `.devcontainer/devcontainer.json` installs Rust stable, the wasm target, `wasm-pack`, Node 22, Python 3.12, poppler, qpdf and Playwright's Chromium inside the container.

## Versions

Rust stable (`rust-toolchain.toml`, target `wasm32-unknown-unknown`) · Node 22 · npm · `wasm-pack` from the official installer · Python 3.12 (only for `tools/`).
npm packages are pinned exactly in `package.json`; crates use caret ranges until `Cargo.lock` is committed.

## Everyday commands

```bash
npm run wasm        # rebuild WASM after changing Rust
npm run dev         # http://localhost:5173
npm run typecheck && npm test
npm run build && npm run preview     # production build on :4173
npx playwright test                  # needs the build; PIF_E2E_BROWSERS=chromium,firefox,webkit
cargo test --workspace
python tools/gen_fixtures.py         # regenerates fixtures; CI checks they are unchanged
python tools/verify_pdfs.py target/pif-pdfs   # after `cargo test`
```

## First CI run checklist

1. Open the run; read any compile error top to bottom (the likeliest places are listed in `limitations.md`).
2. Download `rust-outputs`: commit `Cargo.lock`; apply `fmt.patch` (`git apply fmt.patch`); copy `target/pif-pdfs/*.pdf` you want to keep into `fixtures/pdfs/`.
3. Download `npm-lock`: commit `package-lock.json`; then switch workflows to `npm ci` and `cargo ... --locked`.
4. Remove `continue-on-error` from the rustfmt and clippy steps (ADR 0007).
5. Enable **Settings → Pages → Source: GitHub Actions**, push to `main`, wait for `Deploy` and its smoke test.
6. Put the live URL in the README and fill the TBD cells of `compatibility.md` by hand.

## Layout

`crates/pif-core` (logic) · `crates/pif-wasm` (boundary) · `web/pif-web` (app: `converter`, `workers`, `state`, `viewer`, `components`, `app`, `styles`, `utils`) · `fixtures` · `tools` (test infrastructure) · `tests` (browser tests) · `docs`.
