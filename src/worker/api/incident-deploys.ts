import type { IncidentDeployView, IncidentDeploysView } from "../../shared/api";
import type { DeploymentRecord, RunRecord } from "../../shared/records";
import {
  commitRepository,
  type CompiledTopology,
  type Monitor,
  PIPELINE_NAMES,
  type Project,
  type TopologyNode,
} from "../../shared/topology";
import { readDeployRunsSince, readMessages } from "../db/delivery";
import { type IncidentPath, monitorPath } from "./incident-providers";
import { deploymentView, runView } from "./node-detail";
import { readServing, type ServedVersion, servingTargets } from "./runtime-status";

/*
 * What changed on an incident's path while it was happening: each delivery's deploy runs, the
 * deployments Cloudflare saw that no pipeline run made, and what each runtime served when it
 * opened. Timing only: the page says when, never that a deploy caused anything.
 */

/** Runs and deployments are kept this long, so an older incident's window can't be searched. */
export const DEPLOY_RECORD_DAYS = 90;
const DAY_MS = 86_400_000;

/** Enough of a runtime's history to find what it served when any incident within 90 days opened. */
const DEPLOYMENTS_READ = 200;

/** When a run happened, for ordering and the window: its end, else its start. */
function runAt(run: RunRecord): string | null {
  return run.endedAt ?? run.startedAt;
}

const within = (at: string | null, window: { from: string; to: string }) =>
  at !== null && at >= window.from && at <= window.to;

/** The runtime a delivery deploys on this project, if any. */
function runtimeOf(project: Project, delivery: string): TopologyNode | undefined {
  const edge = project.edges.find(
    (candidate) => candidate.from === delivery && candidate.relationship === "deploys",
  );
  return edge === undefined ? undefined : project.nodes.find((node) => node.id === edge.to);
}

/**
 * Deploys on an incident's path between `window.from` (30 minutes before it opened) and
 * `window.to` (its recovery, or now), oldest first, and what each runtime a connector reads served
 * when it opened. Null when the endpoint isn't in the topology.
 */
export async function incidentDeploys(
  db: D1Database,
  topology: CompiledTopology,
  monitor: Monitor,
  incident: { openedAt: string },
  window: { from: string; to: string },
  branches: ReadonlyMap<string, string>,
  now: number,
): Promise<IncidentDeploysView | null> {
  const path = monitorPath(topology, monitor);
  return path === null ? null : deploysOnPath(db, path, incident, window, branches, now);
}

/** Deploys on a path while an incident happened, as `incidentDeploys` gives an endpoint's. */
export async function deploysOnPath(
  db: D1Database,
  { project, nodes: path }: IncidentPath,
  incident: { openedAt: string },
  window: { from: string; to: string },
  branches: ReadonlyMap<string, string>,
  now: number,
): Promise<IncidentDeploysView> {
  const deliveries = path.filter(
    (node) => node.kind === "delivery" && (node.source !== null || node.reportedBy !== null),
  );
  const runtimes = path.filter((node) => node.kind === "runtime");
  const read = servingTargets([project]).filter((target) =>
    runtimes.some((runtime) => runtime.id === target.node),
  );
  const since = new Date(now - DEPLOY_RECORD_DAYS * DAY_MS).toISOString();
  const [runs, serving] = await Promise.all([
    readDeployRunsSince(
      db,
      deliveries.map((node) => node.id),
      since,
    ),
    readServing(db, read, branches, DEPLOYMENTS_READ),
  ]);
  const shas = [
    ...runs.flatMap((run) => (run.sha === null ? [] : [run.sha])),
    ...[...serving.values()].flatMap((entries) =>
      entries.flatMap((entry) => entry.versions.flatMap((version) => version.sha ?? [])),
    ),
  ];
  const messages = await readMessages(db, project.repository, shas);

  const deploys: { at: string; view: IncidentDeployView }[] = [];
  for (const run of runs) {
    const at = runAt(run);
    if (!within(at, window) || at === null) continue;
    const delivery = deliveries.find((node) => node.id === run.node);
    if (delivery?.kind !== "delivery") continue;
    const started = run.startedAt ?? at;
    const previous = runs
      .filter(
        (candidate) =>
          candidate.node === run.node &&
          candidate.state === "passed" &&
          candidate.endedAt !== null &&
          candidate.endedAt < started,
      )
      .at(-1);
    deploys.push({
      at,
      view: {
        kind: "run",
        node: delivery.id,
        label: delivery.label,
        platform: delivery.tool?.name ?? PIPELINE_NAMES[delivery.pipeline],
        mark: delivery.tool?.mark ?? null,
        runtime: runtimeOf(project, delivery.id)?.label ?? null,
        run: runView(run, commitRepository(project), messages),
        previous: previous?.endedAt == null ? null : { sha: previous.sha, at: previous.endedAt },
      },
    });
  }

  // Deployments no pipeline run made: those are cards of their own. Pipeline ones are the runs.
  const servedAtOpen: IncidentDeploysView["serving"] = [];
  for (const runtime of runtimes) {
    const entries = serving.get(runtime.id) ?? [];
    if (entries.length === 0) continue;
    // Newest first, as read.
    const ordered = [...entries].sort((a, b) =>
      b.deployment.createdAt.localeCompare(a.deployment.createdAt),
    );
    ordered.forEach((entry, index) => {
      const largest: ServedVersion | undefined = entry.versions[0];
      if (!within(entry.deployment.createdAt, window) || largest === undefined) return;
      // A pipeline run's own deployment is its run's card; a rollback never is, even of a build
      // the pipeline made.
      if (largest.origin === "pipeline" && entry.deployment.triggeredBy !== "rollback") return;
      const before: { deployment: DeploymentRecord; versions: ServedVersion[] } | undefined =
        ordered[index + 1];
      const previous = before?.versions[0];
      deploys.push({
        at: entry.deployment.createdAt,
        view: {
          kind: "deployment",
          node: runtime.id,
          label: runtime.label,
          deployment: deploymentView(
            entry.deployment,
            entry.versions,
            project.repository,
            messages,
          ),
          previous:
            before === undefined || previous === undefined
              ? null
              : { sha: previous.sha, version: previous.version, at: before.deployment.createdAt },
        },
      });
    });
    const atOpen = ordered.find((entry) => entry.deployment.createdAt <= incident.openedAt);
    const version = atOpen?.versions[0];
    if (atOpen !== undefined && version !== undefined) {
      servedAtOpen.push({
        node: runtime.id,
        label: runtime.label,
        sha: version.sha,
        version: version.version,
        at: atOpen.deployment.createdAt,
      });
    }
  }
  // A runtime Cloudflare doesn't read, or hasn't yet: what its delivery last deployed before it
  // opened.
  for (const runtime of runtimes) {
    if ((serving.get(runtime.id) ?? []).length > 0) continue;
    const delivery = deliveries.find((node) => runtimeOf(project, node.id)?.id === runtime.id);
    const last = runs
      .filter(
        (run) =>
          run.node === delivery?.id &&
          run.state === "passed" &&
          run.endedAt !== null &&
          run.endedAt <= incident.openedAt,
      )
      .at(-1);
    if (last?.endedAt == null) continue;
    servedAtOpen.push({
      node: runtime.id,
      label: runtime.label,
      sha: last.sha,
      version: last.version,
      at: last.endedAt,
    });
  }

  return {
    project: project.id,
    from: window.from,
    to: window.to,
    deploys: deploys.sort((a, b) => a.at.localeCompare(b.at)).map((entry) => entry.view),
    serving: servedAtOpen,
    expired: now - Date.parse(window.to) > DEPLOY_RECORD_DAYS * DAY_MS,
  };
}
