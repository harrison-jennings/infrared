import type {
  CompiledTopology,
  DeliveryPipeline,
  Heartbeat,
  RuntimePlatform,
  TopologyNode,
} from "../../shared/topology";
import { errorLines } from "../db/heartbeats";
import type { HeartbeatAlertContext } from "./message";

/*
 * What a heartbeat's alert email says beyond the incident itself, read from stored records only
 * (its runs, and the deploys of the node it hangs beneath), so a retried send says the same.
 */

const RUNTIME_WORDS = {
  "cloudflare-workers": "Cloudflare Worker",
  "google-cloud-run": "Cloud Run service",
  bigquery: "BigQuery",
  vercel: "Vercel",
  netlify: "Netlify",
  other: "Other platform",
} as const satisfies Record<RuntimePlatform, string>;

const PIPELINE_WORDS = {
  "workers-builds": "Workers Builds",
  "github-actions": "GitHub Actions",
  dataform: "Dataform",
  vercel: "Vercel",
  netlify: "Netlify",
  other: "Other pipeline",
} as const satisfies Record<DeliveryPipeline, string>;

/** The node a heartbeat hangs beneath and what it's on, such as "site · Cloudflare Worker". */
export function runsOn(node: TopologyNode | undefined): string | null {
  if (node === undefined || node.kind === "endpoint" || node.kind === "listing") return null;
  const on =
    node.tool !== null
      ? node.tool.name
      : node.kind === "runtime"
        ? RUNTIME_WORDS[node.platform]
        : node.kind === "delivery"
          ? PIPELINE_WORDS[node.pipeline]
          : "GitHub";
  return `${node.label} · ${on}`;
}

/** A heartbeat's schedule as written: its cron and time zone, or its period. */
export function scheduleText(heartbeat: Heartbeat): string {
  if (heartbeat.cron !== null) return `${heartbeat.cron} ${heartbeat.timezone ?? "UTC"}`;
  const minutes = heartbeat.everyMinutes ?? 0;
  const every =
    minutes % 1_440 === 0
      ? `${String(minutes / 1_440)} d`
      : minutes % 60 === 0
        ? `${String(minutes / 60)} h`
        : `${String(minutes)} min`;
  return `Every ${every} after its last pass`;
}

/** The newest deploy of a runtime or delivery before `before`, labelled by commit or version. */
async function lastDeploy(
  db: D1Database,
  node: TopologyNode | undefined,
  before: string,
): Promise<HeartbeatAlertContext["lastDeploy"]> {
  if (node?.kind === "runtime") {
    const row = await db
      .prepare(
        `SELECT created_at, sha, versions FROM deployments
         WHERE node = ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(node.id, before)
      .first<{ created_at: string; sha: string | null; versions: string }>();
    if (row === null) return null;
    if (row.sha !== null) return { label: row.sha.slice(0, 7), at: row.created_at };
    const version = (JSON.parse(row.versions) as { version?: string }[])[0]?.version;
    return version === undefined
      ? null
      : { label: `Version ${version.slice(0, 8)}`, at: row.created_at };
  }
  if (node?.kind === "delivery") {
    const row = await db
      .prepare(
        `SELECT ended_at, sha FROM runs
         WHERE node = ? AND kind = 'deploy' AND state = 'passed' AND ended_at <= ?
         ORDER BY ended_at DESC LIMIT 1`,
      )
      .bind(node.id, before)
      .first<{ ended_at: string; sha: string | null }>();
    const sha = row?.sha ?? null;
    return row === null || sha === null ? null : { label: sha.slice(0, 7), at: row.ended_at };
  }
  return null;
}

export interface HeartbeatIncident {
  id: string;
  opened_at: string;
  opening_run_id: string;
  opening_reason: string;
  recovered_at: string | null;
  recovery_run_id: string | null;
}

/** Everything a heartbeat incident's email says, but its event and the dashboard's address. */
export async function heartbeatAlertContext(
  db: D1Database,
  topology: Pick<CompiledTopology, "projects">,
  heartbeat: Heartbeat,
  incident: HeartbeatIncident,
): Promise<Omit<HeartbeatAlertContext, "event" | "dashboardOrigin" | "timeZone">> {
  const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
  const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
  const due = incident.opening_run_id;
  const dueAt = new Date(Date.parse(due)).toISOString();
  const [opening, pass, deploy] = await Promise.all([
    db
      .prepare(`SELECT errors FROM heartbeat_runs WHERE heartbeat_id = ? AND due_run_id = ?`)
      .bind(heartbeat.id, due)
      .first<{ errors: string | null }>(),
    db
      .prepare(
        `SELECT started_at, ended_at FROM heartbeat_runs
         WHERE heartbeat_id = ? AND due_run_id < ? AND state IN ('passed', 'late')
         ORDER BY due_run_id DESC LIMIT 1`,
      )
      .bind(heartbeat.id, due)
      .first<{ started_at: string | null; ended_at: string | null }>(),
    lastDeploy(db, node, dueAt),
  ]);
  const passedAt = pass?.ended_at ?? null;
  return {
    incidentId: incident.id,
    heartbeatLabel: heartbeat.label,
    projectLabel: project?.label ?? null,
    runsOn: runsOn(node),
    schedule: scheduleText(heartbeat),
    graceMinutes: heartbeat.graceMinutes,
    dueRunId: due,
    reason: incident.opening_reason === "reported_failure" ? "reported_failure" : "missed",
    errors: errorLines(opening?.errors ?? null),
    lastPass:
      passedAt === null
        ? null
        : {
            at: passedAt,
            durationMs:
              pass?.started_at == null ? null : Date.parse(passedAt) - Date.parse(pass.started_at),
          },
    lastDeploy: deploy,
    openedAt: incident.opened_at,
    recoveredAt: incident.recovered_at,
    recoveryDueRunId: incident.recovery_run_id,
  };
}
