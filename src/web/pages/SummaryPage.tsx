import { Link, useSearchParams } from "react-router";
import {
  type HeartbeatStatsResponse,
  type IncidentsResponse,
  type MonitorStatsResponse,
  type MonitorSummary,
  STATS_WINDOWS,
  type StatsWindow,
} from "../../shared/api";
import { useApi } from "../api";
import { Loadable } from "../components/Loadable";
import { Segmented } from "../components/Segmented";
import { heartbeatTally } from "../controlroom/heartbeat-words";
import { REASON_LABELS } from "../format";
import { durationText, incidentMinutes, median } from "../incidents/format";
import { formatUptime, statsQuery, WINDOW_LABELS, WINDOWS } from "../monitors/format";

const DATE = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

function isWindow(value: string | null): value is StatsWindow {
  return value !== null && (STATS_WINDOWS as readonly string[]).includes(value);
}

/**
 * A summary of every monitor over a window, laid out to print or save as a PDF: availability, checks
 * passed, incidents and time in them, then each incident.
 */
export function SummaryPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("window");
  const range: StatsWindow = isWindow(requested) ? requested : "30d";
  const monitors = useApi<MonitorSummary[]>("/api/monitors");
  const stats = useApi<MonitorStatsResponse>(`/api/monitors/stats?${statsQuery(range)}`);
  const incidents = useApi<IncidentsResponse>("/api/incidents");
  const heartbeats = useApi<HeartbeatStatsResponse>(`/api/heartbeats/stats?${statsQuery(range)}`);
  const labels = WINDOW_LABELS[range];
  // Only once they cover the range chosen.
  const shownHeartbeats = heartbeats.data?.window === range ? heartbeats.data.heartbeats : [];

  return (
    <div className="summary-page">
      <header className="page-head summary-head">
        <div>
          <h1>Summary, last {labels.long}</h1>
          <p className="page-sub">
            {stats.data === undefined ? null : (
              <span>
                {DATE.format(
                  Date.parse(stats.data.monitors[0]?.buckets[0]?.start ?? stats.data.end),
                )}{" "}
                to {DATE.format(Date.parse(stats.data.end))}
              </span>
            )}
            <span>Generated {DATE_TIME.format(new Date())}</span>
          </p>
        </div>
        <div className="summary-actions no-print">
          <Segmented
            label="Time range"
            value={range}
            onChange={(value) => {
              setParams({ window: value }, { replace: true });
            }}
            options={WINDOWS.map((value) => ({ value, label: WINDOW_LABELS[value].short }))}
          />
          <button
            type="button"
            className="summary-print"
            onClick={() => {
              window.print();
            }}
          >
            Print or save as PDF
          </button>
        </div>
      </header>

      <Loadable state={stats}>
        {(data) => (
          <Loadable state={monitors}>
            {(all) => {
              const byId = new Map(all.map((monitor) => [monitor.id, monitor]));
              // Only monitors with figures, so the built-in drill never appears.
              const counted = new Set(data.monitors.map((entry) => entry.monitorId));
              const from = Date.parse(data.monitors[0]?.buckets[0]?.start ?? data.end);
              const to = Date.parse(data.end) + 60_000;
              const inRange = [
                ...(incidents.data?.open ?? []),
                ...(incidents.data?.recovered ?? []),
              ]
                .filter(
                  (incident) =>
                    Date.parse(incident.openedAt) < to &&
                    (incident.recoveredAt === null || Date.parse(incident.recoveredAt) > from) &&
                    counted.has(incident.monitorId),
                )
                .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
              const known = data.monitors.flatMap((entry) =>
                entry.availability === null ? [] : [entry.availability],
              );
              const average =
                known.length === 0
                  ? null
                  : known.reduce((sum, value) => sum + value, 0) / known.length;
              const down = data.monitors.reduce((sum, entry) => sum + entry.downMinutes, 0);
              const recovery = median(
                inRange
                  .filter((incident) => incident.recoveredAt !== null)
                  .map((incident) => incidentMinutes(incident, to)),
              );
              return (
                <>
                  <dl className="summary-totals">
                    <div>
                      <dt>Average availability</dt>
                      <dd className="mono">{formatUptime(average)}</dd>
                    </div>
                    <div>
                      <dt>Incidents</dt>
                      <dd className="mono">{inRange.length}</dd>
                    </div>
                    <div>
                      <dt>Time in incidents</dt>
                      <dd className="mono">{down === 0 ? "None" : durationText(down)}</dd>
                    </div>
                    <div>
                      <dt>Median time to recover</dt>
                      <dd className="mono">{recovery === null ? "—" : durationText(recovery)}</dd>
                    </div>
                  </dl>

                  <section aria-labelledby="summary-monitors">
                    <h2 id="summary-monitors">Monitors</h2>
                    <table className="summary-table">
                      <thead>
                        <tr>
                          <th scope="col">Monitor</th>
                          <th scope="col" className="num">
                            Availability
                          </th>
                          <th scope="col" className="num">
                            Checks passed
                          </th>
                          <th scope="col" className="num">
                            Incidents
                          </th>
                          <th scope="col" className="num">
                            In incidents
                          </th>
                          <th scope="col" className="num">
                            Median response
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.monitors.map((entry) => {
                          const monitor = byId.get(entry.monitorId);
                          return (
                            <tr key={entry.monitorId}>
                              <th scope="row" className="stack-main">
                                <span className="summary-host">
                                  {monitor === undefined
                                    ? entry.monitorId
                                    : new URL(monitor.url).host}
                                </span>
                                <span className="summary-project">{monitor?.projectLabel}</span>
                              </th>
                              <td className="num mono stack-aside">
                                {formatUptime(entry.availability)}
                              </td>
                              <td className="num mono" data-label="Checks passed">
                                {formatUptime(entry.uptime)}
                              </td>
                              <td className="num mono" data-label="Incidents">
                                {entry.incidents}
                              </td>
                              <td className="num mono" data-label="In incidents">
                                {entry.downMinutes === 0 ? "—" : durationText(entry.downMinutes)}
                              </td>
                              <td className="num mono" data-label="Median response">
                                {entry.medianMs === null
                                  ? "—"
                                  : `${range === "1h" ? "" : "≈"}${String(entry.medianMs)} ms`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </section>

                  {shownHeartbeats.length === 0 ? null : (
                    <section aria-labelledby="summary-heartbeats">
                      <h2 id="summary-heartbeats">Heartbeats</h2>
                      <table className="summary-table">
                        <thead>
                          <tr>
                            <th scope="col">Heartbeat</th>
                            <th scope="col" className="num">
                              On time
                            </th>
                            <th scope="col" className="num">
                              Late
                            </th>
                            <th scope="col" className="num">
                              Missed
                            </th>
                            <th scope="col" className="num">
                              Failed
                            </th>
                            <th scope="col" className="num">
                              Incidents
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {shownHeartbeats.map((entry) => {
                            const tally = heartbeatTally(entry.counts);
                            return (
                              <tr key={entry.id}>
                                <th scope="row" className="stack-main">
                                  <span className="summary-host hb-who">{entry.label}</span>
                                  <span className="summary-project">{entry.projectLabel}</span>
                                </th>
                                <td className="num mono stack-aside">
                                  {tally.share === null ? (
                                    "None yet"
                                  ) : (
                                    <>
                                      {formatUptime(tally.share)}
                                      <span className="summary-of">
                                        {tally.onTime} of {tally.due}
                                      </span>
                                    </>
                                  )}
                                </td>
                                <td className="num mono" data-label="Late">
                                  {tally.late}
                                </td>
                                <td className="num mono" data-label="Missed">
                                  {tally.missed}
                                </td>
                                <td className="num mono" data-label="Failed">
                                  {tally.failed}
                                </td>
                                <td className="num mono" data-label="Incidents">
                                  {entry.incidents}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </section>
                  )}

                  <section aria-labelledby="summary-incidents">
                    <h2 id="summary-incidents">Incidents</h2>
                    {inRange.length === 0 ? (
                      <p className="summary-empty">No incidents in the last {labels.long}.</p>
                    ) : (
                      <table className="summary-table">
                        <thead>
                          <tr>
                            <th scope="col">Opened</th>
                            <th scope="col">Monitor</th>
                            <th scope="col">Reason</th>
                            <th scope="col" className="num">
                              Lasted
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {inRange.map((incident) => (
                            <tr key={incident.id}>
                              <td className="mono" data-label="Opened">
                                {DATE_TIME.format(Date.parse(incident.openedAt))}
                              </td>
                              <th scope="row" className="stack-main">
                                <Link to={`/incidents/${incident.id}`}>
                                  {incident.host ?? incident.monitorLabel}
                                </Link>
                              </th>
                              <td data-label="Reason">{REASON_LABELS[incident.openingReason]}</td>
                              <td className="num mono stack-aside">
                                {incident.recoveredAt === null
                                  ? "Still open"
                                  : durationText(incidentMinutes(incident, to))}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  <p className="summary-note">
                    Availability is the share of time a monitor wasn&rsquo;t in an incident, from
                    its first check in the range. Checks passed counts every check, including single
                    failures that never opened an incident.
                    {range === "1h" ? "" : " Response times are approximate."}
                    {shownHeartbeats.length === 0
                      ? ""
                      : " Heartbeats are separate from availability: on time counts the times each was due that it reported a pass within its grace period."}
                  </p>
                </>
              );
            }}
          </Loadable>
        )}
      </Loadable>
    </div>
  );
}
