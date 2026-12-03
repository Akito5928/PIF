# Sample PDFs

* `reference/` holds six PDFs (`sample-bounce`, `transparent`, `partial-frame`, `variable-duration`, `high-frame-count`, `photo-jpeg`) in the PIF layout, written by
  the **reference writer** in `tools/verify_pdfs.py`, **not by pif-core**. They exist so the Viewer and third-party PDF software can be tried
  before the first CI run, and are labelled so they are never mistaken for pif-core output.
* After the first green CI run, download the `rust-outputs` artifact and copy the PDFs produced by `pif-core` (`target/pif-pdfs/*.pdf`) into this
  folder (`fixtures/pdfs/<name>.pdf`). The CI step `python tools/verify_pdfs.py target/pif-pdfs` has already checked them.
* In the app: *Open an existing PDF in the Viewer* accepts any of these files.
