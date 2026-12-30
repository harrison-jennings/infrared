import type { CheckRecord } from "../../shared/api";
import { checkStats } from "../format";

const WIDTH = 240;
const HEIGHT = 40;

/**
 * Latency of successful checks over time, with failed checks marked along the bottom. The
 * accessible label states the same information in words.
 */
export function Sparkline({ checks, label }: { checks: readonly CheckRecord[]; label: string }) {
  const stats = checkStats(checks);
  const description =
    stats.total === 0
      ? `${label}: no checks yet`
      : `${label}: ${String(stats.total)} checks, ${String(stats.failures)} failed, median latency ${
          stats.medianLatency === null ? "unknown" : `${String(stats.medianLatency)} ms`
        }`;

  if (checks.length === 0) {
    return (
      <svg
        className="sparkline"
        role="img"
        aria-label={description}
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      />
    );
  }

  const max = Math.max(
    1,
    ...checks.map((check) => (check.outcome === "success" ? (check.latencyMs ?? 0) : 0)),
  );
  const x = (index: number) =>
    checks.length === 1 ? WIDTH / 2 : (index / (checks.length - 1)) * WIDTH;
  const y = (latency: number) => HEIGHT - 6 - (latency / max) * (HEIGHT - 10);
  const points = checks
    .flatMap((check, index) =>
      check.outcome === "success" && check.latencyMs !== null
        ? [`${x(index).toFixed(1)},${y(check.latencyMs).toFixed(1)}`]
        : [],
    )
    .join(" ");

  return (
    <svg
      className="sparkline"
      role="img"
      aria-label={description}
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
    >
      <polyline className="sparkline-line" points={points} fill="none" />
      {checks.map((check, index) =>
        check.outcome === "failure" ? (
          <rect
            key={check.runId}
            className="sparkline-failure"
            x={x(index) - 1}
            y={HEIGHT - 4}
            width={2}
            height={4}
          />
        ) : null,
      )}
    </svg>
  );
}
