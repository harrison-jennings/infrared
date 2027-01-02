import { Hono } from "hono";
import type {
  DeliveryDetailView,
  IncidentProviderEvent,
  NodeDetailResponse,
  PullRequestView,
  RepositoryDetailView,
  RunView,
  RuntimeDeploymentView,
  RuntimeDetailView,
  ScheduledWorkflowView,
} from "../../shared/api";
import { providerDirectory, providerLabel } from "../../shared/providers";
import type { DeploymentRecord, RunRecord } from "../../shared/records";
import {
  commitRepository,
  type CompiledTopology,
  type ListingNode,
  type Project,
  type TopologyNode,
} from "../../shared/topology";
import { readReportedVersions, readReporterStates } from "../db/reports";
import { commitUrl, pullRequestUrl, runReference } from "../connectors/github/links";
import { readConnectorState, readDefaultBranches } from "../connectors/github/state";
import {
  ciVerdict,
  readHead,
  readScheduledRuns,
  readMessages,
  readRecentRuns,
  readRepository,
} from "../db/delivery";
import { readEventsBetween } from "../db/providers";
import { readResources } from "../db/runtime";
import { readCloudflareState } from "../connectors/cloudflare/state";
import { feedingDeliveries, readServing, type ServedVersion } from "./runtime-status";
import { liveTopology } from "../drill";
import { environmentOf } from "../environment";
import { connectorFreshness } from "./delivery-status";
import { affectedOnPath, PROVIDER_LOOKBACK_MS } from "./incident-providers";
import { eventView } from "./provider-status";
import { scheduleStarts } from "./attached";
import { cadenceOf, missedDue, SCHEDULE_HISTORY } from "./scheduled";
import {
  listingLines,
  marketplaceName,
  plainVersion,
  publishersOf,
  publishingStep,
  RELEASE_RUNS_READ,
  runOfRelease,
} from "./listings";
import { readListings, readReleases, RELEASES_KEPT } from "../db/listings";
import { readListingsState } from "../connectors/listings/state";
import { listingUrl } from "../connectors/listings/map";

/** How many deploys a delivery's panel lists, and pull requests a repository's. */
export const PANEL_RUNS = 8;
export const PANEL_PULL_REQUESTS = 10;

/** A run for a panel: its GitHub reference, commit message and link where they're known. */
export function runView(
  run: RunRecord,
  repository: string | null,
  messages: ReadonlyMap<string, string>,
): RunView {
  const message = run.sha === null ? undefined : messages.get(run.sha);
  return {
    ...run,
    reference: runReference(run),
    message: message === undefined || message === "" ? null : message,
    commitUrl: run.sha === null || repository === null ? null : commitUrl(repository, run.sha),
  };
}

/** Commit messages GitHub stored for these commits; none for a repository GitHub doesn't host. */
function messagesFor(
  db: D1Database,
  repository: string | null,
  shas: readonly (string | null)[],
): Promise<Map<string, string>> {
  const known = shas.flatMap((sha) => (sha === null ? [] : [sha]));
  return repository === null || known.length === 0
    ? Promise.resolve(new Map<string, string>())
    : readMessages(db, repository, known);
}

/** The runtime a delivery deploys to, by its `deploys` edge. */
function deployTarget(project: Project, nodeId: string): { id: string; label: string } | null {
  const edge = project.edges.find(
    (candidate) => candidate.from === nodeId && candidate.relationship === "deploys",
  );
  const runtime = project.nodes.find((node) => node.id === edge?.to);
  return runtime === undefined ? null : { id: runtime.id, label: runtime.label };
}

/**
 * Provider events on what a delivery runs on that overlapped a failed run, from 30 minutes before
 * it began until it ended: overlap, never cause.
 */
async function runEvents(
  db: D1Database,
  topology: Pick<CompiledTopology, "providers">,
  node: TopologyNode,
  run: RunRecord,
  now: number,
): Promise<IncidentProviderEvent[]> {
  if (
    node.kind === "endpoint" ||
    node.kind === "listing" ||
    run.state !== "failed" ||
    run.startedAt === null
  ) {
    return [];
  }
  const from = new Date(Date.parse(run.startedAt) - PROVIDER_LOOKBACK_MS).toISOString();
  const to = run.endedAt ?? new Date(now).toISOString();
  const directory = providerDirectory(topology.providers);
  const events: IncidentProviderEvent[] = [];
  for (const event of await readEventsBetween(db, from, to)) {
    const mapping = node.providers.find((candidate) => candidate.provider === event.provider);
    const components = mapping === undefined ? [] : affectedOnPath(event, mapping);
    if (components.length === 0) continue;
    const info = providerLabel(directory, event.provider);
    events.push({
      ...eventView(event),
      provider: info.id,
      name: info.name,
      host: info.host,
      mark: info.mark,
      endedAt: event.endedAt,
      pathComponents: components,
    });
  }
  return events;
}

async function deliveryDetail(
  db: D1Database,
  topology: Pick<CompiledTopology, "providers">,
  project: Project,
  node: TopologyNode,
  repository: string | null,
  now: number,
): Promise<DeliveryDetailView> {
  const runs = await readRecentRuns(db, node.id, ["deploy"], PANEL_RUNS);
  const messages = await messagesFor(
    db,
    repository,
    runs.map((run) => run.sha),
  );
  const passed = runs.find((run) => run.state === "passed");
  const serving =
    passed ??
    (await readRecentRuns(db, node.id, ["deploy"], 50)).find((run) => run.state === "passed");
  const newest = runs[0];
  return {
    runs: runs.map((run) => runView(run, repository, messages)),
    runtime: deployTarget(project, node.id),
    serving: serving === undefined ? null : { sha: serving.sha, at: serving.endedAt },
    events: newest === undefined ? [] : await runEvents(db, topology, node, newest, now),
  };
}

async function repositoryDetail(
  db: D1Database,
  project: Project,
  node: TopologyNode,
  repository: string,
  branch: string | null,
  now: number,
): Promise<RepositoryDetailView> {
  const [head, scheduledRuns] = await Promise.all([
    branch === null ? Promise.resolve(null) : readHead(db, repository, branch),
    readScheduledRuns(db, [node.id], SCHEDULE_HISTORY),
  ]);
  const read = await readRepository(
    db,
    node.id,
    repository,
    branch,
    head?.sha ?? null,
    PANEL_PULL_REQUESTS,
  );
  const messages = await readMessages(db, repository, [
    ...read.checks.flatMap((run) => (run.sha === null ? [] : [run.sha])),
    ...(read.lastFinished?.sha == null ? [] : [read.lastFinished.sha]),
  ]);
  if (head !== null && head.message !== "") messages.set(head.sha, head.message);
  // Each workflow's latest run on the head, in the order they started.
  const latest = new Map<string, RunRecord>();
  for (const run of read.ci) latest.set(run.name, run);
  const labels = new Map(project.nodes.map((candidate) => [candidate.id, candidate.label]));
  const pullRequests = read.pullRequests.map((pull): PullRequestView => {
    const verdict = ciVerdict(
      read.pullRequestCi.filter((run) => run.sha === pull.sha && run.branch === pull.branch),
    );
    return {
      number: pull.number,
      title: pull.title,
      author: pull.author,
      draft: pull.draft,
      branch: pull.branch,
      sha: pull.sha,
      openedAt: pull.openedAt,
      url: pullRequestUrl(repository, pull.number),
      ci:
        verdict === "failed"
          ? "failing"
          : verdict === "running"
            ? "running"
            : verdict === "passed"
              ? "passing"
              : "none",
      previews: read.previews
        .filter((preview) => preview.branch === pull.branch)
        .map((preview) => ({
          node: preview.node,
          label: labels.get(preview.node) ?? preview.node,
          url: preview.url,
          at: preview.at,
        })),
    };
  });
  const running = [...latest.values()].some(
    (run) => run.state === "running" || run.state === "queued",
  );
  return {
    branch,
    head:
      head === null
        ? null
        : {
            sha: head.sha,
            message: head.message === "" ? null : head.message,
            committedAt: head.committedAt,
            url: commitUrl(repository, head.sha),
          },
    ci: [...latest.values()].map((run) => runView(run, repository, messages)),
    checks: read.checks.map((run) => runView(run, repository, messages)),
    lastFinished:
      running && read.lastFinished !== null
        ? runView(read.lastFinished, repository, messages)
        : null,
    pullRequests,
    scheduled: scheduledViews(
      scheduledRuns.get(node.id),
      (run) => runView(run, repository, messages),
      now,
    ),
  };
}

/**
 * Each scheduled workflow's latest result, a newer run by hand included, and its schedule's recent
 * runs and how often it runs.
 */
function scheduledViews(
  workflows: ReadonlyMap<string, RunRecord[]> | undefined,
  view: (run: RunRecord) => RunView,
  now: number,
): ScheduledWorkflowView[] {
  return [...(workflows ?? new Map<string, RunRecord[]>())].flatMap(
    ([name, runs]): ScheduledWorkflowView[] => {
      const latest = runs[0];
      if (latest === undefined) return [];
      const starts = scheduleStarts(runs);
      return [
        {
          name,
          latest: view(latest),
          recent: runs
            .filter((run) => run.byHand !== true)
            .slice(0, 8)
            .flatMap((run) =>
              run.startedAt === null ? [] : [{ state: run.state, startedAt: run.startedAt }],
            )
            .reverse(),
          everyMs: cadenceOf(starts),
          missedDue: missedDue(starts, now),
        },
      ];
    },
  );
}

/** A commit's first line, or null when it isn't stored or is empty under `privacy: minimal`. */
function messageOf(messages: ReadonlyMap<string, string>, sha: string | null): string | null {
  const message = sha === null ? undefined : messages.get(sha);
  return message === undefined || message === "" ? null : message;
}

/** A Cloudflare deployment with each version it serves resolved, for a panel or an incident. */
export function deploymentView(
  deployment: DeploymentRecord,
  versions: readonly ServedVersion[],
  repository: string,
  messages: ReadonlyMap<string, string>,
): RuntimeDeploymentView {
  return {
    id: deployment.id,
    createdAt: deployment.createdAt,
    source: deployment.source,
    triggeredBy: deployment.triggeredBy,
    versions: versions.map((version) => ({
      version: version.version,
      percent: version.percent,
      origin: version.origin,
      sha: version.sha,
      message: messageOf(messages, version.sha),
      commitUrl: version.sha === null ? null : commitUrl(repository, version.sha),
      reference: version.run === null ? null : runReference(version.run),
      delivery:
        version.delivery === null
          ? null
          : { id: version.delivery.node, label: version.delivery.label },
    })),
  };
}

/** A runtime's details from the Cloudflare connector: its deployments and resources. */
async function runtimeDetail(
  env: Env,
  project: Project,
  node: string,
  preview: boolean,
): Promise<NodeDetailResponse> {
  const now = Date.now();
  const [state, branches] = await Promise.all([
    readCloudflareState(env.DB),
    readDefaultBranches(env.DB),
  ]);
  const freshness = connectorFreshness("Cloudflare", state?.lastReadAt ?? null, now, preview);
  const connector = {
    name: freshness.name,
    lastReadAt: freshness.readAt,
    lastWebhookAt: null,
    fresh: freshness.fresh,
    reported: false,
  };
  const base: NodeDetailResponse = {
    node,
    connector,
    delivery: null,
    repository: null,
    runtime: null,
    listing: null,
  };
  // While the connector is stale, or before it has read, nothing it read is shown.
  if (!freshness.fresh) return base;
  const [serving, resources] = await Promise.all([
    readServing(env.DB, [{ project, node }], branches, PANEL_RUNS),
    readResources(env.DB, node),
  ]);
  const deployments = serving.get(node) ?? [];
  const repository = feedingDeliveries(project, node)[0]?.repository ?? project.repository;
  const messages = await readMessages(
    env.DB,
    repository,
    deployments.flatMap((entry) => entry.versions.flatMap((version) => version.sha ?? [])),
  );
  return {
    ...base,
    runtime: {
      deployments: deployments.map(({ deployment, versions }) =>
        deploymentView(deployment, versions, repository, messages),
      ),
      resources: resources.map((resource) => ({ type: resource.type, name: resource.name })),
    },
  };
}

/** Recent releases a listing's panel lists. */
const PANEL_RELEASES = 4;

/**
 * A listing's panel: its live version against the newest release, where a release stopped short of
 * it, the project's recent releases and whether this listing has each, and the other listings the
 * same deliveries publish.
 */
async function listingDetail(
  db: D1Database,
  project: Project,
  node: ListingNode,
  preview: boolean,
): Promise<NodeDetailResponse> {
  const now = Date.now();
  const state = await readListingsState(db);
  const freshness = connectorFreshness("Listings", state?.lastReadAt ?? null, now, preview);
  const base: NodeDetailResponse = {
    node: node.id,
    connector: {
      name: freshness.name,
      lastReadAt: freshness.readAt,
      lastWebhookAt: null,
      fresh: freshness.fresh,
      reported: false,
    },
    delivery: null,
    repository: null,
    runtime: null,
    listing: null,
  };
  if (!freshness.fresh) return base;
  const publishers = publishersOf(project, node.id);
  const siblings = project.nodes.filter(
    (candidate): candidate is ListingNode =>
      candidate.kind === "listing" &&
      candidate.id !== node.id &&
      publishersOf(project, candidate.id).some((delivery) => publishers.includes(delivery)),
  );
  const [listings, releases, runs] = await Promise.all([
    readListings(db, [node.id, ...siblings.map((sibling) => sibling.id)]),
    readReleases(db, [project.repository], RELEASES_KEPT),
    Promise.all(
      publishers.map((delivery) => readRecentRuns(db, delivery, ["deploy"], RELEASE_RUNS_READ)),
    ),
  ]);
  const runsByDelivery = new Map(
    publishers.map((delivery, index) => [delivery, runs[index] ?? []] as const),
  );
  const listingProject = { ...project, nodes: [node, ...siblings] };
  const projectLines = listingLines(
    [listingProject],
    listings,
    releases,
    runsByDelivery,
    freshness,
    now,
  );
  const listing = listings.get(node.id);
  const newest = releases.get(project.repository) ?? [];
  const line = projectLines.get(node.id);
  // The run that made the newest release says nothing about a listing that has it, or whose own
  // step passed. A newer run that failed stopped before making a release.
  const made = newest[0] === undefined ? undefined : runOfRelease(newest[0], runs.flat());
  const reached =
    (line?.line === "listing" && line.state === "matches") ||
    publishingStep(made, node.step) === "passed";
  const failed =
    made?.state === "failed" && !reached
      ? made
      : runs
          .flatMap((recent) => recent.slice(0, 1))
          .find((run) => run.state === "failed" && run.id !== made?.id);
  const messages =
    failed?.sha == null
      ? new Map<string, string>()
      : await readMessages(db, project.repository, [failed.sha]);
  return {
    ...base,
    listing: {
      line: line ?? { line: "listing", state: "unknown", version: null, release: null, at: null },
      url: listing?.url ?? listingUrl({ ...node, node: node.id }),
      version: listing?.version ?? null,
      publishedAt: listing?.publishedAt ?? null,
      release:
        newest[0] === undefined
          ? null
          : { tag: newest[0].tag, publishedAt: newest[0].publishedAt, url: newest[0].url },
      stopped: failed === undefined ? null : runView(failed, project.repository, messages),
      releases: newest.slice(0, PANEL_RELEASES).map((release) => ({
        tag: release.tag,
        publishedAt: release.publishedAt,
        url: release.url,
        listed: (listing?.versions ?? []).includes(plainVersion(release.tag)),
      })),
      siblings: siblings.flatMap((sibling) => {
        const siblingLine = projectLines.get(sibling.id);
        return siblingLine === undefined
          ? []
          : [
              {
                node: sibling.id,
                label: sibling.label,
                marketplace: marketplaceName(sibling),
                line: siblingLine,
              },
            ];
      }),
    },
  };
}

/** How many CI and check runs a reported repository's panel reads to find its newest commit's. */
const REPORTED_RUNS = 30;

/**
 * A repository a reporter writes: its newest commit's CI, each run's latest on that commit, and its
 * checks and scheduled work, as reported. There are no pull requests: only GitHub has those.
 */
async function reportedRepositoryDetail(
  db: D1Database,
  node: TopologyNode,
  repository: string | null,
  now: number,
): Promise<RepositoryDetailView> {
  const [runs, scheduledRuns] = await Promise.all([
    readRecentRuns(db, node.id, ["ci", "check"], REPORTED_RUNS),
    readScheduledRuns(db, [node.id], SCHEDULE_HISTORY),
  ]);
  const ciRuns = runs.filter((run) => run.kind === "ci");
  const newest = ciRuns.find((run) => run.state !== "cancelled");
  // Its commit's runs; a run that names no commit stands alone.
  const onHead =
    newest === undefined
      ? []
      : newest.sha === null
        ? [newest]
        : ciRuns.filter((run) => run.sha === newest.sha);
  // Each run's latest on the newest commit, by name, in the order they started.
  const latest = new Map<string, RunRecord>();
  for (const run of [...onHead].reverse()) latest.set(run.name, run);
  const checks = new Map<string, RunRecord>();
  for (const run of runs) {
    if (run.kind === "check" && !checks.has(run.name)) checks.set(run.name, run);
  }
  const running = [...latest.values()].some(
    (run) => run.state === "running" || run.state === "queued",
  );
  const lastFinished = running
    ? ciRuns.find(
        (run) =>
          run.sha !== newest?.sha &&
          run.branch === newest?.branch &&
          (run.state === "passed" || run.state === "failed"),
      )
    : undefined;
  const messages = await messagesFor(db, repository, [
    newest?.sha ?? null,
    ...[...checks.values()].map((run) => run.sha),
    lastFinished?.sha ?? null,
  ]);
  const view = (run: RunRecord) => runView(run, repository, messages);
  return {
    branch: newest?.branch ?? null,
    head:
      newest?.sha == null || repository === null
        ? null
        : {
            sha: newest.sha,
            message: messages.get(newest.sha) ?? null,
            committedAt: newest.startedAt ?? newest.endedAt ?? new Date(now).toISOString(),
            url: commitUrl(repository, newest.sha),
          },
    ci: [...latest.values()].map(view),
    checks: [...checks.values()].map(view),
    lastFinished: lastFinished === undefined ? null : view(lastFinished),
    pullRequests: [],
    scheduled: scheduledViews(scheduledRuns.get(node.id), view, now),
  };
}

/** A runtime a reporter writes: the versions it said the runtime serves, newest first. */
async function reportedRuntimeDetail(
  db: D1Database,
  project: Project,
  node: string,
  repository: string | null,
): Promise<RuntimeDetailView> {
  const versions = await readReportedVersions(db, node, PANEL_RUNS);
  const messages = await messagesFor(
    db,
    repository,
    versions.map((version) => version.sha),
  );
  // The delivery that deploys it, which the "Deployed by" line names.
  const edge = project.edges.find(
    (candidate) => candidate.to === node && candidate.relationship === "deploys",
  );
  const delivery = project.nodes.find((candidate) => candidate.id === edge?.from);
  return {
    deployments: versions.map((version) => ({
      id: version.id,
      createdAt: version.deployedAt,
      source: null,
      triggeredBy: null,
      versions: [
        {
          version: version.version,
          percent: 100,
          origin: "reported",
          sha: version.sha,
          message: messageOf(messages, version.sha),
          commitUrl:
            version.sha === null || repository === null ? null : commitUrl(repository, version.sha),
          reference: null,
          delivery: delivery === undefined ? null : { id: delivery.id, label: delivery.label },
        },
      ],
    })),
    resources: [],
  };
}

/**
 * A node a reporter writes: what it reported, with the reporter as its "connector". Reports are
 * pushed, not read, so they're never stale.
 */
export async function reportedDetail(
  db: D1Database,
  topology: Pick<CompiledTopology, "providers" | "reporters">,
  project: Project,
  node: TopologyNode,
  reporterId: string,
  now: number,
): Promise<NodeDetailResponse> {
  const reporter = topology.reporters.find((candidate) => candidate.id === reporterId);
  const states = await readReporterStates(db, [reporterId]);
  const repository = commitRepository(project);
  return {
    node: node.id,
    connector: {
      name: reporter?.label ?? reporterId,
      lastReadAt: states.get(reporterId)?.lastAcceptedAt ?? null,
      lastWebhookAt: null,
      fresh: true,
      reported: true,
    },
    delivery:
      node.kind === "delivery"
        ? await deliveryDetail(db, topology, project, node, repository, now)
        : null,
    repository:
      node.kind === "repository" ? await reportedRepositoryDetail(db, node, repository, now) : null,
    runtime:
      node.kind === "runtime"
        ? await reportedRuntimeDetail(db, project, node.id, repository)
        : null,
    listing: null,
  };
}

export const nodeDetailApi = new Hono<{ Bindings: Env }>();

nodeDetailApi.get("/:id", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const id = c.req.param("id");
  let found: { project: Project; node: TopologyNode } | undefined;
  for (const project of topology.projects) {
    const node = project.nodes.find((candidate) => candidate.id === id);
    if (node !== undefined) found = { project, node };
  }
  if (found === undefined || found.node.kind === "endpoint") {
    return c.json({ error: "not_found" }, 404);
  }
  const { project, node } = found;
  const empty: NodeDetailResponse = {
    node: node.id,
    connector: null,
    delivery: null,
    repository: null,
    runtime: null,
    listing: null,
  };
  if (node.kind === "listing") {
    return c.json<NodeDetailResponse>(
      await listingDetail(c.env.DB, project, node, environmentOf(c.env, c.req.url) === "preview"),
    );
  }
  if (node.reportedBy !== null) {
    return c.json<NodeDetailResponse>(
      await reportedDetail(c.env.DB, topology, project, node, node.reportedBy, Date.now()),
    );
  }
  if (node.kind === "runtime") {
    if (node.source === null) return c.json<NodeDetailResponse>(empty);
    return c.json<NodeDetailResponse>(
      await runtimeDetail(c.env, project, node.id, environmentOf(c.env, c.req.url) === "preview"),
    );
  }
  if (node.source === null) return c.json<NodeDetailResponse>(empty);

  const now = Date.now();
  const preview = environmentOf(c.env, c.req.url) === "preview";
  const [state, branches] = await Promise.all([
    readConnectorState(c.env.DB),
    readDefaultBranches(c.env.DB),
  ]);
  const freshness = connectorFreshness("GitHub", state.read?.lastReadAt ?? null, now, preview);
  const connector = {
    name: freshness.name,
    lastReadAt: freshness.readAt,
    lastWebhookAt: state.lastWebhookAt,
    fresh: freshness.fresh,
    reported: false,
  };
  // While the connector is stale, nothing it read is shown, as on the map.
  if (!freshness.fresh) return c.json<NodeDetailResponse>({ ...empty, connector });
  const repository = node.source.repository;
  return c.json<NodeDetailResponse>({
    ...empty,
    connector,
    delivery:
      node.kind === "delivery"
        ? await deliveryDetail(c.env.DB, topology, project, node, repository, now)
        : null,
    repository:
      node.kind === "repository"
        ? await repositoryDetail(
            c.env.DB,
            project,
            node,
            repository,
            branches.get(repository) ?? null,
            now,
          )
        : null,
  });
});
