import { type ReactNode, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type {
  FailureReason,
  HeartbeatSummary,
  IncidentsResponse,
  IncidentSummary,
  MaintenanceResponse,
  MaintenanceWindowView,
  MonitorSummary,
  UpdateStatus,
} from "../../shared/api";
import { useApi, useNow } from "../api";
import { DrillTag } from "../components/DrillTag";
import { Loadable } from "../components/Loadable";
import { Segmented } from "../components/Segmented";
import { SiteIcon } from "../components/SiteIcon";
import { ALERT_PHRASES, stopwatch } from "../controlroom/status";
import { REASON_LABELS } from "../format";
import { DowntimeChart } from "../incidents/DowntimeChart";
import {
  downtimeByDay,
  durationParts,
  durationText,
  incidentMinutes,
  median,
  startOfDay,
} from "../incidents/format";
import { MailIcon, MailState } from "../incidents/MailState";
import { UpdateIcon } from "../incidents/IncidentUpdates";
import { STATUS_WORDS } from "../incidents/updates";
import { maintenanceByDay, sortWindows } from "../maintenance/format";
import { CalendarIcon, MaintenanceForm } from "../maintenance/MaintenanceForm";
import { MaintenanceBanner, MaintenanceList } from "../maintenance/MaintenanceSection";
import { dayLabel } from "../monitors/format";
import { useMediaQuery, useStoredChoice } from "../preferences";
import { SUMMARY_POLL_MS } from "../summary";

const RANGES = ["7", "30", "90"] as const;
type Range = (typeof RANGES)[number];
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const REASON_OPTIONS: readonly [FailureReason, string][] = [
  ["timeout", "Timed out"],
  ["unexpected_status", "Unexpected status"],
  ["assertion_failed", "Content check failed"],
  ["network_error", "Network error"],
  ["redirect_limit", "Too many redirects"],
  ["unsafe_redirect", "Unsafe redirect"],
  ["internal_error", "Internal error"],
];

const HEARTBEAT_REASON_OPTIONS: readonly [FailureReason, string][] = [
  ["missed", "Didn’t report"],
  ["reported_failure", "Reported a failure"],
];

/** A duration with small units, matching the other figures: "1h 38min". */
function Duration({ minutes }: { minutes: number }) {
  return (
    <>
      {durationParts(minutes).map(([value, unit], index) => (
        <span key={unit} className="duration-part">
          {index > 0 ? " " : ""}
          {value}
          <small>{unit}</small>
        </span>
      ))}
    </>
  );
}

function Tile({
  label,
  children,
  note,
  tone,
}: {
  label: string;
  children: ReactNode;
  note: string;
  tone?: "bad" | "maintenance" | undefined;
}) {
  return (
    <div className="stat-tile" data-tone={tone}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{children}</span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

function UpdateStatusWord({ status }: { status: UpdateStatus }) {
  return (
    <span className="update-word" data-tone={status}>
      <UpdateIcon of={status} className="state-icon" />
      {STATUS_WORDS[status].label}
    </span>
  );
}

/** An incident's latest written update and how many it has, or that none were written. */
function LatestUpdate({ incident }: { incident: IncidentSummary }) {
  if (incident.latestUpdate === null) return <span className="muted-cell">None written</span>;
  return (
    <span className="latest-update">
      <UpdateStatusWord status={incident.latestUpdate.status} />
      <span className="latest-update-count">
        · {incident.updateCount} {incident.updateCount === 1 ? "update" : "updates"}
      </span>
    </span>
  );
}

function nameOf(incident: IncidentSummary): string {
  return incident.host ?? incident.monitorLabel;
}

export function IncidentsPage() {
  const now = useNow(1000);
  const [range, setRange] = useStoredChoice<Range>("infrared.incidents.range", RANGES, "30");
  const [params, setParams] = useSearchParams();
  const monitor = params.get("monitor") ?? "any";
  const reason = params.get("reason") ?? "any";
  const incidents = useApi<IncidentsResponse>("/api/incidents", { pollMs: SUMMARY_POLL_MS });
  const maintenance = useApi<MaintenanceResponse>("/api/maintenance", { pollMs: SUMMARY_POLL_MS });
  const monitorList = useApi<MonitorSummary[]>("/api/monitors", { pollMs: SUMMARY_POLL_MS });
  // Heartbeats can be chosen for maintenance too, and windows name them.
  const heartbeatList = useApi<HeartbeatSummary[]>("/api/heartbeats");
  const heartbeatsById = useMemo(
    () => new Map((heartbeatList.data ?? []).map((heartbeat) => [heartbeat.id, heartbeat])),
    [heartbeatList.data],
  );
  // The schedule form, open for a new window or to edit an upcoming one.
  const [form, setForm] = useState<{ editing?: MaintenanceWindowView } | null>(null);
  const monitorsById = useMemo(
    () => new Map((monitorList.data ?? []).map((monitor) => [monitor.id, monitor])),
    [monitorList.data],
  );
  const reloadMaintenance = maintenance.reload;
  // Below this the recovered table doesn't fit, so each incident gets a compact row instead.
  const narrow = useMediaQuery("(max-width: 899px)");

  function setFilter(key: "monitor" | "reason", value: string) {
    const next = new URLSearchParams(params);
    if (value === "any") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }

  const days = Number(range);
  const since = useMemo(() => startOfDay(now) - (days - 1) * 86_400_000, [now, days]);

  return (
    <div className="page-wide incidents-page">
      <header className="page-head page-head-action">
        <div>
          <h1>Incidents</h1>
          <p className="page-sub">Each sends an email when it opens and when it recovers.</p>
        </div>
        <button
          type="button"
          className="maint-schedule"
          disabled={monitorList.data === undefined}
          onClick={() => {
            setForm({});
          }}
        >
          <CalendarIcon />
          Schedule maintenance
        </button>
      </header>
      {form === null || monitorList.data === undefined ? null : (
        <MaintenanceForm
          monitors={monitorList.data}
          heartbeats={heartbeatList.data ?? []}
          {...(form.editing === undefined ? {} : { editing: form.editing })}
          onClose={() => {
            setForm(null);
          }}
          onSaved={() => {
            setForm(null);
            reloadMaintenance();
          }}
        />
      )}
      <Loadable state={incidents}>
        {(data) => {
          const monitors = [
            ...new Map(
              [...data.open, ...data.recovered].map((incident) => [
                incident.monitorId,
                nameOf(incident),
              ]),
            ),
          ].sort((a, b) => a[1].localeCompare(b[1]));
          const matches = (incident: IncidentSummary) =>
            (monitor === "any" || incident.monitorId === monitor) &&
            (reason === "any" || incident.openingReason === reason);
          const open = data.open.filter(matches);
          const past = data.recovered.filter(
            (incident) => matches(incident) && Date.parse(incident.openedAt) >= since,
          );
          const inRange = [...open, ...past];
          // Downtime is monitors' alone: a heartbeat's incident doesn't mean a site was down.
          const down = inRange.filter((incident) => incident.kind === "monitor");
          const downtime = down.reduce((sum, incident) => sum + incidentMinutes(incident, now), 0);
          const recoveries = past.map((incident) => incidentMinutes(incident, now));
          const middle = median(recoveries);
          const longest = [...inRange].sort(
            (a, b) => incidentMinutes(b, now) - incidentMinutes(a, now),
          )[0];
          const maxMinutes = Math.max(1, ...past.map((incident) => incidentMinutes(incident, now)));
          const covers = (window: MaintenanceWindowView) =>
            monitor === "any" || window.monitorIds.includes(monitor);
          const windows = sortWindows((maintenance.data?.windows ?? []).filter(covers));
          const completedInRange = windows.completed.filter(
            (window) => Date.parse(window.startsAt) >= since,
          );
          const perDay = downtimeByDay(down, days, now);
          const maintenancePerDay = maintenanceByDay(
            maintenance.data?.windows ?? [],
            perDay.map((day) => day.start),
            now,
            (id) => monitor === "any" || id === monitor,
          );
          const chartDays = perDay.map((day, index) => ({
            ...day,
            maintenance: maintenancePerDay[index] ?? 0,
          }));
          const filtered = monitor !== "any" || reason !== "any";

          let lastDay = "";
          return (
            <>
              <div className="filter-bar" role="search" aria-label="Filter incidents">
                <Segmented
                  label="Time range"
                  value={range}
                  onChange={setRange}
                  options={RANGES.map((value) => ({ value, label: `${value} days` }))}
                />
                <label className="select-field" data-active={monitor !== "any"}>
                  <span>Monitor</span>
                  <select
                    value={monitor}
                    onChange={(event) => {
                      setFilter("monitor", event.target.value);
                    }}
                  >
                    <option value="any">Any</option>
                    {monitors.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="select-field" data-active={reason !== "any"}>
                  <span>Reason</span>
                  <select
                    value={reason}
                    onChange={(event) => {
                      setFilter("reason", event.target.value);
                    }}
                  >
                    <option value="any">Any</option>
                    {[
                      ...REASON_OPTIONS,
                      ...(data.open.some((incident) => incident.kind === "heartbeat") ||
                      data.recovered.some((incident) => incident.kind === "heartbeat")
                        ? HEARTBEAT_REASON_OPTIONS
                        : []),
                    ].map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {filtered ? (
                  <button
                    type="button"
                    className="filter-clear"
                    onClick={() => {
                      setParams(new URLSearchParams(), { replace: true });
                    }}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>

              <div className="stat-tiles">
                <Tile
                  label="Open now"
                  tone={open.length > 0 ? "bad" : undefined}
                  note={open[0] === undefined ? "Everything is answering" : nameOf(open[0])}
                >
                  {open.length}
                </Tile>
                <Tile label="Incidents" note={`In the last ${range} days`}>
                  {inRange.length}
                </Tile>
                <Tile label="Total downtime" note="Across every monitor shown">
                  <Duration minutes={downtime} />
                </Tile>
                <Tile label="Median time to recover" note="Recovered incidents only">
                  {middle === null ? "—" : <Duration minutes={middle} />}
                </Tile>
                <Tile
                  label="Maintenance"
                  tone={windows.active.length > 0 ? "maintenance" : undefined}
                  note={
                    windows.active.length > 0
                      ? `In progress · ${String(windows.upcoming.length)} upcoming`
                      : `${String(windows.upcoming.length)} upcoming`
                  }
                >
                  {windows.active.length}
                </Tile>
                <Tile
                  label="Longest"
                  note={longest === undefined ? "None in this range" : nameOf(longest)}
                >
                  {longest === undefined ? (
                    "—"
                  ) : (
                    <Duration minutes={incidentMinutes(longest, now)} />
                  )}
                </Tile>
              </div>

              <section className="card section-gap" aria-labelledby="downtime-heading">
                <div className="card-head">
                  <h2 id="downtime-heading">Downtime by day</h2>
                  <span className="card-note">
                    Minutes in an incident, by the day it opened · maintenance shown, never counted
                  </span>
                </div>
                <div className="card-body">
                  <DowntimeChart
                    days={chartDays}
                    label={`Downtime by day over the last ${range} days: ${durationText(downtime)} across ${String(down.length)} incidents. Use the arrow keys to step through the days.`}
                  />
                </div>
              </section>

              {open.length === 0 ? null : (
                <ul className="open-list section-gap" aria-label="Open incidents">
                  {open.map((incident) => (
                    <li key={incident.id}>
                      <Link to={`/incidents/${incident.id}`} className="open-banner">
                        <SiteIcon icon={incident.icon} />
                        <span className="open-banner-text">
                          <strong className="open-banner-title">
                            <span className="open-banner-host">{nameOf(incident)}</span>{" "}
                            <span className="open-banner-verb">is down</span>
                            {incident.drill ? <DrillTag /> : null}
                          </strong>
                          <span>
                            {REASON_LABELS[incident.openingReason]} · opened{" "}
                            {CLOCK.format(Date.parse(incident.openedAt))} ·{" "}
                            {ALERT_PHRASES[incident.emails.alert]}
                          </span>
                        </span>
                        <span className="incident-timer">
                          <span className="incident-clock">
                            {stopwatch(now - Date.parse(incident.openedAt))}
                          </span>
                          <span className="incident-timer-label">Open for</span>
                        </span>
                        {incident.latestUpdate === null ? null : (
                          <span className="open-banner-update">
                            <UpdateStatusWord status={incident.latestUpdate.status} />
                            <span className="open-banner-message">
                              {incident.latestUpdate.message}
                            </span>
                            <span className="mono open-banner-when">
                              {CLOCK.format(Date.parse(incident.latestUpdate.createdAt))}
                            </span>
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              {windows.active.map((window) => (
                <MaintenanceBanner
                  key={window.id}
                  window={window}
                  monitors={monitorsById}
                  heartbeats={heartbeatsById}
                  onChanged={reloadMaintenance}
                />
              ))}

              <MaintenanceList
                upcoming={windows.upcoming}
                completed={completedInRange}
                monitors={monitorsById}
                heartbeats={heartbeatsById}
                rangeLabel={`${range} days`}
                onEdit={(window) => {
                  setForm({ editing: window });
                }}
                onChanged={reloadMaintenance}
              />

              <section className="card" aria-labelledby="recovered-heading">
                <div className="card-head">
                  <h2 id="recovered-heading">Recovered</h2>
                  <span className="card-note">
                    {past.length} in the last {range} days
                  </span>
                  <ul className="chart-key mail-key" aria-label="Email key">
                    <li>
                      <MailIcon state="sent" />
                      Sent
                    </li>
                    <li>
                      <MailIcon state="delivered" />
                      Delivered
                    </li>
                    <li>
                      <MailIcon state="opened" />
                      Opened
                    </li>
                    <li>
                      <MailIcon state="bounced" />
                      Bounced or failed
                    </li>
                    <li>
                      <MailIcon state="none" />
                      Not sent
                    </li>
                  </ul>
                </div>
                {past.length === 0 ? (
                  <p className="empty-cell">
                    {filtered
                      ? "No recovered incidents match these filters."
                      : `No incidents recovered in the last ${range} days.`}
                  </p>
                ) : narrow ? (
                  <ul className="irow-list">
                    {past.flatMap((incident) => {
                      const day = dayLabel(Date.parse(incident.openedAt), now);
                      const items = [];
                      if (day !== lastDay) {
                        lastDay = day;
                        items.push(
                          <li key={`day-${day}`} className="irow-day">
                            {day}
                          </li>,
                        );
                      }
                      items.push(
                        <li key={incident.id}>
                          <Link to={`/incidents/${incident.id}`} className="irow">
                            <SiteIcon icon={incident.icon} />
                            <span className="irow-host">{nameOf(incident)}</span>
                            <span className="irow-duration">
                              <span className="visually-hidden">Lasted </span>
                              {durationText(incidentMinutes(incident, now))}
                            </span>
                            <span className="irow-meta">
                              {REASON_LABELS[incident.openingReason]} · opened{" "}
                              {CLOCK.format(Date.parse(incident.openedAt))}
                              {incident.projectLabel === null ? " · Removed monitor" : ""}
                            </span>
                            <span className="irow-update">
                              <LatestUpdate incident={incident} />
                            </span>
                            <span className="irow-mail mail-states">
                              <MailState state={incident.emails.alert} name="Alert" />
                              <MailState
                                state={incident.emails.recovery ?? "none"}
                                name="Recovery"
                              />
                            </span>
                          </Link>
                        </li>,
                      );
                      return items;
                    })}
                  </ul>
                ) : (
                  <table className="incident-table">
                    <colgroup>
                      <col />
                      <col className="col-w-reason" />
                      <col className="col-w-opened" />
                      <col className="col-w-duration" />
                      <col className="col-w-update" />
                      <col className="col-w-emails" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Monitor</th>
                        <th scope="col">Reason</th>
                        <th scope="col">Opened</th>
                        <th scope="col">Duration</th>
                        <th scope="col">Latest update</th>
                        <th scope="col">Emails</th>
                      </tr>
                    </thead>
                    <tbody>
                      {past.flatMap((incident) => {
                        const minutes = incidentMinutes(incident, now);
                        const day = dayLabel(Date.parse(incident.openedAt), now);
                        const rows = [];
                        if (day !== lastDay) {
                          lastDay = day;
                          rows.push(
                            <tr key={`day-${day}`} className="day-row">
                              <th scope="rowgroup" colSpan={6}>
                                {day}
                              </th>
                            </tr>,
                          );
                        }
                        rows.push(
                          <tr key={incident.id}>
                            <th scope="row">
                              <Link to={`/incidents/${incident.id}`} className="who row-link">
                                <SiteIcon icon={incident.icon} />
                                <span className="who-text">
                                  <span className="who-host">{nameOf(incident)}</span>
                                  <span className="who-project">
                                    {incident.projectLabel ?? "Removed monitor"}
                                  </span>
                                </span>
                              </Link>
                            </th>
                            <td className="muted-cell">{REASON_LABELS[incident.openingReason]}</td>
                            <td className="mono">{CLOCK.format(Date.parse(incident.openedAt))}</td>
                            <td>
                              <span className="duration-bar">
                                <span className="duration-track" aria-hidden="true">
                                  <i
                                    style={{
                                      width: `${String(Math.max(3, (minutes / maxMinutes) * 100))}%`,
                                    }}
                                  />
                                </span>
                                <span className="mono">{durationText(minutes)}</span>
                              </span>
                            </td>
                            <td>
                              <LatestUpdate incident={incident} />
                            </td>
                            <td>
                              <span className="mail-states">
                                <MailState state={incident.emails.alert} name="Alert" />
                                <MailState
                                  state={incident.emails.recovery ?? "none"}
                                  name="Recovery"
                                />
                              </span>
                            </td>
                          </tr>,
                        );
                        return rows;
                      })}
                    </tbody>
                  </table>
                )}
              </section>
            </>
          );
        }}
      </Loadable>
    </div>
  );
}
