import {
  type HeartbeatRunState,
  type HeartbeatSchedule,
  type NewestRun,
  onTime,
  runIdOf,
  slotFor,
} from "../../shared/heartbeats";
import type { HeartbeatCounts } from "../../shared/api";
import type { HeartbeatState } from "../reports/parse";

/*
 * Storage for heartbeats' runs (migration 0016): one row per run that was due, written by the run's
 * reports and by the minute cycle. See src/shared/heartbeats.ts for how a run is judged.
 */

const DAY_MS = 86_400_000;

interface NewestRow {
  due_run_id: string;
  state: HeartbeatRunState;
  ended_at: string | null;
}

function newestOf(row: NewestRow | null): NewestRun | null {
  return row === null
    ? null
    : { dueRunId: row.due_run_id, state: row.state, endedAt: row.ended_at };
}

function newestStatement(db: D1Database, heartbeat: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT due_run_id, state, ended_at FROM heartbeat_runs
       WHERE heartbeat_id = ? ORDER BY due_run_id DESC LIMIT 1`,
    )
    .bind(heartbeat);
}

/** Each heartbeat's newest run, by ID; a heartbeat that has never reported has none. */
export async function readNewestRuns(
  db: D1Database,
  heartbeats: readonly string[],
): Promise<Map<string, NewestRun>> {
  const newest = new Map<string, NewestRun>();
  if (heartbeats.length === 0) return newest;
  // One indexed row each, rather than a scan of every heartbeat's history.
  const results = await db.batch<NewestRow>(heartbeats.map((id) => newestStatement(db, id)));
  heartbeats.forEach((id, index) => {
    const run = newestOf(results[index]?.results[0] ?? null);
    if (run !== null) newest.set(id, run);
  });
  return newest;
}

/** A heartbeat's report: the reporter's ID for the run, what it says, and any error lines. */
export interface HeartbeatReport {
  id: string;
  state: HeartbeatState;
  errors: readonly string[];
}

/** The state a run's `passed` or `failed` leaves it in. */
function settledState(
  schedule: HeartbeatSchedule,
  dueRunId: string,
  state: "passed" | "failed",
  now: number,
): HeartbeatRunState {
  if (state === "failed") return "failed";
  return onTime(schedule, dueRunId, now) ? "passed" : "late";
}

/**
 * The write for a heartbeat's report, or null when it changes nothing: another run reporting into
 * a due time that has already passed, such as a manual run in the afternoon of a nightly job.
 *
 * - A report for a run already stored (by its ID) moves it on: `started` notes when, and `passed`
 *   or `failed` settle it (a run marked missed while it was still going becomes late or failed).
 * - Any other report is the run due most recently, and replaces whatever that due time holds
 *   unless it passed: a missed or failed run's rerun counts.
 */
export async function heartbeatReportWrite(
  db: D1Database,
  heartbeat: { id: string; schedule: HeartbeatSchedule },
  report: HeartbeatReport,
  now: number,
): Promise<D1PreparedStatement | null> {
  const at = new Date(now).toISOString();
  const errors =
    report.state === "failed" && report.errors.length > 0 ? JSON.stringify(report.errors) : null;

  const known = await db
    .prepare(
      `SELECT due_run_id FROM heartbeat_runs
       WHERE heartbeat_id = ? AND report_id = ? AND due_run_id >= ?
       ORDER BY due_run_id DESC LIMIT 1`,
    )
    // A run is never more than a period (at most 7 days) and its grace from being due.
    .bind(heartbeat.id, report.id, runIdOf(now - 8 * DAY_MS))
    .first<{ due_run_id: string }>();
  if (known !== null) {
    if (report.state === "started") {
      return db
        .prepare(
          `UPDATE heartbeat_runs SET started_at = COALESCE(started_at, ?)
           WHERE heartbeat_id = ? AND due_run_id = ?`,
        )
        .bind(at, heartbeat.id, known.due_run_id);
    }
    return db
      .prepare(
        `UPDATE heartbeat_runs SET state = ?, ended_at = ?, errors = ?, judged_run_id = NULL
         WHERE heartbeat_id = ? AND due_run_id = ?`,
      )
      .bind(
        settledState(heartbeat.schedule, known.due_run_id, report.state, now),
        at,
        errors,
        heartbeat.id,
        known.due_run_id,
      );
  }

  const newest = newestOf(await newestStatement(db, heartbeat.id).first<NewestRow>());
  const due = slotFor(heartbeat.schedule, newest, now);
  const held = await db
    .prepare(`SELECT state FROM heartbeat_runs WHERE heartbeat_id = ? AND due_run_id = ?`)
    .bind(heartbeat.id, due)
    .first<{ state: HeartbeatRunState }>();
  if (held?.state === "passed" || held?.state === "late") return null;

  const started = report.state === "started";
  return db
    .prepare(
      `INSERT INTO heartbeat_runs
         (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, errors, judged_run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT (heartbeat_id, due_run_id) DO UPDATE SET
         state = excluded.state, started_at = excluded.started_at, ended_at = excluded.ended_at,
         report_id = excluded.report_id, errors = excluded.errors, judged_run_id = NULL`,
    )
    .bind(
      heartbeat.id,
      due,
      report.state === "started"
        ? "running"
        : settledState(heartbeat.schedule, due, report.state, now),
      started ? at : null,
      started ? null : at,
      report.id,
      errors,
    );
}

/** Marks a run still going past its grace as missed; it can still report late. */
export function markOverdue(
  db: D1Database,
  heartbeat: string,
  dueRunId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE heartbeat_runs SET state = 'missed', judged_run_id = NULL
       WHERE heartbeat_id = ? AND due_run_id = ? AND state = 'running'`,
    )
    .bind(heartbeat, dueRunId);
}

/** Records a run that was due and never reported; a report already there is kept. */
export function insertMissed(
  db: D1Database,
  heartbeat: string,
  dueRunId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state) VALUES (?, ?, 'missed')
       ON CONFLICT (heartbeat_id, due_run_id) DO NOTHING`,
    )
    .bind(heartbeat, dueRunId);
}

/** Deletes runs due before `beforeRunId`, at most `limit`. */
export function deleteExpiredHeartbeatRuns(
  db: D1Database,
  beforeRunId: string,
  limit: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM heartbeat_runs WHERE (heartbeat_id, due_run_id) IN (
         SELECT heartbeat_id, due_run_id FROM heartbeat_runs WHERE due_run_id < ?
         ORDER BY due_run_id LIMIT ?)`,
    )
    .bind(beforeRunId, limit);
}

/** A settled run whose outcome hasn't been applied to its heartbeat's incident state yet. */
export interface UnjudgedRun {
  heartbeatId: string;
  dueRunId: string;
  state: Exclude<HeartbeatRunState, "running">;
  endedAt: string | null;
}

/** The heartbeats' settled runs not yet applied, oldest first for each heartbeat. */
export async function readUnjudgedRuns(
  db: D1Database,
  heartbeats: readonly string[],
): Promise<UnjudgedRun[]> {
  if (heartbeats.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT heartbeat_id, due_run_id, state, ended_at FROM heartbeat_runs
       WHERE judged_run_id IS NULL AND state <> 'running'
         AND heartbeat_id IN (SELECT value FROM json_each(?))
       ORDER BY heartbeat_id, due_run_id`,
    )
    .bind(JSON.stringify(heartbeats))
    .all<{
      heartbeat_id: string;
      due_run_id: string;
      state: UnjudgedRun["state"];
      ended_at: string | null;
    }>();
  return results.map((row) => ({
    heartbeatId: row.heartbeat_id,
    dueRunId: row.due_run_id,
    state: row.state,
    endedAt: row.ended_at,
  }));
}

/**
 * Marks a run's outcome applied by a cycle, unless a report changed it since it was read: then it
 * stays unapplied, for the next cycle.
 */
export function markJudged(db: D1Database, run: UnjudgedRun, runId: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE heartbeat_runs SET judged_run_id = ?
       WHERE heartbeat_id = ? AND due_run_id = ? AND state = ? AND judged_run_id IS NULL`,
    )
    .bind(runId, run.heartbeatId, run.dueRunId, run.state);
}

/** One stored run, as panels and the map read it. */
export interface StoredHeartbeatRun {
  dueRunId: string;
  state: HeartbeatRunState;
  startedAt: string | null;
  endedAt: string | null;
  /** Error lines from a failed report, as stored. */
  errors: string[];
}

interface StoredRow {
  due_run_id: string;
  state: HeartbeatRunState;
  started_at: string | null;
  ended_at: string | null;
  errors: string | null;
}

/** A run's stored error lines, or none when unreadable. */
export function errorLines(value: string | null): string[] {
  if (value === null) return [];
  try {
    const lines = JSON.parse(value) as unknown;
    return Array.isArray(lines) ? lines.filter((line) => typeof line === "string") : [];
  } catch {
    return [];
  }
}

/** Each heartbeat's newest runs, newest first, at most `limit` each: one indexed read apiece. */
export async function readLatestRuns(
  db: D1Database,
  heartbeats: readonly string[],
  limit: number,
): Promise<Map<string, StoredHeartbeatRun[]>> {
  const latest = new Map<string, StoredHeartbeatRun[]>();
  if (heartbeats.length === 0) return latest;
  const results = await db.batch<StoredRow>(
    heartbeats.map((id) =>
      db
        .prepare(
          `SELECT due_run_id, state, started_at, ended_at, errors FROM heartbeat_runs
           WHERE heartbeat_id = ? ORDER BY due_run_id DESC LIMIT ?`,
        )
        .bind(id, limit),
    ),
  );
  heartbeats.forEach((id, index) => {
    latest.set(
      id,
      (results[index]?.results ?? []).map((row) => ({
        dueRunId: row.due_run_id,
        state: row.state,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        errors: errorLines(row.errors),
      })),
    );
  });
  return latest;
}

/** A heartbeat's runs due up to `upTo` (a run ID), newest first, at most `limit`. */
export async function readRunsUpTo(
  db: D1Database,
  heartbeat: string,
  upTo: string,
  limit: number,
): Promise<StoredHeartbeatRun[]> {
  const { results } = await db
    .prepare(
      `SELECT due_run_id, state, started_at, ended_at, errors FROM heartbeat_runs
       WHERE heartbeat_id = ? AND due_run_id <= ? ORDER BY due_run_id DESC LIMIT ?`,
    )
    .bind(heartbeat, upTo, limit)
    .all<StoredRow>();
  return results.map((row) => ({
    dueRunId: row.due_run_id,
    state: row.state,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    errors: errorLines(row.errors),
  }));
}

/** How many of each heartbeat's runs due since `since` (a run ID) settled, reported, passed and failed. */
export async function readRunCounts(
  db: D1Database,
  heartbeats: readonly string[],
  since: string,
): Promise<Map<string, HeartbeatCounts>> {
  const counts = new Map<string, HeartbeatCounts>();
  if (heartbeats.length === 0) return counts;
  const results = await db.batch<{
    settled: number | null;
    reported: number | null;
    on_time: number | null;
    failed: number | null;
  }>(
    heartbeats.map((id) =>
      db
        .prepare(
          `SELECT SUM(state <> 'running') AS settled,
                  SUM(state IN ('passed', 'late', 'failed')) AS reported,
                  SUM(state = 'passed') AS on_time,
                  SUM(state = 'failed') AS failed
           FROM heartbeat_runs WHERE heartbeat_id = ? AND due_run_id >= ?`,
        )
        .bind(id, since),
    ),
  );
  heartbeats.forEach((id, index) => {
    const row = results[index]?.results[0];
    counts.set(id, {
      settled: row?.settled ?? 0,
      reported: row?.reported ?? 0,
      onTime: row?.on_time ?? 0,
      failed: row?.failed ?? 0,
    });
  });
  return counts;
}

/** A missed or failed run, with the heartbeat it belongs to. */
export interface BadHeartbeatRun extends StoredHeartbeatRun {
  heartbeatId: string;
}

/**
 * Each heartbeat's runs due since `since` (a run ID) that were missed or failed, newest first, at
 * most `limit` each: one indexed read apiece.
 */
export async function readBadRunsSince(
  db: D1Database,
  heartbeats: readonly string[],
  since: string,
  limit: number,
): Promise<BadHeartbeatRun[]> {
  if (heartbeats.length === 0) return [];
  const results = await db.batch<StoredRow>(
    heartbeats.map((id) =>
      db
        .prepare(
          `SELECT due_run_id, state, started_at, ended_at, errors FROM heartbeat_runs
           WHERE heartbeat_id = ? AND due_run_id >= ? AND state IN ('missed', 'failed')
           ORDER BY due_run_id DESC LIMIT ?`,
        )
        .bind(id, since, limit),
    ),
  );
  return heartbeats.flatMap((id, index) =>
    (results[index]?.results ?? []).map((row) => ({
      heartbeatId: id,
      dueRunId: row.due_run_id,
      state: row.state,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      errors: errorLines(row.errors),
    })),
  );
}
