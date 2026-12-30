import type { SystemUsage, UsageMeasure, UsageStatus } from "../../shared/api";
import {
  type BudgetProjection,
  CYCLES_PER_DAY,
  dailyShare,
  INCLUDED_SHARE_TARGET,
  PAID_INCLUDED,
} from "../../shared/budget";
import type { UsageDay } from "../db/usage";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** How far above the expected pace a measure can run before it's flagged, and some slack early on. */
const PACE_TOLERANCE = 1.15;
const PACE_SLACK = 5;

/** How long a cycle has to finish before it's expected, in minutes: 10 seconds. */
const CYCLE_ALLOWANCE = 10 / 60;

/**
 * The cycles that should have finished this many minutes after counting began: one on each minute,
 * the first at the start, each once it has had 10 seconds to finish.
 */
function expectedCycles(elapsed: number): number {
  return elapsed < CYCLE_ALLOWANCE ? 0 : Math.floor(elapsed - CYCLE_ALLOWANCE) + 1;
}

function runIdTime(runId: string): number {
  return Date.parse(`${runId.slice(0, 16)}:00Z`);
}

/** High means heading past infrared's target share of a day's included amount. */
function statusOf(projected: number, limit: number, abovePace: boolean): UsageStatus {
  if (projected >= limit * INCLUDED_SHARE_TARGET) return "high";
  return abovePace ? "above_pace" : "on_track";
}

/**
 * Turns the day's counters into usage lines against a day's share of what Workers Paid includes.
 * Topology-driven measures are projected as used so far plus the rest of the day at the projected
 * rate, and flagged when they run 15% above the pace the projection implies. Reads and the
 * dashboard's requests depend on how long the dashboard is open, so they're projected from today's
 * pace instead.
 */
export function summariseUsage(
  day: UsageDay | null,
  projection: BudgetProjection,
  sentToday: number,
  now: number,
): SystemUsage {
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  // On the first day infrared counted, counting began at its first cycle rather than midnight.
  const since =
    day?.firstDay === true && day.firstRunId !== null
      ? Math.max(midnight, runIdTime(day.firstRunId))
      : midnight;
  const elapsed = Math.max(0, (now - since) / MINUTE_MS);
  const remaining = Math.max(0, (midnight + DAY_MS - now) / MINUTE_MS);

  /** Used so far plus the rest of the day at the projected rate, and whether it's above pace. */
  const topologyPace = (
    used: number,
    perDay: number,
    /** Rows written all at once early in the day, such as the daily cleanup. */
    upFront = 0,
    /** The part of `used` the projection covers, when some of it isn't projected. */
    projectedPart = used,
  ) => {
    const perMinute = (perDay - upFront) / CYCLES_PER_DAY;
    const expected = (used > 0 ? upFront : 0) + elapsed * perMinute;
    return {
      projected: Math.round(used + remaining * perMinute + (used > 0 ? 0 : upFront)),
      abovePace: projectedPart > expected * PACE_TOLERANCE + PACE_SLACK,
    };
  };
  const todaysPace = (used: number) =>
    Math.round(elapsed < 1 ? used : used + (used / elapsed) * remaining);

  const paced = (
    used: number,
    perDay: number,
    limit: number,
    upFront?: number,
    projectedPart?: number,
  ): UsageMeasure => {
    const { projected, abovePace } = topologyPace(used, perDay, upFront, projectedPart);
    return {
      used,
      projected,
      limit,
      basis: "topology",
      status: statusOf(projected, limit, abovePace),
    };
  };

  const cycles = day?.cycles ?? 0;
  // Signed reports are requests like the dashboard's: counted, and paced from today's rate.
  const apiRequests = (day?.apiRequests ?? 0) + (day?.reports ?? 0);
  // Each monitoring cycle, provider read and connector reconcile is one Workflow instance.
  const instances = cycles + (day?.providerReads ?? 0) + (day?.connectorReads ?? 0);
  const cyclePace = topologyPace(instances, projection.workflowInstancesPerDay.projected);
  const requestsProjected = cyclePace.projected + todaysPace(apiRequests);
  const requestsLimit = projection.workflowInstancesPerDay.limit;

  const rowsRead = day?.rowsRead ?? 0;
  const readsProjected = todaysPace(rowsRead);
  const readsLimit = dailyShare(PAID_INCLUDED.d1RowsReadPerMonth);
  const cap = projection.alertEmailsPerDay.projected;

  return {
    day: new Date(midnight).toISOString().slice(0, 10),
    since: new Date(since).toISOString(),
    cycles,
    expectedCycles: expectedCycles(elapsed),
    checks: day?.checks ?? 0,
    workflowSteps: paced(
      day?.stepAttempts ?? 0,
      projection.workflowStepsPerDay.projected,
      projection.workflowStepsPerDay.limit,
    ),
    requests: {
      used: instances + apiRequests,
      projected: requestsProjected,
      limit: requestsLimit,
      basis: "pace",
      status: statusOf(requestsProjected, requestsLimit, cyclePace.abovePace),
    },
    d1RowsWritten: paced(
      day?.rowsWritten ?? 0,
      projection.d1RowsWrittenPerDay.projected,
      projection.d1RowsWrittenPerDay.limit,
      projection.d1RowsWrittenPerDay.retentionDeletes,
      // API requests write only their own counter row, which the projection leaves out; a report's
      // own rows stay counted.
      (day?.rowsWritten ?? 0) - apiRequests,
    ),
    d1RowsRead: {
      used: rowsRead,
      projected: readsProjected,
      limit: readsLimit,
      basis: "pace",
      status: statusOf(readsProjected, readsLimit, false),
    },
    alertEmails: {
      used: sentToday,
      projected: cap,
      limit: projection.alertEmailsPerDay.limit,
      basis: "cap",
      status: sentToday >= cap ? "capped" : "on_track",
    },
  };
}
