import type { RunRecord } from "../../../shared/records";
import { workersDeployedBy } from "../cloudflare/read";
import type { CompiledTopology } from "../../../shared/topology";
import {
  firstDelivery,
  forgetDelivery,
  readWebhookBody,
  verifyHmacSha256Hex,
} from "../../hooks/webhook";
import { appJwt, type Fetcher, GitHubAppClient, type GitHubAppConfig, GitHubClient } from "./app";
import { permissionProblems } from "./guard";
import {
  ingestCheckRun,
  ingestDeploymentStatus,
  ingestPullRequest,
  ingestStatusEvent,
  ingestWorkflowRun,
  type IngestContext,
  readRunSteps,
  wantsSteps,
} from "./ingest";
import { knownChanges, insertChange } from "../../db/delivery";
import { mapHeadCommit, object, text } from "./map";
import { recordWebhook } from "./state";
import { githubTargets, repositoryKey } from "./targets";

/**
 * `POST /hooks/github`: the GitHub App's webhook, outside Access and verified by
 * its signature before anything is parsed. It handles check runs, workflow runs, deployment
 * statuses and pull requests for the topology's repositories only, each delivery once. Bodies
 * hold commit messages and names, so they're never stored or logged whole. GitHub doesn't retry
 * a failed delivery; the reconcile fills any gap within 15 minutes.
 */

/** GitHub caps payloads at 25 MB; the events read here are far smaller. */
const MAX_BODY_BYTES = 1024 * 1024;

export interface GitHubWebhookDeps {
  db: D1Database;
  secret: string;
  /** For reading a deploy's steps and a commit's details; null until the App is set up. */
  app: GitHubAppConfig | null;
  topology: CompiledTopology;
  fetcher: Fetcher;
  now: number;
  /** Work after the response: GitHub expects an answer within 10 seconds. */
  waitUntil: (promise: Promise<unknown>) => void;
  /** Starts a reconcile now, after the App's installation changes. */
  reconcileNow: () => Promise<unknown>;
  /**
   * Reads these Workers from Cloudflare now, after a deploy to them finished, so their runtimes
   * show what they serve within seconds. Absent while no runtime is read from Cloudflare.
   */
  readWorkersNow?: (workers: string[]) => Promise<unknown>;
}

const HANDLED = new Set([
  "check_run",
  "workflow_run",
  "deployment_status",
  "status",
  "pull_request",
  "installation",
  "installation_repositories",
  "ping",
]);

function logged(promise: Promise<unknown>, event: string): Promise<unknown> {
  return promise.catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "github_webhook_followup_failed",
        github_event: event,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });
}

export async function handleGitHubWebhook(
  request: Request,
  deps: GitHubWebhookDeps,
): Promise<Response> {
  const targets = githubTargets(deps.topology);
  if (deps.secret === "" || targets.size === 0) return new Response(null, { status: 404 });
  const read = await readWebhookBody(request, MAX_BODY_BYTES);
  if ("response" in read) return read.response;
  const { body } = read;
  const signed = await verifyHmacSha256Hex(
    deps.secret,
    body,
    request.headers.get("x-hub-signature-256"),
    "sha256=",
  );
  if (!signed) return new Response(null, { status: 401 });

  const event = request.headers.get("x-github-event") ?? "";
  const delivery = request.headers.get("x-github-delivery") ?? "";
  if (!/^[A-Za-z0-9-]{1,100}$/.test(delivery) || !/^[a-z_]{1,50}$/.test(event)) {
    return new Response(null, { status: 400 });
  }
  if (!HANDLED.has(event)) return new Response(null, { status: 204 });

  const at = new Date(deps.now).toISOString();
  if (!(await firstDelivery(deps.db, "github", delivery, at))) {
    return new Response(null, { status: 204 });
  }
  try {
    return await handleDelivery(body, event, at, targets, deps);
  } catch (error) {
    // Forget a delivery whose handling failed, so redelivering it from the App's settings is
    // handled rather than taken for a duplicate.
    await forgetDelivery(deps.db, "github", delivery).catch(() => undefined);
    throw error;
  }
}

/** A verified delivery, recorded once: what it says, written. Work after the answer isn't awaited. */
async function handleDelivery(
  body: string,
  event: string,
  at: string,
  targets: ReturnType<typeof githubTargets>,
  deps: GitHubWebhookDeps,
): Promise<Response> {
  let payload: Record<string, unknown> | null;
  try {
    payload = object(JSON.parse(body));
  } catch {
    payload = null;
  }
  if (payload === null) return new Response(null, { status: 400 });
  await recordWebhook(deps.db, at).run();

  if (event === "ping") return new Response(null, { status: 204 });
  if (event === "installation" || event === "installation_repositories") {
    // Permissions or repositories changed: guard and read again now, not in 15 minutes.
    deps.waitUntil(logged(deps.reconcileNow(), event));
    return new Response(null, { status: 204 });
  }

  const repository = object(payload.repository);
  const target = targets.get(repositoryKey(text(repository?.full_name) ?? ""));
  if (target === undefined) return new Response(null, { status: 204 });
  const context: IngestContext = {
    db: deps.db,
    target,
    privacy: deps.topology.privacy,
    workersDev: deps.topology.cloudflare.workersDev,
    defaultBranch: text(repository?.default_branch),
    now: at,
  };

  let statements: D1PreparedStatement[] = [];
  let followUp: ((client: GitHubClient) => Promise<D1PreparedStatement[]>) | null = null;
  let deployedRun: RunRecord | null = null;
  switch (event) {
    case "check_run": {
      const ingested = ingestCheckRun(context, payload.check_run, null);
      statements = ingested.statements;
      const run = ingested.build?.write.run;
      deployedRun = run ?? null;
      const suite = object(object(payload.check_run)?.check_suite);
      const suiteId = suite?.id;
      // A Workers Builds-only repository's commits arrive with no workflow run to carry them.
      const headSha = run?.sha ?? null;
      const branch = run?.branch ?? null;
      if (headSha !== null && branch !== null && typeof suiteId === "number") {
        followUp = async (client) => {
          if ((await knownChanges(deps.db, target.repository, [headSha])).has(headSha)) return [];
          const fetched = object(
            await client.get(`/repos/${target.repository}/check-suites/${String(suiteId)}`),
          );
          const change = mapHeadCommit(
            fetched?.head_commit,
            target.repository,
            headSha,
            branch,
            deps.topology.privacy,
          );
          return change === null ? [] : [insertChange(deps.db, change, at)];
        };
      }
      break;
    }
    case "workflow_run": {
      const ingested = await ingestWorkflowRun(context, payload.workflow_run);
      statements = ingested.statements;
      const workflowRead = ingested.read;
      deployedRun = workflowRead?.write?.run ?? null;
      if (workflowRead !== null && wantsSteps(context, workflowRead)) {
        followUp = (client) => readRunSteps(context, client, workflowRead);
      }
      break;
    }
    case "deployment_status":
      statements = await ingestDeploymentStatus(
        context,
        payload.deployment,
        payload.deployment_status,
      );
      break;
    case "status":
      statements = ingestStatusEvent(context, payload);
      break;
    case "pull_request":
      statements = ingestPullRequest(context, payload.pull_request);
      break;
  }
  if (statements.length > 0) await deps.db.batch(statements);

  // A production deploy finished: read what its runtime now serves.
  const deployed =
    deployedRun?.kind === "deploy" && deployedRun.state === "passed"
      ? workersDeployedBy(deps.topology, deployedRun.node)
      : [];
  if (deployed.length > 0 && deps.readWorkersNow !== undefined) {
    deps.waitUntil(logged(deps.readWorkersNow(deployed), event));
  }

  const installation = object(payload.installation)?.id;
  const app = deps.app;
  if (followUp !== null && app !== null && typeof installation === "number") {
    const next = followUp;
    deps.waitUntil(
      logged(
        (async () => {
          const client = await installationClient(deps, app, installation, target.repository);
          if (client === null) return;
          const more = await next(client);
          if (more.length > 0) await deps.db.batch(more);
        })(),
        event,
      ),
    );
  }
  return new Response(null, { status: 204 });
}

/**
 * A token for the one repository a webhook was about, guarded like the reconcile's. Null when the
 * token is wider than the manifest: the reconcile then stops the connector with the reason.
 */
async function installationClient(
  deps: GitHubWebhookDeps,
  app: GitHubAppConfig,
  installation: number,
  repository: string,
): Promise<GitHubClient | null> {
  const client = new GitHubAppClient(deps.fetcher, await appJwt(app, deps.now));
  const minted = object(await client.token(installation, [repository.split("/")[1] ?? ""]));
  const token = text(minted?.token);
  if (token === null || permissionProblems(minted?.permissions).length > 0) return null;
  return new GitHubClient(deps.fetcher, token);
}
