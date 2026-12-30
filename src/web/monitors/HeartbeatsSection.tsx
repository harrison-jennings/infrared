import { Link } from "react-router";
import type { HeartbeatSummary } from "../../shared/api";
import { HeartIcon } from "../components/HeartIcon";
import { StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { heartbeatLink } from "../topology/node-link";
import { heartOf, onTimeWords, rowState, scheduleText } from "../controlroom/heartbeat-words";

/** A heartbeat's monitor-like status, for the page's Status filter. */
export function heartbeatFilterOf(
  heartbeat: HeartbeatSummary,
  now: number,
): "outage" | "suspect" | "operational" | "unknown" {
  const { tone } = rowState(heartbeat.line, now);
  return tone === "running" || tone === "none" ? "unknown" : tone;
}

function Tile({ heartbeat }: { heartbeat: HeartbeatSummary }) {
  return (
    <span className="site-icon hb-tile" data-heart={heartbeat.line.state}>
      <HeartIcon state={heartbeat.line.state} />
    </span>
  );
}

function State({ heartbeat, now }: { heartbeat: HeartbeatSummary; now: number }) {
  const state = rowState(heartbeat.line, now);
  return (
    <span className="state-word" data-tone={state.tone}>
      <StateIcon tone={state.tone} />
      {state.word}
      <small>{state.detail}</small>
    </span>
  );
}

/** Each time it was due in the last 14 days as a bar, newest last; hidden, since the words say the same. */
function Bars({ heartbeat }: { heartbeat: HeartbeatSummary }) {
  if (heartbeat.bars.length === 0) return <span className="muted-note">Nothing reported yet</span>;
  return (
    <ol className="hb-bars" aria-hidden="true">
      {heartbeat.bars.map((bar) => (
        <li key={bar.due} data-tone={heartOf(bar.state)} />
      ))}
    </ol>
  );
}

/**
 * The Monitors page's heartbeats: each one's newest run, how it did each time it was due in the last 14 days,
 * its schedule and its last report. Each opens its panel over the page.
 */
export function HeartbeatsSection({
  heartbeats,
  total,
  narrow,
  now,
}: {
  /** The heartbeats the page's filters leave. */
  heartbeats: readonly HeartbeatSummary[];
  /** How many there are in all. */
  total: number;
  narrow: boolean;
  now: number;
}) {
  return (
    <section className="hb-section" aria-labelledby="hb-heading">
      <div className="hb-section-head">
        <h2 id="hb-heading">Heartbeats</h2>
        <span className="muted-note">
          {total === 1 ? "1 heartbeat" : `${String(total)} heartbeats`} · scheduled jobs that report
          their runs
        </span>
      </div>
      {narrow ? (
        <div className="monitor-rows">
          <div className="mrow-grid mrow-head" aria-hidden="true">
            <span />
            <span>Heartbeat</span>
            <span className="num">On time</span>
            <span className="num">Last</span>
          </div>
          {heartbeats.length === 0 ? (
            <p className="mrow-empty">No heartbeats match these filters.</p>
          ) : (
            <ul className="mrow-list">
              {heartbeats.map((heartbeat) => {
                const onTime = onTimeWords(heartbeat.counts);
                const state = rowState(heartbeat.line, now);
                return (
                  <li key={heartbeat.id}>
                    <Link
                      to={heartbeatLink(heartbeat.id)}
                      className="mrow-grid mrow hb-row"
                      data-tone={state.tone}
                    >
                      <Tile heartbeat={heartbeat} />
                      <span className="mrow-title">
                        <span className="mrow-host hb-who">{heartbeat.label}</span>
                        <State heartbeat={heartbeat} now={now} />
                      </span>
                      <Bars heartbeat={heartbeat} />
                      <span className="mrow-num">
                        <span className="visually-hidden">On time </span>
                        {onTime.share}
                        <span className="visually-hidden">, {onTime.reported}</span>
                      </span>
                      <span className="mrow-num">
                        <span className="visually-hidden">, last report </span>
                        {heartbeat.lastReportAt === null ? (
                          "—"
                        ) : (
                          <RelativeTime iso={heartbeat.lastReportAt} />
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="card table-card">
          <table className="monitor-table hb-table">
            <colgroup>
              <col className="col-w-status" />
              <col />
              <col className="col-w-uptime" />
              <col className="col-w-trend" />
              <col />
              <col className="col-w-last" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Heartbeat</th>
                <th scope="col" className="num">
                  On time
                </th>
                <th scope="col" className="col-trend">
                  Schedule
                </th>
                <th scope="col">
                  Last 14 days{" "}
                  <span className="muted-note th-byline">a bar each time it was due</span>
                </th>
                <th scope="col" className="num col-last">
                  Last report
                </th>
              </tr>
            </thead>
            <tbody>
              {heartbeats.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No heartbeats match these filters.
                  </td>
                </tr>
              ) : (
                heartbeats.map((heartbeat) => {
                  const onTime = onTimeWords(heartbeat.counts);
                  return (
                    <tr key={heartbeat.id}>
                      <td>
                        <State heartbeat={heartbeat} now={now} />
                      </td>
                      <th scope="row">
                        <Link to={heartbeatLink(heartbeat.id)} className="who row-link">
                          <Tile heartbeat={heartbeat} />
                          <span className="who-text">
                            <span className="who-host hb-who">{heartbeat.label}</span>
                            <span className="who-project">
                              {heartbeat.projectLabel} · {heartbeat.nodeLabel}
                            </span>
                          </span>
                        </Link>
                      </th>
                      <td className="num">
                        <span className="avail-cell">
                          <span className="mono">{onTime.share}</span>
                          <span className="avail-checks">{onTime.reported}</span>
                        </span>
                      </td>
                      <td className="col-trend">
                        <span className="hb-sched">
                          <span>{scheduleText(heartbeat)}</span>
                          {heartbeat.cron === null ? null : (
                            <span className="mono">{heartbeat.cron}</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <Bars heartbeat={heartbeat} />
                      </td>
                      <td className="num mono muted-cell col-last">
                        {heartbeat.lastReportAt === null ? (
                          "—"
                        ) : (
                          <RelativeTime iso={heartbeat.lastReportAt} />
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
