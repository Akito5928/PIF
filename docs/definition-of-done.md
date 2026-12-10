# Definition of Done (spec section 24): honest status

The specification says PIF Web v1.0 is complete **only if every item holds**. Several items can only be established by running Rust, the
WASM build, the full browser suite and a deploy, none of which was possible where this code was written. **v1.0 is therefore not declared
complete.** Boxes stay unchecked; the right-hand column says what is known.

Legend: 🟢 executed and verified here (evidence given) · 🟡 implemented, awaiting execution (first CI run or a manual step) · 🔴 missing.

## Core / Conversion

| Item | Status | Evidence / what remains |
|---|---|---|
| [ ] GIFを読み込める | 🟡 | `gif_decoder.rs`; algorithm mirrored in Python and round-tripped on every fixture frame; Rust `fixtures.rs` |
| [ ] フレームを正しく合成できる | 🟡 | `compositor.rs` + independent reference compositor; the Viewer's pixels equal the reference for 5 fixtures 🟢 |
| [ ] partial frame / transparency / disposal | 🟡 | fixtures `partial-frame`, `transparent`, `disposal-*`, `offset-frame`; reference-layout PDFs bit-exact 🟢 |
| [ ] 可変フレーム時間を保持できる | 🟡 | `/Dur` and XMP durations verified on the PDF layout 🟢; Rust path unexecuted |
| [ ] PNG/JPEG自動選択 | 🟡 | threshold logic unit-tested in Rust (unexecuted); both embedding layouts verified with qpdf/poppler/pdf.js 🟢. **A first CI run failed the JPEG fidelity check; fixed by ADR 0012 (own encoder, byte-exact reference), awaiting the next CI run** |
| [ ] PDFを生成できる | 🟡 | `pdf_builder.rs`; identical layout from the reference writer passes every third-party check 🟢 |
| [ ] 1フレーム = 1ページ | 🟡 | Rust test per fixture; layout 🟢 |
| [ ] 動画ストリームが含まれない | 🟡 | validator rejects `/Movie`, `/RichMedia`, `/Subtype /Video`, JS, launch, attachments; test injects one |
| [ ] `/Dur`と`/Trans` | 🟡 | layout 🟢 (pikepdf); Rust counts per page in tests |
| [ ] PIF XMP metadata | 🟡 | layout 🟢; PDF.js `getRaw()` returns it 🟢; TS validator accepts it in a real browser 🟢 |
| [ ] PDFを再度開いて構造検証 | 🟡 | `validation.rs` runs inside `finish()`; plus the external qpdf/pikepdf/poppler step in CI |

## Web App

| Item | Status | Evidence / what remains |
|---|---|---|
| [ ] GitHub Pagesで動作する | 🟡 | `deploy.yml`, relative/`PIF_BASE` base path, `validate-dist.mjs`, live smoke test; never deployed |
| [ ] ファイル選択とdrag-and-drop | 🟡 | components + Playwright tests; not run |
| [ ] 入力情報表示 | 🟡 | `InputInfo`; tested by `fact-*` assertions (not run) |
| [ ] 変換設定 | 🟡 | width, background (transparent/white/black/custom); timing/format shown as fixed |
| [ ] Workerによる非同期変換 | 🟡 | worker + stepwise WASM; needs the WASM build |
| [ ] 進捗表示 | 🟡 | per stage and per frame |
| [ ] キャンセル | 🟡 | cooperative cancel + worker termination fallback; Playwright test with an artificial delay |
| [ ] エラー・警告表示 | 🟡 | spec 18 messages; unit-tested copy 🟢 |
| [ ] PDFダウンロード | 🟡 | Blob created before PDF.js takes the bytes; test reads the downloaded file |
| [ ] Resetによるリソース解放 | 🟡 | terminates worker, destroys PDF.js document, disposes stores, revokes URLs |

## Viewer (executed in real Chromium 157 with the actual components and reference PDFs)

| Item | Status | Evidence |
|---|---|---|
| [ ] PDF.jsでPDFを描画する | 🟢 | stage pixels equal the reference (incl. transparency) |
| [ ] 再生・一時停止 | 🟢 | all frames seen while playing; paused viewer does not advance |
| [ ] 前後フレーム / [ ] Restart | 🟢 | wrap-around and restart tested |
| [ ] Loop設定 / [ ] 速度設定 | 🟢 | once, forever, 0.25x tested; finite loops 🟢 in the scheduler unit tests |
| [ ] Instant Mode / [ ] Flipbook Mode | 🟢 | |
| [ ] Flip / Fade / Slide / Page Flip | 🟢 | each effect drove the transition layer with changing styles; Page Flip screenshot in `docs/img` |
| [ ] 演出時間設定 | 🟢 | 50 to 500 ms; one-shot step effect |
| [ ] 元のタイムラインを維持 | 🟢 | a 500 ms effect on 40 to 60 ms frames still cycles all 16 frames in about a second; scheduler unit tests |
| [ ] Pagesモード | 🟢 | 500-page PDF: a window of rows only, page 500 rendered, click opens it |
| [ ] 先読みとメモリ解放 | 🟡 | window and virtualisation observed 🟢; closing of evicted bitmaps not directly observed |

Caveat for the whole section: PDF.js 6.2.108, not the pinned 4.10.38; PDFs from the reference writer, not pif-core.

## Quality / Release

| Item | Status | Evidence / what remains |
|---|---|---|
| [ ] Rust tests pass | 🟡 | written (unit, fixture, pipeline, emit); never run |
| [ ] TypeScript typecheck passes | 🟡 | `tsc` 6.0.3 clean against stubs 🟢; real types in CI |
| [ ] Frontend tests pass | 🟡 | 5 Vitest files written; the logic they test also exercised in Chromium; Vitest itself not run |
| [ ] Playwright smoke tests pass | 🟡 | suite written; needs the WASM build |
| [ ] PDF structural tests pass | 🟡 | Rust tests; plus `verify_pdfs.py --self-test` passes 17/17 🟢 |
| [ ] GitHub Actions CI passes | 🟡 | Rust, fixtures, web, Chromium and Firefox E2E were green in the owner's runs. WebKit green. Edge: 58/60, then 57/60 + 1 flaky in runs 47811179737 and 48164328766 (the two real-download tests: Edge exited by itself or died on the first download). Addressed in ADR 0017, awaiting the next run |
| [ ] GitHub Pages deployment succeeds | 🟡 | `deploy.yml` + live smoke test |
| [ ] README and docs complete | 🟢 | README (14 items), architecture, pif-format, gif-handling, viewer, privacy, compatibility, testing, development, limitations, 11 ADRs |
| [ ] Compatibility matrix contains only verified claims | 🟢 | measured cells carry evidence; the rest `TBD` / `Unknown` |
| [ ] No CLI executable or CLI interface exists | 🟢 | no `[[bin]]`, no `main.rs`, no `bin` in `package.json`, CI rejects executables in `dist`; `tools/` caveat in `limitations.md` |
