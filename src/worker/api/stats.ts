import type { CheckRecord, MonitorStats, StatsBucket, StatsWindow } from "../../shared/api";
import {
  addSummaries,
  emptySummary,
  estimateQuantile,
  type LatencySummary,
  summarise,
} from "../../shared/latency";
import { checksSinceForMonitors } from "../db/checks";
import { type IncidentSpan, incidentSpans } from "../db/incidents";
import { maintenanceSpans } from "../db/maintenance";
import { bucketOf, readRollups, type RollupRow } from "../db/rollups";

/** How each window is sliced: a minute at a time from raw checks, or from 15-minute rollups. */
export const WINDOWS: Record<StatsWindow, { slices: number; minutes: number }> = {
  "1h": { slices: 60, minutes: 1 },
  "24h": { slices: 96, minutes: 15 },
  "7d": { slices: 84, minutes: 120 },
  "30d": { slices: 30, minutes: 1440 },
  "90d": { slices: 90, minutes: 1440 },
};

const MINUTE_MS = 60_000;

function runIdAt(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16)}Z`;
}

/** The largest UTC offset any time zone uses, in minutes. */
const MAX_UTC_OFFSET = 14 * 60;

/**
 * A viewer's UTC offset in minutes east of UTC (AEDT is 660), from a query value. Offsets are
 * multiples of 15 minutes, so slices still hold whole 15-minute rollups. Null when it isn't valid.
 */
export function parseUtcOffset(value: string | undefined): number | null {
  if (value === undefined || value === "") return 0;
  if (!/^-?\d{1,3}$/.test(value)) return null;
  const minutes = Number(value);
  return Math.abs(minutes) <= MAX_UTC_OFFSET && minutes % 15 === 0 ? minutes : null;
}

/**
 * The start of each slice, oldest first, with the last slice containing `end`. Slices line up with
 * the viewer's clock, so a day-long slice runs from their midnight to the next.
 */
export function sliceStarts(window: StatsWindow, end: string, utcOffset = 0): string[] {
  const { slices, minutes } = WINDOWS[window];
  const size = minutes * MINUTE_MS;
  const offset = utcOffset * MINUTE_MS;
  const endMs = Date.parse(window === "24h" ? bucketOf(end) : end);
  const last = Math.floor((endMs + offset) / size) * size - offset;
  return Array.from({ length: slices }, (_, index) => runIdAt(last - (slices - 1 - index) * size));
}

interface Accumulator {
  checks: number;
  failures: number;
  latency: LatencySummary;
  /** Every passing latency, when slices come from raw checks; exact quantiles then replace estimates. */
  exact: number[] | null;
  lastFailure: StatsBucket["lastFailure"];
}

function empty(): Accumulator {
  return { checks: 0, failures: 0, latency: emptySummary(), exact: null, lastFailure: null };
}

/** The nearest-rank quantile of raw latencies. */
function exactQuantile(latencies: readonly number[], q: number): number | null {
  if (latencies.length === 0) return null;
  const sorted = [...latencies].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] ?? null;
}

function quantile(slice: Pick<Accumulator, "latency" | "exact">, q: number): number | null {
  return slice.exact === null ? estimateQuantile(slice.latency, q) : exactQuantile(slice.exact, q);
}

/** Rollups (or single checks as one-row rollups) added into their slices. */
function accumulate(
  starts: readonly string[],
  minutes: number,
  rows: readonly RollupRow[],
  raw: readonly CheckRecord[] | null,
): Accumulator[] {
  const slices = starts.map(empty);
  if (raw !== null) {
    const first = Date.parse(starts[0] ?? "");
    for (const slice of slices) slice.exact = [];
    for (const check of raw) {
      if (check.outcome !== "success" || check.latencyMs === null) continue;
      const index = Math.floor((Date.parse(check.runId) - first) / (minutes * MINUTE_MS));
      slices[index]?.exact?.push(check.latencyMs);
    }
  }
  const first = Date.parse(starts[0] ?? "");
  for (const row of rows) {
    const index = Math.floor((Date.parse(row.bucket) - first) / (minutes * MINUTE_MS));
    const slice = slices[index];
    if (slice === undefined) continue;
    slice.checks += row.checks;
    slice.failures += row.failures;
    slice.latency = addSummaries(slice.latency, row.latency);
    // Rows arrive oldest first, so the last failure seen is the most recent.
    if (row.lastFailure !== null) slice.lastFailure = row.lastFailure;
  }
  return slices;
}

function asRollup(check: CheckRecord): RollupRow {
  return {
    bucket: check.runId,
    checks: 1,
    failures: check.outcome === "failure" ? 1 : 0,
    latency:
      check.outcome === "success" && check.latencyMs !== null
        ? summarise([check.latencyMs])
        : emptySummary(),
    lastFailure:
      check.outcome === "failure" && check.failureReason !== null
        ? { reason: check.failureReason, statusCode: check.statusCode }
        : null,
  };
}

/** Minutes the spans cover between `from` and `to` (both in ms), counting any overlap once. */
export function coveredMinutes(spans: readonly IncidentSpan[], from: number, to: number): number {
  const clipped = spans
    .map((span) => [
      Math.max(from, Date.parse(span.openedAt)),
      Math.min(to, span.recoveredAt === null ? to : Date.parse(span.recoveredAt)),
    ])
    .filter(([start = 0, finish = 0]) => finish > start)
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));
  let covered = 0;
  let reach = from;
  for (const [start = 0, finish = 0] of clipped) {
    if (finish <= reach) continue;
    covered += finish - Math.max(start, reach);
    reach = finish;
  }
  return Math.round((covered / MINUTE_MS) * 10) / 10;
}

interface WindowShape {
  starts: readonly string[];
  minutes: number;
  /** The end of the window's last cycle, in ms. */
  endMs: number;
}

function toStats(
  monitorId: string,
  window: WindowShape,
  slices: Accumulator[],
  /** When the monitor's first data in the window starts, if it has any. */
  firstData: string | undefined,
  spans: readonly IncidentSpan[],
  maintenance: readonly IncidentSpan[] = [],
): MonitorStats {
  const { starts, minutes, endMs } = window;
  // Time in maintenance is left out, and so is any part of an incident inside it: the union of
  // both, less the maintenance, is the time in an incident outside it.
  const both = [...spans, ...maintenance];
  const outside = (from: number, to: number) => {
    const inMaintenance = coveredMinutes(maintenance, from, to);
    return {
      maintenance: inMaintenance,
      down: Math.max(0, Math.round((coveredMinutes(both, from, to) - inMaintenance) * 10) / 10),
    };
  };
  const allExact = slices.every((slice) => slice.exact !== null);
  const total = {
    checks: slices.reduce((sum, slice) => sum + slice.checks, 0),
    failures: slices.reduce((sum, slice) => sum + slice.failures, 0),
    latency: slices.reduce((sum, slice) => addSummaries(sum, slice.latency), emptySummary()),
    exact: allExact ? slices.flatMap((slice) => slice.exact ?? []) : null,
  };
  // Availability counts from the first data, so a monitor added mid-window isn't up before it existed.
  const observedFrom = firstData === undefined ? endMs : Date.parse(firstData);
  const whole = outside(observedFrom, endMs);
  const observed = (endMs - observedFrom) / MINUTE_MS - whole.maintenance;
  const downMinutes = whole.down;
  const windowFrom = Date.parse(starts[0] ?? "");
  return {
    monitorId,
    checks: total.checks,
    failures: total.failures,
    uptime: total.checks === 0 ? null : (total.checks - total.failures) / total.checks,
    availability:
      total.checks === 0 || observed <= 0 ? null : Math.max(0, 1 - downMinutes / observed),
    downMinutes,
    maintenanceMinutes: whole.maintenance,
    incidents: spans.filter(
      (span) =>
        Date.parse(span.openedAt) < endMs &&
        (span.recoveredAt === null || Date.parse(span.recoveredAt) > windowFrom),
    ).length,
    medianMs: quantile(total, 0.5),
    p95Ms: quantile(total, 0.95),
    buckets: slices.map((slice, index) => {
      const start = Date.parse(starts[index] ?? "");
      const time = outside(
        Math.max(start, observedFrom),
        Math.min(start + minutes * MINUTE_MS, endMs),
      );
      return {
        start: starts[index] ?? "",
        minutes,
        checks: slice.checks,
        failures: slice.failures,
        medianMs: quantile(slice, 0.5),
        p95Ms: quantile(slice, 0.95),
        lastFailure: slice.lastFailure,
        downMinutes: time.down,
        maintenanceMinutes: time.maintenance,
      };
    }),
  };
}

/**
 * Each monitor's checks and incidents over `window`, ending at the cycle `end`, with slices on the
 * viewer's clock (`utcOffset` minutes east of UTC). The 1-hour window reads raw checks (60 rows a
 * monitor); longer windows read 15-minute rollups (96 a day, so 8,640 a monitor over 90 days).
 */
export async function monitorStats(
  db: D1Database,
  monitorIds: readonly string[],
  window: StatsWindow,
  end: string,
  utcOffset = 0,
): Promise<MonitorStats[]> {
  const starts = sliceStarts(window, end, utcOffset);
  const { minutes } = WINDOWS[window];
  const from = starts[0] ?? end;
  // The window runs to the end of its last cycle's minute.
  const endMs = Date.parse(end) + MINUTE_MS;
  const shape: WindowShape = { starts, minutes, endMs };
  const until = new Date(endMs).toISOString();
  const spansFor = Promise.all([
    incidentSpans(db, monitorIds, from, until),
    maintenanceSpans(db, monitorIds, from, until),
  ]);
  if (window === "1h") {
    const [raw, [spans, maintenance]] = await Promise.all([
      checksSinceForMonitors(db, monitorIds, from),
      spansFor,
    ]);
    return monitorIds.map((id) => {
      const checks = raw.get(id) ?? [];
      return toStats(
        id,
        shape,
        accumulate(starts, minutes, checks.map(asRollup), checks),
        earliest(checks.map((check) => check.runId)),
        spans.get(id) ?? [],
        maintenance.get(id) ?? [],
      );
    });
  }
  const [rollups, [spans, maintenance]] = await Promise.all([
    readRollups(db, monitorIds, from),
    spansFor,
  ]);
  return monitorIds.map((id) => {
    const rows = rollups.get(id) ?? [];
    return toStats(
      id,
      shape,
      accumulate(starts, minutes, rows, null),
      earliest(rows.map((row) => row.bucket)),
      spans.get(id) ?? [],
      maintenance.get(id) ?? [],
    );
  });
}

function earliest(times: readonly string[]): string | undefined {
  return times.reduce<string | undefined>(
    (first, time) => (first === undefined || time < first ? time : first),
    undefined,
  );
}
