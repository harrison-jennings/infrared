import { useMemo, useState } from "react";
import { Link } from "react-router";
import type {
  HeartbeatStatsResponse,
  HeartbeatSummary,
  MonitorStatsResponse,
  MonitorSummary,
  StatsBucket,
  StatsWindow,
} from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import { useApi, useNow } from "../api";
import { DRILL_ID } from "../../shared/drill";
import { DrillTag } from "../components/DrillTag";
import { Loadable } from "../components/Loadable";
import { Segmented } from "../components/Segmented";
import { SiteIcon } from "../components/SiteIcon";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { formatDuration, STATE_LABELS } from "../format";
import { CheckStrip } from "../monitors/CheckStrip";
import {
  formatUptime,
  joinSlices,
  sliceLength,
  statsQuery,
  statsRefreshMs,
  WINDOW_LABELS,
  WINDOWS,
} from "../monitors/format";
import { ExportMenu } from "../monitors/ExportMenu";
import { heartbeatFilterOf, HeartbeatsSection } from "../monitors/HeartbeatsSection";
import { DomainsSection } from "../monitors/DomainsSection";
import { HeartbeatPanelOverPage } from "../controlroom/HeartbeatDetails";
import { useFitCells } from "../monitors/fit";
import { Approximately, Ms } from "../monitors/Ms";
import { useCycleReload } from "../monitors/reload";
import { useMediaQuery, useStoredChoice } from "../preferences";
import { SUMMARY_POLL_MS } from "../summary";

type StatusFilter = "any" | "outage" | "suspect" | "operational" | "unknown";
type SortKey = "status" | "name" | "availability" | "latency";

const TONES: Record<RuntimeState, IconTone> = {
  operational: "operational",
  suspect: "suspect",
  degraded: "suspect",
  outage: "outage",
  maintenance: "maintenance",
  unknown: "none",
};
const SEVERITY: Record<RuntimeState, number> = {
  outage: 0,
  suspect: 1,
  degraded: 1,
  unknown: 2,
  maintenance: 3,
  operational: 4,
};

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function statusFilterOf(state: RuntimeState): StatusFilter {
  if (state === "outage") return "outage";
  if (state === "suspect" || state === "degraded") return "suspect";
  if (state === "operational") return "operational";
  return "unknown";
}

function hostOf(url: string): string {
  return new URL(url).host;
}

function StateWord({ monitor, now }: { monitor: MonitorSummary; now: number }) {
  const state = monitor.state.runtimeState;
  if (!monitor.enabled) {
    return (
      <span className="state-word" data-tone="none">
        <StateIcon tone="paused" />
        Disabled
      </span>
    );
  }
  const window = monitor.state.maintenance;
  const detail =
    state === "outage" && monitor.state.since !== null
      ? `down ${formatDuration(monitor.state.since, new Date(now).toISOString())}`
      : state === "suspect"
        ? `${String(monitor.state.consecutiveFailures)} failed`
        : state === "unknown"
          ? "not checked yet"
          : state === "maintenance" && window !== null
            ? window.openEnded
              ? "until ended"
              : `until ${CLOCK.format(Date.parse(window.endsAt))}`
            : null;
  return (
    <span className="state-word" data-tone={TONES[state]}>
      <StateIcon tone={TONES[state]} />
      {state === "maintenance" ? "In maintenance" : STATE_LABELS[state]}
      {detail === null ? null : <small>{detail}</small>}
    </span>
  );
}

/** A tiny line of median response time across the window. */
function Trend({ values }: { values: readonly (number | null)[] }) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length < 2) return <svg className="trend" aria-hidden="true" />;
  const low = Math.min(...known);
  const span = Math.max(1, Math.max(...known) - low);
  let drawing = false;
  const d = values
    .map((value, index) => {
      if (value === null) {
        drawing = false;
        return "";
      }
      const command = drawing ? "L" : "M";
      drawing = true;
      return `${command}${((index / (values.length - 1)) * 100).toFixed(2)} ${(22 - ((value - low) / span) * 18).toFixed(2)}`;
    })
    .join("");
  return (
    <svg className="trend" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const SORT_LABELS: Record<SortKey, string> = {
  status: "Status",
  name: "Name",
  availability: "Availability",
  latency: "Median",
};

/**
 * Each monitor's slices joined so they fit `most` cells, with how long one cell is: the newest
 * slice is always whole, where the oldest may be part of one.
 */
function fitStrips(
  statsById: ReadonlyMap<string, MonitorStatsResponse["monitors"][number]>,
  most: number,
): { strips: Map<string, StatsBucket[]>; minutes: number | undefined } {
  const strips = new Map(
    [...statsById].map(([id, entry]) => [id, joinSlices(entry.buckets, most)]),
  );
  return { strips, minutes: [...strips.values()][0]?.at(-1)?.minutes };
}

function Uptime({ value }: { value: number | null }) {
  const text = formatUptime(value);
  return text.endsWith("%") ? (
    <>
      {text.slice(0, -1)}
      <small>%</small>
    </>
  ) : (
    <>{text}</>
  );
}

/**
 * The monitors on phones, one compact row each: the monitor and its state, then its checks, uptime
 * and median response time, under one set of column headings.
 */
function MonitorRows({
  rows,
  statsById,
  now,
  range,
}: {
  rows: readonly MonitorSummary[];
  statsById: ReadonlyMap<string, MonitorStatsResponse["monitors"][number]>;
  now: number;
  range: StatsWindow;
}) {
  const labels = WINDOW_LABELS[range];
  // The axis spans the same column as the strips, so it measures how many cells fit.
  const [fit, most] = useFitCells(1);
  const { strips, minutes: slice } = fitStrips(statsById, most);
  return (
    <div className="monitor-rows">
      <div className="mrow-grid mrow-head" aria-hidden="true">
        <span />
        <span>Monitor</span>
        <span className="num">Availability</span>
        <span className="num">Median</span>
      </div>
      {rows.length === 0 ? (
        <p className="mrow-empty">No monitors match these filters.</p>
      ) : (
        <ul className="mrow-list">
          {rows.map((monitor) => {
            const entry = statsById.get(monitor.id);
            const host = hostOf(monitor.url);
            return (
              <li key={monitor.id}>
                <Link
                  to={`/monitors/${monitor.id}`}
                  className="mrow-grid mrow"
                  data-tone={monitor.enabled ? TONES[monitor.state.runtimeState] : "none"}
                  data-disabled={!monitor.enabled}
                >
                  <SiteIcon icon={monitor.icon} />
                  <span className="mrow-title">
                    <span className="mrow-host">
                      {host}
                      {monitor.id === DRILL_ID ? <DrillTag /> : null}
                    </span>
                    <StateWord monitor={monitor} now={now} />
                  </span>
                  {entry === undefined ? (
                    <span className="muted-note">
                      {monitor.enabled ? "Loading…" : "Not checked"}
                    </span>
                  ) : (
                    <CheckStrip
                      buckets={strips.get(monitor.id) ?? entry.buckets}
                      label={`Last ${labels.long}: ${String(entry.failures)} of ${String(entry.checks)} checks failed`}
                    />
                  )}
                  <span className="mrow-num">
                    <span className="visually-hidden">Availability </span>
                    <Uptime value={entry?.availability ?? null} />
                  </span>
                  <span className="mrow-num">
                    <span className="visually-hidden">, median response </span>
                    {entry?.medianMs == null ? (
                      "—"
                    ) : (
                      <>
                        <Approximately when={range !== "1h"} />
                        {entry.medianMs}
                        <small>ms</small>
                      </>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mrow-grid mrow-axis" aria-hidden="true">
        <span />
        <span className="mrow-axis-text" ref={fit}>
          <span>{labels.short} ago</span>
          {slice === undefined ? null : <span>{sliceLength(slice, true)} bars</span>}
          <span>now</span>
        </span>
      </div>
    </div>
  );
}

export function MonitorsPage() {
  const now = useNow(30_000);
  // Phones get compact rows; the table needs room.
  // Below this the table doesn't fit, so each monitor gets a compact row instead.
  const narrow = useMediaQuery("(max-width: 959px)");
  // The table's checks heading measures how many cells fit in its column.
  const [fitTable, tableMost] = useFitCells(1);
  const [range, setRange] = useStoredChoice<StatsWindow>(
    "infrared.monitors.window",
    WINDOWS,
    "24h",
  );
  const monitors = useApi<MonitorSummary[]>("/api/monitors", { pollMs: SUMMARY_POLL_MS });
  const heartbeats = useApi<HeartbeatSummary[]>("/api/heartbeats", { pollMs: SUMMARY_POLL_MS });
  const stats = useApi<MonitorStatsResponse>(`/api/monitors/stats?${statsQuery(range)}`);
  // A week's view changes slowly; refreshing it every cycle would read thousands of rows a minute.
  useCycleReload(stats.reload, statsRefreshMs(range));
  // Only for the export: each heartbeat's times due over the same range.
  const heartbeatStats = useApi<HeartbeatStatsResponse>(
    `/api/heartbeats/stats?${statsQuery(range)}`,
  );
  useCycleReload(heartbeatStats.reload, statsRefreshMs(range));

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("any");
  const [project, setProject] = useState("any");
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({
    key: "status",
    ascending: true,
  });

  const statsById = useMemo(
    () => new Map((stats.data?.monitors ?? []).map((entry) => [entry.monitorId, entry])),
    [stats.data],
  );
  // While a new range loads, keep ordering by the last figures, so rows don't jump about.
  const [sortStats, setSortStats] = useState(statsById);
  if (statsById.size > 0 && statsById !== sortStats) setSortStats(statsById);
  const labels = WINDOW_LABELS[range];
  const { strips: tableStrips, minutes: tableSlice } = fitStrips(statsById, tableMost);
  const firstSlice = stats.data?.monitors[0]?.buckets.at(-1)?.minutes;

  return (
    <div className="page-wide monitors-page">
      <header className="page-head">
        <h1>Monitors</h1>
        {monitors.data === undefined ? null : (
          <p className="page-sub">
            {monitors.data.filter((monitor) => monitor.enabled).length} enabled, each checked every
            minute
          </p>
        )}
      </header>
      <Loadable state={monitors}>
        {(all) => {
          const projects = [
            ...new Map(all.map((monitor) => [monitor.project, monitor.projectLabel])),
          ];
          const needle = query.trim().toLowerCase();
          const rows = all
            .filter(
              (monitor) =>
                status === "any" ||
                (monitor.enabled && statusFilterOf(monitor.state.runtimeState) === status),
            )
            .filter((monitor) => project === "any" || monitor.project === project)
            .filter(
              (monitor) =>
                needle === "" ||
                `${monitor.label} ${hostOf(monitor.url)} ${monitor.projectLabel}`
                  .toLowerCase()
                  .includes(needle),
            )
            .sort((a, b) => {
              if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
              const sa = sortStats.get(a.id);
              const sb = sortStats.get(b.id);
              const byName = hostOf(a.url).localeCompare(hostOf(b.url));
              // Ties always fall back to the name, so the order never depends on the range.
              const difference =
                sort.key === "name"
                  ? byName
                  : sort.key === "availability"
                    ? (sa?.availability ?? 2) - (sb?.availability ?? 2) || byName
                    : sort.key === "latency"
                      ? (sb?.medianMs ?? -1) - (sa?.medianMs ?? -1) || byName
                      : SEVERITY[a.state.runtimeState] - SEVERITY[b.state.runtimeState] || byName;
              return sort.ascending ? difference : -difference;
            });
          // The same filters narrow the heartbeats, which keep their topology order.
          const beats = (heartbeats.data ?? []).filter(
            (heartbeat) =>
              (status === "any" || heartbeatFilterOf(heartbeat, now) === status) &&
              (project === "any" || heartbeat.project === project) &&
              (needle === "" ||
                `${heartbeat.label} ${heartbeat.projectLabel}`.toLowerCase().includes(needle)),
          );
          const header = (key: SortKey, label: string, className = "") => {
            const current = sort.key === key;
            return (
              <th
                scope="col"
                className={className}
                aria-sort={current ? (sort.ascending ? "ascending" : "descending") : undefined}
              >
                <button
                  type="button"
                  className="sort"
                  onClick={() => {
                    setSort(
                      current ? { key, ascending: !sort.ascending } : { key, ascending: true },
                    );
                  }}
                >
                  {label}
                  {current ? <span aria-hidden="true">{sort.ascending ? " ▲" : " ▼"}</span> : null}
                </button>
              </th>
            );
          };
          return (
            <>
              <HeartbeatPanelOverPage />
              <div className="filter-bar" role="search" aria-label="Filter monitors">
                <label className="search-field">
                  <svg
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <circle cx="7" cy="7" r="4.75" />
                    <path d="M10.5 10.5L14 14" />
                  </svg>
                  <input
                    type="search"
                    value={query}
                    placeholder="Search monitors"
                    aria-label="Search monitors"
                    autoComplete="off"
                    onChange={(event) => {
                      setQuery(event.target.value);
                    }}
                  />
                </label>
                <label className="select-field" data-active={status !== "any"}>
                  <span>Status</span>
                  <select
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value as StatusFilter);
                    }}
                  >
                    <option value="any">Any</option>
                    <option value="outage">Outage</option>
                    <option value="suspect">Suspect</option>
                    <option value="operational">Operational</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </label>
                <label className="select-field" data-active={project !== "any"}>
                  <span>Project</span>
                  <select
                    value={project}
                    onChange={(event) => {
                      setProject(event.target.value);
                    }}
                  >
                    <option value="any">Any</option>
                    {projects.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {narrow ? (
                  <label className="select-field">
                    <span>Sort</span>
                    <select
                      value={sort.key}
                      onChange={(event) => {
                        setSort({ key: event.target.value as SortKey, ascending: true });
                      }}
                    >
                      {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                        <option key={key} value={key}>
                          {SORT_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <div className="filter-end">
                  <Segmented
                    label="Time range"
                    value={range}
                    onChange={setRange}
                    options={WINDOWS.map((value) => ({ value, label: WINDOW_LABELS[value].short }))}
                  />
                </div>
                <ExportMenu
                  window={range}
                  monitors={all}
                  stats={stats.data}
                  heartbeats={heartbeatStats.data}
                />
              </div>
              {narrow ? (
                <MonitorRows rows={rows} statsById={statsById} now={now} range={range} />
              ) : (
                <div className="card table-card">
                  <table className="monitor-table">
                    {/* Fixed widths, so the monitor and the check strip share the remaining room. */}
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
                        {header("status", "Status")}
                        {header("name", "Monitor")}
                        {header("availability", "Availability", "num")}
                        {header("latency", "Median response", "col-trend")}
                        <th scope="col" ref={fitTable}>
                          Checks, last {labels.long}{" "}
                          <span className="muted-note th-byline">
                            a bar is{" "}
                            {tableSlice === undefined || tableSlice === firstSlice
                              ? labels.slice
                              : sliceLength(tableSlice)}
                          </span>
                        </th>
                        <th scope="col" className="num col-last">
                          Last check
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="empty-cell">
                            No monitors match these filters.
                          </td>
                        </tr>
                      ) : (
                        rows.map((monitor) => {
                          const entry = statsById.get(monitor.id);
                          const host = hostOf(monitor.url);
                          return (
                            <tr key={monitor.id} data-disabled={!monitor.enabled}>
                              <td>
                                <StateWord monitor={monitor} now={now} />
                              </td>
                              <th scope="row">
                                <Link to={`/monitors/${monitor.id}`} className="who row-link">
                                  <SiteIcon icon={monitor.icon} />
                                  <span className="who-text">
                                    <span className="who-host">
                                      {host}
                                      {monitor.id === DRILL_ID ? <DrillTag /> : null}
                                    </span>
                                    <span className="who-project">{monitor.projectLabel}</span>
                                  </span>
                                </Link>
                              </th>
                              <td className="num">
                                <span className="avail-cell">
                                  <span className="mono">
                                    {formatUptime(entry?.availability ?? null)}
                                  </span>
                                  {entry?.uptime == null ? null : (
                                    <span className="avail-checks">
                                      {formatUptime(entry.uptime)} passed
                                      <span className="visually-hidden"> of checks</span>
                                    </span>
                                  )}
                                </span>
                              </td>
                              <td className="col-trend">
                                <span className="trend-cell">
                                  <Trend
                                    values={entry?.buckets.map((bucket) => bucket.medianMs) ?? []}
                                  />
                                  <span className="mono">
                                    <Ms
                                      value={entry?.medianMs ?? null}
                                      approximate={range !== "1h"}
                                    />
                                  </span>
                                </span>
                              </td>
                              <td>
                                {entry === undefined ? (
                                  <span className="muted-note">
                                    {monitor.enabled ? "Loading…" : "Not checked"}
                                  </span>
                                ) : (
                                  <CheckStrip
                                    buckets={tableStrips.get(monitor.id) ?? entry.buckets}
                                    label={`${host}, last ${labels.long}: ${String(entry.failures)} of ${String(entry.checks)} checks failed`}
                                  />
                                )}
                              </td>
                              <td className="num mono muted-cell col-last">
                                {monitor.latestCheck === null ? (
                                  "—"
                                ) : (
                                  <RelativeTime iso={monitor.latestCheck.checkedAt} />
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
              {heartbeats.data === undefined || heartbeats.data.length === 0 ? null : (
                <HeartbeatsSection
                  heartbeats={beats}
                  total={heartbeats.data.length}
                  narrow={narrow}
                  now={now}
                />
              )}
              <DomainsSection now={now} />
            </>
          );
        }}
      </Loadable>
    </div>
  );
}
