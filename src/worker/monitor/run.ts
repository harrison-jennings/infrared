import { SAFEGUARDS } from "../../shared/budget";
import type { CompiledTopology, Monitor } from "../../shared/topology";
import { countingD1 } from "../db/counting";
import { recordCycleUsage } from "../db/usage";
import { drillMonitorToCheck, finishDrillIfDone } from "../drill";
import { judgeHeartbeats } from "../heartbeats/judge";
import { type RetentionOutcome, runRetentionIfDue } from "../maintenance/retention";
import type { AlertConfigResult } from "../notify/config";
import {
  type DeliverySummary,
  deliverPendingNotices,
  deliverPendingNotifications,
  emailSettings,
} from "../notify/deliver";
import { type PublishOutcome, publishSnapshot } from "../status/publish";
import { type CycleSummary, runCycle } from "./cycle";
import { pingWatchdog } from "./watchdog";

/** Scheduled checks run only when the MONITORING_ENABLED secret is exactly "true". */
export function isMonitoringEnabled(env: Pick<Env, "MONITORING_ENABLED">): boolean {
  return env.MONITORING_ENABLED === "true";
}

export type CycleOutcome =
  | { status: "disabled" }
  | ({
      status: "completed";
      notifications: DeliverySummary;
      notices: DeliverySummary;
      retention: RetentionOutcome["status"];
      statusPage: PublishOutcome;
      /** The watchdog ping's HTTP status, 0 when nothing answered, or null when it didn't ping. */
      watchdog: number | null;
    } & CycleSummary);

export interface MonitoringCycle {
  db: D1Database;
  topology: CompiledTopology;
  /** The topology's monitors to check, from monitorsToCheck. */
  monitors: readonly Monitor[];
  runId: string;
  alerts: AlertConfigResult;
  /** Where every outbound request goes: the sites, Resend and the watchdog. */
  fetch: (input: URL, init: RequestInit) => Promise<Response>;
  now: () => number;
  /** The dashboard's origin, where the failure drill's target is. */
  dashboardOrigin: string;
  statusKv: KVNamespace | undefined;
  /** The watchdog's address, or null when there's none to ping. */
  watchdog: URL | null;
  /** Which attempt of the cycle's step this is, counting from 1. */
  attempt: number;
}

/**
 * One minute's monitoring: the checks, heartbeat judging, email, retention, the failure drill's
 * end, the public status page's data, the watchdog ping and the cycle's usage. The MonitorCycle
 * Workflow runs it as one durable step; the in-browser demo runs it on its own clock.
 */
export async function runMonitoringCycle(
  cycle: MonitoringCycle,
): Promise<Omit<Extract<CycleOutcome, { status: "completed" }>, "status">> {
  const { alerts, runId } = cycle;
  const started = cycle.now();
  // Count what this attempt uses: every outbound request and D1's own row counts.
  let subrequests = 0;
  const deps = {
    fetch: (input: URL, init: RequestInit) => {
      subrequests++;
      return cycle.fetch(input, init);
    },
    now: cycle.now,
  };
  const counted = countingD1(cycle.db);
  // While a failure drill runs, its monitor is checked with the rest.
  const drill = await drillMonitorToCheck(counted.db, cycle.dashboardOrigin);
  const targets = alerts.ok
    ? { labels: alerts.config.recipients.map((recipient) => recipient.label) }
    : { problem: alerts.problem };
  const checked = await runCycle(
    counted.db,
    drill === null ? cycle.monitors : [...cycle.monitors, drill],
    runId,
    deps,
    targets,
  );
  // Heartbeats' runs, judged as of the same minute, before email goes out so their alerts go with
  // this cycle's. Best effort: a problem here never costs the monitors' results, and the next cycle
  // judges again, applying nothing twice.
  try {
    await judgeHeartbeats(counted.db, cycle.topology.heartbeats, runId, targets);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "heartbeat_judging_failed",
        runId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  const notifications = await deliverPendingNotifications(
    counted.db,
    alerts,
    deps,
    emailSettings(cycle.topology),
  );
  // Notices go after alerts, with what's left of the cycle's email budget. Best effort: a problem
  // here never fails the cycle, and a pending notice goes on a later one.
  let notices: DeliverySummary = { sent: 0, failed: 0, suppressed: 0, retrying: 0 };
  try {
    notices = await deliverPendingNotices(
      counted.db,
      alerts,
      deps,
      emailSettings(cycle.topology),
      SAFEGUARDS.maxEmailsPerCycle -
        (notifications.sent +
          notifications.failed +
          notifications.suppressed +
          notifications.retrying),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "notice_delivery_failed",
        runId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  const retention = await runRetentionIfDue(counted.db, deps.now());
  await finishDrillIfDone(counted.db, deps.now());
  // The public status page's data. Best effort: it never fails or delays a retry of the cycle.
  const statusPage = await publishSnapshot(counted.db, cycle.statusKv, cycle.topology, deps.now());
  // Last, so it says the whole cycle ran: when pings stop, the outside service alerts.
  const watchdog = cycle.watchdog === null ? null : await pingWatchdog(deps.fetch, cycle.watchdog);
  await recordUsage(cycle.db, {
    runId,
    completedAt: new Date(deps.now()).toISOString(),
    durationMs: deps.now() - started,
    checked: checked.checked,
    failed: checked.failed,
    subrequests,
    // A retry that checks monitors stands in for the attempts before it, whose counts were lost.
    stepAttempts: checked.checked > 0 ? cycle.attempt : 1,
    d1: counted.totals,
    watchdog,
  });
  return { ...checked, notifications, notices, retention: retention.status, statusPage, watchdog };
}

/**
 * Records the cycle's usage. Counting is best effort: a failure here is logged and never fails the
 * cycle, which has already stored its results.
 */
async function recordUsage(db: D1Database, usage: Parameters<typeof recordCycleUsage>[1]) {
  try {
    await db.batch(recordCycleUsage(db, usage));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "usage_record_failed",
        runId: usage.runId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
