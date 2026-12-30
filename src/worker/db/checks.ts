import type { CheckRecord, FailureReason } from "../../shared/api";
import type { CheckResult } from "../monitor/check";

export interface CheckRow {
  run_id: string;
  checked_at: string;
  outcome: "success" | "failure";
  failure_reason: FailureReason | null;
  status_code: number | null;
  latency_ms: number | null;
  assertion_passed: 0 | 1 | null;
  final_host: string | null;
}

export const CHECK_COLUMNS =
  "run_id, checked_at, outcome, failure_reason, status_code, latency_ms, assertion_passed, final_host";

export function toCheckRecord(row: CheckRow): CheckRecord {
  return {
    runId: row.run_id,
    checkedAt: row.checked_at,
    outcome: row.outcome,
    failureReason: row.failure_reason,
    statusCode: row.status_code,
    latencyMs: row.latency_ms,
    assertionPassed: row.assertion_passed === null ? null : row.assertion_passed === 1,
    finalHost: row.final_host,
  };
}

/**
 * Stores one check result. The (monitor_id, run_id) key makes the write idempotent: a retried
 * cycle keeps the first stored result for each monitor.
 */
export function insertCheckResult(
  db: D1Database,
  runId: string,
  result: CheckResult,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO check_results (monitor_id, ${CHECK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      result.monitorId,
      runId,
      result.checkedAt,
      result.outcome,
      result.failureReason,
      result.statusCode,
      result.latencyMs,
      result.assertionPassed === null ? null : Number(result.assertionPassed),
      result.finalHost,
    );
}

/** The most recent check for each monitor. Reads one row per monitor. */
export async function latestChecks(
  db: D1Database,
  monitorIds: readonly string[],
): Promise<Map<string, CheckRecord>> {
  if (monitorIds.length === 0) return new Map();
  const statement = db.prepare(
    `SELECT ${CHECK_COLUMNS} FROM check_results WHERE monitor_id = ? ORDER BY run_id DESC LIMIT 1`,
  );
  const results = await db.batch<CheckRow>(monitorIds.map((id) => statement.bind(id)));

  const latest = new Map<string, CheckRecord>();
  results.forEach((result, index) => {
    const row = result.results[0];
    const id = monitorIds[index];
    if (row !== undefined && id !== undefined) latest.set(id, toCheckRecord(row));
  });
  return latest;
}

/**
 * The `limit` most recent checks for each monitor, oldest first. Each monitor's query walks its
 * primary key backwards, so it reads at most `limit` rows.
 */
export async function recentChecks(
  db: D1Database,
  monitorIds: readonly string[],
  limit: number,
): Promise<Map<string, CheckRecord[]>> {
  if (monitorIds.length === 0) return new Map();
  const statement = db.prepare(
    `SELECT ${CHECK_COLUMNS} FROM check_results WHERE monitor_id = ? ORDER BY run_id DESC LIMIT ?`,
  );
  const results = await db.batch<CheckRow>(monitorIds.map((id) => statement.bind(id, limit)));

  const recent = new Map<string, CheckRecord[]>();
  results.forEach((result, index) => {
    const id = monitorIds[index];
    if (id !== undefined) recent.set(id, result.results.map(toCheckRecord).reverse());
  });
  return recent;
}

/** Checks for one monitor from `sinceRunId` (inclusive), oldest first. */
export async function checksSince(
  db: D1Database,
  monitorId: string,
  sinceRunId: string,
): Promise<CheckRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT ${CHECK_COLUMNS} FROM check_results WHERE monitor_id = ? AND run_id >= ? ORDER BY run_id`,
    )
    .bind(monitorId, sinceRunId)
    .all<CheckRow>();
  return results.map(toCheckRecord);
}

/** Each monitor's checks from `sinceRunId` (inclusive), oldest first. One query per monitor. */
export async function checksSinceForMonitors(
  db: D1Database,
  monitorIds: readonly string[],
  sinceRunId: string,
): Promise<Map<string, CheckRecord[]>> {
  if (monitorIds.length === 0) return new Map();
  const statement = db.prepare(
    `SELECT ${CHECK_COLUMNS} FROM check_results WHERE monitor_id = ? AND run_id >= ? ORDER BY run_id`,
  );
  const results = await db.batch<CheckRow>(monitorIds.map((id) => statement.bind(id, sinceRunId)));
  const checks = new Map<string, CheckRecord[]>();
  results.forEach((result, index) => {
    const id = monitorIds[index];
    if (id !== undefined) checks.set(id, result.results.map(toCheckRecord));
  });
  return checks;
}

/**
 * A monitor's most recent failures from `sinceRunId`, newest first. Reads only failures, through
 * the partial index on failed checks.
 */
export async function recentFailures(
  db: D1Database,
  monitorId: string,
  sinceRunId: string,
  limit: number,
): Promise<CheckRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT ${CHECK_COLUMNS} FROM check_results
       WHERE monitor_id = ? AND outcome = 'failure' AND run_id >= ? ORDER BY run_id DESC LIMIT ?`,
    )
    .bind(monitorId, sinceRunId, limit)
    .all<CheckRow>();
  return results.map(toCheckRecord);
}
