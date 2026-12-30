/**
 * Typed access to the system_state table. Each key has one known value shape; values are stored as
 * JSON and validated when read.
 */

export interface LastCycle {
  runId: string;
  completedAt: string;
  checked: number;
  failed: number;
  /** Every checked monitor failed the same way, which may point to a problem on infrared's side. */
  observerSuspect: boolean;
}

export interface LastCleanup {
  /** UTC date (YYYY-MM-DD) on which cleanup last completed. */
  date: string;
  completedAt: string;
  checkResultsDeleted: number;
  /** Zero for records written before rollups existed. */
  rollupsDeleted: number;
  notificationsDeleted: number;
}

const LAST_CYCLE = "last_cycle";
const LAST_CLEANUP = "last_cleanup";

/**
 * Records the latest completed cycle. A retried or late older cycle never overwrites a newer one,
 * because run IDs sort chronologically.
 */
export function recordLastCycle(db: D1Database, cycle: LastCycle): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE json_extract(excluded.value, '$.runId') >= json_extract(system_state.value, '$.runId')`,
    )
    .bind(LAST_CYCLE, JSON.stringify(cycle), cycle.completedAt);
}

export function recordLastCleanup(db: D1Database, cleanup: LastCleanup): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(LAST_CLEANUP, JSON.stringify(cleanup), cleanup.completedAt);
}

async function readValue(db: D1Database, key: string): Promise<unknown> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row === null ? null : (JSON.parse(row.value) as unknown);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function readLastCycle(db: D1Database): Promise<LastCycle | null> {
  const value = await readValue(db, LAST_CYCLE);
  if (
    !isRecord(value) ||
    typeof value.runId !== "string" ||
    typeof value.completedAt !== "string" ||
    typeof value.checked !== "number" ||
    typeof value.failed !== "number"
  ) {
    return null;
  }
  return {
    runId: value.runId,
    completedAt: value.completedAt,
    checked: value.checked,
    failed: value.failed,
    observerSuspect: value.observerSuspect === true,
  };
}

export async function readLastCleanup(db: D1Database): Promise<LastCleanup | null> {
  const value = await readValue(db, LAST_CLEANUP);
  if (
    !isRecord(value) ||
    typeof value.date !== "string" ||
    typeof value.completedAt !== "string" ||
    typeof value.checkResultsDeleted !== "number" ||
    typeof value.notificationsDeleted !== "number"
  ) {
    return null;
  }
  return {
    date: value.date,
    completedAt: value.completedAt,
    checkResultsDeleted: value.checkResultsDeleted,
    rollupsDeleted: typeof value.rollupsDeleted === "number" ? value.rollupsDeleted : 0,
    notificationsDeleted: value.notificationsDeleted,
  };
}

const LATEST_RELEASE = "latest_release";

/** The newest release on npm when infrared last looked (src/worker/maintenance/updates.ts). */
export interface LatestRelease {
  /** Null when the registry had no release to offer. */
  version: string | null;
  checkedAt: string;
}

export function recordLatestRelease(db: D1Database, release: LatestRelease): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(LATEST_RELEASE, JSON.stringify(release), release.checkedAt);
}

export async function readLatestRelease(db: D1Database): Promise<LatestRelease | null> {
  const value = await readValue(db, LATEST_RELEASE);
  if (
    !isRecord(value) ||
    typeof value.checkedAt !== "string" ||
    (value.version !== null && typeof value.version !== "string")
  ) {
    return null;
  }
  return { version: value.version, checkedAt: value.checkedAt };
}

/**
 * Claims a monitor's on-demand check slot: succeeds unless another was claimed within
 * `intervalSeconds`. The upsert's condition makes the claim atomic, so two requests at once can't
 * both win. Returns how long to wait when the slot is taken.
 */
export async function claimManualCheck(
  db: D1Database,
  monitorId: string,
  now: number,
  intervalSeconds: number,
): Promise<{ claimed: true } | { claimed: false; retryAfterSeconds: number }> {
  const key = `manual_check:${monitorId}`;
  const at = new Date(now).toISOString();
  const cutoff = new Date(now - intervalSeconds * 1000).toISOString();
  const result = await db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, '{}', ?)
       ON CONFLICT (key) DO UPDATE SET updated_at = excluded.updated_at
       WHERE system_state.updated_at <= ?`,
    )
    .bind(key, at, cutoff)
    .run();
  if (result.meta.changes > 0) return { claimed: true };

  const last = await db
    .prepare("SELECT updated_at FROM system_state WHERE key = ?")
    .bind(key)
    .first<string>("updated_at");
  const waitMs = last === null ? 0 : Date.parse(last) + intervalSeconds * 1000 - now;
  return { claimed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
}

export interface DrillState {
  /** Whether a drill is running, so its monitor is checked and shown. */
  active: boolean;
  /** Whether the drill's target answers as failing. */
  failing: boolean;
  /** When the running (or last) drill started, and when the last one ended. */
  startedAt: string | null;
  finishedAt: string | null;
  /** When the state last changed, or null if it never has. */
  changedAt: string | null;
}

export type DrillRecord = Omit<DrillState, "changedAt">;

const DRILL = "drill";

export const IDLE_DRILL: DrillState = {
  active: false,
  failing: false,
  startedAt: null,
  finishedAt: null,
  changedAt: null,
};

export function recordDrill(db: D1Database, drill: DrillRecord, at: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(DRILL, JSON.stringify(drill), at);
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

export async function readDrill(db: D1Database): Promise<DrillState> {
  const row = await db
    .prepare("SELECT value, updated_at FROM system_state WHERE key = ?")
    .bind(DRILL)
    .first<{ value: string; updated_at: string }>();
  if (row === null) return IDLE_DRILL;
  const value: unknown = JSON.parse(row.value);
  if (!isRecord(value)) return IDLE_DRILL;
  return {
    active: value.active === true,
    failing: value.active === true && value.failing === true,
    startedAt: stringOrNull(value.startedAt),
    finishedAt: stringOrNull(value.finishedAt),
    changedAt: row.updated_at,
  };
}
