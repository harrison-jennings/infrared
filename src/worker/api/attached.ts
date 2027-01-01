import type { AttachedItemView, NodeProviderView, ProjectItemView } from "../../shared/api";
import type { ProviderId } from "../../shared/providers";
import type { ResourceRecord, ResourceType, RunRecord } from "../../shared/records";
import type { DeliveryNode } from "../../shared/topology";
import { type ProviderData, nodeProviderView } from "./provider-status";
import { missedDue } from "./scheduled";

/*
 * What hangs beneath a node: a runtime's resource bindings and cron triggers, read by the
 * Cloudflare connector, and a repository's scheduled workflows, read by the GitHub connector. Each
 * carries a chip for its own provider component where the status page lists one.
 */

/** Cloudflare's status page component for each binding type. */
const BINDING_COMPONENTS: Readonly<Record<Exclude<ResourceType, "schedule">, string>> = {
  d1: "D1",
  kv: "Workers KV",
  r2: "R2",
  queue: "Queues",
  workflow: "Workflows",
  "durable-object": "Durable Objects",
};

/** One provider component's status, only where its status page lists it. */
function componentStatus(
  provider: ProviderId,
  component: string,
  data: ProviderData,
): NodeProviderView[] {
  const listed = data.components.some(
    (candidate) => candidate.provider === provider && candidate.name === component,
  );
  return listed ? [nodeProviderView({ provider, components: [component], regions: [] }, data)] : [];
}

/** A runtime's bindings, then its cron triggers. */
export function runtimeAttachments(
  node: string,
  resources: readonly ResourceRecord[],
  data: ProviderData,
): AttachedItemView[] {
  const bindings = resources.flatMap((resource): AttachedItemView[] =>
    resource.type === "schedule"
      ? []
      : [
          {
            kind: "binding",
            id: `${node}:binding:${resource.type}:${resource.name}`,
            type: resource.type,
            name: resource.name,
            providerStatus: componentStatus("cloudflare", BINDING_COMPONENTS[resource.type], data),
          },
        ],
  );
  const crons = resources.flatMap((resource): AttachedItemView[] =>
    resource.type === "schedule"
      ? [
          {
            kind: "cron",
            id: `${node}:cron:${resource.name}`,
            schedule: resource.name,
            heartbeat: null,
          },
        ]
      : [],
  );
  return [...bindings, ...crons];
}

/**
 * When a workflow's schedule started its runs, for judging how often it runs and whether it's been
 * missed. A run by hand isn't its schedule, so it never hides a miss.
 */
export function scheduleStarts(runs: readonly RunRecord[]): string[] {
  return runs.flatMap((run) =>
    run.startedAt === null || run.byHand === true ? [] : [run.startedAt],
  );
}

/**
 * A repository's scheduled workflows, each with its latest result (its runs come newest first, a
 * newer run by hand included), and when it was due if it's been missed. A miss is judged only
 * from fresh records (`fresh`), since a connector that hasn't read can't tell a missed run from
 * one it hasn't seen.
 */
export function repositoryAttachments(
  node: string,
  workflows: ReadonlyMap<string, readonly RunRecord[]>,
  data: ProviderData,
  now: number,
  fresh: boolean,
): AttachedItemView[] {
  return [...workflows].flatMap(([name, runs]): AttachedItemView[] => {
    const run = runs[0];
    if (run === undefined) return [];
    return [
      {
        kind: "workflow",
        id: `${node}:workflow:${name}`,
        name,
        state: run.state,
        at: run.state === "running" || run.state === "queued" ? run.startedAt : run.endedAt,
        url: run.url,
        missedDue: fresh ? missedDue(scheduleStarts(runs), now) : null,
        ...(run.byHand === true ? { byHand: true as const } : {}),
        providerStatus: componentStatus("github", "Actions", data),
      },
    ];
  });
}

/**
 * A missed scheduled workflow, or else one whose latest result failed, beside the project's
 * unchanged state. Built only from fresh records.
 */
export function scheduledItems(
  node: string,
  workflows: ReadonlyMap<string, readonly RunRecord[]>,
  now: number,
): ProjectItemView[] {
  return [...workflows].flatMap(([name, runs]): ProjectItemView[] => {
    const run = runs[0];
    if (run === undefined) return [];
    const due = missedDue(scheduleStarts(runs), now);
    if (due !== null) return [{ kind: "scheduled-missed", node, label: name, due }];
    return run.state === "failed"
      ? [{ kind: "scheduled-failed", node, label: name, at: run.endedAt }]
      : [];
  });
}

/** A delivery's declared schedules, as the topology writes them. */
export function deliveryAttachments(node: DeliveryNode): AttachedItemView[] {
  return node.schedules.map((schedule) => ({
    kind: "schedule",
    id: `${node.id}:schedule:${schedule.name}`,
    name: schedule.name,
    cron: schedule.cron,
    timezone: schedule.timezone,
  }));
}
