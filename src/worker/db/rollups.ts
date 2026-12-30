import type { FailureReason } from "../../shared/api";
import { BAND_COLUMNS, type LatencySummary } from "../../shared/latency";
import { bucketEnd, bucketOf, ROLLUP_COLUMNS, rollupSql } from "./rollup-sql";

export { bucketEnd, bucketOf, rollupSql } from "./rollup-sql";

/**
 * Fifteen-minute summaries of check results (see migrations/0005_check_rollups.sql). Each cycle
 * recomputes the current window's row for every monitor it checked, from check_results, so a retried
 * cycle rewrites the same row rather than counting twice.
 */

/** Recomputes the window containing `runId` for these monitors. Reads at most 15 rows each. */
export function refreshRollups(
  db: D1Database,
  monitorIds: readonly string[],
  runId: string,
): D1PreparedStatement | null {
  if (monitorIds.length === 0) return null;
  const start = bucketOf(runId);
  return db
    .prepare(
      rollupSql(
        `monitor_id IN (${monitorIds.map(() => "?").join(", ")}) AND run_id >= ? AND run_id < ?`,
      ),
    )
    .bind(...monitorIds, start, bucketEnd(start));
}

export interface RollupRow {
  bucket: string;
  checks: number;
  failures: number;
  latency: LatencySummary;
  lastFailure: { reason: FailureReason; statusCode: number | null } | null;
}

type RawRollup = Record<string, string | number | null>;

function toRollup(row: RawRollup): RollupRow {
  const reason = row.last_failure_reason;
  return {
    bucket: String(row.bucket),
    checks: Number(row.checks),
    failures: Number(row.failures),
    latency: {
      bands: BAND_COLUMNS.map((column) => Number(row[column] ?? 0)),
      max: row.latency_max === null ? null : Number(row.latency_max),
    },
    lastFailure:
      typeof reason === "string" && reason !== ""
        ? {
            reason: reason as FailureReason,
            statusCode: row.last_status_code === null ? null : Number(row.last_status_code),
          }
        : null,
  };
}

/** Each monitor's rollups from `fromBucket` (inclusive), oldest first. One query per monitor. */
export async function readRollups(
  db: D1Database,
  monitorIds: readonly string[],
  fromBucket: string,
): Promise<Map<string, RollupRow[]>> {
  if (monitorIds.length === 0) return new Map();
  const statement = db.prepare(
    `SELECT ${ROLLUP_COLUMNS.join(", ")} FROM check_rollups WHERE monitor_id = ? AND bucket >= ? ORDER BY bucket`,
  );
  const results = await db.batch<RawRollup>(monitorIds.map((id) => statement.bind(id, fromBucket)));
  const rollups = new Map<string, RollupRow[]>();
  results.forEach((result, index) => {
    const id = monitorIds[index];
    if (id !== undefined) rollups.set(id, result.results.map(toRollup));
  });
  return rollups;
}
