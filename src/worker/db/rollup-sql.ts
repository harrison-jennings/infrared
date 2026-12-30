import { BAND_COLUMNS, LATENCY_BANDS } from "../../shared/latency.ts";

/**
 * The SQL that rolls check results up into 15-minute rows, and the window arithmetic it uses. Kept
 * free of Worker types so the migration test and the seed script can use it too.
 */

export const ROLLUP_MINUTES = 15;
const WINDOW_MS = ROLLUP_MINUTES * 60_000;
/** A run ID's length, such as 2026-11-21T08:15Z. Failure details are packed after it. */
const RUN_ID_LENGTH = 17;

/** The 15-minute window a run ID falls in, as SQL over check_results.run_id. */
const BUCKET_SQL = `substr(run_id, 1, 14) || printf('%02d', (CAST(substr(run_id, 15, 2) AS INTEGER) / ${String(ROLLUP_MINUTES)}) * ${String(ROLLUP_MINUTES)}) || 'Z'`;

const BAND_SQL = BAND_COLUMNS.map((column, index) => {
  const upper = LATENCY_BANDS[index];
  const lower = index === 0 ? null : LATENCY_BANDS[index - 1];
  const range = [
    lower === null || lower === undefined ? null : `latency_ms > ${String(lower)}`,
    upper === undefined ? null : `latency_ms <= ${String(upper)}`,
  ]
    .filter((part) => part !== null)
    .join(" AND ");
  return `SUM(outcome = 'success' AND ${range}) AS ${column}`;
});

export const ROLLUP_COLUMNS = [
  "monitor_id",
  "bucket",
  "checks",
  "failures",
  "latency_count",
  "latency_sum",
  "latency_max",
  ...BAND_COLUMNS,
  "last_failure_reason",
  "last_status_code",
];

/**
 * Rolls check results up into 15-minute rows, replacing any existing row for the same window. The
 * migration that creates the table runs this over all history.
 */
export function rollupSql(where: string | null): string {
  return [
    `INSERT INTO check_rollups (${ROLLUP_COLUMNS.join(", ")})`,
    `SELECT monitor_id, ${BUCKET_SQL} AS bucket, COUNT(*), SUM(outcome = 'failure'),`,
    `  SUM(outcome = 'success' AND latency_ms IS NOT NULL),`,
    `  COALESCE(SUM(CASE WHEN outcome = 'success' THEN latency_ms END), 0),`,
    `  MAX(CASE WHEN outcome = 'success' THEN latency_ms END),`,
    `  ${BAND_SQL.join(",\n  ")},`,
    `  substr(MAX(CASE WHEN outcome = 'failure' THEN run_id || failure_reason END), ${String(RUN_ID_LENGTH + 1)}),`,
    `  CAST(NULLIF(substr(MAX(CASE WHEN outcome = 'failure' THEN run_id || COALESCE(status_code, '') END), ${String(RUN_ID_LENGTH + 1)}), '') AS INTEGER)`,
    // SQLite needs a WHERE clause before an upsert's ON CONFLICT, even if it's only "true".
    `FROM check_results WHERE ${where ?? "true"}`,
    `GROUP BY monitor_id, bucket`,
    `ON CONFLICT (monitor_id, bucket) DO UPDATE SET ${ROLLUP_COLUMNS.slice(2)
      .map((column) => `${column} = excluded.${column}`)
      .join(", ")}`,
  ].join("\n");
}

/** The start of the 15-minute window containing `runId`, in run ID form. */
export function bucketOf(runId: string): string {
  const minute = Number(runId.slice(14, 16));
  return `${runId.slice(0, 14)}${String(Math.floor(minute / ROLLUP_MINUTES) * ROLLUP_MINUTES).padStart(2, "0")}Z`;
}

/** The run ID after the window starting at `bucket`. */
export function bucketEnd(bucket: string): string {
  return `${new Date(Date.parse(bucket) + WINDOW_MS).toISOString().slice(0, 16)}Z`;
}
