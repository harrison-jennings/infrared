import { Hono } from "hono";
import {
  type AttachedItemView,
  HEARTBEAT_BARS,
  HEARTBEAT_LIST_DAYS,
  HEARTBEAT_RUNS_SHOWN,
  type ErrorResponse,
  type HeartbeatDetailResponse,
  type HeartbeatStatsResponse,
  type HeartbeatSummary,
  type HeartbeatLineView,
  type ProjectItemView,
  STATS_WINDOWS,
  type StatsWindow,
} from "../../shared/api";
import { nextDueAfter, runIdOf } from "../../shared/heartbeats";
import type { Heartbeat, Project } from "../../shared/topology";
import { readLatestRuns, readRunCounts, type StoredHeartbeatRun } from "../db/heartbeats";
import { incidentsForMonitors } from "../db/incidents";
import { readMonitorStates } from "../db/monitor-state";
import { emailDeliveries } from "../db/notifications";
import { liveTopology } from "../drill";
import { windowEnd } from "./monitors";
import { parseUtcOffset, sliceStarts } from "./stats";

/*
 * Heartbeats as the Control Room shows them: a row beneath the node each hangs from, merged with
 * the Cloudflare cron trigger on the same schedule, an item on its project's header while its
 * newest run is missed or failed, and its panel.
 */

/** A heartbeat's newest run as its row says it; `waiting` before its first report. */
export function heartbeatLine(
  heartbeat: Pick<Heartbeat, "id" | "label">,
  newest: StoredHeartbeatRun | undefined,
): HeartbeatLineView {
  const base = { id: heartbeat.id, label: heartbeat.label };
  if (newest === undefined) {
    return { ...base, state: "waiting", due: null, at: null, durationMs: null };
  }
  const durationMs =
    newest.startedAt === null || newest.endedAt === null
      ? null
      : Date.parse(newest.endedAt) - Date.parse(newest.startedAt);
  const state =
    newest.state === "passed" ? "ran" : newest.state === "running" ? "running" : newest.state;
  return {
    ...base,
    state,
    due: new Date(Date.parse(newest.dueRunId)).toISOString(),
    at: newest.state === "running" ? newest.startedAt : newest.endedAt,
    durationMs,
  };
}

/** Each heartbeat's row, by ID: one indexed read apiece, none when there are no heartbeats. */
export async function readHeartbeatLines(
  db: D1Database,
  heartbeats: readonly Heartbeat[],
): Promise<Map<string, HeartbeatLineView>> {
  const latest = await readLatestRuns(
    db,
    heartbeats.map((heartbeat) => heartbeat.id),
    1,
  );
  return new Map(
    heartbeats.map((heartbeat) => [
      heartbeat.id,
      heartbeatLine(heartbeat, latest.get(heartbeat.id)?.[0]),
    ]),
  );
}

/** A period in words, such as "Every 6 h" or "Every 30 min". */
export function everyWords(minutes: number): string {
  const amount =
    minutes % 1_440 === 0
      ? `${String(minutes / 1_440)} d`
      : minutes % 60 === 0
        ? `${String(minutes / 60)} h`
        : `${String(minutes)} min`;
  return `Every ${amount}`;
}

/**
 * A node's attached items with its heartbeats added: each joins the UTC cron trigger on the same
 * expression, as one row, or else follows the rest as its own row, in topology order.
 */
export function withHeartbeats(
  node: string,
  attached: readonly AttachedItemView[],
  heartbeats: readonly Heartbeat[],
  lines: ReadonlyMap<string, HeartbeatLineView>,
): AttachedItemView[] {
  const items = [...attached];
  for (const heartbeat of heartbeats) {
    if (heartbeat.on !== node) continue;
    const line = lines.get(heartbeat.id);
    if (line === undefined) continue;
    // Cloudflare's cron triggers run in UTC.
    const cron =
      heartbeat.cron === null || heartbeat.timezone !== null
        ? -1
        : items.findIndex(
            (item) =>
              item.kind === "cron" && item.schedule === heartbeat.cron && item.heartbeat === null,
          );
    const match = items[cron];
    if (match?.kind === "cron") {
      items[cron] = { ...match, heartbeat: line };
      continue;
    }
    items.push({
      kind: "heartbeat",
      id: `${node}:heartbeat:${heartbeat.id}`,
      schedule: heartbeat.cron ?? everyWords(heartbeat.everyMinutes ?? 0),
      heartbeat: line,
    });
  }
  return items;
}

/** A project's heartbeats whose newest run was missed or failed. */
export function heartbeatItems(
  project: Pick<Project, "id">,
  heartbeats: readonly Heartbeat[],
  lines: ReadonlyMap<string, HeartbeatLineView>,
): ProjectItemView[] {
  return heartbeats.flatMap((heartbeat): ProjectItemView[] => {
    const line = lines.get(heartbeat.id);
    if (heartbeat.project !== project.id || line === undefined || line.due === null) return [];
    if (line.state !== "missed" && line.state !== "failed") return [];
    return [
      {
        kind: line.state === "missed" ? "heartbeat-missed" : "heartbeat-failed",
        node: heartbeat.on,
        heartbeat: heartbeat.id,
        label: heartbeat.label,
        due: line.due,
      },
    ];
  });
}

export const heartbeatsApi = new Hono<{ Bindings: Env }>();

/**
 * Every heartbeat with its newest run, how its runs of the last 14 days went, and the newest of
 * them to draw: two indexed reads apiece, none when there are no heartbeats.
 */
heartbeatsApi.get("/", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const ids = topology.heartbeats.map((heartbeat) => heartbeat.id);
  const since = runIdOf(Date.now() - HEARTBEAT_LIST_DAYS * 86_400_000);
  const [latest, counts, states] = await Promise.all([
    readLatestRuns(c.env.DB, ids, HEARTBEAT_BARS),
    readRunCounts(c.env.DB, ids, since),
    readMonitorStates(c.env.DB),
  ]);
  return c.json<HeartbeatSummary[]>(
    topology.heartbeats.map((heartbeat) => {
      const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
      const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
      const runs = latest.get(heartbeat.id) ?? [];
      return {
        id: heartbeat.id,
        label: heartbeat.label,
        project: heartbeat.project,
        projectLabel: project?.label ?? heartbeat.project,
        node: heartbeat.on,
        nodeLabel: node?.label ?? heartbeat.on,
        cron: heartbeat.cron,
        timezone: heartbeat.timezone,
        everyMinutes: heartbeat.everyMinutes,
        line: heartbeatLine(heartbeat, runs[0]),
        counts: counts.get(heartbeat.id) ?? { settled: 0, reported: 0, onTime: 0, failed: 0 },
        bars: runs
          .filter((run) => run.dueRunId >= since)
          .reverse()
          .map((run) => ({ due: run.dueRunId, state: run.state })),
        lastReportAt:
          runs.map((run) => run.endedAt ?? run.startedAt).find((at): at is string => at !== null) ??
          null,
        incidentId: states.get(heartbeat.id)?.openIncidentId ?? null,
      };
    }),
  );
});

/**
 * Every heartbeat's figures over a stats window, as the printable summary and the export give them:
 * its times due, how many it reported on time, late or as a failure, how many it missed, and its
 * incidents. Separate from monitors' availability. One indexed count apiece, and one incidents read.
 */
heartbeatsApi.get("/stats", async (c) => {
  const window = c.req.query("window") ?? "30d";
  const utcOffset = parseUtcOffset(c.req.query("utcOffset"));
  if (!(STATS_WINDOWS as readonly string[]).includes(window) || utcOffset === null) {
    return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  }
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const end = await windowEnd(c.env.DB);
  const from = sliceStarts(window as StatsWindow, end, utcOffset)[0] ?? end;
  const ids = topology.heartbeats.map((heartbeat) => heartbeat.id);
  const [counts, incidents] = await Promise.all([
    readRunCounts(c.env.DB, ids, from),
    incidentsForMonitors(c.env.DB, ids, new Date(Date.parse(from)).toISOString()),
  ]);
  return c.json<HeartbeatStatsResponse>({
    window: window as StatsWindow,
    from,
    end,
    heartbeats: topology.heartbeats.map((heartbeat) => {
      const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
      const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
      return {
        id: heartbeat.id,
        label: heartbeat.label,
        projectLabel: project?.label ?? heartbeat.project,
        nodeLabel: node?.label ?? heartbeat.on,
        cron: heartbeat.cron,
        timezone: heartbeat.timezone,
        everyMinutes: heartbeat.everyMinutes,
        counts: counts.get(heartbeat.id) ?? { settled: 0, reported: 0, onTime: 0, failed: 0 },
        incidents: incidents.filter((incident) => incident.monitorId === heartbeat.id).length,
      };
    }),
  });
});

heartbeatsApi.get("/:id", async (c) => {
  const id = c.req.param("id");
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const heartbeat = topology.heartbeats.find((candidate) => candidate.id === id);
  const project = topology.projects.find((candidate) => candidate.id === heartbeat?.project);
  const reporter = topology.reporters.find((candidate) => candidate.id === heartbeat?.reporter);
  if (heartbeat === undefined || project === undefined || reporter === undefined) {
    return c.json({ error: "not_found" }, 404);
  }
  const [latest, states] = await Promise.all([
    readLatestRuns(c.env.DB, [id], HEARTBEAT_RUNS_SHOWN),
    readMonitorStates(c.env.DB),
  ]);
  const runs = latest.get(id) ?? [];
  const openId = states.get(id)?.openIncidentId ?? null;
  const incident =
    openId === null
      ? null
      : await c.env.DB.prepare(`SELECT opened_at FROM incidents WHERE id = ? AND status = 'open'`)
          .bind(openId)
          .first<{ opened_at: string }>();
  const deliveries =
    incident === null || openId === null ? null : await emailDeliveries(c.env.DB, [openId]);
  const newest = runs[0];
  const next = nextDueAfter(
    heartbeat,
    newest === undefined
      ? null
      : { dueRunId: newest.dueRunId, state: newest.state, endedAt: newest.endedAt },
    Date.now(),
  );
  return c.json<HeartbeatDetailResponse>({
    id,
    label: heartbeat.label,
    project: project.id,
    projectLabel: project.label,
    node: heartbeat.on,
    cron: heartbeat.cron,
    timezone: heartbeat.timezone,
    everyMinutes: heartbeat.everyMinutes,
    graceMinutes: heartbeat.graceMinutes,
    line: heartbeatLine(heartbeat, newest),
    nextDue: next === null ? null : new Date(next).toISOString(),
    runs: [...runs].reverse().map((run) => ({
      due: run.dueRunId,
      state: run.state,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      errors: run.errors,
    })),
    reporter: { id: reporter.id, label: reporter.label },
    incident:
      incident === null || openId === null
        ? null
        : {
            id: openId,
            openedAt: incident.opened_at,
            alert: deliveries?.get(openId)?.alert ?? "none",
          },
  });
});
