import type {
  ChangeRecord,
  PreviewRecord,
  ReleaseRecord,
  RunKind,
  RunRecord,
  RunState,
  RunStep,
} from "../../../shared/records";
import type { RunWrite, StoredPullRequest } from "../../db/delivery";
import type { RepositoryTarget } from "./targets";

/**
 * Turns GitHub's webhook payloads and API responses into infrared's records
 * (src/shared/records.ts), and nothing else. Pure: every value is checked for its type, and
 * anything unexpected is dropped rather than guessed at. Provider text passes through as written,
 * length-capped.
 */

export const CONNECTOR = "github";

/** The app Workers Builds posts its check runs as. */
const WORKERS_BUILDS_APP = "cloudflare-workers-and-pages";
const WORKERS_BUILDS_NAME = /^Workers Builds: (\S+)$/;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BUILD_LINK = new RegExp(`/(production|previews/([^/]+))/builds/(${UUID})(?:[/?#]|$)`);
const VERSION_ID = new RegExp(`Version ID:\\s*(${UUID})`);
const WORKFLOW_PATH = /^\.github\/workflows\/([^/]+)$/;
const RUN_LINK = /\/actions\/runs\/(\d+)(?:[/?#]|$)/;

export const MAX_MESSAGE = 200;
const MAX_ERROR = 300;
const MAX_ERRORS = 3;
const MAX_STEPS = 40;
export const MAX_NAME = 200;

export type Privacy = "full" | "minimal";

// --- reading untrusted JSON -------------------------------------------------------------------

type Json = Record<string, unknown>;

export function object(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

export function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

/** An ISO timestamp, normalised, or null. */
export function time(value: unknown): string | null {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

const SHA = /^[0-9a-f]{40}$/;
export function sha(value: unknown): string | null {
  return typeof value === "string" && SHA.test(value) ? value : null;
}

// --- forks ------------------------------------------------------------------------------------

/**
 * The fork a head commit comes from, by its owner's name, or null when it's the repository's own.
 * `holder[key]` is the head repository (a run's `head_repository`, a pull request head's `repo`);
 * GitHub sends null for a deleted fork, named "fork" here. A payload without the key at all is the
 * repository's own.
 */
function forkOwner(holder: Json, key: string, repository: string): string | null {
  if (!(key in holder)) return null;
  const head = object(holder[key]);
  const name = text(head?.full_name);
  if (name?.toLowerCase() === repository.toLowerCase()) return null;
  return text(object(head?.owner)?.login) ?? name?.split("/")[0] ?? "fork";
}

/**
 * A head branch as it's recorded: a fork's keeps its owner's name, as GitHub labels it
 * ("someone:main"). A fork can name its branch anything, main included, and Git branch names can't
 * hold a colon, so a fork's branch is never taken for one of the repository's own.
 */
function headBranch(branch: string | null, fork: string | null): string | null {
  return branch === null || fork === null ? branch : `${fork}:${branch}`;
}

/** The first line, trimmed and capped. */
export function firstLine(value: string, max: number): string {
  const line = value.split("\n", 1)[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function capped(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// --- states -----------------------------------------------------------------------------------

/** A run's state from GitHub's status and conclusion, shared by check runs and workflow runs. */
export function runState(status: unknown, conclusion: unknown): RunState | null {
  if (status === "completed") {
    switch (conclusion) {
      case "success":
        return "passed";
      case "failure":
      case "timed_out":
      case "startup_failure":
      case "action_required":
        return "failed";
      case "cancelled":
      case "stale":
        return "cancelled";
      case "skipped":
      case "neutral":
        return "skipped";
      default:
        return null;
    }
  }
  if (status === "in_progress") return "running";
  if (status === "queued" || status === "waiting" || status === "requested" || status === "pending")
    return "queued";
  return null;
}

// --- Workers Builds check runs ----------------------------------------------------------------

export interface BuildRead {
  write: RunWrite;
  /** For a preview build, the branch alias its address is made from. */
  alias: string | null;
  /** The Worker it built. */
  worker: string;
}

/**
 * A Workers Builds check run. A build posts two, an in-progress one at the start and a separate
 * completed one at the end, both linking the same build, so the run is keyed by the build ID.
 * A production build is the delivery's deploy; a preview build is a build. `branch` is the
 * branch it ran on when the caller knows it better than the payload (the API's check runs carry
 * none).
 */
export function mapCheckRun(
  raw: unknown,
  target: RepositoryTarget,
  branch: string | null,
  now: string,
  defaultBranch: string | null = null,
): BuildRead | null {
  const run = object(raw);
  if (run === null) return null;
  if (text(object(run.app)?.slug) !== WORKERS_BUILDS_APP) return null;
  const worker = WORKERS_BUILDS_NAME.exec(text(run.name) ?? "")?.[1];
  const delivery = worker === undefined ? undefined : target.workers.get(worker);
  if (worker === undefined || delivery === undefined) return null;
  const state = runState(run.status, run.conclusion);
  if (state === null) return null;

  const link = text(run.details_url);
  const summary = text(object(run.output)?.summary) ?? "";
  const match = BUILD_LINK.exec(link ?? "") ?? BUILD_LINK.exec(summary);
  const ranOn = text(object(run.check_suite)?.head_branch) ?? branch;
  // Cloudflare's link names production for a build of another branch too (one without a preview
  // alias), so a build on any branch but the default is never the delivery's deploy.
  const production =
    match?.[1] === "production" &&
    (ranOn === null || defaultBranch === null || ranOn === defaultBranch);
  const buildId = match?.[3] ?? `check-${String(integer(run.id) ?? "")}`;
  const kind: RunKind = production ? "deploy" : "build";
  const startedAt = time(run.started_at);
  const endedAt = state === "queued" || state === "running" ? null : time(run.completed_at);

  return {
    worker,
    alias: production ? null : (match?.[2] ?? null),
    write: {
      connector: CONNECTOR,
      sourceUpdatedAt: endedAt ?? startedAt ?? now,
      run: {
        id: `workers-builds:${buildId}`,
        node: delivery.delivery,
        kind,
        name: capped(text(run.name) ?? "", MAX_NAME),
        number: null,
        state,
        branch: ranOn,
        startedAt,
        endedAt,
        sha: sha(run.head_sha),
        steps: [],
        failedStep: null,
        errors: [],
        url: link,
        version: VERSION_ID.exec(summary)?.[1] ?? null,
      },
    },
  };
}

/**
 * A successful preview build's address: the one Cloudflare documents for a branch alias,
 * `https://{alias}-{worker}.{subdomain}.workers.dev/`, when the topology gives the account's
 * subdomain, otherwise the build itself.
 */
export function previewFromBuild(
  build: BuildRead,
  target: RepositoryTarget,
  repository: string,
  workersDev: string | null,
): PreviewRecord | null {
  const { run } = build.write;
  const runtime = target.workers.get(build.worker)?.runtime ?? null;
  if (run.kind !== "build" || run.state !== "passed" || runtime === null) return null;
  if (run.branch === null || build.alias === null) return null;
  const url =
    workersDev === null
      ? run.url
      : `https://${build.alias}-${build.worker}.${workersDev}.workers.dev/`;
  if (url === null) return null;
  return {
    repository,
    branch: run.branch,
    node: runtime,
    url,
    sha: run.sha,
    origin: "build",
    at: run.endedAt ?? build.write.sourceUpdatedAt,
  };
}

// --- workflow runs ----------------------------------------------------------------------------

/** What a workflow run is on the repository node, by the event that started it. */
const EVENT_KINDS: Readonly<Record<string, RunKind>> = {
  push: "ci",
  pull_request: "ci",
  pull_request_target: "ci",
  merge_group: "ci",
  workflow_dispatch: "ci",
  schedule: "scheduled",
  check_run: "check",
  check_suite: "check",
  deployment: "check",
  deployment_status: "check",
  workflow_run: "check",
  repository_dispatch: "check",
};

export interface WorkflowRead {
  write: RunWrite | null;
  change: ChangeRecord | null;
  /** The run is a GitHub Actions delivery's: its steps are worth reading. */
  delivery: boolean;
  /** GitHub's run ID, for its jobs. */
  runId: number | null;
  /** The topology ignores this workflow: any of its runs already stored should go. */
  ignored?: boolean;
}

/** What telling a run by hand apart needs: the default branch and the scheduled workflows. */
export interface Schedules {
  defaultBranch: string | null;
  /** The workflows, by name, whose schedule has started runs on the repository node. */
  names: ReadonlySet<string>;
}

const NO_SCHEDULES: Schedules = { defaultBranch: null, names: new Set() };

/** Whether someone started a run from GitHub, so whether it needs the scheduled workflows. */
export function dispatched(raw: unknown): boolean {
  return object(raw)?.event === "workflow_dispatch";
}

/** The workflow file a run's path names, or null for GitHub's own (`dynamic/…`) runs. */
export function workflowFile(path: unknown): string | null {
  return WORKFLOW_PATH.exec(text(path) ?? "")?.[1] ?? null;
}

/**
 * A workflow run. A workflow the topology maps to a delivery is that delivery's deploy. Others are
 * the repository's, by the event that started them: CI, scheduled work, or a check run after
 * something else (such as a "Deployed version" workflow), whose commit and branch are left to the
 * deployment it records, since it runs on the default branch's head whatever it checked. A
 * workflow the repository node names in `checks` is a check whatever starts it, with its own
 * commit; one it names in `ignore` is never a run. A skipped check is dropped. GitHub's own runs
 * (Dependabot, code scanning) are never runs here, but their head commit still is a change.
 *
 * A scheduled workflow run by hand on the default branch, or a scheduled run re-run, is scheduled
 * work by hand: it's the workflow's latest result, not CI on its commit, and not its schedule.
 *
 * A fork's run, from its pull request, is only ever CI on the fork's branch, and its commit isn't
 * one of the repository's changes: a fork can rename its branch or edit a workflow, so it mustn't
 * be read as the default branch's CI, a deploy or a check.
 */
export function mapWorkflowRun(
  raw: unknown,
  target: RepositoryTarget,
  privacy: Privacy,
  schedules: Schedules = NO_SCHEDULES,
): WorkflowRead | null {
  const run = object(raw);
  if (run === null) return null;
  const headSha = sha(run.head_sha);
  const fork = forkOwner(run, "head_repository", target.repository);
  const branch = headBranch(text(run.head_branch), fork);
  const change =
    fork === null
      ? mapHeadCommit(run.head_commit, target.repository, headSha, branch, privacy)
      : null;
  const runId = integer(run.id);
  const none: WorkflowRead = { write: null, change, delivery: false, runId };

  const file = workflowFile(run.path);
  if (file === null || runId === null) return none;
  // An ignored workflow is never a run here; one already stored is removed when it's next seen.
  if (target.ignore.has(file)) return { ...none, ignored: true };
  const deliveryNode = fork === null ? target.workflows.get(file) : undefined;
  const event = text(run.event) ?? "";
  // A workflow the topology names as a check is one whatever starts it, and keeps its own commit.
  const named = fork === null && target.checks.has(file);
  const name = capped(text(run.name) ?? file, MAX_NAME);
  const attempt = integer(run.run_attempt) ?? 1;
  const byHand =
    fork === null &&
    deliveryNode === undefined &&
    !named &&
    ((event === "schedule" && attempt > 1) ||
      (event === "workflow_dispatch" &&
        branch !== null &&
        branch === schedules.defaultBranch &&
        schedules.names.has(name)));
  const kind: RunKind | undefined =
    deliveryNode !== undefined
      ? "deploy"
      : named
        ? "check"
        : byHand
          ? "scheduled"
          : fork === null
            ? EVENT_KINDS[event]
            : "ci";
  const node = deliveryNode ?? target.node;
  if (kind === undefined || node === null) return none;
  const state = runState(run.status, run.conclusion);
  if (state === null || (kind === "check" && state === "skipped")) return none;
  const ownCommit = kind !== "check" || named;

  const updatedAt = time(run.updated_at);
  const record: RunRecord = {
    id: `actions:${String(runId)}:${String(attempt)}`,
    node,
    kind,
    name,
    number: integer(run.run_number),
    state,
    branch: ownCommit ? branch : null,
    startedAt: time(run.run_started_at) ?? time(run.created_at),
    endedAt: state === "queued" || state === "running" ? null : updatedAt,
    sha: ownCommit ? headSha : null,
    steps: [],
    failedStep: null,
    errors: [],
    url: text(run.html_url),
    version: null,
    ...(byHand ? { byHand: true as const } : {}),
  };
  return {
    write: { connector: CONNECTOR, run: record, sourceUpdatedAt: updatedAt ?? "" },
    change,
    delivery: deliveryNode !== undefined,
    runId,
  };
}

/** A commit from a workflow run's or check suite's `head_commit`. */
export function mapHeadCommit(
  raw: unknown,
  repository: string,
  headSha: string | null,
  branch: string | null,
  privacy: Privacy,
): ChangeRecord | null {
  const commit = object(raw);
  const id = sha(commit?.id) ?? headSha;
  const committedAt = time(commit?.timestamp);
  if (commit === null || id === null || committedAt === null || branch === null) return null;
  const author = object(commit.author);
  return {
    repository,
    sha: id,
    message: privacy === "minimal" ? "" : firstLine(text(commit.message) ?? "", MAX_MESSAGE),
    author: capped(text(author?.name) ?? text(author?.username) ?? "", MAX_NAME),
    committedAt,
    branch,
  };
}

/** GitHub's own bookkeeping steps on every job, which aren't the workflow's. */
function isRunnerStep(name: string): boolean {
  return name === "Set up job" || name === "Complete job" || name.startsWith("Post ");
}

export interface JobsRead {
  steps: RunStep[];
  failedStep: string | null;
  /** The failed job's check run, whose annotations hold the error lines. */
  failedJob: number | null;
}

/**
 * A run's steps from its jobs: one job's steps by name, or each job as a step when there are
 * several. The first failed one is where it failed; with several jobs, the failed job and its
 * failed step, as "test / unit · Run tests".
 */
export function mapJobs(raw: unknown): JobsRead {
  const jobs = list(object(raw)?.jobs)
    .map(object)
    .filter((job): job is Json => job !== null);
  const steps: RunStep[] = [];
  let failedStep: string | null = null;
  let failedJob: number | null = null;
  const single = jobs.length === 1;
  for (const job of jobs) {
    const jobState = runState(job.status, job.conclusion);
    if (jobState === "failed" && failedJob === null) failedJob = integer(job.id);
    const entries = single
      ? list(job.steps)
          .map(object)
          .filter((step): step is Json => step !== null)
      : [job];
    for (const entry of entries) {
      const name = text(entry.name);
      const state = runState(entry.status, entry.conclusion);
      if (name === null || state === null || (single && isRunnerStep(name))) continue;
      if (state === "failed" && failedStep === null) {
        const inner = single ? null : failedStepOf(entry);
        failedStep = capped(inner === null ? name : `${name} · ${inner}`, MAX_NAME);
      }
      if (steps.length < MAX_STEPS) steps.push({ name: capped(name, MAX_NAME), state });
    }
  }
  return { steps, failedStep, failedJob };
}

/** The first failed step of a job, by name, leaving out GitHub's own setup and post steps. */
function failedStepOf(job: Json): string | null {
  for (const raw of list(job.steps)) {
    const step = object(raw);
    const name = text(step?.name);
    if (name === null || isRunnerStep(name)) continue;
    if (runState(step?.status, step?.conclusion) === "failed") return name;
  }
  return null;
}

/** Up to three error lines from a failed job's annotations, as GitHub wrote them. */
export function mapAnnotations(raw: unknown, privacy: Privacy): string[] {
  if (privacy === "minimal") return [];
  return list(raw)
    .map(object)
    .filter((annotation) => annotation?.annotation_level === "failure")
    .map((annotation) => firstLine(text(annotation?.message) ?? "", MAX_ERROR))
    .filter((line) => line !== "")
    .slice(0, MAX_ERRORS);
}

// --- pull requests ----------------------------------------------------------------------------

/** An open pull request, and GitHub's time for it. Null for a closed one. */
export function mapPullRequest(
  raw: unknown,
  repository: string,
): { pull: StoredPullRequest; updatedAt: string } | null {
  const pull = object(raw);
  if (pull?.state !== "open") return null;
  const number = integer(pull.number);
  const head = object(pull.head);
  // A fork's branch is recorded as "owner:branch", as its runs are, so CI still finds its pull request.
  const branch =
    head === null ? null : headBranch(text(head.ref), forkOwner(head, "repo", repository));
  const headSha = sha(head?.sha);
  const openedAt = time(pull.created_at);
  if (number === null || branch === null || headSha === null || openedAt === null) return null;
  return {
    pull: {
      repository,
      number,
      title: firstLine(text(pull.title) ?? "", MAX_MESSAGE),
      author: capped(text(object(pull.user)?.login) ?? "", MAX_NAME),
      draft: pull.draft === true,
      branch,
      sha: headSha,
      openedAt,
    },
    updatedAt: time(pull.updated_at) ?? openedAt,
  };
}

// --- deployments ------------------------------------------------------------------------------

export interface DeploymentRead {
  /** The workflow run that recorded it: its commit and branch are the deployment's. */
  link: { runId: number; sha: string; branch: string } | null;
  preview: PreviewRecord | null;
}

/**
 * The runtime node a workers.dev address is a preview of: `{alias}-{worker}.{subdomain}`, matched
 * against the repository's Workers, longest name first.
 */
function previewNode(url: URL, target: RepositoryTarget): string | null {
  if (!url.hostname.endsWith(".workers.dev")) return null;
  const label = url.hostname.split(".", 1)[0] ?? "";
  const workers = [...target.workers.values()].sort((a, b) => b.worker.length - a.worker.length);
  return workers.find((worker) => label.endsWith(`-${worker.worker}`))?.runtime ?? null;
}

/**
 * A deployment and one of its statuses. Its log link names the workflow run that recorded it; a
 * successful one on a branch other than the default records that branch's preview address.
 */
export function mapDeploymentStatus(
  rawDeployment: unknown,
  rawStatus: unknown,
  target: RepositoryTarget,
  defaultBranch: string | null,
): DeploymentRead {
  const deployment = object(rawDeployment);
  const status = object(rawStatus);
  const deployedSha = sha(deployment?.sha);
  const ref = text(deployment?.ref);
  if (deployment === null || status === null || deployedSha === null || ref === null) {
    return { link: null, preview: null };
  }
  const runId = RUN_LINK.exec(text(status.log_url) ?? text(status.target_url) ?? "")?.[1];
  const link = runId === undefined ? null : { runId: Number(runId), sha: deployedSha, branch: ref };

  let preview: PreviewRecord | null = null;
  const address = text(status.environment_url);
  if (status.state === "success" && address !== null && ref !== defaultBranch) {
    const url = URL.canParse(address) ? new URL(address) : null;
    const node = url?.protocol === "https:" ? previewNode(url, target) : null;
    if (url !== null && node !== null) {
      preview = {
        repository: target.repository,
        branch: ref,
        node,
        url: url.href,
        sha: deployedSha,
        origin: "deployment",
        at: time(status.created_at) ?? time(deployment.created_at) ?? new Date(0).toISOString(),
      };
    }
  }
  return { link, preview };
}

// --- releases ---------------------------------------------------------------------------------

/** A link on github.com, or null. */
function githubUrl(value: unknown): string | null {
  const url = text(value);
  return url?.startsWith("https://github.com/") === true ? url : null;
}

/**
 * A GitHub release, for comparing listings with: published ones only, never drafts or
 * pre-releases. Its body (release notes) isn't kept.
 */
export function mapRelease(raw: unknown, repository: string): ReleaseRecord | null {
  const release = object(raw);
  if (release === null || release.draft === true || release.prerelease === true) return null;
  const tag = text(release.tag_name);
  const publishedAt = time(release.published_at);
  if (tag === null || tag.length > 128 || publishedAt === null) return null;
  const name = text(release.name);
  return {
    repository,
    tag,
    name: name === null ? null : name.slice(0, 200),
    publishedAt,
    url: githubUrl(release.html_url),
  };
}
