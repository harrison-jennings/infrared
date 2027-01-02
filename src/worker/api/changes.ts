import type {
  ChangeNodeView,
  ChangeStages,
  DeliveryLineView,
  ProjectItemView,
  RunView,
  StageState,
} from "../../shared/api";
import type { ReleaseRecord, RunRecord } from "../../shared/records";
import type { ListingNode, Project, TopologyNode } from "../../shared/topology";
import { ciVerdict, type FirstCheckTarget, type HeadRead } from "../db/delivery";
import { toRunId } from "../monitor/cycle";
import { neverPublished, PUBLISH_GRACE_MS, plainVersion } from "./listings";

/*
 * A change is one commit's journey across a project's systems, joined by its commit: the
 * repository's CI and post-deploy checks, each delivery's deploy, the runtimes' new versions and
 * infrared's first check of each endpoint after the deploy. Built only from the records.
 */

/**
 * How long a delivery with no run on a commit is still waited for, from when CI finished or, with
 * no CI, from the commit. Pipelines start on the push, or as CI finishes for a deploy gated on it,
 * and a queued run already counts as running. After it the delivery reads Skipped, as for a change
 * its build filters or a tag-only workflow leave alone, and no longer holds the deploy stage.
 */
export const DEPLOY_WAIT_MS = 5 * 60_000;

/**
 * How long after a deploy its first check is still due. Checks run every minute, so after this a
 * missing one wasn't run (monitoring paused) or is no longer kept: Skipped, never Waiting forever.
 */
export const FIRST_CHECK_WAIT_MS = 15 * 60_000;

/**
 * A Release workflow starts as soon as a commit is pushed, so with no run after this the change
 * didn't touch what it publishes: Skipped.
 */
export const RELEASE_WAIT_MS = 5 * 60_000;

/** A release links to the run that made it when it was published while the run ran, or just after. */
const RELEASE_AFTER_RUN_MS = 5 * 60_000;

/** What a change needs, read once. */
export interface ChangeInput {
  project: Project;
  sha: string;
  committedAt: string | null;
  /** The commit's branch, whose CI counts: the default branch for a latest change. */
  branch: string | null;
  /** Every run on the commit, oldest first. */
  runs: readonly RunRecord[];
  /** First checks after each deploy, keyed `${monitor}|${after}` (see readFirstChecks). */
  firstChecks: ReadonlyMap<string, { outcome: "success" | "failure"; checkedAt: string }>;
  /** Enabled monitors: only their endpoints are checked. */
  monitors: ReadonlySet<string>;
  now: number;
  /** The project's listings as last read, by node: what each lists and its live version. */
  listings?: ReadonlyMap<string, { version: string | null; versions: readonly string[] }>;
  /** The project's GitHub releases, newest first. */
  releases?: readonly ReleaseRecord[];
}

/**
 * The deliveries a connector reads or a reporter writes, the runtime each deploys, and the
 * endpoints each serves. A delivery that only publishes listings isn't a deploy: it runs only for
 * changes to what it publishes, so it would otherwise hold every other change's deploy stage
 * waiting.
 */
function shape(project: Project) {
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const publishesOnly = (id: string) =>
    project.edges.some((edge) => edge.from === id && edge.relationship === "publishes") &&
    !project.edges.some((edge) => edge.from === id && edge.relationship === "deploys");
  const deliveries = project.nodes.filter(
    (node) =>
      node.kind === "delivery" &&
      (node.source !== null || node.reportedBy !== null) &&
      !publishesOnly(node.id),
  );
  const runtimeOf = (delivery: string): TopologyNode | undefined => {
    const edge = project.edges.find(
      (candidate) => candidate.from === delivery && candidate.relationship === "deploys",
    );
    return edge === undefined ? undefined : nodes.get(edge.to);
  };
  const endpointsOf = (runtime: string): TopologyNode[] =>
    project.edges
      .filter((edge) => edge.from === runtime && edge.relationship === "serves")
      .flatMap((edge) => {
        const node = nodes.get(edge.to);
        return node?.kind === "endpoint" ? [node] : [];
      });
  const repository = project.nodes.find(
    (node) => node.kind === "repository" && node.source !== null,
  );
  return { deliveries, runtimeOf, endpointsOf, repository };
}

/** Each delivery's latest deploy on the commit, skipped ones left out. */
function deploysOn(input: Pick<ChangeInput, "project" | "runs">): Map<string, RunRecord> {
  const { deliveries } = shape(input.project);
  const ids = new Set(deliveries.map((node) => node.id));
  const latest = new Map<string, RunRecord>();
  for (const run of input.runs) {
    if (run.kind === "deploy" && run.state !== "skipped" && ids.has(run.node)) {
      latest.set(run.node, run);
    }
  }
  return latest;
}

const monitorOf = (node: TopologyNode) => (node.kind === "endpoint" ? node.monitor : undefined);

/** The first checks a change asks for: each checked endpoint served by a runtime it deployed. */
export function firstCheckTargets(
  input: Pick<ChangeInput, "project" | "runs" | "monitors">,
): FirstCheckTarget[] {
  const { runtimeOf, endpointsOf } = shape(input.project);
  const targets: FirstCheckTarget[] = [];
  for (const [delivery, run] of deploysOn(input)) {
    if (run.state !== "passed" || run.endedAt === null) continue;
    const runtime = runtimeOf(delivery);
    if (runtime === undefined) continue;
    for (const endpoint of endpointsOf(runtime.id)) {
      const monitor = monitorOf(endpoint);
      if (monitor === undefined || !input.monitors.has(monitor)) continue;
      targets.push({ monitor, after: toRunId(Date.parse(run.endedAt)) });
    }
  }
  return targets;
}

function worst(states: readonly StageState[]): StageState {
  for (const state of ["failed", "running", "waiting", "passed", "skipped"] as const) {
    if (states.includes(state)) return state;
  }
  return "skipped";
}

function runStage(run: RunRecord): StageState {
  switch (run.state) {
    case "passed":
      return "passed";
    case "failed":
      return "failed";
    case "running":
    case "queued":
      return "running";
    case "cancelled":
    case "skipped":
      return "skipped";
  }
}

/**
 * The deliveries a connector reads or a reporter writes that publish listings, each with the
 * listings it publishes.
 */
function publishers(project: Project): { delivery: TopologyNode; listings: ListingNode[] }[] {
  return project.nodes.flatMap((node) => {
    if (node.kind !== "delivery" || (node.source === null && node.reportedBy === null)) return [];
    const listings = project.edges
      .filter((edge) => edge.from === node.id && edge.relationship === "publishes")
      .flatMap((edge) => {
        const target = project.nodes.find((candidate) => candidate.id === edge.to);
        return target?.kind === "listing" ? [target] : [];
      });
    return listings.length === 0 ? [] : [{ delivery: node, listings }];
  });
}

/** A publishing delivery's latest run on the commit, skipped ones left out. */
function publishRun(input: Pick<ChangeInput, "runs">, delivery: string): RunRecord | undefined {
  return input.runs
    .filter((run) => run.node === delivery && run.kind === "deploy" && run.state !== "skipped")
    .at(-1);
}

/** The release a run made: the newest published while it ran or just after. */
function releaseOf(run: RunRecord, releases: readonly ReleaseRecord[]): ReleaseRecord | undefined {
  if (run.startedAt === null) return undefined;
  const from = Date.parse(run.startedAt);
  const to = Date.parse(run.endedAt ?? run.startedAt) + RELEASE_AFTER_RUN_MS;
  return releases.find((release) => {
    const published = Date.parse(release.publishedAt);
    return published >= from && published <= to;
  });
}

/** One publishing delivery's part in the release stage. */
function publishStage(
  input: ChangeInput,
  ci: StageState,
  entry: { delivery: TopologyNode; listings: ListingNode[] },
): StageState {
  const run = publishRun(input, entry.delivery.id);
  if (run === undefined) {
    const young =
      input.committedAt !== null && input.now - Date.parse(input.committedAt) < RELEASE_WAIT_MS;
    return ci === "running" || young ? "waiting" : "skipped";
  }
  if (run.state !== "passed") return runStage(run);
  const recent = run.endedAt !== null && input.now - Date.parse(run.endedAt) < PUBLISH_GRACE_MS;
  const release = releaseOf(run, input.releases ?? []);
  // No release read yet, or none readable (a private repository): the run's own result.
  if (release === undefined) return recent ? "waiting" : "passed";
  const version = plainVersion(release.tag);
  const listed = entry.listings.every((listing) =>
    (input.listings?.get(listing.id)?.versions ?? []).includes(version),
  );
  if (listed) return "passed";
  return recent ? "waiting" : "failed";
}

/**
 * Which stages a project's topology can produce: CI where a connector reads its repository,
 * deploy and version where one reads a delivery, and a first check where a monitored endpoint is
 * served by a runtime such a delivery deploys.
 */
export function applicableStages(
  project: Project,
  monitors: ReadonlySet<string>,
): { ci: boolean; deploy: boolean; check: boolean } {
  const { deliveries, runtimeOf, endpointsOf, repository } = shape(project);
  return {
    ci: repository !== undefined,
    deploy: deliveries.length > 0,
    check: deliveries.some((delivery) => {
      const runtime = runtimeOf(delivery.id);
      return (
        runtime !== undefined &&
        endpointsOf(runtime.id).some((endpoint) => {
          const monitor = monitorOf(endpoint);
          return monitor !== undefined && monitors.has(monitor);
        })
      );
    }),
  };
}

/**
 * The change's stages: one state each, the worst across the nodes it touches, and null for a
 * stage the project can't produce.
 */
export function changeStages(input: ChangeInput): ChangeStages {
  const published = publishers(input.project);
  const { deliveries, runtimeOf, endpointsOf, repository } = shape(input.project);
  const applies = applicableStages(input.project, input.monitors);
  const ciRuns = input.runs.filter(
    (run) =>
      run.kind === "ci" &&
      run.node === repository?.id &&
      (input.branch === null || run.branch === input.branch),
  );
  const verdict = ciVerdict(ciRuns);
  // No run at all isn't a skip: CI that runs only on pull requests never runs on a merge commit.
  const ci: StageState =
    verdict === "failed"
      ? "failed"
      : verdict === "running"
        ? "running"
        : verdict === "passed"
          ? "passed"
          : ciRuns.length === 0
            ? "not-run"
            : "skipped";

  const deploys = deploysOn(input);
  const ciEnded = ciRuns.reduce<number | null>((latest, run) => {
    const ended = run.endedAt === null ? Number.NaN : Date.parse(run.endedAt);
    return Number.isFinite(ended) && (latest === null || ended > latest) ? ended : latest;
  }, null);
  const since = ciEnded ?? (input.committedAt === null ? null : Date.parse(input.committedAt));
  const young = since !== null && input.now - since < DEPLOY_WAIT_MS;
  const deployStates = deliveries.map((delivery): StageState => {
    const run = deploys.get(delivery.id);
    if (run !== undefined) return runStage(run);
    return ci === "running" || young ? "waiting" : "skipped";
  });
  const deploy = deliveries.length === 0 ? "skipped" : worst(deployStates);
  const version: StageState =
    deploy === "passed"
      ? "passed"
      : deploy === "running" || deploy === "waiting"
        ? "waiting"
        : "skipped";

  const checks: StageState[] = [];
  for (const [delivery, run] of deploys) {
    if (run.state !== "passed" || run.endedAt === null) continue;
    const runtime = runtimeOf(delivery);
    if (runtime === undefined) continue;
    const after = toRunId(Date.parse(run.endedAt));
    for (const endpoint of endpointsOf(runtime.id)) {
      const monitor = monitorOf(endpoint);
      if (monitor === undefined || !input.monitors.has(monitor)) continue;
      const first = input.firstChecks.get(`${monitor}|${after}`);
      const due = input.now - Date.parse(run.endedAt) < FIRST_CHECK_WAIT_MS;
      checks.push(
        first === undefined
          ? due
            ? "waiting"
            : "skipped"
          : first.outcome === "success"
            ? "passed"
            : "failed",
      );
    }
  }
  const check =
    version !== "passed"
      ? version === "waiting"
        ? "waiting"
        : "skipped"
      : checks.length === 0
        ? "skipped"
        : worst(checks);

  return {
    ci: applies.ci ? ci : null,
    deploy: applies.deploy ? deploy : null,
    version: applies.deploy ? version : null,
    check: applies.check ? check : null,
    release:
      published.length === 0
        ? null
        : worst(published.map((entry) => publishStage(input, ci, entry))),
  };
}

/** The change by node: the repository's runs, each delivery's deploy, runtimes and endpoints. */
export function changeNodes(
  input: ChangeInput,
  /**
   * Whether a runtime serves a commit now: true or false, or null when what it serves has no
   * known commit.
   */
  liveOf: (runtime: string, delivery: string, sha: string) => boolean | null,
  view: (run: RunRecord) => RunView,
): ChangeNodeView[] {
  const { deliveries, runtimeOf, endpointsOf, repository } = shape(input.project);
  const nodes: ChangeNodeView[] = [];
  if (repository !== undefined) {
    // Each workflow's latest run on the commit: CI on its branch, and post-deploy checks.
    const latest = new Map<string, RunRecord>();
    for (const run of input.runs) {
      if (run.node !== repository.id) continue;
      if (run.kind === "ci" && input.branch !== null && run.branch !== input.branch) continue;
      if (run.kind !== "ci" && run.kind !== "check") continue;
      latest.set(`${run.kind}|${run.name}`, run);
    }
    nodes.push({
      kind: "repository",
      node: repository.id,
      label: repository.label,
      runs: [...latest.values()].map(view),
    });
  }
  const deploys = deploysOn(input);
  const stages = changeStages(input);
  for (const delivery of deliveries) {
    const run = deploys.get(delivery.id);
    nodes.push({
      kind: "delivery",
      node: delivery.id,
      label: delivery.label,
      run: run === undefined ? null : view(run),
    });
  }
  for (const delivery of deliveries) {
    const run = deploys.get(delivery.id);
    const runtime = runtimeOf(delivery.id);
    if (runtime === undefined) continue;
    const passed = run?.state === "passed";
    nodes.push({
      kind: "runtime",
      node: runtime.id,
      label: runtime.label,
      version: passed ? (run.version ?? null) : null,
      deployedAt: passed ? run.endedAt : null,
      live: passed ? liveOf(runtime.id, delivery.id, input.sha) : false,
      waiting:
        run === undefined
          ? stages.deploy === "waiting" || stages.deploy === "running"
          : run.state === "running" || run.state === "queued",
    });
    if (!passed || run.endedAt === null) continue;
    const after = toRunId(Date.parse(run.endedAt));
    for (const endpoint of endpointsOf(runtime.id)) {
      const monitor = monitorOf(endpoint);
      if (monitor === undefined || !input.monitors.has(monitor)) continue;
      const first = input.firstChecks.get(`${monitor}|${after}`);
      nodes.push({
        kind: "endpoint",
        node: endpoint.id,
        label: endpoint.label,
        waiting: first === undefined && input.now - Date.parse(run.endedAt) < FIRST_CHECK_WAIT_MS,
        firstCheck:
          first === undefined
            ? null
            : {
                outcome: first.outcome,
                checkedAt: first.checkedAt,
                secondsAfter: Math.max(
                  0,
                  Math.round((Date.parse(first.checkedAt) - Date.parse(run.endedAt)) / 1000),
                ),
              },
      });
    }
  }
  // Each publishing delivery's run on the commit, then each listing it publishes.
  for (const entry of publishers(input.project)) {
    const run = publishRun(input, entry.delivery.id);
    nodes.push({
      kind: "delivery",
      node: entry.delivery.id,
      label: entry.delivery.label,
      run: run === undefined ? null : view(run),
    });
    const release = run === undefined ? undefined : releaseOf(run, input.releases ?? []);
    const version = release === undefined ? null : plainVersion(release.tag);
    const recent =
      run !== undefined &&
      (run.state === "running" ||
        run.state === "queued" ||
        (run.endedAt !== null && input.now - Date.parse(run.endedAt) < PUBLISH_GRACE_MS));
    for (const listing of entry.listings) {
      const read = input.listings?.get(listing.id);
      const listed = version !== null && (read?.versions ?? []).includes(version);
      nodes.push({
        kind: "listing",
        node: listing.id,
        label: listing.label,
        version,
        listed,
        live: read?.version ?? null,
        waiting: !listed && recent && (version === null || !neverPublished(run, listing.step)),
      });
    }
  }
  return nodes;
}

/**
 * What a project's header says beside its state: each failed delivery, and CI or a post-deploy
 * check failing on the default branch. Built from the nodes' own lines; never the project's state.
 */
export function projectItems(
  project: Project,
  lines: ReadonlyMap<string, DeliveryLineView>,
  heads: ReadonlyMap<string, HeadRead>,
  failedCheckAt: ReadonlyMap<string, string | null>,
): ProjectItemView[] {
  const items: ProjectItemView[] = [];
  for (const node of project.nodes) {
    const line = lines.get(node.id);
    if (line === undefined) continue;
    if (node.kind === "delivery" && line.line === "deploy" && line.state === "failed") {
      items.push({ kind: "deploy-failed", node: node.id, label: node.label, at: line.at });
    }
    if (node.kind === "repository" && line.line === "ci" && line.state === "failed") {
      const failed = (heads.get(node.id)?.ci ?? [])
        .filter((run) => run.state === "failed")
        .map((run) => run.endedAt)
        .filter((at): at is string => at !== null)
        .sort()
        .at(-1);
      items.push({ kind: "ci-failing", node: node.id, branch: line.branch, at: failed ?? null });
    }
    if (node.kind === "repository" && line.line === "check") {
      items.push({
        kind: "check-failing",
        node: node.id,
        branch: line.branch,
        at: failedCheckAt.get(node.id) ?? null,
      });
    }
  }
  return items;
}
