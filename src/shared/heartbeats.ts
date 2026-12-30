import { dueTimesBefore, latestDue, nextDue, parseCron } from "./cron.ts";

/** Limits on heartbeats, which the compiler enforces. */
export const HEARTBEAT_LIMITS = {
  /** Heartbeats a topology may declare; they don't count towards the monitor limit. */
  max: 50,
  /** The shortest gap between due times: the cycle judges once a minute. */
  shortestPeriodMinutes: 5,
  /** The longest gap between due times. */
  longestPeriodMinutes: 7 * 24 * 60,
  /** Grace when none is given, unless half the shortest gap is less. */
  defaultGraceMinutes: 15,
} as const;

/** A duration such as `15m`, `6h` or `1d` in minutes. */
export function durationMinutes(text: string): number {
  const amount = Number(text.slice(0, -1));
  const unit = text.slice(-1);
  return unit === "d" ? amount * 24 * 60 : unit === "h" ? amount * 60 : amount;
}

/** What became of a run that was due. On time is `passed`; `late` passed after its grace. */
export type HeartbeatRunState = "running" | "passed" | "late" | "failed" | "missed";

/** A heartbeat's schedule and grace, as the compiled topology gives them. */
export interface HeartbeatSchedule {
  cron: string | null;
  timezone: string | null;
  everyMinutes: number | null;
  graceMinutes: number;
}

/** The newest stored run of a heartbeat, which its next due times follow from. */
export interface NewestRun {
  /** A run ID, such as 2026-12-06T03:17Z. */
  dueRunId: string;
  state: HeartbeatRunState;
  /** When `passed` or `failed` arrived. */
  endedAt: string | null;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** A report this soon before a run is due counts as that run: the reporter's clock may run fast. */
export const EARLY_MS = MINUTE_MS;

/** Due times at most this far back are judged in one go, after infrared was down for a while. */
export const MAX_CATCH_UP = 10;

/** An instant's minute as a run ID, such as 2026-12-06T03:17Z. */
export function runIdOf(instant: number): string {
  return `${new Date(Math.floor(instant / MINUTE_MS) * MINUTE_MS).toISOString().slice(0, 16)}Z`;
}

/**
 * Where `every` due times count from: when its newest run passed, or when that run was due if it
 * didn't pass. Each due time is a period after the last.
 */
function anchorOf(newest: NewestRun): number {
  const passed = (newest.state === "passed" || newest.state === "late") && newest.endedAt !== null;
  return passed
    ? Math.floor(Date.parse(newest.endedAt ?? "") / MINUTE_MS) * MINUTE_MS
    : Date.parse(newest.dueRunId);
}

/**
 * Due times after `after` and up to `upTo` (instants), newest first, at most `limit`. An `every`
 * heartbeat has none until it has a run to count from.
 */
export function dueTimes(
  schedule: HeartbeatSchedule,
  newest: NewestRun | null,
  after: number,
  upTo: number,
  limit: number,
): number[] {
  if (schedule.cron !== null) {
    const cron = parseCron(schedule.cron);
    return cron === null ? [] : dueTimesBefore(cron, schedule.timezone, after, upTo, limit);
  }
  if (newest === null || schedule.everyMinutes === null) return [];
  const period = schedule.everyMinutes * MINUTE_MS;
  const anchor = anchorOf(newest);
  const times: number[] = [];
  const newestK = Math.floor((upTo - anchor) / period);
  for (let k = newestK; k >= 1 && times.length < limit; k--) {
    const time = anchor + k * period;
    if (time <= after) break;
    times.push(time);
  }
  return times;
}

/**
 * The run a report that names no stored run belongs to: the newest one due by now (allowing for a
 * fast clock), or for `every`, the next one when it isn't due yet. A heartbeat's first report is
 * its own run, due when it arrived, when it's an `every`.
 */
export function slotFor(
  schedule: HeartbeatSchedule,
  newest: NewestRun | null,
  now: number,
): string {
  const upTo = now + EARLY_MS;
  if (schedule.cron !== null) {
    const cron = parseCron(schedule.cron);
    const due = cron === null ? null : latestDue(cron, schedule.timezone, upTo, 8 * DAY_MS);
    return runIdOf(due ?? now);
  }
  if (newest === null || schedule.everyMinutes === null) return runIdOf(now);
  const period = schedule.everyMinutes * MINUTE_MS;
  const anchor = anchorOf(newest);
  const k = Math.max(1, Math.floor((upTo - anchor) / period));
  return runIdOf(anchor + k * period);
}

/**
 * When the next run is due after `now`, as an instant: a cron's next due time, or an `every`
 * heartbeat's next period after its last pass. Null for an `every` before its first report.
 */
export function nextDueAfter(
  schedule: HeartbeatSchedule,
  newest: NewestRun | null,
  now: number,
): number | null {
  if (schedule.cron !== null) {
    const cron = parseCron(schedule.cron);
    return cron === null ? null : nextDue(cron, schedule.timezone, now, 8 * DAY_MS);
  }
  if (newest === null || schedule.everyMinutes === null) return null;
  const period = schedule.everyMinutes * MINUTE_MS;
  const anchor = anchorOf(newest);
  return anchor + Math.max(1, Math.floor((now - anchor) / period) + 1) * period;
}

/** Whether `passed` arriving at `at` is on time for a run due at `dueRunId`. */
export function onTime(schedule: HeartbeatSchedule, dueRunId: string, at: number): boolean {
  return at <= Date.parse(dueRunId) + schedule.graceMinutes * MINUTE_MS;
}

/**
 * What the cycle marks missed at `now`: the newest run if it's still running past its grace, and
 * each run due since it whose grace has passed, newest first (at most MAX_CATCH_UP). Nothing for a
 * heartbeat that has never reported.
 */
export function missedRuns(
  schedule: HeartbeatSchedule,
  newest: NewestRun | null,
  now: number,
): { overdue: string | null; missed: string[] } {
  if (newest === null) return { overdue: null, missed: [] };
  const grace = schedule.graceMinutes * MINUTE_MS;
  const overdue =
    newest.state === "running" && Date.parse(newest.dueRunId) + grace <= now
      ? newest.dueRunId
      : null;
  const missed = dueTimes(schedule, newest, Date.parse(newest.dueRunId), now - grace, MAX_CATCH_UP);
  return { overdue, missed: missed.map(runIdOf) };
}
