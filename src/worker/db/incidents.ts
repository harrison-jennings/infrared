import type {
  CheckRecord,
  FailureReason,
  IncidentEventRecord,
  IncidentRecord,
} from "../../shared/api";
import { CHECK_COLUMNS, type CheckRow, toCheckRecord } from "./checks";

interface IncidentRow {
  id: string;
  monitor_id: string;
  status: "open" | "recovered";
  opened_at: string;
  opening_run_id: string;
  first_failure_run_id: string;
  opening_reason: FailureReason;
  recovered_at: string | null;
  recovery_run_id: string | null;
}

interface IncidentEventRow {
  occurred_at: string;
  event_type: "opened" | "recovered";
  summary: string;
  run_id: string;
}

function toIncidentRecord(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    monitorId: row.monitor_id,
    status: row.status,
    openedAt: row.opened_at,
    openingRunId: row.opening_run_id,
    firstFailureRunId: row.first_failure_run_id,
    openingReason: row.opening_reason,
    recoveredAt: row.recovered_at,
    recoveryRunId: row.recovery_run_id,
  };
}

export interface OpenIncident {
  id: string;
  monitorId: string;
  openedAt: string;
  openingRunId: string;
  firstFailureRunId: string;
  reason: FailureReason;
  consecutiveFailures: number;
  /** The opening event's summary, when it isn't failed checks (a heartbeat's, say). */
  summary?: string;
}

/**
 * Creates an incident and its opening event. A plain INSERT is deliberate: if another cycle has
 * already opened an incident for this monitor, the unique index rejects this one and the whole
 * batch fails, so the cycle retries against the current state instead of duplicating anything.
 */
export function openIncident(db: D1Database, incident: OpenIncident): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason)
         VALUES (?, ?, 'open', ?, ?, ?, ?)`,
      )
      .bind(
        incident.id,
        incident.monitorId,
        incident.openedAt,
        incident.openingRunId,
        incident.firstFailureRunId,
        incident.reason,
      ),
    db
      .prepare(
        `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id)
         VALUES (?, ?, 'opened', ?, ?)`,
      )
      .bind(
        incident.id,
        incident.openedAt,
        incident.summary ??
          `Opened after ${String(incident.consecutiveFailures)} consecutive failed checks (${incident.reason}).`,
        incident.openingRunId,
      ),
  ];
}

export interface RecoverIncident {
  id: string;
  recoveredAt: string;
  recoveryRunId: string;
  consecutiveSuccesses: number;
  /** The recovery event's summary, when it isn't successful checks. */
  summary?: string;
}

export function recoverIncident(db: D1Database, incident: RecoverIncident): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE incidents SET status = 'recovered', recovered_at = ?, recovery_run_id = ?
         WHERE id = ? AND status = 'open'`,
      )
      .bind(incident.recoveredAt, incident.recoveryRunId, incident.id),
    db
      .prepare(
        `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id)
         VALUES (?, ?, 'recovered', ?, ?)`,
      )
      .bind(
        incident.id,
        incident.recoveredAt,
        incident.summary ??
          `Recovered after ${String(incident.consecutiveSuccesses)} consecutive successful checks.`,
        incident.recoveryRunId,
      ),
  ];
}

/** How far back the incidents list goes, and the most recovered incidents it returns. */
export const RECOVERED_LOOKBACK_DAYS = 90;
export const RECOVERED_LIMIT = 500;

/** Open incidents and recovered incidents opened since `since`, newest first. */
export async function listIncidents(
  db: D1Database,
  since: string,
): Promise<{ open: IncidentRecord[]; recovered: IncidentRecord[] }> {
  const [open, recovered] = await db.batch<IncidentRow>([
    db.prepare("SELECT * FROM incidents WHERE status = 'open' ORDER BY opened_at DESC"),
    db
      .prepare(
        "SELECT * FROM incidents WHERE status = 'recovered' AND opened_at >= ? ORDER BY opened_at DESC LIMIT ?",
      )
      .bind(since, RECOVERED_LIMIT),
  ]);
  return {
    open: (open?.results ?? []).map(toIncidentRecord),
    recovered: (recovered?.results ?? []).map(toIncidentRecord),
  };
}

/** These monitors' incidents open at any time since `since`, newest first. */
export async function incidentsForMonitors(
  db: D1Database,
  monitorIds: readonly string[],
  since: string,
): Promise<IncidentRecord[]> {
  if (monitorIds.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM incidents WHERE monitor_id IN (SELECT value FROM json_each(?))
         AND (recovered_at IS NULL OR recovered_at >= ?)
       ORDER BY opened_at DESC`,
    )
    .bind(JSON.stringify(monitorIds), since)
    .all<IncidentRow>();
  return results.map(toIncidentRecord);
}

/**
 * Open incidents that count in instance-wide views: every real monitor's, and the drill's only if
 * opened since `drillSince` (the running drill's start; null when no drill runs).
 */
export async function countOpenIncidents(
  db: D1Database,
  drillMonitorId: string,
  drillSince: string | null,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM incidents WHERE status = 'open'
       AND (monitor_id != ? OR opened_at >= ?)`,
    )
    .bind(drillMonitorId, drillSince ?? "9999")
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** A monitor's most recent incident, if it has any. */
export async function latestIncidentFor(
  db: D1Database,
  monitorId: string,
): Promise<IncidentRecord | null> {
  const row = await db
    .prepare("SELECT * FROM incidents WHERE monitor_id = ? ORDER BY opened_at DESC LIMIT 1")
    .bind(monitorId)
    .first<IncidentRow>();
  return row === null ? null : toIncidentRecord(row);
}

/** The most checks an incident timeline returns; longer incidents keep the most recent. */
export const INCIDENT_CHECK_LIMIT = 1_440;

export interface IncidentTimeline {
  incident: IncidentRecord;
  events: IncidentEventRecord[];
  /** Checks from the first failure to recovery (or now), oldest first. */
  checks: CheckRecord[];
  checksTruncated: boolean;
  /** Up to INCIDENT_CONTEXT_CHECKS checks before the first failure and after recovery, oldest first. */
  before: CheckRecord[];
  after: CheckRecord[];
}

/** How many checks either side of an incident its page shows for context. */
export const INCIDENT_CONTEXT_CHECKS = 12;

export async function readIncidentTimeline(
  db: D1Database,
  id: string,
): Promise<IncidentTimeline | null> {
  const row = await db
    .prepare("SELECT * FROM incidents WHERE id = ?")
    .bind(id)
    .first<IncidentRow>();
  if (row === null) return null;

  const [events, checks, before, after] = await db.batch<IncidentEventRow | CheckRow>([
    db
      .prepare(
        "SELECT occurred_at, event_type, summary, run_id FROM incident_events WHERE incident_id = ? ORDER BY occurred_at",
      )
      .bind(id),
    db
      .prepare(
        `SELECT ${CHECK_COLUMNS} FROM check_results
         WHERE monitor_id = ? AND run_id >= ? AND run_id <= ?
         ORDER BY run_id DESC LIMIT ?`,
      )
      .bind(
        row.monitor_id,
        row.first_failure_run_id,
        row.recovery_run_id ?? "9999",
        INCIDENT_CHECK_LIMIT + 1,
      ),
    db
      .prepare(
        `SELECT ${CHECK_COLUMNS} FROM check_results
         WHERE monitor_id = ? AND run_id < ? ORDER BY run_id DESC LIMIT ?`,
      )
      .bind(row.monitor_id, row.first_failure_run_id, INCIDENT_CONTEXT_CHECKS),
    db
      .prepare(
        `SELECT ${CHECK_COLUMNS} FROM check_results
         WHERE monitor_id = ? AND run_id > ? ORDER BY run_id LIMIT ?`,
      )
      // An open incident has nothing after it yet.
      .bind(row.monitor_id, row.recovery_run_id ?? "9999", INCIDENT_CONTEXT_CHECKS),
  ]);

  const checkRows = (checks?.results ?? []) as CheckRow[];
  return {
    incident: toIncidentRecord(row),
    events: ((events?.results ?? []) as IncidentEventRow[]).map((event) => ({
      occurredAt: event.occurred_at,
      type: event.event_type,
      summary: event.summary,
      runId: event.run_id,
    })),
    checks: checkRows.slice(0, INCIDENT_CHECK_LIMIT).reverse().map(toCheckRecord),
    checksTruncated: checkRows.length > INCIDENT_CHECK_LIMIT,
    before: ((before?.results ?? []) as CheckRow[]).reverse().map(toCheckRecord),
    after: ((after?.results ?? []) as CheckRow[]).map(toCheckRecord),
  };
}

/** Other monitors' incidents that were open at some point between `start` and `end`. */
export async function overlappingIncidents(
  db: D1Database,
  monitorId: string,
  start: string,
  end: string,
): Promise<IncidentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM incidents
       WHERE monitor_id != ? AND opened_at <= ? AND (recovered_at IS NULL OR recovered_at >= ?)
       ORDER BY opened_at`,
    )
    .bind(monitorId, end, start)
    .all<IncidentRow>();
  return results.map(toIncidentRecord);
}

/** When one of a monitor's incidents was open; `recoveredAt` is null while it still is. */
export interface IncidentSpan {
  openedAt: string;
  recoveredAt: string | null;
}

/** Each monitor's incidents that were open at some point between `start` and `end`, oldest first. */
export async function incidentSpans(
  db: D1Database,
  monitorIds: readonly string[],
  start: string,
  end: string,
): Promise<Map<string, IncidentSpan[]>> {
  const spans = new Map<string, IncidentSpan[]>();
  if (monitorIds.length === 0) return spans;
  const { results } = await db
    .prepare(
      `SELECT monitor_id, opened_at, recovered_at FROM incidents
       WHERE monitor_id IN (${monitorIds.map(() => "?").join(", ")})
         AND opened_at <= ? AND (recovered_at IS NULL OR recovered_at >= ?)
       ORDER BY opened_at`,
    )
    .bind(...monitorIds, end, start)
    .all<{ monitor_id: string; opened_at: string; recovered_at: string | null }>();
  for (const row of results) {
    spans.set(row.monitor_id, [
      ...(spans.get(row.monitor_id) ?? []),
      { openedAt: row.opened_at, recoveredAt: row.recovered_at },
    ]);
  }
  return spans;
}
