/*
 * When a scheduled workflow is missed, judged from its own runs. infrared can't read workflow
 * files (that would need the App's Contents permission, which also reads code), so a schedule's
 * cron isn't known: its usual gap is the median between its recent runs' starts instead.
 */

/** Runs read per workflow: the newest and up to eight gaps before it. */
export const SCHEDULE_HISTORY = 9;

/** Fewer runs than this say nothing about how often a workflow runs. */
export const MIN_SCHEDULED_RUNS = 3;

/** A workflow is missed once this many usual gaps have passed since its newest run started. */
export const MISSED_AFTER_GAPS = 1.5;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** How often a workflow runs, from its runs' starts (any order); null with too few runs. */
export function cadenceOf(starts: readonly string[]): number | null {
  const times = starts
    .map((start) => Date.parse(start))
    .filter((time) => Number.isFinite(time))
    .sort((a, b) => a - b)
    .slice(-SCHEDULE_HISTORY);
  if (times.length < MIN_SCHEDULED_RUNS) return null;
  const gaps = times.slice(1).map((time, index) => time - (times[index] ?? time));
  const every = median(gaps);
  return every > 0 ? every : null;
}

/**
 * When the next run was due, once the newest run started more than one and a half usual gaps
 * ago; else null. GitHub can start a scheduled run late, so a run that's only a little late is
 * never called missed.
 */
export function missedDue(starts: readonly string[], now: number): string | null {
  const every = cadenceOf(starts);
  if (every === null) return null;
  const newest = Math.max(...starts.map((start) => Date.parse(start)).filter(Number.isFinite));
  if (now - newest <= every * MISSED_AFTER_GAPS) return null;
  return new Date(newest + every).toISOString();
}
