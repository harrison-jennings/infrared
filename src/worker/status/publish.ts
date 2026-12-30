import type { IncidentUpdateView } from "../../shared/api";
import {
  PUBLIC_HISTORY_DAYS,
  PUBLIC_INCIDENT_DAYS,
  type PublicDay,
  SNAPSHOT_KEY,
} from "../../shared/status";
import type { CompiledTopology } from "../../shared/topology";
import { monitorStats, sliceStarts } from "../api/stats";
import { incidentSpans } from "../db/incidents";
import { listWindows, maintenanceSpans } from "../db/maintenance";
import { readMonitorStates } from "../db/monitor-state";
import { toRunId } from "../monitor/cycle";
import {
  buildSnapshot,
  daysFromStats,
  type ListedMonitor,
  refreshToday,
  zoneOffsetMinutes,
} from "./snapshot";

/**
 * Not public: where the status page's daily history is kept between rebuilds. The status Worker
 * reads only SNAPSHOT_KEY.
 */
export const HISTORY_KEY = "history";

/** How long the daily history is reused before it's rebuilt from the 15-minute summaries. */
export const HISTORY_MAX_AGE_MS = 15 * 60_000;

const DAY_MS = 86_400_000;

interface HistoryCache {
  builtAt: string;
  /** The listed monitors and time zone it was built for; a change rebuilds it. */
  signature: string;
  monitors: Record<string, { days: PublicDay[]; uptime: number | null }>;
}

export type PublishOutcome = "skipped" | "published" | "failed";

/** The monitors on the status page, in topology order. */
export function listedMonitors(topology: CompiledTopology): ListedMonitor[] {
  return topology.monitors.flatMap((monitor) =>
    monitor.public === null || !monitor.enabled
      ? []
      : [
          {
            monitorId: monitor.id,
            listing: monitor.public,
            icon: topology.projects.find((project) => project.id === monitor.project)?.icon ?? null,
          },
        ],
  );
}

/**
 * Builds the public snapshot and writes it to KV, after the cycle has stored its results. It never
 * throws: a failure is logged, and monitoring and alerts carry on whatever happens here.
 */
export async function publishSnapshot(
  db: D1Database,
  kv: KVNamespace | undefined,
  topology: CompiledTopology,
  now: number,
): Promise<PublishOutcome> {
  const settings = topology.statusPage;
  if (settings === null || kv === undefined) return "skipped";
  try {
    const listed = listedMonitors(topology);
    const ids = listed.map((monitor) => monitor.monitorId);
    const offset = zoneOffsetMinutes(settings.timeZone, now);
    const nowIso = new Date(now).toISOString();
    const dayStart = Date.parse(sliceStarts("90d", nowIso, offset).at(-1) ?? nowIso);
    const today = new Date(dayStart + offset * 60_000).toISOString().slice(0, 10);

    const history = await readHistory(db, kv, ids, settings.timeZone, offset, now, today);
    const since = new Date(now - PUBLIC_INCIDENT_DAYS * DAY_MS).toISOString();
    const dayStartIso = new Date(dayStart).toISOString();
    const [states, incidents, windows, todaysIncidents, todaysMaintenance] = await Promise.all([
      readMonitorStates(db),
      publicIncidents(db, ids, since),
      listWindows(db, since),
      incidentSpans(db, ids, dayStartIso, nowIso),
      maintenanceSpans(db, ids, dayStartIso, nowIso),
    ]);

    const monitors = new Map(
      listed.map((monitor) => {
        const past = history.monitors[monitor.monitorId] ?? { days: [], uptime: null };
        const last = past.days.at(-1);
        const days =
          last === undefined
            ? past.days
            : [
                ...past.days.slice(0, -1),
                refreshToday(
                  last,
                  dayStart,
                  now,
                  todaysIncidents.get(monitor.monitorId) ?? [],
                  todaysMaintenance.get(monitor.monitorId) ?? [],
                  states.has(monitor.monitorId),
                ),
              ];
        return [monitor.monitorId, { days, uptime: past.uptime }];
      }),
    );

    const active = windows.filter((window) => window.startsAt <= nowIso && window.endsAt > nowIso);
    const snapshot = buildSnapshot({
      now,
      settings,
      listed,
      states: new Map([...states].map(([id, state]) => [id, state.runtimeState])),
      openIncidents: new Set(
        incidents.filter((incident) => incident.recoveredAt === null).map((i) => i.monitorId),
      ),
      inMaintenance: new Set(active.flatMap((window) => window.monitorIds)),
      history: monitors,
      incidents,
      maintenance: windows,
    });
    await kv.put(SNAPSHOT_KEY, JSON.stringify(snapshot));
    return "published";
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "status_snapshot_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return "failed";
  }
}

/**
 * The listed monitors' daily history, reused for up to 15 minutes and rebuilt when it's older,
 * when the day changes, or when the listed monitors or time zone change.
 */
async function readHistory(
  db: D1Database,
  kv: KVNamespace,
  ids: readonly string[],
  timeZone: string,
  offset: number,
  now: number,
  today: string,
): Promise<HistoryCache> {
  const signature = `${timeZone}|${ids.join(",")}`;
  const cached = await kv.get<HistoryCache>(HISTORY_KEY, "json");
  const fresh =
    cached?.signature === signature &&
    now - Date.parse(cached.builtAt) < HISTORY_MAX_AGE_MS &&
    ids.every((id) => cached.monitors[id]?.days.at(-1)?.date === today);
  if (fresh) return cached;

  const stats = await monitorStats(db, ids, "90d", toRunId(now), offset);
  const history: HistoryCache = {
    builtAt: new Date(now).toISOString(),
    signature,
    monitors: Object.fromEntries(
      stats.map((entry) => [
        entry.monitorId,
        {
          days: daysFromStats(entry, now, offset).slice(-PUBLIC_HISTORY_DAYS),
          uptime: entry.availability,
        },
      ]),
    ),
  };
  await kv.put(HISTORY_KEY, JSON.stringify(history));
  return history;
}

/**
 * The listed monitors' open incidents and those opened since `since`, each with its written
 * updates. Notes are left out by the query itself, before anything else sees them.
 */
async function publicIncidents(
  db: D1Database,
  ids: readonly string[],
  since: string,
): Promise<
  {
    monitorId: string;
    openedAt: string;
    recoveredAt: string | null;
    updates: IncidentUpdateView[];
  }[]
> {
  if (ids.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT id, monitor_id, opened_at, recovered_at FROM incidents
       WHERE monitor_id IN (${ids.map(() => "?").join(", ")})
         AND (status = 'open' OR opened_at >= ?)
       ORDER BY opened_at DESC LIMIT 100`,
    )
    .bind(...ids, since)
    .all<{ id: string; monitor_id: string; opened_at: string; recovered_at: string | null }>();
  if (results.length === 0) return [];
  const { results: rows } = await db
    .prepare(
      `SELECT incident_id, status, message, created_at FROM incident_updates
       WHERE kind = 'update' AND incident_id IN (${results.map(() => "?").join(", ")})
       ORDER BY created_at, id`,
    )
    .bind(...results.map((row) => row.id))
    .all<{
      incident_id: string;
      status: IncidentUpdateView["status"];
      message: string;
      created_at: string;
    }>();
  return results.map((row) => ({
    monitorId: row.monitor_id,
    openedAt: row.opened_at,
    recoveredAt: row.recovered_at,
    updates: rows
      .filter((update) => update.incident_id === row.id)
      .map((update) => ({
        id: "",
        kind: "update",
        status: update.status,
        message: update.message,
        createdAt: update.created_at,
        editedAt: null,
      })),
  }));
}
