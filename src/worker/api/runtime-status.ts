import type { ServedOrigin } from "../../shared/api";
import type { DeploymentRecord, RunRecord } from "../../shared/records";
import type { Project, TopologyNode } from "../../shared/topology";
import { readServingRuns } from "../db/delivery";
import { readLatestDeployments } from "../db/runtime";

/*
 * What a runtime is serving, from the Cloudflare connector's deployments, joined to what GitHub
 * recorded. Every answer is something the data proves: a version a GitHub build produced, a
 * declared rebuild of the newest commit, the provider's dashboard or a rollback as it names them,
 * or nothing infrared can tell. "Outside the pipeline" is said only when the provider says so.
 */

/** A GitHub Actions deploy's deployment lands at most this long after its run ends. */
export const DEPLOY_MATCH_MS = 2 * 60_000;

/** A delivery that deploys a runtime, with what matching needs. */
export interface FeedingDelivery {
  node: string;
  label: string;
  rebuilds: boolean;
  /** Its repository and default branch, for a rebuild's commit. */
  repository: string | null;
}

/** The deliveries a runtime's `deploys` edges come from, that a connector reads. */
export function feedingDeliveries(project: Project, runtime: string): FeedingDelivery[] {
  return project.edges
    .filter((edge) => edge.to === runtime && edge.relationship === "deploys")
    .flatMap((edge): FeedingDelivery[] => {
      const node: TopologyNode | undefined = project.nodes.find(
        (candidate) => candidate.id === edge.from,
      );
      if (node?.kind !== "delivery" || node.source === null) return [];
      return [
        {
          node: node.id,
          label: node.label,
          rebuilds: node.source.rebuilds,
          repository: node.source.repository,
        },
      ];
    });
}

/** Everything matching a runtime's deployments needs, read once. */
export interface ServingContext {
  deliveries: readonly FeedingDelivery[];
  /** Deploy runs that recorded the version they produced, by version. */
  runsByVersion: ReadonlyMap<string, RunRecord>;
  /** The deliveries' deploy runs that recorded no version (GitHub Actions), for matching by time. */
  unversionedRuns: readonly RunRecord[];
  /** Commits on each rebuilding delivery's branch, oldest first, by repository. */
  branchCommits: ReadonlyMap<string, readonly { sha: string; committedAt: string }[]>;
}

export interface ServedVersion {
  version: string;
  percent: number;
  origin: ServedOrigin;
  sha: string | null;
  run: RunRecord | null;
  delivery: FeedingDelivery | null;
}

/** The newest commit on a branch at a time: what a deploy hook builds. */
function commitAt(
  commits: readonly { sha: string; committedAt: string }[] | undefined,
  at: string,
): string | null {
  let found: string | null = null;
  for (const commit of commits ?? []) {
    if (commit.committedAt <= at) found = commit.sha;
  }
  return found;
}

/** Where one version a deployment serves came from. */
export function resolveVersion(
  deployment: DeploymentRecord,
  entry: { version: string; percent: number },
  context: ServingContext,
): ServedVersion {
  const base = { version: entry.version, percent: entry.percent };
  const byNode = (node: string) => context.deliveries.find((delivery) => delivery.node === node);

  // A version a GitHub build recorded, even when re-served by a rollback.
  const built = context.runsByVersion.get(entry.version);
  const builder = built === undefined ? undefined : byNode(built.node);
  if (built !== undefined && builder !== undefined) {
    return { ...base, origin: "pipeline", sha: built.sha, run: built, delivery: builder };
  }
  // A GitHub Actions deploy records no version: its deployment lands while it runs.
  if (deployment.triggeredBy !== "rollback") {
    const created = Date.parse(deployment.createdAt);
    const run = context.unversionedRuns.find((candidate) => {
      if (candidate.state !== "passed" || candidate.startedAt === null) return false;
      const end = Date.parse(candidate.endedAt ?? candidate.startedAt) + DEPLOY_MATCH_MS;
      return created >= Date.parse(candidate.startedAt) && created <= end;
    });
    const deployer = run === undefined ? undefined : byNode(run.node);
    if (run !== undefined && deployer !== undefined) {
      return { ...base, origin: "pipeline", sha: run.sha, run, delivery: deployer };
    }
  }
  if (deployment.triggeredBy === "rollback" || deployment.source === "dashboard") {
    return { ...base, origin: "outside", sha: null, run: null, delivery: null };
  }
  // A declared rebuild builds the newest commit on its branch.
  const rebuilder = context.deliveries.find((delivery) => delivery.rebuilds);
  if (
    rebuilder !== undefined &&
    deployment.source === "wrangler" &&
    rebuilder.repository !== null
  ) {
    const sha = commitAt(context.branchCommits.get(rebuilder.repository), deployment.createdAt);
    return { ...base, origin: "rebuild", sha, run: null, delivery: rebuilder };
  }
  return { ...base, origin: "unknown", sha: null, run: null, delivery: null };
}

/** Each version a deployment serves, the largest share first. */
export function resolveDeployment(
  deployment: DeploymentRecord,
  context: ServingContext,
): ServedVersion[] {
  return [...deployment.versions]
    .sort((a, b) => b.percent - a.percent)
    .map((entry) => resolveVersion(deployment, entry, context));
}

/** A runtime the Cloudflare connector reads, with its project. */
export interface ServingTarget {
  project: Project;
  node: string;
}

/** The runtimes a topology reads from Cloudflare. */
export function servingTargets(projects: readonly Project[]): ServingTarget[] {
  return projects.flatMap((project) =>
    project.nodes.flatMap((node) =>
      node.kind === "runtime" && node.source !== null ? [{ project, node: node.id }] : [],
    ),
  );
}

/**
 * Each runtime's newest deployments, each version resolved: two reads for any number of
 * runtimes, the deployments and then what joining them needs.
 */
export async function readServing(
  db: D1Database,
  targets: readonly ServingTarget[],
  branches: ReadonlyMap<string, string>,
  perNode: number,
): Promise<Map<string, { deployment: DeploymentRecord; versions: ServedVersion[] }[]>> {
  const result = new Map<string, { deployment: DeploymentRecord; versions: ServedVersion[] }[]>();
  if (targets.length === 0) return result;
  const deployments = await readLatestDeployments(
    db,
    targets.map((target) => target.node),
    perNode,
  );
  const feeding = new Map(
    targets.map((target) => [target.node, feedingDeliveries(target.project, target.node)]),
  );
  const all = [...feeding.values()].flat();
  const rebuilding = all.flatMap((delivery) => {
    const branch = delivery.repository === null ? undefined : branches.get(delivery.repository);
    return delivery.rebuilds && delivery.repository !== null && branch !== undefined
      ? [{ repository: delivery.repository, branch }]
      : [];
  });
  const runs = await readServingRuns(
    db,
    [...deployments.values()]
      .flat()
      .flatMap((deployment) => deployment.versions.map((entry) => entry.version)),
    all.map((delivery) => delivery.node),
    rebuilding,
  );
  for (const target of targets) {
    const deliveries = feeding.get(target.node) ?? [];
    const nodes = new Set(deliveries.map((delivery) => delivery.node));
    const context: ServingContext = {
      deliveries,
      runsByVersion: runs.runsByVersion,
      unversionedRuns: runs.unversionedRuns.filter((run) => nodes.has(run.node)),
      branchCommits: runs.branchCommits,
    };
    result.set(
      target.node,
      (deployments.get(target.node) ?? []).map((deployment) => ({
        deployment,
        versions: resolveDeployment(deployment, context),
      })),
    );
  }
  return result;
}
