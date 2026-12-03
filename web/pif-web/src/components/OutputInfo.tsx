import type { PifSummary } from "../converter/types";
import type { PdfSession } from "../viewer/pdfSession";
import { formatBytes, formatDuration, formatLoop } from "../utils/format";
import { NOTICE_NATIVE_PLAYBACK } from "./Viewer";

interface Props {
  summary: PifSummary | null;
  session: PdfSession;
  onDownload: () => void;
  onReset: () => void;
  onChangeSettings: () => void;
}

export function OutputInfo({ summary, session, onDownload, onReset, onChangeSettings }: Props): JSX.Element {
  const rows: [string, string][] = summary
    ? [
        ["Pages", String(summary.frameCount)],
        ["PDF size", formatBytes(summary.outputSizeBytes)],
        ["Total time", formatDuration(summary.totalDurationMs)],
        ["Loop", formatLoop(summary.loop)],
        ["Page images", `${summary.pngFrames} PNG, ${summary.jpegFrames} JPEG`],
        ["Transparent pages", String(summary.transparentFrames)],
        ["Page size", `${summary.pageWidthPt} x ${summary.pageHeightPt} pt`],
      ]
    : [
        ["Pages", String(session.pageCount)],
        ["Timing", session.timingSource === "pif" ? "From PIF metadata" : "Default 100 ms per page"],
        ["Page size", `${Math.round(session.pageWidthPt)} x ${Math.round(session.pageHeightPt)} pt`],
      ];
  return (
    <div className="card output-info" data-testid="output-info">
      {summary && (
        <h2 className="success" data-testid="success-message">
          Your GIF has successfully become an unreasonable PDF.
        </h2>
      )}
      <dl className="facts">
        {rows.map(([k, v]) => (
          <div key={k} className="fact">
            <dt>{k}</dt>
            <dd data-testid={`out-${k.toLowerCase().replace(/\s+/g, "-")}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="row">
        <button type="button" className="btn primary" onClick={onDownload} data-testid="download-button">
          Download PDF
        </button>
        {summary && (
          <button type="button" className="btn" onClick={onChangeSettings} data-testid="change-settings-button">
            Change settings
          </button>
        )}
        <button type="button" className="btn" onClick={onReset} data-testid="reset-button">
          Start over
        </button>
      </div>
      <p className="hint" data-testid="native-note">
        {NOTICE_NATIVE_PLAYBACK} The downloaded file is a regular PDF: every frame is a normal page.
      </p>
    </div>
  );
}
