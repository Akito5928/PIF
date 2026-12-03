# ADR 0007: Lock files, formatter and linter on the first CI runs

Status: accepted
**Context.** `Cargo.lock` and `package-lock.json` cannot be produced offline; rustfmt and clippy could not be run on hand-written code.

**Decision.** CI uses `npm install` (not `npm ci`) until the lock files exist, uploads both lock files as artifacts, and treats `cargo fmt --check` and `clippy -D warnings` as **advisory** (`continue-on-error`) with a `fmt.patch` artifact. `pdfjs-dist` and every npm dependency are pinned to exact versions. `wasm-opt` is disabled so the WASM build does not download Binaryen.

**Consequences / follow-up.** After the first green run: commit the lock files, apply `fmt.patch`, switch to `npm ci` and `cargo build --locked`, and remove `continue-on-error` from the two steps. Until then the Rust "format check" and "clippy" boxes of the CI requirement are *present but not enforcing*.
