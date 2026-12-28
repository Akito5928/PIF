# Compatibility

This document separates behaviour verified by automated tests from behaviour that still requires manual testing in third-party PDF readers.

## Browser app

The PIF Web 1.1.0 main-branch CI run completed successfully on the merged release commit. All four Playwright browser jobs passed:

| Browser project | Result |
|---|---|
| Chromium | **Passed in CI** |
| Firefox | **Passed in CI** |
| WebKit (Playwright) | **Passed in CI** |
| Microsoft Edge on Windows | **Passed in CI** |

The CI run also passed fixture reproducibility, Rust formatting/lints/tests, WebAssembly compilation, TypeScript typechecking, frontend unit tests, production build and artifact validation.

Evidence: [PIF Web 1.1.0 main-branch CI](https://github.com/Akito5928/PIF/actions/runs/48778610491).

Playwright's WebKit project is not the same as Apple's Safari. Safari on macOS/iOS and other device-specific browser configurations have not been individually certified.

## Third-party PDF readers

The generated output is a normal multi-page PDF. Opening and rendering the pages is the primary interoperability goal. Automatic animation is provided by the PIF Viewer and is **not guaranteed** in ordinary PDF readers.

| Reader / renderer | Status |
|---|---|
| PIF Viewer (bundled PDF.js) | Verified by the project test suite |
| qpdf structural validation | Verified in CI |
| Poppler / pikepdf PDF inspection | Verified in CI |
| Adobe Acrobat Reader | Not manually verified |
| Chrome built-in PDF viewer | Not manually verified |
| Microsoft Edge built-in PDF viewer | Not manually verified |
| Firefox built-in PDF.js viewer | Not manually verified |
| macOS Preview | Not manually verified |

Do not interpret an unverified cell as a failure. It means no reproducible manual result has been recorded for that reader.

## What to check manually

For a representative output PDF (for example, a transparent GIF and a variable-duration GIF), record:

1. Whether the file opens and every page renders.
2. Whether transparent areas look correct.
3. Whether page dimensions and image quality are preserved.
4. Whether the reader honours `/Dur` or `/Trans` in presentation mode.
5. Whether it automatically advances pages. This is optional and not required for PIF Viewer playback.

## Dependency licenses

The project uses the licenses declared by its upstream dependencies. Re-run the repository's dependency-license checks when dependency versions change and before publishing a release that changes dependencies.
