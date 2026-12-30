/*
 * Five-field cron (minute, hour, day of month, month, day of week) evaluated in an IANA time zone,
 * for heartbeats' due times. Fields are numbers, ranges, steps, lists and stars, as declared
 * schedules take them; names such as MON aren't. As cron does, when both the day of month and the
 * day of week are restricted, a day matching either is due.
 *
 * Clock changes: a time a clock change skips is due an hour on (02:30 on the morning clocks go
 * forward at 02:00 is due at 03:30), and a time it repeats is due the first time round.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The furthest any time zone is from UTC, with a margin. */
const MAX_OFFSET_MS = 15 * HOUR_MS;

export interface Cron {
  /** Ascending. */
  minutes: readonly number[];
  /** Ascending. */
  hours: readonly number[];
  days: ReadonlySet<number>;
  /** 1 to 12. */
  months: ReadonlySet<number>;
  /** 0 (Sunday) to 6; 7 is read as Sunday too. */
  weekdays: ReadonlySet<number>;
  /** Whether the day of month field was a star (such as `*` or `*\/2`), as cron reads it. */
  anyDay: boolean;
  /** Whether the day of week field was a star. */
  anyWeekday: boolean;
}

/** One field's values, or null when it isn't valid for the range. */
function parseField(text: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
    if (match === null) return null;
    const [, base, from, to, step] = match;
    const start = base === "*" ? min : Number(from);
    const end =
      base === "*" ? max : to === undefined ? (step === undefined ? start : max) : Number(to);
    const by = step === undefined ? 1 : Number(step);
    if (start < min || end > max || start > end || by < 1) return null;
    for (let value = start; value <= end; value += by) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}

/** A cron expression's fields, or null when it isn't five valid plain fields. */
export function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = fields;
  const minutes = parseField(minute, 0, 59);
  const hours = parseField(hour, 0, 23);
  const days = parseField(day, 1, 31);
  const months = parseField(month, 1, 12);
  const weekdays = parseField(weekday, 0, 7);
  if (minutes === null || hours === null || days === null || months === null || weekdays === null) {
    return null;
  }
  return {
    minutes,
    hours,
    days: new Set(days),
    months: new Set(months),
    weekdays: new Set(weekdays.map((value) => value % 7)),
    anyDay: day.startsWith("*"),
    anyWeekday: weekday.startsWith("*"),
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

/** How far a time zone's clocks are ahead of UTC at an instant, in milliseconds. */
export function offsetAt(instant: number, timeZone: string | null): number {
  if (timeZone === null) return 0;
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const wall = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    (parts.hour ?? 0) % 24,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in a time zone. `wall` is the wall time written as if it
 * were UTC. A skipped time is an hour on; a repeated one is its first occurrence.
 */
function instantOf(wall: number, timeZone: string | null): number {
  if (timeZone === null) return wall;
  const before = wall - offsetAt(wall - MAX_OFFSET_MS, timeZone);
  const after = wall - offsetAt(wall + MAX_OFFSET_MS, timeZone);
  const valid = [before, after].filter((instant) => instant + offsetAt(instant, timeZone) === wall);
  return valid.length === 0 ? before : Math.min(...valid);
}

function dayMatches(cron: Cron, wallDay: number): boolean {
  const date = new Date(wallDay);
  if (!cron.months.has(date.getUTCMonth() + 1)) return false;
  const day = cron.days.has(date.getUTCDate());
  const weekday = cron.weekdays.has(date.getUTCDay());
  if (cron.anyDay) return weekday;
  if (cron.anyWeekday) return day;
  return day || weekday;
}

/** The furthest any search looks: past a year, a cron that hasn't matched never will often. */
const MAX_SCAN_DAYS = 400;

/**
 * Due times after `after` and up to `upTo` (both instants), newest first, at most `limit`.
 */
export function dueTimesBefore(
  cron: Cron,
  timeZone: string | null,
  after: number,
  upTo: number,
  limit: number,
): number[] {
  const found: number[] = [];
  const first = Math.floor((upTo + offsetAt(upTo, timeZone)) / DAY_MS) * DAY_MS + DAY_MS;
  const last = Math.floor((after + offsetAt(after, timeZone)) / DAY_MS) * DAY_MS - DAY_MS;
  for (
    let day = first, scanned = 0;
    day >= last && scanned <= MAX_SCAN_DAYS && found.length < limit;
    day -= DAY_MS, scanned++
  ) {
    if (!dayMatches(cron, day)) continue;
    const times: number[] = [];
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const instant = instantOf(day + hour * HOUR_MS + minute * MINUTE_MS, timeZone);
        if (instant > after && instant <= upTo) times.push(instant);
      }
    }
    found.push(...times.sort((a, b) => b - a));
  }
  return [...new Set(found)].sort((a, b) => b - a).slice(0, limit);
}

/** Due times after `after` and up to `upTo`, oldest first, at most `limit`. */
export function dueTimesAfter(
  cron: Cron,
  timeZone: string | null,
  after: number,
  upTo: number,
  limit: number,
): number[] {
  const found: number[] = [];
  const first = Math.floor((after + offsetAt(after, timeZone)) / DAY_MS) * DAY_MS - DAY_MS;
  const last = Math.floor((upTo + offsetAt(upTo, timeZone)) / DAY_MS) * DAY_MS + DAY_MS;
  for (
    let day = first, scanned = 0;
    day <= last && scanned <= MAX_SCAN_DAYS && found.length < limit + 48;
    day += DAY_MS, scanned++
  ) {
    if (!dayMatches(cron, day)) continue;
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const instant = instantOf(day + hour * HOUR_MS + minute * MINUTE_MS, timeZone);
        if (instant > after && instant <= upTo) found.push(instant);
      }
    }
  }
  return [...new Set(found)].sort((a, b) => a - b).slice(0, limit);
}

/** The newest due time at or before an instant, looking back at most `lookback` ms; else null. */
export function latestDue(
  cron: Cron,
  timeZone: string | null,
  at: number,
  lookback: number,
): number | null {
  return dueTimesBefore(cron, timeZone, at - lookback, at, 1)[0] ?? null;
}

/** The first due time after an instant, looking ahead at most `lookahead` ms; else null. */
export function nextDue(
  cron: Cron,
  timeZone: string | null,
  at: number,
  lookahead: number,
): number | null {
  return dueTimesAfter(cron, timeZone, at, at + lookahead, 1)[0] ?? null;
}

/**
 * The shortest and longest gaps between due times over the year from `from`, or null when it's due
 * less than twice. Stops early once a gap is shorter than `shortest`, which is reported as found.
 */
export function cronGaps(
  cron: Cron,
  timeZone: string | null,
  from: number,
  shortest: number,
): { min: number; max: number } | null {
  let previous: number | null = null;
  let min = Infinity;
  let max = 0;
  let cursor = from;
  const end = from + 366 * DAY_MS;
  while (cursor < end) {
    const batch = dueTimesAfter(cron, timeZone, cursor, Math.min(end, cursor + 8 * DAY_MS), 5_000);
    for (const time of batch) {
      if (previous !== null) {
        const gap = time - previous;
        min = Math.min(min, gap);
        max = Math.max(max, gap);
        if (min < shortest) return { min, max };
      }
      previous = time;
    }
    cursor = batch.length === 5_000 ? (batch.at(-1) ?? end) : Math.min(end, cursor + 8 * DAY_MS);
  }
  if (previous === null || min === Infinity) return null;
  return { min, max };
}
