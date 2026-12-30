import type { D1Totals } from "./counting";

/** The day's counters row, which every usage statement writes once. */
const COUNTER_WRITE = 1;
/** The cycle's own record, written with a counted cycle. */
const CYCLE_WRITE = 1;

export interface CycleUsage {
  runId: string;
  completedAt: string;
  durationMs: number;
  /** Monitors checked by this attempt. Zero when an earlier attempt already stored the cycle. */
  checked: number;
  failed: number;
  /** Outbound requests this attempt made: checks, redirects and emails. */
  subrequests: number;
  /** Workflow step attempts this one stands for, including earlier failed attempts. */
  stepAttempts: number;
  d1: D1Totals;
  /** The watchdog ping's HTTP status, 0 when nothing answered, or null when it didn't ping. */
  watchdog: number | null;
}

/** The UTC day a timestamp falls on, for example 2026-11-22. */
export function utcDay(at: number | string): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * Adds one cycle attempt to the day's counters and records the cycle for the duration chart. A
 * retry that finds the cycle already stored counts its step attempt and its reads, but not another
 * cycle, and leaves the stored record alone.
 */
export function recordCycleUsage(db: D1Database, usage: CycleUsage): D1PreparedStatement[] {
  const counted = usage.checked > 0;
  const statements = [
    db
      .prepare(
        `INSERT INTO usage_days
           (day, first_run_id, cycles, step_attempts, checks, rows_read, rows_written, peak_subrequests)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET
           first_run_id = coalesce(first_run_id, excluded.first_run_id),
           cycles = cycles + excluded.cycles,
           step_attempts = step_attempts + excluded.step_attempts,
           checks = checks + excluded.checks,
           rows_read = rows_read + excluded.rows_read,
           rows_written = rows_written + excluded.rows_written,
           peak_subrequests = max(peak_subrequests, excluded.peak_subrequests)`,
      )
      .bind(
        utcDay(usage.completedAt),
        counted ? usage.runId : null,
        counted ? 1 : 0,
        usage.stepAttempts,
        usage.checked,
        usage.d1.rowsRead,
        usage.d1.rowsWritten + COUNTER_WRITE + (counted ? CYCLE_WRITE : 0),
        usage.subrequests,
      ),
  ];
  if (counted) {
    statements.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO cycles
             (run_id, completed_at, duration_ms, checked, failed, subrequests, watchdog_status)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          usage.runId,
          usage.completedAt,
          usage.durationMs,
          usage.checked,
          usage.failed,
          usage.subrequests,
          usage.watchdog,
        ),
    );
  }
  return statements;
}

/** Adds one API request's database reads and writes to the day's counters. */
export function recordApiUsage(db: D1Database, at: number, d1: D1Totals): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage_days (day, api_requests, rows_read, rows_written) VALUES (?, 1, ?, ?)
       ON CONFLICT (day) DO UPDATE SET
         api_requests = api_requests + 1,
         rows_read = rows_read + excluded.rows_read,
         rows_written = rows_written + excluded.rows_written`,
    )
    .bind(utcDay(at), d1.rowsRead, d1.rowsWritten + COUNTER_WRITE);
}

/** Adds one signed report, accepted or refused, and its database rows to the day's counters. */
export function recordReportUsage(db: D1Database, at: number, d1: D1Totals): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage_days (day, reports, rows_read, rows_written) VALUES (?, 1, ?, ?)
       ON CONFLICT (day) DO UPDATE SET
         reports = reports + 1,
         rows_read = rows_read + excluded.rows_read,
         rows_written = rows_written + excluded.rows_written`,
    )
    .bind(utcDay(at), d1.rowsRead, d1.rowsWritten + COUNTER_WRITE);
}

/**
 * Adds one provider read to the day's counters: its Workflow step attempts and its database rows.
 * Provider reads are counted apart from monitoring cycles, which the cycle chart and pace use.
 */
export function recordProviderUsage(
  db: D1Database,
  at: number,
  stepAttempts: number,
  d1: D1Totals,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage_days (day, provider_reads, step_attempts, rows_read, rows_written)
       VALUES (?, 1, ?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET
         provider_reads = provider_reads + 1,
         step_attempts = step_attempts + excluded.step_attempts,
         rows_read = rows_read + excluded.rows_read,
         rows_written = rows_written + excluded.rows_written`,
    )
    .bind(utcDay(at), stepAttempts, d1.rowsRead, d1.rowsWritten + COUNTER_WRITE);
}

/**
 * Counts one connector run (a GitHub reconcile or a Cloudflare read, each every 15 minutes, and
 * each its own Workflow instance) towards its day.
 */
export function recordConnectorUsage(
  db: D1Database,
  at: number,
  stepAttempts: number,
  d1: D1Totals,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage_days (day, connector_reads, step_attempts, rows_read, rows_written)
       VALUES (?, 1, ?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET
         connector_reads = connector_reads + 1,
         step_attempts = step_attempts + excluded.step_attempts,
         rows_read = rows_read + excluded.rows_read,
         rows_written = rows_written + excluded.rows_written`,
    )
    .bind(utcDay(at), stepAttempts, d1.rowsRead, d1.rowsWritten + COUNTER_WRITE);
}

/**
 * Adds a further step of a Workflow instance that's already counted, such as a provider read's
 * listings or domains step: its attempts and database rows, without counting another instance.
 */
export function recordStepUsage(
  db: D1Database,
  at: number,
  stepAttempts: number,
  d1: D1Totals,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage_days (day, step_attempts, rows_read, rows_written)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET
         step_attempts = step_attempts + excluded.step_attempts,
         rows_read = rows_read + excluded.rows_read,
         rows_written = rows_written + excluded.rows_written`,
    )
    .bind(utcDay(at), stepAttempts, d1.rowsRead, d1.rowsWritten + COUNTER_WRITE);
}

export interface UsageDay {
  day: string;
  firstRunId: string | null;
  cycles: number;
  stepAttempts: number;
  checks: number;
  rowsRead: number;
  rowsWritten: number;
  apiRequests: number;
  /** Provider status reads, every 5 minutes. */
  providerReads: number;
  /** Connector runs: GitHub reconciles and Cloudflare reads, every 15 minutes once each is set up. */
  connectorReads: number;
  /** Signed reports, accepted or refused once their signature passed. */
  reports: number;
  peakSubrequests: number;
  /** True when this is the first day infrared counted, so counting began partway through it. */
  firstDay: boolean;
}

interface UsageDayRow {
  day: string;
  first_run_id: string | null;
  cycles: number;
  step_attempts: number;
  checks: number;
  rows_read: number;
  rows_written: number;
  api_requests: number;
  provider_reads: number;
  connector_reads: number;
  reports: number;
  peak_subrequests: number;
  first_day: string | null;
}

/** The counters for one UTC day, or null when nothing has been counted on it. */
export async function readUsageDay(db: D1Database, day: string): Promise<UsageDay | null> {
  const row = await db
    .prepare(
      `SELECT *, (SELECT min(day) FROM usage_days) AS first_day FROM usage_days WHERE day = ?`,
    )
    .bind(day)
    .first<UsageDayRow>();
  if (row === null) return null;
  return {
    day: row.day,
    firstRunId: row.first_run_id,
    cycles: row.cycles,
    stepAttempts: row.step_attempts,
    checks: row.checks,
    rowsRead: row.rows_read,
    rowsWritten: row.rows_written,
    apiRequests: row.api_requests,
    providerReads: row.provider_reads,
    connectorReads: row.connector_reads,
    reports: row.reports,
    peakSubrequests: row.peak_subrequests,
    firstDay: row.first_day === row.day,
  };
}

export interface CycleRecord {
  runId: string;
  completedAt: string;
  durationMs: number;
  checked: number;
  failed: number;
  subrequests: number;
  /** The watchdog ping's HTTP status, 0 when nothing answered, or null when it didn't ping. */
  watchdog: number | null;
}

interface CycleRow {
  run_id: string;
  completed_at: string;
  duration_ms: number;
  checked: number;
  failed: number;
  subrequests: number;
  watchdog_status: number | null;
}

/** Cycles from `sinceRunId` onwards, oldest first. */
export async function readCycles(db: D1Database, sinceRunId: string): Promise<CycleRecord[]> {
  const { results } = await db
    .prepare("SELECT * FROM cycles WHERE run_id >= ? ORDER BY run_id")
    .bind(sinceRunId)
    .all<CycleRow>();
  return results.map((row) => ({
    runId: row.run_id,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    checked: row.checked,
    failed: row.failed,
    subrequests: row.subrequests,
    watchdog: row.watchdog_status,
  }));
}
