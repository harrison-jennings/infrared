import type { DeploymentRecord, ResourceRecord, ResourceType } from "../../../shared/records";

/**
 * Turns Cloudflare's API responses into infrared's records (src/shared/records.ts), and nothing
 * else. Pure: every value is checked for its type, and anything unexpected is dropped rather than
 * guessed at. Who made a deployment, its message, secrets and variables are never kept.
 */

export const CONNECTOR = "cloudflare";

type Json = Record<string, unknown>;

function object(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function text(value: unknown, max = 200): string | null {
  return typeof value === "string" && value !== "" && value.length <= max ? value : null;
}

function time(value: unknown): string | null {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

const ID = /^[A-Za-z0-9-]{8,64}$/;

/** A Worker's deployments, newest first, from `GET …/workers/scripts/{name}/deployments`. */
export function mapDeployments(raw: unknown, node: string): DeploymentRecord[] {
  return list(object(raw)?.deployments).flatMap((entry): DeploymentRecord[] => {
    const deployment = object(entry);
    const id = text(deployment?.id, 64);
    const createdAt = time(deployment?.created_on);
    if (deployment === null || id === null || !ID.test(id) || createdAt === null) return [];
    const annotations = object(deployment.annotations);
    const versions = list(deployment.versions).flatMap((item) => {
      const version = object(item);
      const versionId = text(version?.version_id, 64);
      const percent = version?.percentage;
      if (versionId === null || !ID.test(versionId) || typeof percent !== "number") return [];
      if (percent < 0 || percent > 100) return [];
      return [{ version: versionId, percent }];
    });
    return [
      {
        id,
        node,
        createdAt,
        source: text(deployment.source, 40),
        triggeredBy: text(annotations?.["workers/triggered_by"], 40),
        versions,
      },
    ];
  });
}

/** Cloudflare's binding types that are resources, by infrared's name for each. */
const RESOURCE_TYPES: Readonly<Record<string, ResourceType>> = {
  d1: "d1",
  kv_namespace: "kv",
  r2_bucket: "r2",
  queue: "queue",
  workflow: "workflow",
  durable_object_namespace: "durable-object",
};

const BINDING_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

/**
 * A Worker's resource bindings, from `GET …/workers/scripts/{name}/settings`. Only the types above
 * are kept, by type and binding name: secrets, variables and anything else are never read into a
 * record.
 */
export function mapBindings(raw: unknown, node: string): ResourceRecord[] {
  return list(object(raw)?.bindings).flatMap((entry) => {
    const binding = object(entry);
    const type = RESOURCE_TYPES[text(binding?.type, 40) ?? ""];
    const name = text(binding?.name, 100);
    if (type === undefined || name === null || !BINDING_NAME.test(name)) return [];
    return [{ node, type, name }];
  });
}

const CRON = /^[0-9A-Za-z*/,\- ?#LW]{1,100}$/;

/** A Worker's cron schedules, from `GET …/workers/scripts/{name}/schedules`. */
export function mapSchedules(raw: unknown, node: string): ResourceRecord[] {
  return list(object(raw)?.schedules).flatMap((entry) => {
    const cron = text(object(entry)?.cron, 100);
    if (cron === null || !CRON.test(cron)) return [];
    return [{ node, type: "schedule" as const, name: cron }];
  });
}

/** The Worker names an account's token can reach, from `GET …/workers/scripts`. */
export function mapScriptNames(raw: unknown): string[] {
  return list(raw).flatMap((entry) => {
    const name = text(object(entry)?.id, 64);
    return name === null ? [] : [name];
  });
}
