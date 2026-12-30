import { missedRuns } from "../../shared/heartbeats";
import type { Heartbeat } from "../../shared/topology";
import {
  insertMissed,
  markJudged,
  markOverdue,
  readNewestRuns,
  readUnjudgedRuns,
  type UnjudgedRun,
} from "../db/heartbeats";
import { openIncident, recoverIncident } from "../db/incidents";
import { type MaintenanceSpan, maintenanceSpans } from "../db/maintenance";
import { readMonitorStates, writeMonitorState } from "../db/monitor-state";
import { type AlertTargets, notify } from "../monitor/cycle";
import {
  applyObservation,
  type IncidentChange,
  type MonitorState,
  type Observation,
} from "../monitor/state-machine";

export interface JudgeSummary {
  /** Runs marked missed in this cycle. */
  missed: number;
  opened: number;
  recovered: number;
}

/** A run ID as words for an incident's timeline, such as "2026-12-06 03:17 UTC". */
function dueWords(dueRunId: string): string {
  return `${dueRunId.slice(0, 10)} ${dueRunId.slice(11, 16)} UTC`;
}

function openingSummary(run: UnjudgedRun, heartbeat: Heartbeat, failures: number): string {
  const what =
    run.state === "missed"
      ? `didn't report within its grace (${String(heartbeat.graceMinutes)} min)`
      : "reported a failure";
  return failures === 1
    ? `Due ${dueWords(run.dueRunId)}, it ${what}.`
    : `Opened after it missed or failed ${String(failures)} times in a row; the last time, due ${dueWords(run.dueRunId)}, it ${what}.`;
}

function recoverySummary(run: UnjudgedRun, successes: number): string {
  return successes === 1
    ? `Due ${dueWords(run.dueRunId)}, it passed.`
    : `Recovered after it passed ${String(successes)} times in a row; the last was due ${dueWords(run.dueRunId)}.`;
}

/** Writes a missed row for each run whose grace has passed with no report; how many it wrote. */
async function markMissed(
  db: D1Database,
  heartbeats: readonly Heartbeat[],
  now: number,
): Promise<number> {
  const newest = await readNewestRuns(
    db,
    heartbeats.map((heartbeat) => heartbeat.id),
  );
  const statements = heartbeats.flatMap((heartbeat) => {
    const { overdue, missed } = missedRuns(heartbeat, newest.get(heartbeat.id) ?? null, now);
    return [
      ...(overdue === null ? [] : [markOverdue(db, heartbeat.id, overdue)]),
      ...missed.map((due) => insertMissed(db, heartbeat.id, due)),
    ];
  });
  if (statements.length === 0) return 0;
  const results = await db.batch(statements);
  return results.reduce((sum, result) => sum + result.meta.changes, 0);
}

/** A settled run as the state machine's observation: missed or failed is a failure. */
function observationOf(run: UnjudgedRun, at: string): Observation {
  if (run.state === "missed") {
    return { runId: run.dueRunId, checkedAt: at, outcome: "failure", failureReason: "missed" };
  }
  const checkedAt = run.endedAt ?? at;
  return run.state === "failed"
    ? { runId: run.dueRunId, checkedAt, outcome: "failure", failureReason: "reported_failure" }
    : { runId: run.dueRunId, checkedAt, outcome: "success", failureReason: null };
}

/** The statements for an incident a run opened or recovered, its emails included. */
function incidentStatements(
  db: D1Database,
  alerts: AlertTargets,
  heartbeat: Heartbeat,
  run: UnjudgedRun,
  incident: IncidentChange,
  at: string,
): D1PreparedStatement[] {
  const emails = notify(db, alerts, incident.type, incident.incidentId, at);
  if (incident.type === "opened") {
    return [
      ...emails,
      ...openIncident(db, {
        id: incident.incidentId,
        monitorId: heartbeat.id,
        openedAt: at,
        openingRunId: run.dueRunId,
        firstFailureRunId: incident.firstFailureRunId,
        reason: incident.reason,
        consecutiveFailures: incident.consecutiveFailures,
        summary: openingSummary(run, heartbeat, incident.consecutiveFailures),
      }),
    ];
  }
  return [
    ...emails,
    ...recoverIncident(db, {
      id: incident.incidentId,
      recoveredAt: at,
      recoveryRunId: run.dueRunId,
      consecutiveSuccesses: incident.consecutiveSuccesses,
      summary: recoverySummary(run, incident.consecutiveSuccesses),
    }),
  ];
}

/** Whether an instant falls in one of a heartbeat's maintenance windows. */
function inWindow(spans: readonly MaintenanceSpan[], instant: number): boolean {
  return spans.some(
    (span) => Date.parse(span.openedAt) <= instant && instant < Date.parse(span.recoveredAt),
  );
}

/**
 * Judges heartbeats as of the cycle's scheduled minute, in two steps:
 *
 * 1. Marks runs missed once their grace has passed without a `passed`: a run still going is marked
 *    missed (it can still report late), and each due time since the newest run gets a missed row.
 *    A heartbeat that has never reported is left alone.
 * 2. Applies each settled run not yet applied, oldest first, to the heartbeat's state through the
 *    monitors' state machine: missed or failed is a failure, passed or late a success. Incidents
 *    open and recover, and their emails are queued, as for a monitor. A run due in a maintenance
 *    window, or judged during one, opens nothing. State, incidents, emails and the runs' applied
 *    marks are written in one batch, so a retried cycle applies nothing twice.
 */
export async function judgeHeartbeats(
  db: D1Database,
  heartbeats: readonly Heartbeat[],
  runId: string,
  alerts: AlertTargets,
): Promise<JudgeSummary> {
  const summary: JudgeSummary = { missed: 0, opened: 0, recovered: 0 };
  if (heartbeats.length === 0) return summary;
  const now = Date.parse(runId);
  const at = new Date(now).toISOString();
  summary.missed = await markMissed(db, heartbeats, now);

  const unjudged = await readUnjudgedRuns(
    db,
    heartbeats.map((heartbeat) => heartbeat.id),
  );
  if (unjudged.length === 0) return summary;
  const earliest = unjudged.map((run) => run.dueRunId).sort()[0] ?? runId;
  const [stored, windows] = await Promise.all([
    readMonitorStates(db),
    maintenanceSpans(
      db,
      [...new Set(unjudged.map((run) => run.heartbeatId))],
      new Date(Date.parse(earliest)).toISOString(),
      new Date(now + 1).toISOString(),
    ),
  ]);
  const byId = new Map(heartbeats.map((heartbeat) => [heartbeat.id, heartbeat]));
  const states = new Map<string, MonitorState>();
  const statements: D1PreparedStatement[] = [];

  for (const run of unjudged) {
    const heartbeat = byId.get(run.heartbeatId);
    if (heartbeat === undefined) continue;
    const spans = windows.get(heartbeat.id) ?? [];
    const observation = observationOf(run, at);
    const transition = applyObservation(
      heartbeat.id,
      states.get(heartbeat.id) ?? stored.get(heartbeat.id) ?? null,
      observation,
      heartbeat.incidentPolicy,
      inWindow(spans, Date.parse(run.dueRunId)) || inWindow(spans, now),
    );
    if (transition.changed || states.has(heartbeat.id)) states.set(heartbeat.id, transition.state);
    statements.push(markJudged(db, run, runId));
    if (transition.incident !== null) {
      if (transition.incident.type === "opened") summary.opened++;
      else summary.recovered++;
      statements.push(
        ...incidentStatements(
          db,
          alerts,
          heartbeat,
          run,
          transition.incident,
          observation.checkedAt,
        ),
      );
    }
  }
  for (const [id, state] of states) statements.push(writeMonitorState(db, id, state));
  await db.batch(statements);
  return summary;
}
