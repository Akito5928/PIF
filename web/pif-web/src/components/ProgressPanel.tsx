import { STAGE_LABELS, type ProgressStage } from "../converter/protocol";

interface Props {
  stage: ProgressStage;
  completed: number;
  total: number;
  onCancel: () => void;
}

export function ProgressPanel({ stage, completed, total, onCancel }: Props): JSX.Element {
  const perFrame = stage === "encoding";
  const pct = perFrame && total > 0 ? Math.round((completed / total) * 100) : stage === "validating" ? 0 : perFrame ? 0 : 100;
  return (
    <div className="card progress-panel" data-testid="progress">
      <p className="progress-stage" role="status" aria-live="polite">
        {STAGE_LABELS[stage]}
        {perFrame ? ` (${completed} / ${total} frames)` : ""}
      </p>
      <div className="progress-track" role="progressbar" aria-label="Conversion progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <button type="button" className="btn" onClick={onCancel} data-testid="cancel-button">
        Cancel
      </button>
    </div>
  );
}
