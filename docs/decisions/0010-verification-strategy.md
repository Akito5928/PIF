# ADR 0010: Independent verification instead of self-comparison

Status: accepted
**Decision.** Expected pixels come from a separate Python implementation; PDFs are checked with qpdf / pikepdf / poppler; the Viewer is compared with the same expected frames; the PDF layout was proven with a reference writer before the Rust writer ran anywhere.

**Consequences.** Findings so far: poppler's Splash renderer blurs soft masks (use `pdftocairo`); small GIFs must not be resampled by the Viewer; React StrictMode requires stores to be created inside effects. `tools/` contains test infrastructure only. It never converts a GIF and is not a CLI product; it is the one place where this repository has command-line scripts, and it can be removed from the repository without affecting the product.
