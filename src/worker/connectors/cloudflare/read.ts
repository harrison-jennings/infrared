import type { CompiledTopology } from "../../../shared/topology";
import { deleteResourcesOutside, replaceResources, upsertDeployment } from "../../db/runtime";
import { CloudflareClient, CloudflareError, type Fetcher } from "./client";
import { CONNECTOR, mapBindings, mapDeployments, mapSchedules, mapScriptNames } from "./map";
import {
  type CloudflareReadState,
  readCloudflareState,
  recordCloudflareState,
  type WorkerRead,
} from "./state";

/** A Worker a runtime node names. */
export interface CloudflareTarget {
  worker: string;
  node: string;
}

/** The account and the Workers the topology's runtimes name. */
export function cloudflareTargets(topology: Pick<CompiledTopology, "projects" | "cloudflare">): {
  accountId: string | null;
  workers: CloudflareTarget[];
} {
  const workers: CloudflareTarget[] = [];
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind === "runtime" && node.source !== null) {
        workers.push({ worker: node.source.worker, node: node.id });
      }
    }
  }
  return { accountId: topology.cloudflare.accountId, workers };
}

/** The Workers a delivery deploys: its `deploys` edges' runtimes that name one. */
export function workersDeployedBy(
  topology: Pick<CompiledTopology, "projects">,
  delivery: string,
): string[] {
  const workers: string[] = [];
  for (const project of topology.projects) {
    for (const edge of project.edges) {
      if (edge.from !== delivery || edge.relationship !== "deploys") continue;
      const runtime = project.nodes.find((node) => node.id === edge.to);
      if (runtime?.kind === "runtime" && runtime.source !== null) {
        workers.push(runtime.source.worker);
      }
    }
  }
  return workers;
}

/** The guard checks the token completely this often, and on every read while it has a problem. */
export const GUARD_EVERY_MS = 6 * 60 * 60_000;

export interface CloudflareSummary {
  workers: number;
  read: number;
  problem: string | null;
}

function readProblem(error: unknown): string {
  return error instanceof CloudflareError && error.status !== 0
    ? `Read failed · HTTP ${String(error.status)}`
    : "Read failed";
}

/**
 * The credential guard: the token must be broader than nothing and no broader than the manifest.
 * It mustn't reach Workers outside the topology, and it mustn't read any Worker's code: the probe
 * asks for each Worker's code and must be refused. Returns the problem, or null when it passes.
 * A probe that can't tell (no answer, a server error) is a read problem, not a pass.
 */
async function guard(
  client: CloudflareClient,
  targets: readonly CloudflareTarget[],
): Promise<string | null> {
  try {
    const names = mapScriptNames(await client.get("/workers/scripts"));
    const known = new Set(targets.map((target) => target.worker));
    const extra = names.filter((name) => !known.has(name));
    if (extra.length > 0) {
      return `Token reaches Workers outside the topology: ${extra.slice(0, 5).join(", ")}`;
    }
  } catch (error) {
    // A token scoped to specified Workers may not list scripts at all, which is narrower still.
    if (!(error instanceof CloudflareError) || (error.status !== 403 && error.status !== 401)) {
      throw error;
    }
  }
  for (const target of targets) {
    const status = await client.status(
      `/workers/scripts/${encodeURIComponent(target.worker)}/content/v2`,
    );
    if (status >= 200 && status < 300) return `Token can read Worker code (${target.worker})`;
    if (status !== 401 && status !== 403 && status !== 404) {
      throw new CloudflareError(status, "content probe");
    }
  }
  return null;
}

/**
 * Reads each topology Worker's deployments, resource bindings and cron schedules. The token is
 * verified first, and the guard runs every six hours, or every read while it has a problem: any
 * problem stops the connector before anything is read. `only` limits the read to some Workers,
 * as after a deploy.
 */
export async function readCloudflare(
  db: D1Database,
  fetcher: Fetcher,
  topology: Pick<CompiledTopology, "projects" | "cloudflare">,
  token: string,
  now: number,
  only?: readonly string[],
): Promise<CloudflareSummary> {
  const at = new Date(now).toISOString();
  const { accountId, workers: all } = cloudflareTargets(topology);
  const previous = await readCloudflareState(db);
  const finish = async (
    problem: string | null,
    reads: WorkerRead[],
    complete: boolean,
    guardCheckedAt: string | null,
  ): Promise<CloudflareSummary> => {
    const state: CloudflareReadState = {
      attemptedAt: at,
      lastReadAt: complete ? at : (previous?.lastReadAt ?? null),
      problem,
      guardCheckedAt,
      workers: reads,
    };
    await recordCloudflareState(db, state).run();
    return {
      workers: all.length,
      read: reads.filter((read) => read.problem === null).length,
      problem,
    };
  };
  if (accountId === null || all.length === 0) return finish(null, [], true, null);

  const client = new CloudflareClient(fetcher, token, accountId);
  try {
    const verified = await client.get("/tokens/verify");
    const status =
      typeof verified === "object" && verified !== null && "status" in verified
        ? verified.status
        : null;
    if (status !== "active") return await finish("Token not active", [], false, null);
  } catch (error) {
    const problem =
      error instanceof CloudflareError && (error.status === 401 || error.status === 403)
        ? `Token refused · HTTP ${String(error.status)}`
        : readProblem(error);
    return finish(problem, [], false, null);
  }

  let guardCheckedAt = previous?.problem === null ? (previous.guardCheckedAt ?? null) : null;
  if (guardCheckedAt === null || now - Date.parse(guardCheckedAt) >= GUARD_EVERY_MS) {
    try {
      const problem = await guard(client, all);
      if (problem !== null) return await finish(problem, [], false, null);
      guardCheckedAt = at;
    } catch (error) {
      return finish(readProblem(error), [], false, null);
    }
  }

  const targets = only === undefined ? all : all.filter((target) => only.includes(target.worker));
  const reads: WorkerRead[] = [];
  for (const target of targets) {
    const path = `/workers/scripts/${encodeURIComponent(target.worker)}`;
    try {
      const [deployments, settings, schedules] = await Promise.all([
        client.get(`${path}/deployments`),
        client.get(`${path}/settings`),
        client.get(`${path}/schedules`),
      ]);
      const statements = [
        ...mapDeployments(deployments, target.node).map((deployment) =>
          upsertDeployment(db, CONNECTOR, deployment, at),
        ),
        ...replaceResources(
          db,
          target.node,
          [...mapBindings(settings, target.node), ...mapSchedules(schedules, target.node)],
          at,
        ),
      ];
      await db.batch(statements);
      reads.push({ worker: target.worker, problem: null });
    } catch (error) {
      reads.push({ worker: target.worker, problem: readProblem(error) });
    }
  }
  if (only === undefined) {
    await deleteResourcesOutside(
      db,
      all.map((target) => target.node),
    ).run();
  }
  // A partial read keeps the other Workers' last results, so the state lists every Worker.
  const merged = all.map(
    (target) =>
      reads.find((read) => read.worker === target.worker) ??
      previous?.workers.find((read) => read.worker === target.worker) ?? {
        worker: target.worker,
        problem: null,
      },
  );
  return finish(
    null,
    merged,
    only === undefined && reads.every((read) => read.problem === null),
    guardCheckedAt,
  );
}
