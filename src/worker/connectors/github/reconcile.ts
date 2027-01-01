import type { CompiledTopology } from "../../../shared/topology";
import {
  deletePullRequest,
  insertChange,
  knownChanges,
  readPullRequestNumbers,
} from "../../db/delivery";
import {
  appJwt,
  type Fetcher,
  GitHubAppClient,
  GitHubClient,
  type GitHubAppConfig,
  GitHubError,
} from "./app";
import { permissionProblems } from "./guard";
import {
  ingestCheckRun,
  ingestDeploymentStatus,
  ingestPullRequest,
  ingestVercelStatus,
  ingestWorkflowRun,
  type IngestContext,
  readRunSteps,
  wantsSteps,
} from "./ingest";
import { list, mapHeadCommit, mapPullRequest, mapRelease, object, text } from "./map";
import { replaceReleases } from "../../db/listings";
import { githubTargets, type RepositoryTarget } from "./targets";
import {
  type GitHubReadState,
  type RepositoryRead,
  recordDefaultBranch,
  recordReadState,
} from "./state";

/**
 * The reconcile, every 15 minutes: reads what the webhooks deliver, so a missed
 * delivery is filled within one interval, and backfills on first install. Per repository:
 * its default branch, recent runs there, the head's Workers Builds check runs and Vercel statuses,
 * open pull requests with their CI and preview builds, deployments from the last 30 minutes, and
 * for a project with listings, its newest releases. The credential
 * guard runs first, on every installation; any finding stops the read.
 */

/** Pull requests read in detail per repository. */
const MAX_PULL_REQUESTS = 20;
/** Delivery runs whose steps are read per repository per reconcile. */
const MAX_STEP_READS = 3;
/** How far back deployments are read: two intervals. */
const DEPLOYMENT_WINDOW_MS = 30 * 60_000;

export interface ReconcileSummary {
  repositories: number;
  read: number;
  problem: string | null;
}

/** A failed request as a fixed template: its HTTP status, or that nothing answered. */
export function readProblem(error: unknown): string {
  if (error instanceof GitHubError) {
    return error.status === 0
      ? "Read failed · no response"
      : `Read failed · HTTP ${String(error.status)}`;
  }
  return "Read failed";
}

interface Installation {
  id: number;
  repositories: RepositoryTarget[];
}

export async function reconcileGitHub(
  db: D1Database,
  fetcher: Fetcher,
  topology: CompiledTopology,
  config: GitHubAppConfig,
  now: number,
): Promise<ReconcileSummary> {
  const at = new Date(now).toISOString();
  const targets = [...githubTargets(topology).values()];
  const finish = async (
    problem: string | null,
    repositories: RepositoryRead[],
    complete: boolean,
    lastReadAt: string | null,
  ): Promise<ReconcileSummary> => {
    const state: GitHubReadState = {
      attemptedAt: at,
      lastReadAt: complete ? at : lastReadAt,
      problem,
      repositories,
    };
    await recordReadState(db, state).run();
    return {
      repositories: targets.length,
      read: repositories.filter((repository) => repository.problem === null).length,
      problem,
    };
  };
  const previous = await db
    .prepare("SELECT json_extract(value, '$.lastReadAt') AS at FROM system_state WHERE key = ?")
    .bind("github_connector")
    .first<{ at: string | null }>();
  const lastReadAt = previous?.at ?? null;
  if (targets.length === 0) return finish(null, [], true, lastReadAt);

  let app: GitHubAppClient;
  try {
    app = new GitHubAppClient(fetcher, await appJwt(config, now));
  } catch (error) {
    return finish(signInProblem(error), [], false, lastReadAt);
  }

  // Find each repository's installation, and guard every installation's permissions.
  const installations = new Map<number, Installation>();
  const reads: RepositoryRead[] = [];
  for (const target of targets) {
    let raw: unknown;
    try {
      raw = await app.installation(target.repository);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 401) {
        return finish(signInProblem(error), [], false, lastReadAt);
      }
      reads.push({ repository: target.repository, problem: readProblem(error) });
      continue;
    }
    const installation = object(raw);
    const id = installation?.id;
    if (installation === null || typeof id !== "number") {
      reads.push({
        repository: target.repository,
        problem: `Not installed on ${target.repository}`,
      });
      continue;
    }
    if (text(installation.suspended_at) !== null) {
      return finish("Installation suspended", [], false, lastReadAt);
    }
    const problems = permissionProblems(installation.permissions);
    if (problems.length > 0) return finish(problems.join(" · "), [], false, lastReadAt);
    const entry = installations.get(id) ?? { id, repositories: [] };
    entry.repositories.push(target);
    installations.set(id, entry);
  }

  for (const installation of installations.values()) {
    let client: GitHubClient;
    try {
      const minted = object(
        await app.token(
          installation.id,
          installation.repositories.map((target) => target.repository.split("/")[1] ?? ""),
        ),
      );
      const token = text(minted?.token);
      if (token === null) throw new GitHubError(0, "access token");
      // The token's own permissions are guarded too: it must be no wider than the manifest.
      const problems = permissionProblems(minted?.permissions);
      if (problems.length > 0) return await finish(problems.join(" · "), [], false, lastReadAt);
      client = new GitHubClient(fetcher, token);
    } catch (error) {
      if (
        error instanceof GitHubError &&
        (error.status === 401 || error.status === 403 || error.status === 422)
      ) {
        return finish(signInProblem(error), [], false, lastReadAt);
      }
      for (const target of installation.repositories) {
        reads.push({ repository: target.repository, problem: readProblem(error) });
      }
      continue;
    }
    for (const target of installation.repositories) {
      try {
        await readRepository(db, client, target, topology, now);
        reads.push({ repository: target.repository, problem: null });
      } catch (error) {
        reads.push({ repository: target.repository, problem: readProblem(error) });
      }
    }
  }

  const ordered = targets.map(
    (target) =>
      reads.find((read) => read.repository === target.repository) ?? {
        repository: target.repository,
        problem: "Read failed",
      },
  );
  return finish(
    null,
    ordered,
    ordered.every((read) => read.problem === null),
    lastReadAt,
  );
}

function signInProblem(error: unknown): string {
  if (error instanceof GitHubError && error.path === "private key") {
    return "Sign-in failed · the private key isn't PKCS #8";
  }
  if (error instanceof GitHubError && error.status !== 0) {
    return `Sign-in failed · HTTP ${String(error.status)}`;
  }
  return "Sign-in failed · no response";
}

async function runBatch(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  if (statements.length > 0) await db.batch(statements);
}

/** One repository's read. Throws on the first failed request; what was read before it is kept. */
async function readRepository(
  db: D1Database,
  client: GitHubClient,
  target: RepositoryTarget,
  topology: CompiledTopology,
  now: number,
): Promise<void> {
  const repository = target.repository;
  const repo = object(await client.get(`/repos/${repository}`));
  const defaultBranch = text(repo?.default_branch);
  if (defaultBranch === null) throw new GitHubError(0, `/repos/${repository}`);
  await recordDefaultBranch(db, repository, defaultBranch, new Date(now).toISOString()).run();
  const context: IngestContext = {
    db,
    target,
    privacy: topology.privacy,
    workersDev: topology.cloudflare.workersDev,
    defaultBranch,
    now: new Date(now).toISOString(),
  };
  const branch = encodeURIComponent(defaultBranch);

  // Recent runs on the default branch: CI, deploys, post-deploy checks and scheduled work.
  const runs = list(
    object(
      await client.get(
        `/repos/${repository}/actions/runs?branch=${branch}&per_page=30&exclude_pull_requests=true`,
      ),
    )?.workflow_runs,
  );
  const statements: D1PreparedStatement[] = [];
  let stepReads = 0;
  for (const raw of runs) {
    const { statements: written, read } = await ingestWorkflowRun(context, raw);
    statements.push(...written);
    if (read !== null && wantsSteps(context, read) && stepReads < MAX_STEP_READS) {
      stepReads++;
      await runBatch(db, statements.splice(0));
      statements.push(...(await readRunSteps(context, client, read)));
    }
  }

  // The default branch head's builds, and its commit when no run carried it.
  if (target.workers.size > 0 || target.vercel.length > 0) {
    let headSha: string | null = null;
    if (target.workers.size > 0) {
      const checks = list(
        object(
          await client.get(
            `/repos/${repository}/commits/${branch}/check-runs?filter=all&per_page=100`,
          ),
        )?.check_runs,
      );
      for (const raw of checks) {
        const { statements: written, build } = ingestCheckRun(context, raw, defaultBranch);
        statements.push(...written);
        headSha ??= build?.write.run.sha ?? null;
      }
    }
    if (target.vercel.length > 0) {
      // The combined status names the head commit; its statuses, every one, give a deploy's start.
      const head = text(
        object(await client.get(`/repos/${repository}/commits/${branch}/status`))?.sha,
      );
      if (head !== null) {
        headSha ??= head;
        statements.push(...(await vercelStatuses(context, client, head, defaultBranch)));
      }
    }
    await runBatch(db, statements.splice(0));
    if (headSha !== null && !(await knownChanges(db, repository, [headSha])).has(headSha)) {
      const suite = object(
        list(
          object(
            await client.get(`/repos/${repository}/commits/${headSha}/check-suites?per_page=1`),
          )?.check_suites,
        )[0],
      );
      const change = mapHeadCommit(
        suite?.head_commit,
        repository,
        headSha,
        defaultBranch,
        topology.privacy,
      );
      if (change !== null) statements.push(insertChange(db, change, context.now));
    }
  }

  // Open pull requests, each with the runs and builds on its head commit.
  const pulls = list(await client.get(`/repos/${repository}/pulls?state=open&per_page=50`));
  const open = new Set<number>();
  for (const raw of pulls) {
    statements.push(...ingestPullRequest(context, raw));
    const mapped = mapPullRequest(raw, repository);
    if (mapped === null) continue;
    open.add(mapped.pull.number);
    if (open.size > MAX_PULL_REQUESTS) continue;
    const headSha = mapped.pull.sha;
    for (const run of list(
      object(await client.get(`/repos/${repository}/actions/runs?head_sha=${headSha}&per_page=20`))
        ?.workflow_runs,
    )) {
      statements.push(...(await ingestWorkflowRun(context, run)).statements);
    }
    if (target.workers.size > 0) {
      for (const check of list(
        object(
          await client.get(
            `/repos/${repository}/commits/${headSha}/check-runs?filter=all&per_page=100`,
          ),
        )?.check_runs,
      )) {
        statements.push(...ingestCheckRun(context, check, mapped.pull.branch).statements);
      }
    }
    if (target.vercel.length > 0) {
      statements.push(...(await vercelStatuses(context, client, headSha, mapped.pull.branch)));
    }
  }
  for (const number of await readPullRequestNumbers(db, repository)) {
    if (!open.has(number)) statements.push(...deletePullRequest(db, repository, number));
  }
  await runBatch(db, statements.splice(0));

  // Deployments from the last two intervals: preview addresses, and which commit a post-deploy
  // run was about.
  const since = now - DEPLOYMENT_WINDOW_MS;
  const deployments = list(await client.get(`/repos/${repository}/deployments?per_page=20`)).filter(
    (raw) => {
      const created = Date.parse(text(object(raw)?.created_at) ?? "");
      return !Number.isNaN(created) && created >= since;
    },
  );
  for (const deployment of deployments) {
    const id = object(deployment)?.id;
    if (typeof id !== "number") continue;
    const statuses = list(
      await client.get(`/repos/${repository}/deployments/${String(id)}/statuses?per_page=5`),
    );
    // Newest first: the latest status says where it ended up.
    if (statuses[0] !== undefined) {
      statements.push(...(await ingestDeploymentStatus(context, deployment, statuses[0])));
    }
  }
  await runBatch(db, statements);

  // Releases, for a project with listings to compare them with. The App has no Contents
  // permission, so only a public repository's releases can be read; a private one's listings
  // show their own version without the comparison.
  if (target.releases) {
    let raw: unknown;
    try {
      raw = await client.get(`/repos/${repository}/releases?per_page=10`);
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 403 || error.status === 404)) return;
      throw error;
    }
    const releases = list(raw).flatMap((entry) => {
      const release = mapRelease(entry, repository);
      return release === null ? [] : [release];
    });
    await runBatch(db, replaceReleases(db, repository, releases, context.now));
  }
}

/** A commit's Vercel statuses, every one, so a deploy keeps when it started as well as how it ended. */
async function vercelStatuses(
  context: IngestContext,
  client: GitHubClient,
  commit: string,
  branch: string | null,
): Promise<D1PreparedStatement[]> {
  const statuses = list(
    await client.get(`/repos/${context.target.repository}/commits/${commit}/statuses?per_page=100`),
  );
  return statuses.flatMap((raw) => ingestVercelStatus(context, raw, commit, branch));
}
