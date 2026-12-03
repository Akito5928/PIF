import { describeError } from "../converter/errors";
import type { PifError, Warning } from "../converter/types";

export function ErrorBanner({ error, onRetry }: { error: PifError; onRetry?: () => void }): JSX.Element {
  const d = describeError(error);
  return (
    <div className="banner error" role="alert" data-testid="error-banner">
      <p className="banner-title" data-testid="error-message">
        {d.message}
      </p>
      <p>{d.next}</p>
      {d.detail && (
        <details>
          <summary>Technical details</summary>
          <code>{d.detail}</code>
        </details>
      )}
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Start over
        </button>
      )}
    </div>
  );
}

export function WarningList({ warnings }: { warnings: Warning[] }): JSX.Element | null {
  if (warnings.length === 0) return null;
  return (
    <ul className="banner warn" role="status" data-testid="warnings">
      {warnings.map((w) => (
        <li key={w.code} data-code={w.code}>
          {w.message}
          {w.count > 1 && w.code !== "large_page_count" ? ` (${w.count} frames)` : ""}
        </li>
      ))}
    </ul>
  );
}
