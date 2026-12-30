import type { StatsBucket, StatsWindow } from "../../shared/api";
import { REASON_LABELS } from "../format";

export const WINDOWS: readonly StatsWindow[] = ["1h", "24h", "7d", "30d", "90d"];

/**
 * The stats query for a window on the viewer's clock, so day-long slices run midnight to midnight.
 */
export function statsQuery(window: StatsWindow): string {
  const offset = Math.round(-new Date().getTimezoneOffset() / 15) * 15;
  return `window=${window}&utcOffset=${String(offset)}`;
}

/**
 * How often a window's stats may refresh. Short windows follow every cycle; a week or more changes
 * slowly, and refreshing it every minute would read thousands of rows each time.
 */
export function statsRefreshMs(window: StatsWindow): number {
  return window === "1h" || window === "24h" ? 0 : 15 * 60_000;
}

export const WINDOW_LABELS: Record<StatsWindow, { short: string; long: string; slice: string }> = {
  "1h": { short: "1 h", long: "1 hour", slice: "1 check" },
  "24h": { short: "24 h", long: "24 hours", slice: "15 minutes" },
  "7d": { short: "7 d", long: "7 days", slice: "2 hours" },
  "30d": { short: "30 d", long: "30 days", slice: "1 day" },
  "90d": { short: "90 d", long: "90 days", slice: "1 day" },
};

/** For example "100%", "99.93%" or "—" when nothing was checked. */
export function formatUptime(uptime: number | null): string {
  if (uptime === null) return "—";
  // Rounded down, so anything short of perfect never reads as 100%.
  if (uptime >= 1) return "100%";
  return `${(Math.floor(uptime * 10_000) / 100).toFixed(2)}%`;
}

/**
 * A slice's colour: green when every check passed, red when most failed, amber in between, and
 * hatched when it was mostly in maintenance.
 */
export function sliceTone(bucket: StatsBucket): "ok" | "warn" | "bad" | "none" | "maintenance" {
  // Mostly in maintenance: hatched, so failures during planned work don't read as an outage.
  if (bucket.maintenanceMinutes > 0 && bucket.maintenanceMinutes * 2 >= bucket.minutes) {
    return "maintenance";
  }
  if (bucket.checks === 0) return "none";
  if (bucket.failures === 0) return "ok";
  return bucket.failures * 2 >= bucket.checks ? "bad" : "warn";
}

export function failureText(failure: StatsBucket["lastFailure"]): string {
  if (failure === null) return "Failed";
  const reason = REASON_LABELS[failure.reason];
  return failure.statusCode === null ? reason : `${reason} (${String(failure.statusCode)})`;
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** "Today", "Yesterday" or a short date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const startOf = (value: number) => {
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  };
  const days = Math.round((startOf(now) - startOf(ms)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : DAY.format(ms);
}

/**
 * When a slice covers: "2:15 pm · Today", "2:15–2:30 pm · 15 min · Today", or for whole days a date.
 */
export function sliceWhen(bucket: StatsBucket): string {
  const start = Date.parse(bucket.start);
  if (bucket.minutes === 1) return `${CLOCK.format(start)} · ${dayLabel(start)}`;
  const end = start + bucket.minutes * 60_000;
  // Whole days read as dates: "Tue, Oct 8", or "Oct 8 – Oct 11 · 4 days".
  if (bucket.minutes >= 1440 && bucket.minutes % 1440 === 0) {
    return bucket.minutes === 1440
      ? dayLabel(start)
      : `${DAY.format(start)} – ${DAY.format(end - 1)} · ${sliceLength(bucket.minutes)}`;
  }
  return `${CLOCK.format(start)}–${CLOCK.format(end)} · ${sliceLength(bucket.minutes, true)} · ${dayLabel(start)}`;
}

/** What a slice shows, in words: "All 15 checks passed", "2 of 15 checks failed" or "Passed". */
export function sliceSummary(bucket: StatsBucket): string {
  if (bucket.checks === 0) return "No checks";
  if (bucket.minutes === 1) return bucket.failures > 0 ? "Failed" : "Passed";
  return bucket.failures === 0
    ? `All ${String(bucket.checks)} checks passed`
    : `${String(bucket.failures)} of ${String(bucket.checks)} checks failed`;
}

/** The largest of 1, 2, 2.5 or 5 times a power of ten at or above `value`. */
export function niceCeiling(value: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, value)));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value) ?? 10;
  return step * power;
}

/**
 * Joins neighbouring slices so a strip has at most `most` of them, newest kept whole, so cells stay
 * wide enough to see. Slices join in twos, fours, eights and so on, so a joined slice is still a
 * round length. Checks and failures add up; a joined slice has no median, since medians don't add.
 */
export function joinSlices(buckets: readonly StatsBucket[], most: number): StatsBucket[] {
  let size = 1;
  while (buckets.length / size > Math.max(1, most)) size *= 2;
  if (size === 1) return [...buckets];
  const joined: StatsBucket[] = [];
  for (let end = buckets.length; end > 0; end -= size) {
    const group = buckets.slice(Math.max(0, end - size), end);
    const [first] = group;
    if (first === undefined) continue;
    joined.unshift({
      start: first.start,
      minutes: group.reduce((sum, bucket) => sum + bucket.minutes, 0),
      checks: group.reduce((sum, bucket) => sum + bucket.checks, 0),
      failures: group.reduce((sum, bucket) => sum + bucket.failures, 0),
      medianMs: null,
      p95Ms: null,
      lastFailure: group.findLast((bucket) => bucket.lastFailure !== null)?.lastFailure ?? null,
      downMinutes: Math.round(group.reduce((sum, bucket) => sum + bucket.downMinutes, 0) * 10) / 10,
      maintenanceMinutes:
        Math.round(group.reduce((sum, bucket) => sum + bucket.maintenanceMinutes, 0) * 10) / 10,
    });
  }
  return joined;
}

/** A slice's length, such as "30 minutes", "4 hours" or "2 days", or "30 min", "4 h" and "2 d" when short. */
export function sliceLength(minutes: number, short = false): string {
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    return short ? `${String(days)} d` : `${String(days)} day${days === 1 ? "" : "s"}`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return short ? `${String(hours)} h` : `${String(hours)} hour${hours === 1 ? "" : "s"}`;
  }
  return short ? `${String(minutes)} min` : `${String(minutes)} minute${minutes === 1 ? "" : "s"}`;
}
