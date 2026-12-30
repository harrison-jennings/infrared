import { Hono } from "hono";
import {
  type ErrorResponse,
  HISTORY_RANGES,
  type HistoryCommitView,
  type HistoryDeployView,
  type HistoryHeartbeatView,
  type HistoryIncidentView,
  type HistoryOutsideView,
  type HistoryRange,
  type HistoryReleaseView,
  type IncidentProviderEvent,
  type ProjectHistoryResponse,
} from "../../shared/api";
import { runIdOf } from "../../shared/heartbeats";
import { providerDirectory, providerLabel } from "../../shared/providers";
import type { RunRecord } from "../../shared/records";
import { commitRepository, type CompiledTopology, type Project } from "../../shared/topology";
import { readCloudflareState } from "../connectors/cloudflare/state";
import { commitUrl } from "../connectors/github/links";
import { readConnectorState, readDefaultBranches } from "../connectors/github/state";
import {
  readCommitsSince,
  readDeployRunsSince,
  readFirstChecks,
  readRunsOn,
  readRunsSince,
} from "../db/delivery";
import { readBadRunsSince, readRunCounts } from "../db/heartbeats";
import { incidentsForMonitors } from "../db/incidents";
import { latestUpdates } from "../db/incident-updates";
import { readListings, readReleases, RELEASES_KEPT } from "../db/listings";
import { listWindows } from "../db/maintenance";
import { readEventsBetween } from "../db/providers";
import { readLastCycle } from "../db/system-state";
import { liveTopology } from "../drill";
import { environmentOf } from "../environment";
import { toRunId } from "../monitor/cycle";
import { changeStages, firstCheckTargets } from "./changes";
import { connectorFreshness } from "./delivery-status";
import { DEPLOY_RECORD_DAYS } from "./incident-deploys";
import {
  affectedOnPath,
  heartbeatPath,
  PROVIDER_LOOKBACK_MS,
  pathMappings,
  pathNodes,
} from "./incident-providers";
import { plainVersion } from "./listings";
import { deploymentView, runView } from "./node-detail";
import { eventView } from "./provider-status";
import { readServing, servingTargets } from "./runtime-status";
import { coveredMinutes, monitorStats, parseUtcOffset, sliceStarts } from "./stats";

/*
 * A project's history over a range: its commits and how far each got, its deploys (pipeline runs,
 * and the rollbacks, rebuilds and dashboard deploys no run made), incidents on its endpoints,
 * releases, provider events on its path, failed scheduled workflows and maintenance, with figures
 * for the range. Built only from the records; the page groups them into the viewer's days.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** A release links to the run that made it when it was published while the run ran, or just after. */
const RELEASE_AFTER_RUN_MS = 5 * 60_000;

/** Enough of a runtime's deployments to cover 90 days, and the one before them. */
const DEPLOYMENTS_READ = 200;

/** A heartbeat's missed or failed times read for the range: 90 days of a daily one, and then some. */
const BAD_RUNS_READ = 200;

/** When a run happened: its end, else its start. */
const runAt = (run: RunRecord): string | null => run.endedAt ?? run.startedAt;

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The project's nodes by role. */
function roles(project: Project) {
  const edges = project.edges;
  const publishes = (id: string) =>
    edges.some((edge) => edge.from === id && edge.relationship === "publishes");
  const deploysTo = (id: string) =>
    edges.find((edge) => edge.from === id && edge.relationship === "deploys")?.to;
  // Deliveries a connector reads or a reporter writes.
  const read = project.nodes.filter(
    (node) => node.kind === "delivery" && (node.source !== null || node.reportedBy !== null),
  );
  return {
    repository: project.nodes.find((node) => node.kind === "repository" && node.source !== null),
    // The repository whose scheduled runs are known, read by GitHub or reported.
    scheduler: project.nodes.find(
      (node) => node.kind === "repository" && (node.source !== null || node.reportedBy !== null),
    ),
    // A delivery that only publishes listings isn't a deploy.
    deployers: read.filter((node) => deploysTo(node.id) !== undefined || !publishes(node.id)),
    publishers: read.filter((node) => publishes(node.id)),
    runtimes: project.nodes.filter((node) => node.kind === "runtime"),
    endpoints: project.nodes.filter((node) => node.kind === "endpoint"),
    listings: project.nodes.filter((node) => node.kind === "listing"),
    deploysTo,
  };
}

export interface HistoryWindow {
  range: HistoryRange;
  /** The viewer's midnight at the start of the range. */
  from: string;
  /** The last monitoring cycle, which the availability figures run to. */
  end: string;
  utcOffset: number;
  now: number;
  preview: boolean;
}

/** One project's history over a window. */
export async function projectHistory(
  db: D1Database,
  topology: CompiledTopology,
  project: Project,
  window: HistoryWindow,
): Promise<ProjectHistoryResponse> {
  const { from, now } = window;
  const to = new Date(now).toISOString();
  const within = (at: string | null): at is string => at !== null && at >= from && at <= to;
  const { repository, scheduler, deployers, publishers, runtimes, endpoints, listings, deploysTo } =
    roles(project);
  const enabled = topology.monitors.filter(
    (monitor) => monitor.enabled && monitor.project === project.id,
  );
  const monitorIds = topology.monitors
    .filter((monitor) => monitor.project === project.id)
    .map((monitor) => monitor.id);
  const heartbeats = topology.heartbeats.filter((heartbeat) => heartbeat.project === project.id);
  const heartbeatIds = heartbeats.map((heartbeat) => heartbeat.id);
  // Heartbeats' runs are keyed by when they were due, to the minute.
  const dueSince = runIdOf(Date.parse(from));
  const listingIds = listings.map((node) => node.id);
  const readSince = new Date(
    Math.min(Date.parse(from), now - DEPLOY_RECORD_DAYS * DAY_MS),
  ).toISOString();

  const branches = await readDefaultBranches(db);
  const branch = branches.get(project.repository) ?? null;
  const [
    commits,
    deployRuns,
    scheduledRuns,
    serving,
    incidents,
    stats,
    listingData,
    events,
    windows,
    githubState,
    cloudflareState,
    badRuns,
    heartbeatCounts,
  ] = await Promise.all([
    repository === undefined || branch === null
      ? Promise.resolve([])
      : readCommitsSince(db, project.repository, branch, from),
    readDeployRunsSince(
      db,
      [...deployers, ...publishers].map((node) => node.id),
      readSince,
    ),
    scheduler === undefined
      ? Promise.resolve([])
      : readRunsSince(db, [scheduler.id], "scheduled", from),
    readServing(db, servingTargets([project]), branches, DEPLOYMENTS_READ),
    incidentsForMonitors(db, [...monitorIds, ...heartbeatIds], from),
    enabled.length === 0
      ? Promise.resolve([])
      : monitorStats(
          db,
          enabled.map((monitor) => monitor.id),
          window.range,
          window.end,
          window.utcOffset,
        ),
    listingIds.length === 0
      ? Promise.resolve(null)
      : Promise.all([
          readListings(db, listingIds),
          readReleases(db, [project.repository], RELEASES_KEPT),
        ]),
    readEventsBetween(db, from, to),
    listWindows(db, from),
    readConnectorState(db),
    readCloudflareState(db),
    readBadRunsSince(db, heartbeatIds, dueSince, BAD_RUNS_READ),
    readRunCounts(db, heartbeatIds, dueSince),
  ]);
  const messages = new Map(
    commits.flatMap((commit) => (commit.message === "" ? [] : [[commit.sha, commit.message]])),
  );
  const view = (run: RunRecord) => runView(run, commitRepository(project), messages);
  const releases = listingData?.[1].get(project.repository) ?? [];
  const listingState = listingData?.[0];

  // --- commits ---------------------------------------------------------------------------------
  const nodeIds = new Set(project.nodes.map((node) => node.id));
  const commitRuns = (
    await readRunsOn(
      db,
      commits.map((commit) => commit.sha),
    )
  ).filter((run) => nodeIds.has(run.node));
  const monitors = new Set(enabled.map((monitor) => monitor.id));
  const inputs = commits.map((commit) => ({
    project,
    sha: commit.sha,
    committedAt: commit.committedAt,
    branch: commit.branch,
    runs: commitRuns.filter((run) => run.sha === commit.sha),
    monitors,
    now,
    ...(listingState === undefined ? {} : { listings: listingState, releases }),
  }));
  const firstChecks = await readFirstChecks(
    db,
    inputs.flatMap((input) => firstCheckTargets(input)),
  );
  const deployerIds = new Set(deployers.map((node) => node.id));
  const commitViews: HistoryCommitView[] = commits.map((commit, index) => {
    const input = inputs[index];
    const stages = input === undefined ? null : changeStages({ ...input, firstChecks });
    // Each deploying delivery's latest run on the commit.
    const latest = new Map<string, RunRecord>();
    for (const run of input?.runs ?? []) {
      if (run.kind === "deploy" && deployerIds.has(run.node)) latest.set(run.node, run);
    }
    const deploys = [...latest.values()];
    const liveAt =
      stages?.deploy === "passed"
        ? (deploys
            .flatMap((run) => (run.state === "passed" && run.endedAt !== null ? [run.endedAt] : []))
            .sort()
            .at(-1) ?? null)
        : null;
    const failedRun = deploys.find((run) => run.state === "failed");
    const failedDelivery = deployers.find((node) => node.id === failedRun?.node);
    const kept =
      failedRun === undefined
        ? undefined
        : deployRuns
            .filter(
              (run) =>
                run.node === failedRun.node &&
                run.state === "passed" &&
                run.endedAt !== null &&
                run.endedAt < (failedRun.startedAt ?? failedRun.endedAt ?? to),
            )
            .at(-1);
    return {
      sha: commit.sha,
      message: commit.message === "" ? null : commit.message,
      author: commit.author === "" ? null : commit.author,
      committedAt: commit.committedAt,
      url: commitUrl(project.repository, commit.sha),
      stages: stages ?? { ci: null, deploy: null, version: null, check: null, release: null },
      liveAt,
      failed:
        failedRun === undefined || failedDelivery === undefined
          ? null
          : {
              delivery: failedDelivery.id,
              label: failedDelivery.label,
              run: view(failedRun),
              keptServing: kept?.sha ?? null,
            },
    };
  });

  // --- deploys, and the deployments no pipeline run made ---------------------------------------
  const deployViews: HistoryDeployView[] = [];
  for (const run of deployRuns) {
    const at = runAt(run);
    if (!deployerIds.has(run.node) || !within(at) || run.state === "cancelled") continue;
    deployViews.push({
      at,
      node: run.node,
      state: run.state === "passed" ? "passed" : run.state === "failed" ? "failed" : "running",
      kind: "run",
    });
  }
  const outside: HistoryOutsideView[] = [];
  for (const runtime of runtimes) {
    const ordered = [...(serving.get(runtime.id) ?? [])].sort((a, b) =>
      b.deployment.createdAt.localeCompare(a.deployment.createdAt),
    );
    ordered.forEach((entry, index) => {
      const largest = entry.versions[0];
      if (!within(entry.deployment.createdAt) || largest === undefined) return;
      // A pipeline run's own deployment is its run; a rollback never is, even of its build.
      if (largest.origin === "pipeline" && entry.deployment.triggeredBy !== "rollback") return;
      const before = ordered[index + 1];
      const previous = before?.versions[0];
      outside.push({
        node: runtime.id,
        label: runtime.label,
        deployment: deploymentView(entry.deployment, entry.versions, project.repository, messages),
        previous:
          before === undefined || previous === undefined
            ? null
            : { sha: previous.sha, version: previous.version, at: before.deployment.createdAt },
      });
      deployViews.push({
        at: entry.deployment.createdAt,
        node: runtime.id,
        state: "passed",
        kind: "outside",
      });
    });
  }
  deployViews.sort((a, b) => a.at.localeCompare(b.at));
  outside.sort((a, b) => b.deployment.createdAt.localeCompare(a.deployment.createdAt));

  // --- incidents -------------------------------------------------------------------------------
  const written = await latestUpdates(
    db,
    incidents.map((incident) => incident.id),
  );
  const incidentViews: HistoryIncidentView[] = incidents.map((incident) => {
    const monitor = topology.monitors.find((candidate) => candidate.id === incident.monitorId);
    const heartbeat = heartbeats.find((candidate) => candidate.id === incident.monitorId);
    const endpoint = endpoints.find((node) => node.monitor === incident.monitorId);
    const path = new Set(
      heartbeat !== undefined
        ? (heartbeatPath(topology, heartbeat)?.nodes ?? []).map((node) => node.id)
        : endpoint === undefined
          ? []
          : pathNodes(project, endpoint.id).map((node) => node.id),
    );
    const start = new Date(Date.parse(incident.openedAt) - PROVIDER_LOOKBACK_MS).toISOString();
    const end = incident.recoveredAt ?? to;
    const onPath = (at: string, node: string) => path.has(node) && at >= start && at <= end;
    const runsOnPath = deployRuns.filter((run) => {
      const at = runAt(run);
      return at !== null && deployerIds.has(run.node) && onPath(at, run.node);
    }).length;
    const outsideOnPath = outside.filter((entry) =>
      onPath(entry.deployment.createdAt, entry.node),
    ).length;
    return {
      id: incident.id,
      kind: heartbeat === undefined ? "monitor" : "heartbeat",
      monitorId: incident.monitorId,
      monitorLabel: heartbeat?.label ?? monitor?.label ?? incident.monitorId,
      host: monitor === undefined ? null : new URL(monitor.url).host,
      openedAt: incident.openedAt,
      recoveredAt: incident.recoveredAt,
      openingReason: incident.openingReason,
      openingRunId: incident.openingRunId,
      latestUpdate: written.get(incident.id)?.latest ?? null,
      deploysOnPath: runsOnPath + outsideOnPath,
    };
  });
  // A heartbeat that didn't report is work that didn't happen, not downtime: only endpoints'
  // incidents count as time down.
  const spans = incidents
    .filter((incident) => !heartbeatIds.includes(incident.monitorId))
    .map((incident) => ({ openedAt: incident.openedAt, recoveredAt: incident.recoveredAt }));
  const durations = incidents.map(
    (incident) =>
      ((incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt)) -
        Date.parse(incident.openedAt)) /
      MINUTE_MS,
  );

  // --- heartbeats' missed and failed times that opened no incident of their own -----------------
  const heartbeatViews: HistoryHeartbeatView[] = badRuns
    .flatMap((run): HistoryHeartbeatView[] => {
      const heartbeat = heartbeats.find((candidate) => candidate.id === run.heartbeatId);
      if (heartbeat === undefined || (run.state !== "missed" && run.state !== "failed")) return [];
      const own = incidents.filter((incident) => incident.monitorId === run.heartbeatId);
      // The incident it opened has its own row.
      if (own.some((incident) => incident.openingRunId === run.dueRunId)) return [];
      const part = own.find(
        (incident) =>
          incident.firstFailureRunId <= run.dueRunId &&
          (incident.recoveryRunId === null || run.dueRunId < incident.recoveryRunId),
      );
      const due = new Date(Date.parse(run.dueRunId)).toISOString();
      const maintenance = windows.some(
        (entry) =>
          entry.monitorIds.includes(run.heartbeatId) && entry.startsAt <= due && due < entry.endsAt,
      );
      return [
        {
          heartbeat: heartbeat.id,
          label: heartbeat.label,
          due,
          state: run.state,
          reportedAt: run.state === "failed" ? run.endedAt : null,
          error: run.errors[0] ?? null,
          incidentId: part?.id ?? null,
          context: part !== undefined ? "incident" : maintenance ? "maintenance" : "streak",
        },
      ];
    })
    .filter((view) => within(view.due))
    .sort((a, b) => b.due.localeCompare(a.due));
  const timesDue = [...heartbeatCounts.values()].reduce((sum, counts) => sum + counts.settled, 0);
  const onTime = [...heartbeatCounts.values()].reduce((sum, counts) => sum + counts.onTime, 0);

  // --- releases --------------------------------------------------------------------------------
  const publishRuns = deployRuns.filter((run) => publishers.some((node) => node.id === run.node));
  const releaseView = (release: (typeof releases)[number]): HistoryReleaseView => {
    const published = Date.parse(release.publishedAt);
    const run = publishRuns.find((candidate) => {
      if (candidate.startedAt === null) return false;
      const end = Date.parse(candidate.endedAt ?? candidate.startedAt) + RELEASE_AFTER_RUN_MS;
      return published >= Date.parse(candidate.startedAt) && published <= end;
    });
    const version = plainVersion(release.tag);
    return {
      tag: release.tag,
      name: release.name,
      publishedAt: release.publishedAt,
      url: release.url,
      run: run === undefined ? null : view(run),
      listings: listings.map((node) => {
        const state = listingState?.get(node.id);
        return {
          node: node.id,
          label: node.label,
          marketplace: node.marketplace,
          listed: state?.versions.includes(version) ?? false,
          at: state?.version === version ? state.publishedAt : null,
        };
      }),
    };
  };
  const releaseViews = releases.filter((release) => within(release.publishedAt)).map(releaseView);
  const newest = releases[0];
  const newestView = newest === undefined ? undefined : releaseView(newest);

  // --- provider events on the project's path ---------------------------------------------------
  const mappings = pathMappings(project.nodes);
  const directory = providerDirectory(topology.providers);
  const providerEvents: IncidentProviderEvent[] = events.flatMap((event) => {
    const mapping = mappings.find((candidate) => candidate.provider === event.provider);
    const pathComponents = mapping === undefined ? [] : affectedOnPath(event, mapping);
    if (pathComponents.length === 0) return [];
    const info = providerLabel(directory, event.provider);
    return [
      {
        ...eventView(event),
        provider: info.id,
        name: info.name,
        host: info.host,
        mark: info.mark,
        endedAt: event.endedAt,
        pathComponents,
      },
    ];
  });

  // --- connectors ------------------------------------------------------------------------------
  const connectors: ProjectHistoryResponse["connectors"] = [];
  if (repository !== undefined) {
    const github = connectorFreshness(
      "GitHub",
      githubState.read?.lastReadAt ?? null,
      now,
      window.preview,
    );
    connectors.push({ name: github.name, readAt: github.readAt, fresh: github.fresh });
  }
  if (runtimes.some((node) => node.source !== null)) {
    const cloudflare = connectorFreshness(
      "Cloudflare",
      cloudflareState?.lastReadAt ?? null,
      now,
      window.preview,
    );
    connectors.push({ name: cloudflare.name, readAt: cloudflare.readAt, fresh: cloudflare.fresh });
  }

  const live = commitViews.flatMap((commit) =>
    commit.liveAt === null
      ? []
      : [(Date.parse(commit.liveAt) - Date.parse(commit.committedAt)) / 1000],
  );
  const deploysToRuntimes = deployers.some((node) => deploysTo(node.id) !== undefined);
  return {
    project: project.id,
    range: window.range,
    from,
    to,
    figures: {
      availability:
        enabled.length === 0
          ? null
          : {
              lowest: stats.reduce<number | null>(
                (low, entry) =>
                  entry.availability === null
                    ? low
                    : low === null
                      ? entry.availability
                      : Math.min(low, entry.availability),
                null,
              ),
              monitors: enabled.map((monitor) => ({
                id: monitor.id,
                label: monitor.label,
                host: new URL(monitor.url).host,
                availability:
                  stats.find((entry) => entry.monitorId === monitor.id)?.availability ?? null,
              })),
            },
      deploys:
        deployers.length === 0
          ? null
          : {
              total: deployViews.length,
              failed: deployViews.filter((deploy) => deploy.state === "failed").length,
              outside: outside.length,
            },
      incidents: {
        count: incidents.length,
        longestMinutes: durations.length === 0 ? null : Math.round(Math.max(...durations)),
        downMinutes: Math.round(coveredMinutes(spans, Date.parse(from), now)),
      },
      commitToLive: deploysToRuntimes
        ? {
            medianSeconds: (() => {
              const value = median(live);
              return value === null ? null : Math.round(value);
            })(),
            of: live.length,
          }
        : null,
      releases:
        listings.length === 0
          ? null
          : {
              count: releaseViews.length,
              latest:
                newestView === undefined
                  ? null
                  : {
                      tag: newestView.tag,
                      listed: newestView.listings.filter((listing) => listing.listed).length,
                      of: newestView.listings.length,
                    },
            },
      heartbeats: heartbeats.length === 0 ? null : { onTime, due: timesDue },
    },
    commits: commitViews,
    deploys: deployViews,
    outside,
    incidents: incidentViews,
    releases: releaseViews,
    providerEvents,
    scheduled: scheduledRuns
      .filter((run) => run.state === "failed" && within(runAt(run)))
      .reverse()
      .map((run) => ({ node: run.node, run: view(run) })),
    heartbeats: heartbeatViews,
    maintenance: windows
      .filter(
        (entry) =>
          entry.startsAt <= to &&
          entry.monitorIds.some((id) => monitorIds.includes(id) || heartbeatIds.includes(id)),
      )
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        startsAt: entry.startsAt,
        endsAt: entry.endsAt,
        monitors: entry.monitorIds.filter(
          (id) => monitorIds.includes(id) || heartbeatIds.includes(id),
        ),
      })),
    connectors,
    truncated: Date.parse(from) < now - DEPLOY_RECORD_DAYS * DAY_MS,
  };
}

export const projectHistoryApi = new Hono<{ Bindings: Env }>();

/** One project's history over 7, 30 or 90 days, from the viewer's midnight. */
projectHistoryApi.get("/:id/history", async (c) => {
  const range = c.req.query("range") ?? "30d";
  const utcOffset = parseUtcOffset(c.req.query("utcOffset"));
  if (!(HISTORY_RANGES as readonly string[]).includes(range) || utcOffset === null) {
    return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  }
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const project = topology.projects.find((candidate) => candidate.id === c.req.param("id"));
  if (project === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  const now = Date.now();
  const end = (await readLastCycle(c.env.DB))?.runId ?? toRunId(now);
  const history = await projectHistory(c.env.DB, topology, project, {
    range: range as HistoryRange,
    // Slice starts are run IDs (minutes); records compare as full ISO timestamps.
    from: new Date(
      Date.parse(sliceStarts(range as HistoryRange, end, utcOffset)[0] ?? end),
    ).toISOString(),
    end,
    utcOffset,
    now,
    preview: environmentOf(c.env, c.req.url) === "preview",
  });
  return c.json<ProjectHistoryResponse>(history);
});
