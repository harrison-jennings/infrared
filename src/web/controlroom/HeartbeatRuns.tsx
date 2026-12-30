import type { HeartbeatRunView } from "../../shared/api";
import { HeartIcon } from "../components/HeartIcon";
import { heartOf, runLabels, runsSummary, runWords, stripLabels } from "./heartbeat-words";

/**
 * A heartbeat's history, oldest first: a strip with a cell each time it was due, a line counting
 * them, then the newest few in words, the newest failure with its error lines. The strip is hidden
 * from screen readers: the summary and the list say the same.
 */
export function HeartbeatRuns({
  runs,
  now,
  shown = 4,
}: {
  runs: readonly HeartbeatRunView[];
  now: number;
  /** How many of the newest runs to list. */
  shown?: number;
}) {
  if (runs.length === 0) {
    return <p className="hb-summary">Nothing reported yet.</p>;
  }
  const labels = stripLabels(runs);
  const names = runLabels(runs);
  const recent = runs
    .map((run, index) => ({ run, name: names[index] ?? "" }))
    .reverse()
    .slice(0, shown);
  const failed = recent.find(({ run }) => run.state === "failed" && run.errors.length > 0)?.run;
  return (
    <>
      <ol className="nd-sched-strip hb-strip" aria-hidden="true">
        {runs.map((run, index) => (
          <li key={run.due} data-tone={heartOf(run.state)}>
            <i />
            <span>{labels[index]}</span>
          </li>
        ))}
      </ol>
      <p className="hb-summary">{runsSummary(runs)}</p>
      <ul className="nd-list hb-runs">
        {recent.map(({ run, name }) => (
          <li key={run.due} className="nd-li" data-errors={run === failed}>
            <span className="nd-run" data-tone={heartOf(run.state)}>
              <HeartIcon state={heartOf(run.state)} className="state-icon heart" />
              <span className="nd-run-text">{name}</span>
            </span>
            <span className="nd-run-meta">{runWords(run, now)}</span>
            {/* The newest failure's error lines, under the time that reported them. */}
            {run === failed ? (
              <pre className="nd-log hb-errors">{run.errors.join("\n")}</pre>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
