import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  HISTORY_RANGES,
  type HistoryRange,
  type MonitorSummary,
  type NodeDetailResponse,
  type ProjectHistoryResponse,
  type TopologyProjectView,
  type TopologyResponse,
} from "../../shared/api";
import { commitRepository } from "../../shared/topology";
import { useApi, useNow } from "../api";
import { Loadable } from "../components/Loadable";
import { ProjectState } from "../components/ProjectState";
import { Segmented } from "../components/Segmented";
import { SiteIcon } from "../components/SiteIcon";
import { StateBadge } from "../components/StateBadge";
import { StateIcon } from "../components/StateIcon";
import { ChangePanel, useChangeParam, useNodeParam } from "../controlroom/ChangePanel";
import { FlowMap } from "../controlroom/FlowMap";
import { HeartbeatPanelOverPage } from "../controlroom/HeartbeatDetails";
import { NodeDetails } from "../controlroom/NodeDetails";
import { formatLatency } from "../format";
import { durationText } from "../incidents/format";
import { formatUptime } from "../monitors/format";
import { useMediaQuery } from "../preferences";
import { ActivityStrip } from "../projects/ActivityStrip";
import { historyEntries, secondsText, stripDays } from "../projects/history";
import { HistoryList } from "../projects/HistoryList";
import { SUMMARY_POLL_MS } from "../summary";
import { ageText } from "../topology/delivery-words";
import { ProjectExtras } from "../topology/ProjectExtras";
import { NotFound } from "./NotFound";
import { OffsiteLink } from "../components/OffsiteLink";

// The canvas and its library load only when the canvas is shown.
const TopologyCanvas = lazy(() => import("../topology/TopologyCanvas"));

/** Rows a card shows before "Show more". */
const ROWS_SHOWN = 5;

/** History changes slowly; a minute between reads keeps it current without reading constantly. */
const HISTORY_POLL_MS = 60_000;

const RANGE_LABELS: Record<HistoryRange, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
};

function isRange(value: string | null): value is HistoryRange {
  return (HISTORY_RANGES as readonly (string | null)[]).includes(value);
}

/** The viewer's UTC offset in whole quarter hours, so the history's days are theirs. */
function utcOffset(): number {
  return Math.round(-new Date().getTimezoneOffset() / 15) * 15;
}

function Figure({
  label,
  value,
  note,
  off = false,
}: {
  label: string;
  value: ReactNode;
  note: ReactNode;
  off?: boolean;
}) {
  return (
    <div className="stat-tile" data-off={off || undefined}>
      <span className="stat-label">{label}</span>
      <span className={off ? "stat-word" : "stat-value"}>{value}</span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

/** The range's figures: availability, deploys, incidents, heartbeats, commit to live and releases. */
function Figures({ view }: { view: ProjectHistoryResponse }) {
  const { availability, deploys, incidents, heartbeats, commitToLive, releases } = view.figures;
  const deployNote = (() => {
    if (deploys === null) return null;
    const parts = [
      deploys.failed > 0 ? <span className="stat-bad">{deploys.failed} failed</span> : null,
      deploys.outside > 0 ? `${String(deploys.outside)} outside the pipeline` : null,
    ].filter((part) => part !== null);
    if (parts.length === 0) return deploys.total === 0 ? "None in this range" : "Every one passed";
    return parts.map((part, index) => (
      <span key={index}>
        {index === 0 ? null : " · "}
        {part}
      </span>
    ));
  })();
  return (
    <section className="stat-tiles project-figures" aria-label="In this range">
      {availability === null ? (
        <Figure label="Availability" value="Not monitored" note="No endpoints" off />
      ) : (
        <Figure
          label="Availability"
          value={formatUptime(availability.lowest)}
          note={
            availability.monitors.length > 1
              ? `Lowest of ${String(availability.monitors.length)} endpoints`
              : incidents.downMinutes > 0
                ? `${durationText(incidents.downMinutes)} down`
                : "No downtime"
          }
        />
      )}
      {deploys === null ? (
        <Figure label="Deploys" value="Not integrated" note="No connector reads a deploy" off />
      ) : (
        <Figure label="Deploys" value={deploys.total} note={deployNote} />
      )}
      <Figure
        label="Incidents"
        value={incidents.count}
        note={
          incidents.longestMinutes === null
            ? "None opened"
            : `Longest ${durationText(incidents.longestMinutes)}`
        }
      />
      {heartbeats === null ? null : heartbeats.due === 0 ? (
        <Figure label="Heartbeats" value="None yet" note="Nothing recorded in this range" off />
      ) : (
        <Figure
          label="Heartbeats"
          value={formatUptime(heartbeats.onTime / heartbeats.due)}
          note={`${String(heartbeats.onTime)} of ${String(heartbeats.due)} on time`}
        />
      )}
      {commitToLive === null ? null : (
        <Figure
          label="Commit to live"
          value={
            commitToLive.medianSeconds === null ? "—" : secondsText(commitToLive.medianSeconds)
          }
          note={
            commitToLive.of === 0
              ? "No commit went live"
              : `Median of ${String(commitToLive.of)} ${commitToLive.of === 1 ? "commit" : "commits"}`
          }
        />
      )}
      {releases === null ? null : (
        <Figure
          label="Releases"
          value={releases.count}
          note={
            releases.latest === null ? (
              "None yet"
            ) : (
              <>
                {releases.count === 0 ? "Latest " : ""}
                {releases.latest.tag} ·{" "}
                <span
                  className={
                    releases.latest.listed === releases.latest.of ? "stat-good" : undefined
                  }
                >
                  on {releases.latest.listed} of {releases.latest.of} listings
                </span>
              </>
            )
          }
        />
      )}
    </section>
  );
}

/** A connector that hasn't read recently, so gaps in the history aren't taken for quiet days. */
function StaleConnectors({ view, now }: { view: ProjectHistoryResponse; now: number }) {
  const stale = view.connectors.filter((connector) => !connector.fresh);
  if (stale.length === 0) return null;
  return (
    <div className="project-stale" role="status">
      {stale.map((connector) => (
        <p key={connector.name}>
          <StateIcon tone="attention" />
          <span>
            <strong>
              {connector.readAt === null
                ? `${connector.name} hasn’t read yet`
                : `${connector.name} not read for ${ageText(connector.readAt, now)}`}
            </strong>{" "}
            {connector.name === "GitHub"
              ? "Commits, runs and releases since then aren’t shown yet."
              : "Rollbacks, rebuilds and dashboard deploys since then aren’t shown yet."}
          </span>
        </p>
      ))}
    </div>
  );
}

/** A card's list that shows its first few rows, then the rest behind a button, in place. */
function Folded<T>({
  items,
  render,
  noun,
}: {
  items: readonly T[];
  render: (item: T) => ReactNode;
  noun: string;
}) {
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, ROWS_SHOWN);
  const rest = items.length - ROWS_SHOWN;
  return (
    <>
      <ul className="project-list">{shown.map(render)}</ul>
      {rest > 0 ? (
        <button
          type="button"
          className="project-more"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? "Show fewer" : `Show ${String(rest)} more ${noun}`}
        </button>
      ) : null}
    </>
  );
}

const CI_WORDS = {
  passing: { tone: "operational", word: "CI passing" },
  failing: { tone: "failed", word: "CI failing" },
  running: { tone: "running", word: "CI running" },
  none: { tone: "none", word: "No CI" },
} as const;

/** The repository's open pull requests, newest first, with their CI and previews. */
function PullRequests({ repository, now }: { repository: string; now: number }) {
  const detail = useApi<NodeDetailResponse>(`/api/nodes/${encodeURIComponent(repository)}`);
  const pulls = detail.data?.repository?.pullRequests;
  return (
    <section className="card project-card" aria-labelledby="pulls-heading">
      <div className="card-head">
        <h2 id="pulls-heading">Open pull requests</h2>
        {pulls === undefined ? null : <span className="card-note">{pulls.length} open</span>}
      </div>
      <Loadable state={detail}>
        {() =>
          pulls === undefined || pulls.length === 0 ? (
            <p className="project-none">No open pull requests.</p>
          ) : (
            <Folded
              items={pulls}
              noun={pulls.length - ROWS_SHOWN === 1 ? "pull request" : "pull requests"}
              render={(pull) => {
                const ci = CI_WORDS[pull.ci];
                const preview = pull.previews[0];
                return (
                  <li key={pull.number} className="project-pull">
                    <span className="project-pull-number">#{pull.number}</span>
                    <OffsiteLink href={pull.url} className="project-pull-title">
                      {pull.title}
                      <span className="visually-hidden"> (opens in a new tab)</span>
                    </OffsiteLink>
                    <span className="project-pull-ci" data-tone={ci.tone}>
                      <StateIcon tone={ci.tone} />
                      {ci.word}
                    </span>
                    <span className="project-pull-meta">
                      <span>{pull.author}</span>
                      <span>{ageText(pull.openedAt, now)} ago</span>
                      {pull.draft ? <span className="project-draft">Draft</span> : null}
                      {preview === undefined ? null : (
                        <OffsiteLink href={preview.url}>
                          Preview on {preview.label}
                          <span className="visually-hidden"> (opens in a new tab)</span>
                        </OffsiteLink>
                      )}
                    </span>
                  </li>
                );
              }}
            />
          )
        }
      </Loadable>
    </section>
  );
}

/** One endpoint: its state and for how long, its latency, and its availability in the range. */
function MonitorRow({
  monitor,
  availability,
  now,
}: {
  monitor: MonitorSummary;
  availability: string;
  now: number;
}) {
  const since = monitor.state.since;
  const down = monitor.state.runtimeState === "outage";
  return (
    <li className="project-monitor">
      <span className="project-monitor-name">
        <Link to={`/monitors/${monitor.id}`}>{new URL(monitor.url).host}</Link>
        <StateBadge state={monitor.state.runtimeState} recovering={monitor.state.recovering} />
      </span>
      <span className="project-monitor-figure">
        <strong>{formatLatency(monitor.latestCheck?.latencyMs ?? null)}</strong>Latency
      </span>
      <span className="project-monitor-figure">
        <strong>{availability}</strong>Availability
      </span>
      <span className="project-monitor-figure">
        <strong>
          {monitor.latestCheck === null
            ? "—"
            : `${ageText(monitor.latestCheck.checkedAt, now)} ago`}
        </strong>
        Last check
      </span>
      <span className="project-monitor-figure">
        <strong>{since === null ? "—" : ageText(since, now)}</strong>
        {down ? "Down for" : "Up for"}
      </span>
    </li>
  );
}

function Monitors({
  project,
  history,
  now,
}: {
  project: TopologyProjectView;
  history: ProjectHistoryResponse | undefined;
  now: number;
}) {
  const monitors = useApi<MonitorSummary[]>("/api/monitors", { pollMs: SUMMARY_POLL_MS });
  const mine = (monitors.data ?? []).filter((monitor) => monitor.project === project.id);
  return (
    <section className="card project-card" aria-labelledby="monitors-heading">
      <div className="card-head">
        <h2 id="monitors-heading">Monitors</h2>
        {monitors.data === undefined ? null : (
          <span className="card-note">
            {mine.length} {mine.length === 1 ? "endpoint" : "endpoints"}
          </span>
        )}
      </div>
      <Loadable state={monitors}>
        {() =>
          mine.length === 0 ? (
            <p className="project-none">No endpoints are monitored.</p>
          ) : (
            <>
              <Folded
                items={mine}
                noun="endpoints"
                render={(monitor) => (
                  <MonitorRow
                    key={monitor.id}
                    monitor={monitor}
                    availability={formatUptime(
                      history?.figures.availability?.monitors.find(
                        (entry) => entry.id === monitor.id,
                      )?.availability ?? null,
                    )}
                    now={now}
                  />
                )}
              />
            </>
          )
        }
      </Loadable>
    </section>
  );
}

/**
 * One project's page: its state, figures and day-by-day activity over 7, 30 or 90 days, its path
 * and what's open on it now, and its history as one timeline. A commit or a node opens its panel
 * over the page.
 */
export function ProjectPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const asked = params.get("range");
  const range: HistoryRange = isRange(asked) ? asked : "30d";
  const now = useNow();
  const wide = useMediaQuery("(min-width: 900px)");
  const topology = useApi<TopologyResponse>("/api/topology", { pollMs: SUMMARY_POLL_MS });
  const history = useApi<ProjectHistoryResponse>(
    `/api/projects/${encodeURIComponent(id)}/history?range=${range}&utcOffset=${String(utcOffset())}`,
    { pollMs: HISTORY_POLL_MS },
  );
  // While another range loads, the last one stays on screen, so the page keeps its height and place.
  const [kept, setKept] = useState(history.data);
  if (history.data !== undefined && history.data !== kept) setKept(history.data);
  const shown = history.data ?? kept;
  const loading = history.data === undefined && history.status !== "error";
  const projects = topology.data?.projects ?? null;
  const current = projects?.find((candidate) => candidate.id === id);
  // The map lays out again whenever its list changes, so it gets the same list until the project does.
  const mapped = useMemo(() => (current === undefined ? [] : [current]), [current]);
  const { selected, close: closeNode } = useNodeParam(projects);
  const { change, close: closeChange } = useChangeParam();

  function setRange(next: HistoryRange) {
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        if (next === "30d") updated.delete("range");
        else updated.set("range", next);
        return updated;
      },
      { preventScrollReset: true },
    );
  }

  return (
    <Loadable state={topology}>
      {(data) => {
        const project = data.projects.find((candidate) => candidate.id === id);
        if (project === undefined) return <NotFound />;
        const repository = project.nodes.find(
          (node) => node.kind === "repository" && (node.source !== null || node.delivery !== null),
        );
        const endpoints = project.nodes.filter((node) => node.kind === "endpoint").length;
        const listings = project.nodes.filter((node) => node.kind === "listing").length;
        const view = shown;
        const monitorIds = project.nodes.flatMap((node) =>
          node.kind === "endpoint" ? [node.monitor] : [],
        );
        return (
          <div className="page-wide project-page">
            <nav className="crumbs" aria-label="Breadcrumb">
              <Link to="/">Control Room</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{project.label}</span>
            </nav>
            <header className="project-hero">
              <div className="project-title">
                <SiteIcon icon={project.icon} />
                <h1>{project.label}</h1>
                <ProjectState project={project} monitoring={data.monitoring} />
                <ProjectExtras project={project} />
              </div>
              <p className="page-sub project-sub">
                {commitRepository(project) === null ? (
                  // Hosted somewhere other than GitHub, which infrared has no address for.
                  <span className="project-repo">{project.repository}</span>
                ) : (
                  <OffsiteLink
                    className="project-repo"
                    href={`https://github.com/${project.repository}`}
                  >
                    {project.repository}
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
                    </svg>
                    <span className="visually-hidden"> (opens GitHub in a new tab)</span>
                  </OffsiteLink>
                )}
                <span>
                  {endpoints} {endpoints === 1 ? "endpoint" : "endpoints"}
                </span>
                {listings === 0 ? null : (
                  <span>
                    {listings} {listings === 1 ? "listing" : "listings"}
                  </span>
                )}
              </p>
              <div className="project-range">
                <Segmented
                  label="Range"
                  value={range}
                  onChange={setRange}
                  options={HISTORY_RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }))}
                />
              </div>
            </header>

            {view === undefined ? (
              <Loadable state={history}>{() => null}</Loadable>
            ) : (
              <div className="project-ranged" aria-busy={loading || undefined}>
                <Figures view={view} />
                <StaleConnectors view={view} now={now} />
                <section className="card project-activity" aria-labelledby="activity-heading">
                  <div className="card-head">
                    <h2 id="activity-heading">Activity</h2>
                    <span className="card-note">
                      Deploys and downtime by day. Pick a day to see it below.
                    </span>
                    <ul className="strip-legend" aria-hidden="true">
                      <li>
                        <i className="strip-dot" data-state="passed" data-kind="run" />
                        Deploy
                      </li>
                      <li>
                        <i className="strip-dot" data-state="failed" data-kind="run" />
                        Failed deploy
                      </li>
                      <li>
                        <i className="strip-dot" data-state="passed" data-kind="outside" />
                        Rollback, rebuild or dashboard deploy
                      </li>
                      <li>
                        <i className="strip-release" />
                        Release
                      </li>
                      <li>
                        <i className="strip-legend-down" />
                        Downtime
                      </li>
                    </ul>
                  </div>
                  <div className="card-body">
                    <ActivityStrip
                      days={stripDays(view, now)}
                      now={now}
                      onPick={(start) => {
                        const day = document.getElementById(`day-${String(start)}`);
                        day?.scrollIntoView({ block: "start" });
                        day?.focus({ preventScroll: true });
                      }}
                    />
                  </div>
                </section>
              </div>
            )}

            <section className="project-now" aria-labelledby="now-heading">
              <div className="section-head">
                <h2 id="now-heading">Current state</h2>
              </div>
              {wide ? (
                <Suspense fallback={<p className="muted">Loading the map…</p>}>
                  <TopologyCanvas
                    projects={mapped}
                    monitoring={data.monitoring}
                    nodeStyle="detailed"
                  />
                </Suspense>
              ) : (
                <FlowMap projects={mapped} monitoring={data.monitoring} />
              )}
              <div className="project-now-grid">
                {repository === undefined ? null : (
                  <PullRequests repository={repository.id} now={now} />
                )}
                <Monitors project={project} history={view} now={now} />
              </div>
            </section>

            {view === undefined ? null : (
              <HistoryList
                view={view}
                entries={historyEntries(view)}
                project={project.id}
                now={now}
                incidentsLink={
                  monitorIds.length === 1
                    ? `/incidents?monitor=${monitorIds[0] ?? ""}`
                    : "/incidents"
                }
              />
            )}

            {change === null ? null : (
              <ChangePanel
                key={`${change.project}:${change.sha}`}
                project={change.project}
                sha={change.sha}
                projects={data.projects}
                refresh={undefined}
                onClose={closeChange}
              />
            )}
            <HeartbeatPanelOverPage projects={data.projects} />
            {selected === null ? null : (
              <NodeDetails
                node={selected.node}
                fallbackStatus={selected.fallbackStatus}
                refresh={undefined}
                project={selected.project}
                dataCentres={data.providers.dataCentres}
                onClose={closeNode}
              />
            )}
          </div>
        );
      }}
    </Loadable>
  );
}
