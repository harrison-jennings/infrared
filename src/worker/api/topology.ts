import { Hono } from "hono";
import {
  type DeliveryLineView,
  type EndpointChecksView,
  type LatestChangeView,
  TOPOLOGY_RECENT_CHECKS,
  type TopologyChangedResponse,
  type TopologyNodeView,
  type TopologyResponse,
} from "../../shared/api";
import { worstRuntimeState } from "../../shared/state";
import type { Project } from "../../shared/topology";
import { recentChecks } from "../db/checks";
import { readMonitorStates } from "../db/monitor-state";
import { liveTopology } from "../drill";
import { toStateView } from "./views";
import { activeMaintenance } from "../db/maintenance";
import { readLastCycle } from "../db/system-state";
import { environmentOf } from "../environment";
import { isMonitoringEnabled } from "../monitor/run";
import { nodeProviderViews, providerSection, readProviderData } from "./provider-status";
import {
  type DeliveryRead,
  lastRunChange,
  readDelivery,
  readFirstChecks,
  readRecentRuns,
  readScheduledRuns,
  readRunsOn,
} from "../db/delivery";
import { readConnectorState, readDefaultBranches } from "../connectors/github/state";
import { readReportedLines } from "../db/reports";
import {
  connectorFreshness,
  deliveryLines,
  deliveryTargets,
  reportedTargets,
} from "./delivery-status";
import { changeStages, firstCheckTargets, projectItems } from "./changes";
import { readServing, servingTargets } from "./runtime-status";
import {
  deliveryAttachments,
  repositoryAttachments,
  runtimeAttachments,
  scheduledItems,
} from "./attached";
import { SCHEDULE_HISTORY } from "./scheduled";
import {
  listingItems,
  listingLines,
  publishersOf,
  RELEASE_RUNS_READ,
  releaseOfRun,
  unsettledPublishers,
} from "./listings";
import { readListings, readReleases, RELEASES_KEPT, type StoredListing } from "../db/listings";
import { readListingsState } from "../connectors/listings/state";
import { readResourcesFor } from "../db/runtime";
import type { ReleaseRecord, ResourceRecord, RunRecord } from "../../shared/records";
import { readCloudflareState } from "../connectors/cloudflare/state";
import { schedulerStatus } from "./scheduler";
import { heartbeatItems, readHeartbeatLines, withHeartbeats } from "./heartbeats";
import { domainAttachments, domainItems, domainViews } from "./domains";
import { certificateAttachments, certificateItems, certificatesStatus } from "./certificates";
import { certificateHosts } from "../../shared/certificates";

export const topologyApi = new Hono<{ Bindings: Env }>();

/**
 * The listings connector's records, read once: three reads, only when the topology has listings,
 * and one for each delivery that publishes a listing without the newest release.
 */
interface ListingData {
  freshness: { fresh: boolean; readAt: string | null };
  listings: Map<string, StoredListing>;
  releases: Map<string, ReleaseRecord[]>;
  /** Those deliveries' recent runs, by delivery. */
  runs: Map<string, RunRecord[]>;
}

async function readListingData(
  db: D1Database,
  projects: readonly Project[],
  now: number,
  preview: boolean,
): Promise<ListingData | null> {
  const nodes = projects.flatMap((project) =>
    project.nodes.filter((node) => node.kind === "listing").map((node) => node.id),
  );
  if (nodes.length === 0) return null;
  const repositories = projects
    .filter((project) => project.nodes.some((node) => node.kind === "listing"))
    .map((project) => project.repository);
  const [state, listings, releases] = await Promise.all([
    readListingsState(db),
    readListings(db, nodes),
    readReleases(db, repositories, RELEASES_KEPT),
  ]);
  const runs = await Promise.all(
    unsettledPublishers(projects, listings, releases).map(
      async (delivery) =>
        [delivery, await readRecentRuns(db, delivery, ["deploy"], RELEASE_RUNS_READ)] as const,
    ),
  );
  return {
    freshness: connectorFreshness("Listings", state?.lastReadAt ?? null, now, preview),
    listings,
    releases,
    runs: new Map(runs),
  };
}

/**
 * The delivery lines with each listing node's line added, and each publishing delivery's passed
 * run naming the release it made.
 */
function withListings(
  projects: readonly Project[],
  lines: Map<string, DeliveryLineView>,
  data: ListingData | null,
  now: number,
): Map<string, DeliveryLineView> {
  if (data === null) return lines;
  const { freshness, listings, releases, runs } = data;
  const result = new Map(lines);
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind !== "listing") continue;
      for (const delivery of publishersOf(project, node.id)) {
        const line = result.get(delivery);
        const tag = releaseOfRun(line, releases.get(project.repository) ?? []);
        if (line?.line === "deploy" && tag !== null) result.set(delivery, { ...line, tag });
      }
    }
  }
  for (const [node, line] of listingLines(projects, listings, releases, runs, freshness, now)) {
    result.set(node, line);
  }
  return result;
}

/**
 * What each runtime the Cloudflare connector reads serves now, with the connector's freshness;
 * null while it has never read, so runtimes keep the GitHub connector's last deploy.
 */
async function cloudflareServing(
  db: D1Database,
  projects: readonly Project[],
  branches: ReadonlyMap<string, string>,
  now: number,
  preview: boolean,
): Promise<Parameters<typeof deliveryLines>[4]> {
  const targets = servingTargets(projects);
  if (targets.length === 0) return null;
  const state = await readCloudflareState(db);
  if (state === null && !preview) return null;
  const freshness = connectorFreshness("Cloudflare", state?.lastReadAt ?? null, now, preview);
  const serving = new Map<string, { version: string; sha: string | null; at: string }>();
  if (freshness.fresh) {
    for (const [node, deployments] of await readServing(db, targets, branches, 1)) {
      const newest = deployments[0];
      const largest = newest?.versions[0];
      if (newest !== undefined && largest !== undefined) {
        serving.set(node, {
          version: largest.version,
          sha: largest.sha,
          at: newest.deployment.createdAt,
        });
      }
    }
  }
  return { freshness, serving };
}

/**
 * Each project's latest change, its default branch's newest commit, with its stages: two reads for
 * every project, the runs on those commits and then the first checks after their deploys.
 */
async function latestChanges(
  db: D1Database,
  projects: readonly Project[],
  delivery: DeliveryRead,
  monitors: readonly { id: string }[],
  now: number,
  listingData: ListingData | null,
): Promise<Map<string, LatestChangeView>> {
  const enabled = new Set(monitors.map((monitor) => monitor.id));
  const heads = projects.flatMap((project) => {
    const repository = project.nodes.find(
      (node) => node.kind === "repository" && node.source !== null,
    );
    const head = repository === undefined ? undefined : delivery.heads.get(repository.id);
    return head === undefined ? [] : [{ project, head }];
  });
  const runs = await readRunsOn(
    db,
    heads.map(({ head }) => head.sha),
  );
  const inputs = heads.map(({ project, head }) => ({
    project,
    sha: head.sha,
    committedAt: head.committedAt,
    branch: head.branch,
    runs: runs.filter((run) => run.sha === head.sha),
    monitors: enabled,
    now,
    ...(listingData === null
      ? {}
      : {
          listings: listingData.listings,
          releases: listingData.releases.get(project.repository) ?? [],
        }),
  }));
  const firstChecks = await readFirstChecks(
    db,
    inputs.flatMap((input) => firstCheckTargets(input)),
  );
  return new Map(
    inputs.map((input) => [
      input.project.id,
      {
        sha: input.sha,
        committedAt: input.committedAt,
        stages: changeStages({ ...input, firstChecks }),
      },
    ]),
  );
}

// One indexed read, so the Control Room can ask often whether to reload the map.
topologyApi.get("/changed", async (c) =>
  c.json<TopologyChangedResponse>({ runsChangedAt: await lastRunChange(c.env.DB) }),
);

topologyApi.get("/", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const enabledMonitors = topology.monitors.filter((monitor) => monitor.enabled);
  const enabled = new Map(enabledMonitors.map((monitor) => [monitor.id, monitor]));
  const now = Date.now();
  const preview = environmentOf(c.env, c.req.url) === "preview";
  // Every monitor's state, each enabled monitor's recent checks, the maintenance windows in
  // progress, the last cycle, the stored provider state the nodes depend on, and what the GitHub
  // connector last read.
  const [states, recent, maintenance, lastCycle, providers, github, branches] = await Promise.all([
    readMonitorStates(c.env.DB),
    recentChecks(
      c.env.DB,
      enabledMonitors.map((monitor) => monitor.id),
      TOPOLOGY_RECENT_CHECKS,
    ),
    activeMaintenance(c.env.DB, new Date(now).toISOString()),
    readLastCycle(c.env.DB),
    readProviderData(c.env.DB, topology, now, preview),
    readConnectorState(c.env.DB),
    readDefaultBranches(c.env.DB),
  ]);
  const targets = deliveryTargets(topology.projects, branches);
  const delivery = await readDelivery(c.env.DB, targets.heads, targets.deliveries);
  const reportedNodes = reportedTargets(topology.projects);
  const reported = await readReportedLines(
    c.env.DB,
    reportedNodes.repositories,
    reportedNodes.runtimes,
  );
  const freshness = connectorFreshness("GitHub", github.read?.lastReadAt ?? null, now, preview);
  const cloudflare = await cloudflareServing(c.env.DB, topology.projects, branches, now, preview);
  const listingData = await readListingData(c.env.DB, topology.projects, now, preview);
  // Listed domains as last read: their warnings hang beneath the endpoints on them and reach
  // their projects' headers, but never change a state.
  const domains = await domainViews(c.env.DB, topology.domains, now);
  // And monitored hosts' certificates, whose overdue renewal does the same.
  const certificates = (
    await certificatesStatus(c.env.DB, c.env, certificateHosts(topology.monitors), now)
  ).hosts;
  const lines = withListings(
    topology.projects,
    deliveryLines(topology.projects, delivery, freshness, branches, cloudflare, reported),
    listingData,
    now,
  );
  // What hangs beneath nodes, as each connector last read it: runtimes' bindings and cron
  // triggers, and repositories' scheduled workflows. They stay while a connector is stale, since
  // their parent says so, but a missed or failed run is only judged, and only reaches the
  // project's header, while GitHub is fresh.
  const runtimeNodes = servingTargets(topology.projects).map((target) => target.node);
  const repositoryNodes = topology.projects.flatMap((project) =>
    project.nodes.flatMap((node) =>
      node.kind === "repository" && node.source !== null ? [node.id] : [],
    ),
  );
  // A heartbeat is infrared's own judgement, so it shows whether or not a connector is fresh.
  const [resources, scheduled, heartbeatLines] = await Promise.all([
    cloudflare === null
      ? Promise.resolve(new Map<string, ResourceRecord[]>())
      : readResourcesFor(c.env.DB, runtimeNodes),
    readScheduledRuns(c.env.DB, repositoryNodes, SCHEDULE_HISTORY),
    readHeartbeatLines(c.env.DB, topology.heartbeats),
  ]);
  const changes = freshness.fresh
    ? await latestChanges(c.env.DB, topology.projects, delivery, enabledMonitors, now, listingData)
    : new Map<string, LatestChangeView>();
  const failedCheckAt = new Map(
    [...delivery.failedChecks].map(([node, checks]) => [
      node,
      checks
        .map((check) => check.endedAt)
        .filter((at): at is string => at !== null)
        .sort()
        .at(-1) ?? null,
    ]),
  );
  // Previews run no cycles, so their sample data always counts as fresh.
  const fresh =
    preview || schedulerStatus(isMonitoringEnabled(c.env), lastCycle, now) === "healthy";

  function checksFor(monitorId: string): EndpointChecksView | null {
    const monitor = enabled.get(monitorId);
    if (monitor === undefined) return null;
    const checks = recent.get(monitorId) ?? [];
    return {
      latestCheck: checks.at(-1) ?? null,
      recent: checks.map(({ runId, outcome, latencyMs, failureReason, statusCode }) => ({
        runId,
        outcome,
        latencyMs,
        failureReason,
        statusCode,
      })),
      intervalSeconds: monitor.intervalSeconds,
      failuresToOpen: monitor.incidentPolicy.failuresToOpen,
      successesToRecover: monitor.incidentPolicy.successesToRecover,
    };
  }

  const projects = topology.projects.map((project) => {
    const nodes: TopologyNodeView[] = project.nodes.map((node) => {
      const monitorId = node.kind === "endpoint" ? node.monitor : undefined;
      return {
        ...node,
        state:
          monitorId === undefined
            ? null
            : toStateView(
                states.get(monitorId),
                maintenance.get(monitorId) ?? null,
                recent.get(monitorId)?.at(-1)?.outcome,
              ),
        checks: monitorId === undefined ? null : checksFor(monitorId),
        providerStatus: nodeProviderViews(node, providers),
        delivery: lines.get(node.id) ?? null,
        attached: withHeartbeats(
          node.id,
          node.kind === "runtime"
            ? runtimeAttachments(node.id, resources.get(node.id) ?? [], providers)
            : node.kind === "repository"
              ? repositoryAttachments(
                  node.id,
                  scheduled.get(node.id) ?? new Map(),
                  providers,
                  now,
                  freshness.fresh,
                )
              : node.kind === "delivery"
                ? deliveryAttachments(node)
                : node.kind === "endpoint" && node.monitor !== undefined
                  ? [
                      ...certificateAttachments(node, enabled.get(node.monitor), certificates),
                      ...domainAttachments(node, enabled.get(node.monitor), domains, now),
                    ]
                  : [],
          topology.heartbeats,
          heartbeatLines,
        ),
      };
    });
    const monitoredStates = nodes.flatMap((node) =>
      node.kind === "endpoint" &&
      node.monitor !== undefined &&
      enabled.has(node.monitor) &&
      node.state
        ? [node.state.runtimeState]
        : [],
    );
    return {
      id: project.id,
      label: project.label,
      repository: project.repository,
      icon: project.icon,
      runtimeState: worstRuntimeState(monitoredStates),
      nodes,
      edges: project.edges,
      latestChange: changes.get(project.id) ?? null,
      items: [
        ...heartbeatItems(project, topology.heartbeats, heartbeatLines),
        ...projectItems(project, lines, delivery.heads, failedCheckAt),
        ...listingItems(project, lines),
        ...certificateItems(project, enabled, certificates),
        ...domainItems(project, enabled, domains, now),
        ...(freshness.fresh
          ? project.nodes.flatMap((node) =>
              scheduledItems(node.id, scheduled.get(node.id) ?? new Map(), now),
            )
          : []),
      ],
    };
  });

  return c.json<TopologyResponse>({
    hash: topology.hash,
    projects,
    providers: providerSection(
      projects.flatMap((project) => project.nodes),
      topology.providers,
      providers,
    ),
    monitoring: { fresh, lastCheckedAt: lastCycle?.completedAt ?? null },
  });
});
