import {
  deletePullRequest,
  deleteRuns,
  readBranchOf,
  insertChange,
  linkRuns,
  readRun,
  readScheduledNames,
  upsertPreview,
  upsertPullRequest,
  upsertRun,
} from "../../db/delivery";
import type { GitHubClient } from "./app";
import {
  type BuildRead,
  CONNECTOR,
  dispatched,
  mapAnnotations,
  mapCheckRun,
  mapDeploymentStatus,
  mapJobs,
  mapPullRequest,
  mapWorkflowRun,
  object,
  type Privacy,
  previewFromBuild,
  text,
  type WorkflowRead,
} from "./map";
import type { RepositoryTarget } from "./targets";
import {
  isVercelDeployment,
  mapStatusCommit,
  mapVercelPreview,
  mapVercelStatus,
  statusBranch,
} from "./vercel";

/**
 * From GitHub's objects to stored records, the same way for a webhook and for the reconcile, so
 * either can deliver something first and the other changes nothing.
 */
export interface IngestContext {
  db: D1Database;
  target: RepositoryTarget;
  privacy: Privacy;
  workersDev: string | null;
  /** The repository's default branch, when known. */
  defaultBranch: string | null;
  now: string;
}

export function ingestCheckRun(
  context: IngestContext,
  raw: unknown,
  branch: string | null,
): { statements: D1PreparedStatement[]; build: BuildRead | null } {
  const build = mapCheckRun(raw, context.target, branch, context.now, context.defaultBranch);
  if (build === null) return { statements: [], build: null };
  const run = build.write.run;
  // A production build runs on the default branch.
  if (run.branch === null && run.kind === "deploy") run.branch = context.defaultBranch;
  const statements = [upsertRun(context.db, build.write, context.now)];
  const preview = previewFromBuild(
    build,
    context.target,
    context.target.repository,
    context.workersDev,
  );
  if (preview !== null) statements.push(upsertPreview(context.db, preview));
  return { statements, build };
}

/** Each context's scheduled workflows, read once and only for a run someone started. */
const scheduledNames = new WeakMap<IngestContext, Promise<ReadonlySet<string>>>();

function namesFor(context: IngestContext): Promise<ReadonlySet<string>> {
  const node = context.target.node;
  if (node === null) return Promise.resolve(new Set());
  let names = scheduledNames.get(context);
  if (names === undefined) {
    names = readScheduledNames(context.db, node);
    scheduledNames.set(context, names);
  }
  return names;
}

export async function ingestWorkflowRun(
  context: IngestContext,
  raw: unknown,
): Promise<{ statements: D1PreparedStatement[]; read: WorkflowRead | null }> {
  const names = dispatched(raw) ? await namesFor(context) : new Set<string>();
  const read = mapWorkflowRun(raw, context.target, context.privacy, {
    defaultBranch: context.defaultBranch,
    names,
  });
  if (read === null) return { statements: [], read: null };
  const statements: D1PreparedStatement[] = [];
  if (read.change !== null) statements.push(insertChange(context.db, read.change, context.now));
  if (read.write !== null) statements.push(upsertRun(context.db, read.write, context.now));
  if (read.ignored === true && read.runId !== null) {
    statements.push(deleteRuns(context.db, CONNECTOR, `actions:${String(read.runId)}:*`));
  }
  return { statements, read };
}

/**
 * Whether a run's steps are worth reading: every delivery's deploy once it has started, and CI
 * that failed on the default branch, so its panel can say where. Passing CI isn't read: it costs
 * requests and says nothing GitHub doesn't.
 */
export function wantsSteps(context: IngestContext, read: WorkflowRead | null): boolean {
  const run = read?.write?.run;
  if (read === null || run === undefined || run.state === "queued") return false;
  if (read.delivery) return true;
  return (
    run.kind === "ci" &&
    run.state === "failed" &&
    context.defaultBranch !== null &&
    run.branch === context.defaultBranch
  );
}

/**
 * Reads a run's steps, and for a failed one the error lines from its failed job, unless what's
 * stored for the same state already has them. Two requests at most. Only for runs `wantsSteps`
 * accepts.
 */
export async function readRunSteps(
  context: IngestContext,
  client: GitHubClient,
  read: WorkflowRead,
): Promise<D1PreparedStatement[]> {
  const write = read.write;
  if (!wantsSteps(context, read) || write === null || read.runId === null) return [];
  const stored = await readRun(context.db, CONNECTOR, write.run.id);
  if (
    stored?.state === write.run.state &&
    stored.steps.length > 0 &&
    (stored.state !== "failed" || stored.failedStep !== null)
  ) {
    return [];
  }
  const repository = context.target.repository;
  const jobs = mapJobs(
    await client.get(
      `/repos/${repository}/actions/runs/${String(read.runId)}/jobs?filter=latest&per_page=20`,
    ),
  );
  const errors =
    write.run.state === "failed" && jobs.failedJob !== null
      ? mapAnnotations(
          await client.get(
            `/repos/${repository}/check-runs/${String(jobs.failedJob)}/annotations?per_page=20`,
          ),
          context.privacy,
        )
      : [];
  return [
    upsertRun(
      context.db,
      {
        ...write,
        run: {
          ...write.run,
          steps: jobs.steps,
          failedStep: write.run.state === "failed" ? jobs.failedStep : null,
          errors,
        },
      },
      context.now,
    ),
  ];
}

/**
 * A deployment's latest status: which commit a post-deploy run recorded, and a preview's address.
 * A Vercel preview names only its commit, so its branch is looked up from what's stored.
 */
export async function ingestDeploymentStatus(
  context: IngestContext,
  deployment: unknown,
  status: unknown,
): Promise<D1PreparedStatement[]> {
  const { link, preview } = mapDeploymentStatus(
    deployment,
    status,
    context.target,
    context.defaultBranch,
  );
  const statements: D1PreparedStatement[] = [];
  if (link !== null) {
    statements.push(
      linkRuns(
        context.db,
        CONNECTOR,
        `actions:${String(link.runId)}:*`,
        link.sha,
        link.branch,
        context.now,
      ),
    );
  }
  if (preview !== null) statements.push(upsertPreview(context.db, preview));
  if (context.target.vercel.length > 0 && isVercelDeployment(deployment)) {
    const commit = text(object(deployment)?.sha);
    const branch =
      commit === null
        ? null
        : await readBranchOf(
            context.db,
            context.target.repository,
            commit,
            context.target.vercel.map((delivery) => delivery.delivery),
          );
    const vercel =
      branch === context.defaultBranch
        ? null
        : mapVercelPreview(deployment, status, context.target, branch);
    if (vercel !== null) statements.push(upsertPreview(context.db, vercel));
  }
  return statements;
}

/** A Vercel commit status, from the API, on a commit whose branch the caller knows. */
export function ingestVercelStatus(
  context: IngestContext,
  raw: unknown,
  commit: string,
  branch: string | null,
): D1PreparedStatement[] {
  const write = mapVercelStatus(
    raw,
    context.target,
    commit,
    branch,
    context.defaultBranch,
    context.now,
  );
  return write === null ? [] : [upsertRun(context.db, write, context.now)];
}

/**
 * A `status` webhook: a Vercel deploy starting or ending, with the commit it's for, which a
 * repository built only by Vercel has no other record of.
 */
export function ingestStatusEvent(
  context: IngestContext,
  payload: Record<string, unknown>,
): D1PreparedStatement[] {
  if (context.target.vercel.length === 0) return [];
  const branch = statusBranch(payload.branches, context.defaultBranch);
  const write = mapVercelStatus(
    payload,
    context.target,
    null,
    branch,
    context.defaultBranch,
    context.now,
  );
  if (write === null) return [];
  const statements = [upsertRun(context.db, write, context.now)];
  const change = mapStatusCommit(
    payload.commit,
    context.target.repository,
    branch,
    context.privacy,
  );
  if (change !== null) statements.unshift(insertChange(context.db, change, context.now));
  return statements;
}

/** An open pull request is written; a closed one is removed with its branch's previews. */
export function ingestPullRequest(context: IngestContext, raw: unknown): D1PreparedStatement[] {
  const repository = context.target.repository;
  const mapped = mapPullRequest(raw, repository);
  if (mapped !== null) return [upsertPullRequest(context.db, mapped.pull, mapped.updatedAt)];
  const pull = object(raw);
  const number = pull?.number;
  if (text(pull?.state) === "closed" && typeof number === "number") {
    return deletePullRequest(context.db, repository, number);
  }
  return [];
}
