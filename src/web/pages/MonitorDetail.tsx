import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import type {
  HeartbeatSummary,
  IncidentsResponse,
  IncidentSummary,
  MaintenanceResponse,
  MonitorDetail as MonitorDetailData,
  MonitorSummary,
  MonitorStatsDetail,
  StatsWindow,
} from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import { useApi, useNow } from "../api";
import { MaintenanceForm } from "../maintenance/MaintenanceForm";
import { MaintenanceBanner } from "../maintenance/MaintenanceSection";
import { sortWindows, windowDay, windowLength, windowTimes } from "../maintenance/format";
import { DRILL_ID } from "../../shared/drill";
import { DrillTag } from "../components/DrillTag";
import { Loadable } from "../components/Loadable";
import { Segmented } from "../components/Segmented";
import { SiteIcon } from "../components/SiteIcon";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { ALERT_PHRASES, stopwatch } from "../controlroom/status";
import {
  describeAssertion,
  describeCheck,
  formatDuration,
  REASON_LABELS,
  STATE_LABELS,
} from "../format";
import {
  dayLabel,
  formatUptime,
  statsQuery,
  statsRefreshMs,
  WINDOW_LABELS,
  WINDOWS,
} from "../monitors/format";
import { Approximately } from "../monitors/Ms";
import { CheckResultLine, useManualCheck } from "../monitors/CheckNow";
import { useCycleReload } from "../monitors/reload";
import { durationText } from "../incidents/format";
import { CertificateFactRows } from "../monitors/CertificateFacts";
import { DomainFactRows } from "../monitors/DomainFacts";
import { certificateWarningText, domainWarningText } from "../topology/delivery-words";
import { ResponseChart } from "../monitors/ResponseChart";
import { useStoredChoice } from "../preferences";
import { SUMMARY_POLL_MS } from "../summary";
import { OffsiteLink } from "../components/OffsiteLink";

const TONES: Record<RuntimeState, IconTone> = {
  operational: "operational",
  suspect: "suspect",
  degraded: "suspect",
  outage: "outage",
  maintenance: "maintenance",
  unknown: "none",
};
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function when(iso: string): string {
  const ms = Date.parse(iso);
  return `${dayLabel(ms)}, ${CLOCK.format(ms)}`;
}

function Tile({
  label,
  value,
  unit,
  note,
  tone,
  approximate = false,
}: {
  label: string;
  value: string;
  approximate?: boolean;
  unit?: string | undefined;
  note: string;
  tone?: "bad" | undefined;
}) {
  return (
    <div className="stat-tile" data-tone={tone}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        <Approximately when={approximate && value !== "—"} />
        {value}
        {unit === undefined ? null : <small>{unit}</small>}
      </span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

function IncidentRow({ incident, now }: { incident: IncidentSummary; now: number }) {
  const open = incident.status === "open";
  return (
    <li>
      <Link to={`/incidents/${incident.id}`} className="list-row">
        <span className="list-main">
          <span className="state-word" data-tone={open ? "outage" : "operational"}>
            <StateIcon tone={open ? "outage" : "operational"} />
            {REASON_LABELS[incident.openingReason]}
          </span>
          <span className="list-note">{when(incident.openedAt)}</span>
        </span>
        <span className="mono muted-cell">
          {open
            ? stopwatch(now - Date.parse(incident.openedAt))
            : incident.recoveredAt === null
              ? "—"
              : formatDuration(incident.openedAt, incident.recoveredAt)}
        </span>
      </Link>
    </li>
  );
}

export function MonitorDetail() {
  const { id = "" } = useParams();
  const now = useNow(1000);
  const [range, setRange] = useStoredChoice<StatsWindow>("infrared.monitor.window", WINDOWS, "24h");
  const monitor = useApi<MonitorDetailData>(`/api/monitors/${id}`, { pollMs: SUMMARY_POLL_MS });
  const checkNow = useManualCheck(id, {
    timeoutMs: monitor.data?.timeoutMs ?? 10_000,
    incidentOpen: (monitor.data?.state.openIncidentId ?? null) !== null,
    failuresToOpen: monitor.data?.incidentPolicy.failuresToOpen ?? 2,
    successesToRecover: monitor.data?.incidentPolicy.successesToRecover ?? 2,
  });
  const stats = useApi<MonitorStatsDetail>(`/api/monitors/${id}/stats?${statsQuery(range)}`);
  const incidents = useApi<IncidentsResponse>("/api/incidents", { pollMs: SUMMARY_POLL_MS });
  const maintenance = useApi<MaintenanceResponse>("/api/maintenance", { pollMs: SUMMARY_POLL_MS });
  const monitorList = useApi<MonitorSummary[]>("/api/monitors");
  // Heartbeats can be chosen for maintenance too, and windows name them.
  const heartbeatList = useApi<HeartbeatSummary[]>("/api/heartbeats");
  const heartbeatsById = useMemo(
    () => new Map((heartbeatList.data ?? []).map((heartbeat) => [heartbeat.id, heartbeat])),
    [heartbeatList.data],
  );
  const [scheduling, setScheduling] = useState(false);
  const monitorsById = useMemo(
    () => new Map((monitorList.data ?? []).map((item) => [item.id, item])),
    [monitorList.data],
  );
  // This monitor's windows: in progress, upcoming, then the last few completed.
  const windows = sortWindows(
    (maintenance.data?.windows ?? []).filter((window) => window.monitorIds.includes(id)),
  );
  const inWindow = (iso: string) =>
    (maintenance.data?.windows ?? []).some(
      (window) => window.monitorIds.includes(id) && window.startsAt <= iso && iso < window.endsAt,
    );
  useCycleReload(stats.reload, statsRefreshMs(range));
  const labels = WINDOW_LABELS[range];

  return (
    <Loadable state={monitor}>
      {(data) => {
        const host = new URL(data.url).host;
        const state = data.state.runtimeState;
        const mine = [...(incidents.data?.open ?? []), ...(incidents.data?.recovered ?? [])].filter(
          (incident) => incident.monitorId === data.id,
        );
        const openIncident = incidents.data?.open.find(
          (incident) => incident.monitorId === data.id,
        );
        const entry = stats.data;
        return (
          <div className="page-wide monitor-page">
            <nav className="crumbs" aria-label="Breadcrumb">
              <Link to="/monitors">Monitors</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{host}</span>
            </nav>
            <header className="page-head detail-head">
              <div>
                <h1 className="detail-title">
                  <SiteIcon icon={data.icon} />
                  <span className="mono-title">{host}</span>
                  {data.id === DRILL_ID ? <DrillTag /> : null}
                  <span className="state-pill" data-tone={TONES[state]}>
                    <StateIcon tone={TONES[state]} />
                    {!data.enabled
                      ? "Disabled"
                      : state === "maintenance"
                        ? "In maintenance"
                        : STATE_LABELS[state]}
                    {state === "outage" && data.state.since !== null ? (
                      <span className="mono">
                        {formatDuration(data.state.since, new Date(now).toISOString())}
                      </span>
                    ) : null}
                    {state === "maintenance" && data.state.maintenance !== null ? (
                      <span className="mono">
                        {formatDuration(new Date(now).toISOString(), data.state.maintenance.endsAt)}{" "}
                        left
                      </span>
                    ) : null}
                  </span>
                  {data.certificate?.warning == null ? null : (
                    <span className="state-pill" data-tone="attention">
                      <StateIcon tone="attention" />
                      {certificateWarningText(data.certificate.warning, now)}
                    </span>
                  )}
                  {(data.domain?.warnings ?? []).map((warning) => (
                    <span key={warning.kind} className="state-pill" data-tone="attention">
                      <StateIcon tone="attention" />
                      {domainWarningText(warning, now)}
                    </span>
                  ))}
                </h1>
                <p className="page-sub">
                  {data.id === DRILL_ID ? (
                    <span>{data.projectLabel}</span>
                  ) : (
                    <Link to={`/projects/${data.project}`}>{data.projectLabel}</Link>
                  )}
                  <span className="mono">GET {data.url}</span>
                  {checkNow.outcome !== null ? (
                    checkNow.outcome.kind === "result" ? (
                      <CheckResultLine outcome={checkNow.outcome} />
                    ) : (
                      <span>{checkNow.outcome.text}</span>
                    )
                  ) : data.latestCheck === null ? null : (
                    <span>
                      Last check <RelativeTime iso={data.latestCheck.checkedAt} />
                    </span>
                  )}
                </p>
              </div>
              <span className="detail-actions">
                {data.enabled ? (
                  <button
                    type="button"
                    className="button button-small"
                    disabled={monitorList.data === undefined}
                    onClick={() => {
                      setScheduling(true);
                    }}
                  >
                    Schedule maintenance
                  </button>
                ) : null}
                {checkNow.button}
                <OffsiteLink className="button button-small" href={data.url}>
                  Open the site
                  <svg
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  >
                    <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" />
                  </svg>
                </OffsiteLink>
              </span>
              {checkNow.announcement}
            </header>

            {scheduling && monitorList.data !== undefined ? (
              <MaintenanceForm
                monitors={monitorList.data}
                heartbeats={heartbeatList.data ?? []}
                monitorId={data.id}
                onClose={() => {
                  setScheduling(false);
                }}
                onSaved={() => {
                  setScheduling(false);
                  maintenance.reload();
                  monitor.reload();
                }}
              />
            ) : null}

            {windows.active.map((window) => (
              <MaintenanceBanner
                key={window.id}
                window={window}
                monitors={monitorsById}
                heartbeats={heartbeatsById}
                showMonitors={window.monitorIds.length > 1}
                onChanged={() => {
                  maintenance.reload();
                  monitor.reload();
                }}
              />
            ))}

            {openIncident === undefined ? null : (
              <Link to={`/incidents/${openIncident.id}`} className="open-banner">
                <StateIcon tone="outage" />
                <span className="open-banner-text">
                  <strong>Incident open · {REASON_LABELS[openIncident.openingReason]}</strong>
                  <span>
                    Opened {CLOCK.format(Date.parse(openIncident.openedAt))} after{" "}
                    {data.incidentPolicy.failuresToOpen} failed checks in a row ·{" "}
                    {ALERT_PHRASES[openIncident.alert]}
                  </span>
                </span>
                <span className="incident-timer">
                  <span className="incident-clock">
                    {stopwatch(now - Date.parse(openIncident.openedAt))}
                  </span>
                  <span className="incident-timer-label">Open for</span>
                </span>
              </Link>
            )}

            <div className="range-bar">
              <Segmented
                label="Time range"
                value={range}
                onChange={setRange}
                options={WINDOWS.map((value) => ({ value, label: WINDOW_LABELS[value].short }))}
              />
              <span className="muted-note">Everything below covers the last {labels.long}.</span>
            </div>

            <Loadable state={stats}>
              {() =>
                entry === undefined ? null : (
                  <>
                    <div className="stat-tiles">
                      <Tile
                        label="Availability"
                        value={formatUptime(entry.availability)}
                        note={
                          entry.downMinutes === 0
                            ? entry.maintenanceMinutes > 0
                              ? "Maintenance doesn’t count against it"
                              : "No time in an incident"
                            : `${durationText(entry.downMinutes)} in an incident`
                        }
                      />
                      <Tile
                        label="Checks passed"
                        value={formatUptime(entry.uptime)}
                        note={
                          entry.recentFailures[0] === undefined
                            ? `All ${entry.checks.toLocaleString()} passed`
                            : `${entry.failures.toLocaleString()} failed, most recent ${when(entry.recentFailures[0].checkedAt)}`
                        }
                      />
                      <Tile
                        label="Median response"
                        approximate={range !== "1h"}
                        value={entry.medianMs === null ? "—" : String(entry.medianMs)}
                        unit={entry.medianMs === null ? undefined : "ms"}
                        note={
                          range === "1h"
                            ? "Passing checks only"
                            : "Approximate, from passing checks"
                        }
                      />
                      <Tile
                        label="95th percentile"
                        approximate={range !== "1h"}
                        value={entry.p95Ms === null ? "—" : String(entry.p95Ms)}
                        unit={entry.p95Ms === null ? undefined : "ms"}
                        note="1 in 20 checks were slower"
                      />
                      <Tile
                        label="Incidents"
                        value={String(entry.incidents)}
                        note={
                          entry.incidents === 0 ? "None in this range" : "Open during this range"
                        }
                      />
                    </div>

                    <div className="detail-grid">
                      <div className="detail-col">
                        <section className="card" aria-labelledby="response-heading">
                          <div className="card-head">
                            <h2 id="response-heading">Response time</h2>
                            <span className="card-note">
                              Each point covers {labels.slice}
                              {range === "1h" ? "" : " · response times are approximate"}
                            </span>
                            <ul className="chart-key" aria-label="Chart key">
                              <li>
                                <i className="key-line" />
                                Median
                              </li>
                              {range === "1h" ? null : (
                                <li>
                                  <i className="key-band" />
                                  95th percentile
                                </li>
                              )}
                              <li>
                                <i className="key-fail" />
                                Failed checks
                              </li>
                              {entry.maintenanceMinutes > 0 ? (
                                <li>
                                  <i className="key-maintenance" />
                                  Maintenance
                                </li>
                              ) : null}
                            </ul>
                          </div>
                          <div className="card-body">
                            <ResponseChart
                              buckets={entry.buckets}
                              label={`Response time over the last ${labels.long}: median ${entry.medianMs === null ? "unknown" : `${range === "1h" ? "" : "about "}${String(entry.medianMs)} ms`}, ${String(entry.failures)} failed checks. Use the arrow keys to step through it.`}
                            />
                          </div>
                        </section>

                        <section className="card" aria-labelledby="failures-heading">
                          <div className="card-head">
                            <h2 id="failures-heading">Failed checks</h2>
                            {entry.recentFailures.length === 0 ? null : (
                              <span className="card-note">
                                {entry.failures > entry.recentFailures.length
                                  ? `Latest ${String(entry.recentFailures.length)} of ${entry.failures.toLocaleString()}, most recent first`
                                  : "Most recent first"}
                              </span>
                            )}
                          </div>
                          {entry.recentFailures.length === 0 ? (
                            <p className="empty-cell">
                              Every check in the last {labels.long} passed.
                            </p>
                          ) : (
                            <table className="plain-table stack">
                              <thead>
                                <tr>
                                  <th scope="col">When</th>
                                  <th scope="col">Reason</th>
                                  <th scope="col" className="num">
                                    Response time
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {entry.recentFailures.map((check) => (
                                  <tr key={check.runId}>
                                    <td className="mono">{when(check.checkedAt)}</td>
                                    <td>
                                      <span className="state-word" data-tone="outage">
                                        <StateIcon tone="outage" />
                                        {describeCheck(check)}
                                      </span>
                                      {inWindow(check.checkedAt) ? (
                                        <span className="maint-tag">Maintenance</span>
                                      ) : null}
                                    </td>
                                    <td className="num mono muted-cell">
                                      {check.failureReason === "timeout"
                                        ? `None in ${String(data.timeoutMs / 1000)} s`
                                        : check.latencyMs === null
                                          ? "No response"
                                          : `${String(check.latencyMs)} ms`}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </section>
                      </div>

                      <div className="detail-col">
                        <section className="card" aria-labelledby="checked-heading">
                          <div className="card-head">
                            <h2 id="checked-heading">What's checked</h2>
                          </div>
                          <dl className="facts card-body">
                            <dt>Request</dt>
                            <dd>
                              <code>GET {data.url}</code>
                            </dd>
                            <dt>Passes when</dt>
                            <dd>{describeAssertion(data.assertion)}</dd>
                            <dt>Timeout</dt>
                            <dd>{data.timeoutMs / 1000} seconds</dd>
                            <dt>Schedule</dt>
                            <dd>Every {data.intervalSeconds} seconds</dd>
                            <dt>Incidents</dt>
                            <dd>
                              Open after {data.incidentPolicy.failuresToOpen} failed checks in a
                              row, recover after {data.incidentPolicy.successesToRecover} passing
                              checks
                            </dd>
                          </dl>
                          <p className="card-foot">
                            Defined in the topology file, so changes go through a pull request.
                          </p>
                        </section>

                        {data.certificate === null ? null : (
                          <section className="card" aria-labelledby="certificate-heading">
                            <div className="card-head">
                              <h2 id="certificate-heading">Certificate</h2>
                              <span className="card-note mono">{data.certificate.host}</span>
                            </div>
                            <dl className="facts card-body">
                              <CertificateFactRows view={data.certificate} now={now} />
                            </dl>
                            <p className="card-foot">
                              Read daily from Certificate Transparency logs.
                            </p>
                          </section>
                        )}

                        {data.domain === null ? null : (
                          <section className="card" aria-labelledby="domain-heading">
                            <div className="card-head">
                              <h2 id="domain-heading">Domain</h2>
                              <span className="card-note mono">{data.domain.name}</span>
                            </div>
                            <dl className="facts card-body">
                              <DomainFactRows domain={data.domain} host={data.domain} now={now} />
                            </dl>
                            <p className="card-foot">
                              DNS every 6 hours and registration daily.{" "}
                              <Link to="/monitors#domains">Every listed domain</Link> is on the
                              Monitors page.
                            </p>
                          </section>
                        )}

                        <section className="card" aria-labelledby="monitor-maintenance-heading">
                          <div className="card-head">
                            <h2 id="monitor-maintenance-heading">Maintenance</h2>
                            {data.enabled ? (
                              <button
                                type="button"
                                className="section-link maint-link"
                                disabled={monitorList.data === undefined}
                                onClick={() => {
                                  setScheduling(true);
                                }}
                              >
                                Schedule for this monitor
                              </button>
                            ) : null}
                          </div>
                          {windows.active.length +
                            windows.upcoming.length +
                            windows.completed.length ===
                          0 ? (
                            <p className="empty-cell">No maintenance in the last 90 days.</p>
                          ) : (
                            <ul className="maint-mini">
                              {[
                                ...windows.active.map((window) => ({
                                  window,
                                  word: "In progress",
                                })),
                                ...windows.upcoming.map((window) => ({ window, word: "Upcoming" })),
                                ...windows.completed
                                  .slice(0, 3)
                                  .map((window) => ({ window, word: "Completed" })),
                              ].map(({ window, word }) => (
                                <li key={window.id}>
                                  <span className="maint-mini-top">
                                    <span className="maint-mini-title">{window.title}</span>
                                    <span className="maint-mini-state" data-status={window.status}>
                                      {word}
                                    </span>
                                  </span>
                                  <span className="maint-mini-when mono">
                                    {windowDay(window)}, {windowTimes(window)} ·{" "}
                                    {windowLength(window)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>

                        <section className="card" aria-labelledby="monitor-incidents-heading">
                          <div className="card-head">
                            <h2 id="monitor-incidents-heading">Incidents</h2>
                            <Link
                              to={`/incidents?monitor=${encodeURIComponent(data.id)}`}
                              className="section-link"
                            >
                              All for this monitor
                            </Link>
                          </div>
                          {mine.length === 0 ? (
                            <p className="empty-cell">No incidents on record.</p>
                          ) : (
                            <ul className="row-list">
                              {mine.slice(0, 5).map((incident) => (
                                <IncidentRow key={incident.id} incident={incident} now={now} />
                              ))}
                            </ul>
                          )}
                        </section>
                      </div>
                    </div>
                  </>
                )
              }
            </Loadable>
          </div>
        );
      }}
    </Loadable>
  );
}
