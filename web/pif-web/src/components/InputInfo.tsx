import type { GifAnalysis } from "../converter/types";
import type { Source } from "../state/appState";
import { formatBytes, formatDuration, formatFps, formatLoop } from "../utils/format";
import { PreviewCanvas } from "./PreviewCanvas";

export function InputInfo({ source, a }: { source: Source; a: GifAnalysis }): JSX.Element {
  const rows: [string, string][] = [
    ["File", source.name],
    ["Size", formatBytes(a.fileSize)],
    ["Canvas", `${a.canvasWidth} x ${a.canvasHeight} px`],
    ["Frames", String(a.frameCount)],
    ["Total time", formatDuration(a.totalDurationMs)],
    ["Average rate", `${formatFps(a.averageFps)} (reference only)`],
    ["Loop", formatLoop(a.loop)],
    ["Transparency", a.hasTransparencyHint ? "Present" : "None declared"],
    ["PDF pages", String(a.estimatedPages)],
    ["Page image", `${a.outputWidth} x ${a.outputHeight} px`],
    ["Memory estimate", `${formatBytes(a.memory.totalBytes)} of ${formatBytes(a.memory.limitBytes)}`],
  ];
  return (
    <div className="card input-info" data-testid="input-info">
      <PreviewCanvas blob={source.blob} label={`First frame of ${source.name}`} />
      <dl className="facts">
        {rows.map(([k, v]) => (
          <div key={k} className="fact">
            <dt>{k}</dt>
            <dd data-testid={`fact-${k.toLowerCase().replace(/\s+/g, "-")}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
