import type { ChangeRecord, PreviewRecord, RunState } from "../../../shared/records";
import type { RunWrite } from "../../db/delivery";
import {
  capped,
  CONNECTOR,
  firstLine,
  MAX_MESSAGE,
  MAX_NAME,
  object,
  type Privacy,
  sha,
  text,
  time,
} from "./map";
import type { RepositoryTarget, VercelTarget } from "./targets";

/*
 * Vercel's builds, as Vercel reports them to GitHub. Pure, like map.ts.
 *
 * Vercel posts a commit status for each deploy: pending while it builds, then success or failure.
 * Its context names Vercel, and its link opens the deploy in Vercel's dashboard,
 * https://vercel.com/{team}/{project}/{deploy}, which names the project and keys the run. With the
 * project's `deployment_status` events on, Vercel also records a GitHub deployment once a deploy
 * ends, in the environment Production or Preview (with " – {project}" when several projects build
 * from the repository). Its `ref` is the commit, not the branch, and its address is the deploy's
 * own; a preview's is what the pull request shows.
 */

/**
 * The account Vercel's GitHub App posts as. Anything that can write to the repository can post a
 * status or deployment named like Vercel's, so only this account's count.
 */
const VERCEL_BOT = "vercel[bot]";
const CONTEXT = /^Vercel(?:\s+[–-]\s+\S.*)?$/;
const DASHBOARD = /^https:\/\/vercel\.com\/[^/?#]+\/([^/?#]+)\/([A-Za-z0-9]{8,64})(?:[/?#]|$)/;
const ENVIRONMENT = /^(Production|Preview)(?:\s+[–-]\s+(\S+))?$/;

/** The delivery that reads a Vercel project: the one naming it, otherwise one naming none. */
export function vercelDelivery(
  target: RepositoryTarget,
  project: string | null,
): VercelTarget | null {
  if (project === null) {
    return target.vercel.length === 1
      ? (target.vercel[0] ?? null)
      : (target.vercel.find((delivery) => delivery.project === null) ?? null);
  }
  return (
    target.vercel.find((delivery) => delivery.project === project) ??
    target.vercel.find((delivery) => delivery.project === null) ??
    null
  );
}

/** A status's state, by the words Vercel uses for a cancelled or skipped deploy. */
function vercelState(state: unknown, description: string): RunState | null {
  switch (state) {
    case "pending":
      return "running";
    case "success":
      return /\b(skipped|ignored)\b/i.test(description) ? "skipped" : "passed";
    case "failure":
    case "error":
      return /\bcancel/i.test(description) ? "cancelled" : "failed";
    default:
      return null;
  }
}

/**
 * One of Vercel's commit statuses as its delivery's run, keyed by the deploy. A deploy of the
 * default branch is the delivery's deploy; any other is a build. `commit` and `branch` come from
 * the caller when the status doesn't carry them (the API's statuses name neither). Who posted it is
 * the API status's `creator`, or the webhook's `sender`, and must be Vercel.
 */
export function mapVercelStatus(
  raw: unknown,
  target: RepositoryTarget,
  commit: string | null,
  branch: string | null,
  defaultBranch: string | null,
  now: string,
): RunWrite | null {
  const status = object(raw);
  const context = text(status?.context);
  const link = text(status?.target_url);
  if (status === null || context === null || !CONTEXT.test(context) || link === null) return null;
  const poster = text(object(status.creator)?.login) ?? text(object(status.sender)?.login);
  if (poster !== VERCEL_BOT) return null;
  const dashboard = DASHBOARD.exec(link);
  if (dashboard === null) return null;
  const delivery = vercelDelivery(target, dashboard[1] ?? null);
  const state = vercelState(status.state, text(status.description) ?? "");
  if (delivery === null || state === null) return null;
  const at = time(status.created_at);
  const ended = state !== "running";
  return {
    connector: CONNECTOR,
    sourceUpdatedAt: at ?? now,
    run: {
      id: `vercel:${dashboard[2] ?? ""}`,
      node: delivery.delivery,
      kind: branch !== null && branch === defaultBranch ? "deploy" : "build",
      name: capped(context, MAX_NAME),
      number: null,
      state,
      branch,
      startedAt: ended ? null : at,
      endedAt: ended ? at : null,
      sha: sha(status.sha) ?? commit,
      steps: [],
      failedStep: null,
      errors: [],
      url: link,
      version: null,
    },
  };
}

/** The branch a status webhook's commit heads: the default branch when it's one of them. */
export function statusBranch(branches: unknown, defaultBranch: string | null): string | null {
  const names = (Array.isArray(branches) ? branches : []).flatMap((entry) => {
    const name = text(object(entry)?.name);
    return name === null ? [] : [name];
  });
  if (defaultBranch !== null && names.includes(defaultBranch)) return defaultBranch;
  return names[0] ?? null;
}

/** A status webhook's commit, which a repository built only by Vercel has no other record of. */
export function mapStatusCommit(
  raw: unknown,
  repository: string,
  branch: string | null,
  privacy: Privacy,
): ChangeRecord | null {
  const commit = object(raw);
  const details = object(commit?.commit);
  const id = sha(commit?.sha);
  const committedAt = time(object(details?.committer)?.date ?? object(details?.author)?.date);
  if (details === null || id === null || committedAt === null || branch === null) return null;
  return {
    repository,
    sha: id,
    message: privacy === "minimal" ? "" : firstLine(text(details.message) ?? "", MAX_MESSAGE),
    author: capped(text(object(details.author)?.name) ?? "", MAX_NAME),
    committedAt,
    branch,
  };
}

/**
 * A successful Vercel preview deployment's address, for its branch's pull request. The branch
 * comes from the caller, which looks it up by the deployment's commit; null for a production
 * deployment, an unfinished or failed one, one Vercel didn't create, or one no delivery reads.
 */
export function mapVercelPreview(
  rawDeployment: unknown,
  rawStatus: unknown,
  target: RepositoryTarget,
  branch: string | null,
): PreviewRecord | null {
  const deployment = object(rawDeployment);
  const status = object(rawStatus);
  const environment = ENVIRONMENT.exec(text(deployment?.environment) ?? "");
  const address = text(status?.environment_url);
  const commit = sha(deployment?.sha);
  if (environment?.[1] !== "Preview" || status?.state !== "success" || address === null) {
    return null;
  }
  if (text(object(deployment?.creator)?.login) !== VERCEL_BOT) return null;
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol !== "https:" || !url.hostname.endsWith(".vercel.app")) return null;
  const runtime = vercelDelivery(target, environment[2] ?? null)?.runtime ?? null;
  if (runtime === null || branch === null || commit === null) return null;
  return {
    repository: target.repository,
    branch,
    node: runtime,
    url: url.href,
    sha: commit,
    origin: "deployment",
    at: time(status.created_at) ?? time(deployment?.created_at) ?? new Date(0).toISOString(),
  };
}

/** Whether a deployment is Vercel's: its environment is Production or Preview. */
export function isVercelDeployment(rawDeployment: unknown): boolean {
  return ENVIRONMENT.test(text(object(rawDeployment)?.environment) ?? "");
}
