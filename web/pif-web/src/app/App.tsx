import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ConversionFailed, ConverterClient, type ConvertHandle } from "../converter/client";
import { toPifError } from "../converter/errors";
import type { WorkerOptions } from "../converter/protocol";
import { CLIENT_MAX_INPUT_BYTES, type ConvertSettings, type PifError } from "../converter/types";
import { DropZone } from "../components/DropZone";
import { InputInfo } from "../components/InputInfo";
import { ErrorBanner, WarningList } from "../components/Messages";
import { OutputInfo } from "../components/OutputInfo";
import { ProgressPanel } from "../components/ProgressPanel";
import { SettingsPanel } from "../components/SettingsPanel";
import { Viewer } from "../components/Viewer";
import { canConvert, initialState, reducer, type Source } from "../state/appState";
import { formatBytes, pdfDownloadName } from "../utils/format";
import { closePdfSession, openPdfSession, type PdfSession } from "../viewer/pdfSession";

const SAMPLES: { file: string; label: string }[] = [
  { file: "sample-bounce.gif", label: "Bouncing square" },
  { file: "transparent.gif", label: "Transparent frames" },
  { file: "partial-frame.gif", label: "Partial frames" },
  { file: "variable-duration.gif", label: "Variable timing" },
  { file: "high-frame-count.gif", label: "120 frames" },
];

const MAX_PDF_OPEN_BYTES = 100 * 1024 * 1024;

function workerOptions(s: ConvertSettings, name: string): WorkerOptions {
  return { maxWidth: s.maxWidth, background: s.background, originalFileName: name, createdUnixMs: Date.now() };
}

function pifErr(code: string, detail = ""): PifError {
  return { code, message: "", detail };
}

export function App(): JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [session, setSession] = useState<PdfSession | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const client = useMemo(() => new ConverterClient(), []);
  const job = useRef(0);
  const handle = useRef<ConvertHandle | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sessionRef = useRef<PdfSession | null>(null);

  /**
   * Every action that replaces what is on screen (pick a file, sample, PDF, Start over) takes a new `epoch`.
   * Work that finishes after a newer action started is discarded, and all state changes of an action
   * happen synchronously inside its event handler. Nothing may `await` between "the user acted" and
   * "the state reflects it": a file picked while an old PDF was still being torn down used to be wiped
   * by the late-finishing reset (found with a real browser, see docs/decisions/0013).
   */
  const epoch = useRef(0);

  // Test hook (only with ?pifTest): lets the browser tests read the PDF without a browser download.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has("pifTest")) return;
    const w = window as unknown as { __pifPdfBlob?: () => Blob | null };
    w.__pifPdfBlob = () => sessionRef.current?.blob ?? null;
    return () => {
      delete w.__pifPdfBlob;
    };
  }, []);

  /** Detaches the current PDF session from the UI immediately; PDF.js is released in the background. */
  const releaseSession = useCallback((): void => {
    const s = sessionRef.current;
    sessionRef.current = null;
    setSession(null);
    void closePdfSession(s);
  }, []);

  const analyze = useCallback(
    async (source: Source, settings: ConvertSettings): Promise<void> => {
      const my = ++job.current;
      let buf: ArrayBuffer;
      try {
        buf = await source.blob.arrayBuffer();
      } catch {
        if (job.current === my) dispatch({ type: "analysis-failed", error: pifErr("file_read_failed") });
        return;
      }
      try {
        const analysis = await client.analyze(buf, workerOptions(settings, source.name));
        if (job.current === my) dispatch({ type: "analysis-ok", analysis });
      } catch (e) {
        if (job.current !== my) return;
        dispatch({ type: "analysis-failed", error: e instanceof ConversionFailed ? e.pif : toPifError(e) });
      }
    },
    [client],
  );

  const handleBlob = useCallback(
    (blob: Blob, name: string): void => {
      epoch.current += 1;
      releaseSession();
      const source: Source = { name, size: blob.size, blob };
      dispatch({ type: "file-selected", source });
      if (blob.size > CLIENT_MAX_INPUT_BYTES) {
        job.current += 1;
        dispatch({ type: "analysis-failed", error: pifErr("file_too_large", `${formatBytes(blob.size)}`) });
        return;
      }
      void analyze(source, stateRef.current.settings);
    },
    [analyze, releaseSession],
  );

  const openSample = useCallback(
    async (file: string): Promise<void> => {
      const my = ++epoch.current;
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}samples/${file}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const blob = await r.blob();
        if (epoch.current !== my) return; // the user did something else while the sample was loading
        handleBlob(blob, file);
      } catch (e) {
        if (epoch.current !== my) return;
        releaseSession();
        dispatch({ type: "file-selected", source: { name: file, size: 0, blob: new Blob() } });
        dispatch({ type: "analysis-failed", error: pifErr("file_read_failed", String(e).slice(0, 120)) });
      }
    },
    [releaseSession, handleBlob],
  );

  const openExternalPdf = useCallback(
    async (file: File): Promise<void> => {
      const my = ++epoch.current;
      releaseSession();
      job.current += 1;
      dispatch({ type: "file-selected", source: { name: file.name, size: file.size, blob: file } });
      if (file.size > MAX_PDF_OPEN_BYTES) {
        dispatch({ type: "analysis-failed", error: pifErr("file_too_large", formatBytes(file.size)) });
        return;
      }
      try {
        const s = await openPdfSession(new Uint8Array(await file.arrayBuffer()));
        if (epoch.current !== my) {
          void closePdfSession(s); // superseded while it was opening
          return;
        }
        sessionRef.current = s;
        setSession(s);
        dispatch({ type: "convert-done", summary: null });
      } catch (e) {
        if (epoch.current !== my) return;
        dispatch({ type: "analysis-failed", error: pifErr("pdf_open_failed", String(e).slice(0, 160)) });
      }
    },
    [releaseSession],
  );

  const onSettings = (s: ConvertSettings, customColor?: string): void => {
    const st = stateRef.current;
    dispatch({ type: "settings", settings: s, customColor });
    if (st.source && (st.phase === "ready" || st.phase === "error")) void analyze(st.source, s);
  };

  const startConvert = async (): Promise<void> => {
    const st = stateRef.current;
    if (!canConvert(st) || !st.source) return;
    const my = ++job.current;
    dispatch({ type: "convert-started" });
    try {
      const buf = await st.source.blob.arrayBuffer();
      const delay = Number(new URLSearchParams(location.search).get("pifTestStepDelayMs") ?? 0) || undefined;
      const h = client.convert(
        buf,
        workerOptions(st.settings, st.source.name),
        (stage, completed, total) => {
          if (job.current === my) dispatch({ type: "progress", stage, completed, total });
        },
        delay,
      );
      handle.current = h;
      const { pdfBytes, summary } = await h.promise;
      if (job.current !== my) return;
      handle.current = null;
      let s: PdfSession;
      try {
        s = await openPdfSession(new Uint8Array(pdfBytes));
      } catch (e) {
        throw new ConversionFailed(pifErr("pdf_validation_failed", `PDF.js could not open the result: ${String(e).slice(0, 120)}`));
      }
      if (job.current !== my) {
        void closePdfSession(s);
        return;
      }
      if (s.pageCount !== summary.frameCount) {
        void closePdfSession(s);
        throw new ConversionFailed(pifErr("pdf_validation_failed", `PDF.js found ${s.pageCount} pages, expected ${summary.frameCount}`));
      }
      sessionRef.current = s;
      setSession(s);
      dispatch({ type: "convert-done", summary });
    } catch (e) {
      if (job.current !== my) return;
      handle.current = null;
      const err = e instanceof ConversionFailed ? e.pif : toPifError(e);
      dispatch(err.code === "cancelled" ? { type: "convert-cancelled" } : { type: "convert-failed", error: err });
    }
  };

  const cancel = (): void => handle.current?.cancel();

  const reset = (): void => {
    epoch.current += 1;
    job.current += 1;
    handle.current?.cancel();
    handle.current = null;
    client.terminate(); // frees every WASM buffer; a new worker starts on demand
    releaseSession();
    dispatch({ type: "reset" });
    setResetKey((k) => k + 1);
  };

  const changeSettings = (): void => {
    epoch.current += 1;
    releaseSession();
    dispatch({ type: "reopen-settings" });
  };

  const download = (): void => {
    const s = sessionRef.current;
    if (!s) return;
    const url = URL.createObjectURL(s.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = pdfDownloadName(stateRef.current.source?.name ?? "animation.gif");
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const busy = state.phase === "analyzing" || state.phase === "converting";
  const a = state.analysis;
  const memoryError: PifError | null =
    a && a.memory.exceedsLimit
      ? pifErr("memory_limit", `estimated ${formatBytes(a.memory.totalBytes)}, safe limit ${formatBytes(a.memory.limitBytes)}`)
      : null;
  const warnings = state.summary?.warnings ?? a?.warnings ?? [];

  return (
    <>
      <header className="masthead">
        <h1 className="brand">PIF</h1>
        <p className="tagline">Turn a GIF into a PDF that plays.</p>
        <p className="privacy" data-testid="privacy">
          Your GIF is processed entirely in this browser. The file is not uploaded to a server.
        </p>
      </header>

      <main className="page">
        <section aria-labelledby="pick-h" className="block">
          <h2 id="pick-h" className="section-title">
            1. Pick a GIF
          </h2>
          <DropZone onFile={(f) => handleBlob(f, f.name)} disabled={busy} resetKey={resetKey} />
          <div className="row samples">
            <span className="muted">No GIF at hand? Try</span>
            {SAMPLES.map((s) => (
              <button key={s.file} type="button" className="chip" disabled={busy} onClick={() => void openSample(s.file)} data-testid={`sample-${s.file.replace(".gif", "")}`}>
                {s.label}
              </button>
            ))}
          </div>
          <label className="link-file">
            <span>Open an existing PDF in the Viewer</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              data-testid="pdf-input"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void openExternalPdf(f);
                e.target.value = "";
              }}
            />
          </label>
        </section>

        {state.phase === "analyzing" && (
          <p className="status" role="status" data-testid="analyzing">
            Reading the GIF...
          </p>
        )}

        {state.source && a && state.phase !== "empty" && <InputInfo source={state.source} a={a} />}

        {state.phase === "error" && state.error && <ErrorBanner error={state.error} onRetry={reset} />}
        {memoryError && state.phase !== "converting" && state.phase !== "done" && <ErrorBanner error={memoryError} />}
        {state.info && (
          <p className="banner info" role="status" data-testid="info-message">
            {state.info}
          </p>
        )}
        <WarningList warnings={warnings} />

        {a && state.phase !== "done" && (
          <section aria-labelledby="conv-h" className="block">
            <h2 id="conv-h" className="section-title">
              2. Convert
            </h2>
            <SettingsPanel settings={state.settings} customColor={state.customColor} disabled={busy} onChange={onSettings} />
            <div className="row">
              <button type="button" className="btn primary big" disabled={!canConvert(state)} onClick={() => void startConvert()} data-testid="convert-button">
                Convert to PDF
              </button>
              <button type="button" className="btn" onClick={reset} disabled={state.phase === "converting"} data-testid="reset-button-top">
                Start over
              </button>
            </div>
          </section>
        )}

        {state.phase === "converting" && state.progress && (
          <ProgressPanel stage={state.progress.stage} completed={state.progress.completed} total={state.progress.total} onCancel={cancel} />
        )}

        {state.phase === "done" && session && (
          <section aria-labelledby="out-h" className="block">
            <h2 id="out-h" className="section-title">
              3. Your PDF
            </h2>
            <OutputInfo summary={state.summary} session={session} onDownload={download} onReset={reset} onChangeSettings={changeSettings} />
            <Viewer key={session.blob.size + ":" + session.pageCount} session={session} />
          </section>
        )}
      </main>

      <footer className="foot">
        <span>PIF Web 1.1</span>
        <span>Runs locally. No account, no upload, no analytics.</span>
      </footer>
    </>
  );
}
