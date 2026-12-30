import { ABSOLUTE_MAX_ENABLED_MONITORS } from "../../shared/budget";
import { refreshRollups } from "../db/rollups";
import type { CompiledTopology, Monitor } from "../../shared/topology";
import { insertCheckResult, latestChecks } from "../db/checks";
import { openIncident, recoverIncident } from "../db/incidents";
import { activeMaintenance } from "../db/maintenance";
import { readMonitorStates, writeMonitorState } from "../db/monitor-state";
import {
  type NotificationEvent,
  queueNotifications,
  recordUnqueuedNotification,
} from "../db/notifications";
import { recordLastCycle } from "../db/system-state";
import { type CheckDependencies, type CheckResult, runCheck } from "./check";
import { applyObservation } from "./state-machine";

export interface CycleSummary {
  runId: string;
  /** Monitors checked in this attempt. */
  checked: number;
  failed: number;
  /** Monitors already processed for this run (or a newer one), for example by an earlier attempt. */
  skipped: number;
  opened: number;
  recovered: number;
}

export class MonitorLimitExceededError extends Error {
  constructor(enabled: number, limit: number) {
    super(`${String(enabled)} monitors are enabled, above the limit of ${String(limit)}`);
    this.name = "MonitorLimitExceededError";
  }
}

/**
 * Whether every checked monitor failed with the same reason and status. Independent sites rarely
 * fail identically at the same moment, so this suggests a problem on infrared's side (for example,
 * a Cloudflare or runtime issue). It is only a warning: incidents still open as usual.
 */
export function looksLikeObserverFailure(results: readonly CheckResult[]): boolean {
  const [first] = results;
  if (first === undefined || results.length < 2) return false;
  return results.every(
    (result) =>
      result.outcome === "failure" &&
      result.failureReason === first.failureReason &&
      result.statusCode === first.statusCode,
  );
}

/** The scheduled minute of a cycle in UTC, for example `2026-11-21T08:15Z`. Sorts chronologically. */
export function toRunId(scheduledTime: number): string {
  const minute = Math.floor(scheduledTime / 60_000) * 60_000;
  return `${new Date(minute).toISOString().slice(0, 16)}Z`;
}

/**
 * The monitors a cycle checks. Refuses to run, rather than silently checking a subset, if the
 * compiled topology enables more monitors than the limit allows.
 */
export function monitorsToCheck(topology: CompiledTopology): Monitor[] {
  const enabled = topology.monitors.filter((monitor) => monitor.enabled);
  const limit = Math.min(topology.maxEnabledMonitors, ABSOLUTE_MAX_ENABLED_MONITORS);
  if (enabled.length > limit) throw new MonitorLimitExceededError(enabled.length, limit);
  return enabled;
}

/**
 * Checks every monitor concurrently, applies each result to the monitor's state (in maintenance for
 * monitors in a window), and stores results, state changes, incident changes, queued notifications
 * and the cycle record in one D1 batch.
 *
 * The batch is atomic, so a stored result for this run means its state transition was applied too.
 * Monitors that already have a result for this run (or a newer one) are skipped, which makes a
 * retried or late cycle safe. One failing check never prevents the others from being stored.
 */
/**
 * Who incident notifications are queued for: each configured recipient's label (null when it has
 * none), or the reason alert configuration is unusable (recorded as a failed notification so it
 * stays visible).
 */
export type AlertTargets = { labels: readonly (string | null)[] } | { problem: string };

export async function runCycle(
  db: D1Database,
  monitors: readonly Monitor[],
  runId: string,
  deps: CheckDependencies,
  alerts: AlertTargets = { labels: [] },
): Promise<CycleSummary> {
  // Windows in effect at the cycle's scheduled minute: their monitors open no incidents.
  const [states, latest, maintenance] = await Promise.all([
    readMonitorStates(db),
    latestChecks(
      db,
      monitors.map((monitor) => monitor.id),
    ),
    activeMaintenance(db, new Date(Date.parse(runId)).toISOString()),
  ]);
  const pending = monitors.filter((monitor) => {
    const previous = latest.get(monitor.id);
    return previous === undefined || previous.runId < runId;
  });

  const settled = await Promise.allSettled(pending.map((monitor) => runCheck(monitor, deps)));
  const statements: D1PreparedStatement[] = [];
  const summary: CycleSummary = {
    runId,
    checked: pending.length,
    failed: 0,
    skipped: monitors.length - pending.length,
    opened: 0,
    recovered: 0,
  };

  const results = pending.map((monitor, index): CheckResult => {
    const outcome = settled[index];
    return outcome?.status === "fulfilled" ? outcome.value : internalError(monitor.id, deps);
  });

  pending.forEach((monitor, index) => {
    const result = results[index] ?? internalError(monitor.id, deps);
    if (result.outcome === "failure") summary.failed++;
    statements.push(insertCheckResult(db, runId, result));

    const transition = applyObservation(
      monitor.id,
      states.get(monitor.id) ?? null,
      {
        runId,
        checkedAt: result.checkedAt,
        outcome: result.outcome,
        failureReason: result.failureReason,
      },
      monitor.incidentPolicy,
      maintenance.has(monitor.id),
    );
    if (transition.changed) statements.push(writeMonitorState(db, monitor.id, transition.state));

    const incident = transition.incident;
    if (incident !== null) {
      statements.push(...notify(db, alerts, incident.type, incident.incidentId, result.checkedAt));
    }
    if (incident?.type === "opened") {
      summary.opened++;
      statements.push(
        ...openIncident(db, {
          id: incident.incidentId,
          monitorId: monitor.id,
          openedAt: result.checkedAt,
          openingRunId: runId,
          firstFailureRunId: incident.firstFailureRunId,
          reason: incident.reason,
          consecutiveFailures: incident.consecutiveFailures,
        }),
      );
    } else if (incident?.type === "recovered") {
      summary.recovered++;
      statements.push(
        ...recoverIncident(db, {
          id: incident.incidentId,
          recoveredAt: result.checkedAt,
          recoveryRunId: runId,
          consecutiveSuccesses: incident.consecutiveSuccesses,
        }),
      );
    }
  });

  statements.push(
    recordLastCycle(db, {
      runId,
      completedAt: new Date(deps.now()).toISOString(),
      checked: summary.checked,
      failed: summary.failed,
      observerSuspect: looksLikeObserverFailure(results),
    }),
  );
  await db.batch(statements);

  // Summaries come after the results they summarise, and on their own: a failure here never costs a
  // check result or an incident, and the next cycle in the same window recomputes it in full.
  const rollup = refreshRollups(
    db,
    pending.map((monitor) => monitor.id),
    runId,
  );
  if (rollup !== null) {
    try {
      await rollup.run();
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "rollup_refresh_failed",
          runId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return summary;
}

/** Queues an incident's emails, or records why they can't be. */
export function notify(
  db: D1Database,
  alerts: AlertTargets,
  event: NotificationEvent,
  incidentId: string,
  at: string,
): D1PreparedStatement[] {
  if ("problem" in alerts) {
    return [recordUnqueuedNotification(db, event, incidentId, at, alerts.problem)];
  }
  return queueNotifications(db, event, incidentId, alerts.labels, at);
}

function internalError(monitorId: string, deps: CheckDependencies): CheckResult {
  return {
    monitorId,
    outcome: "failure",
    failureReason: "internal_error",
    statusCode: null,
    latencyMs: null,
    assertionPassed: null,
    finalHost: null,
    checkedAt: new Date(deps.now()).toISOString(),
  };
}
