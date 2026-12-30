import type {
  HeartbeatStatsResponse,
  MonitorStatsResponse,
  MonitorSummary,
} from "../../shared/api";
import { heartbeatTally, scheduleText } from "../controlroom/heartbeat-words";

/** A share from 0 to 1 as a percentage with three decimals, or empty when unknown. */
function percent(share: number | null): string {
  return share === null ? "" : (share * 100).toFixed(3);
}

/**
 * One CSV field, quoted when it needs to be. Text that a spreadsheet would read as a formula gets a
 * leading apostrophe, so opening the file can never run anything.
 */
function field(value: string | number | null): string {
  const raw = value === null ? "" : String(value);
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const CSV_HEADINGS = [
  "Monitor",
  "Host",
  "Project",
  "From (UTC)",
  "To (UTC)",
  "Availability %",
  "Checks passed %",
  "Checks",
  "Failed checks",
  "Incidents",
  "Minutes in an incident",
  "Median response ms",
  "95th percentile ms",
] as const;

/** Run IDs ("2026-11-21T12:07Z") as full ISO times. */
function iso(runId: string): string {
  return new Date(runId).toISOString();
}

/**
 * Each enabled monitor's figures over a window, one row each, as CSV. Monitors without stats (not
 * enabled) are left out.
 */
export function statsCsv(monitors: readonly MonitorSummary[], stats: MonitorStatsResponse): string {
  const byId = new Map(stats.monitors.map((entry) => [entry.monitorId, entry]));
  const from = stats.monitors[0]?.buckets[0]?.start;
  const to = new Date(Date.parse(stats.end) + 60_000).toISOString();
  const rows = monitors.flatMap((monitor) => {
    const entry = byId.get(monitor.id);
    if (entry === undefined) return [];
    return [
      [
        monitor.label,
        new URL(monitor.url).host,
        monitor.projectLabel,
        from === undefined ? "" : iso(from),
        to,
        percent(entry.availability),
        percent(entry.uptime),
        entry.checks,
        entry.failures,
        entry.incidents,
        entry.downMinutes,
        entry.medianMs,
        entry.p95Ms,
      ],
    ];
  });
  return [CSV_HEADINGS, ...rows].map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}

export const HEARTBEAT_CSV_HEADINGS = [
  "Heartbeat",
  "Project",
  "Runs on",
  "Schedule",
  "From (UTC)",
  "To (UTC)",
  "On time %",
  "Times due",
  "On time",
  "Late",
  "Missed",
  "Failed",
  "Incidents",
] as const;

/**
 * Each heartbeat's figures over a window, one row each, as CSV: how many times it was due and how
 * each went. Separate from the monitors' file, since a heartbeat has no availability.
 */
export function heartbeatsCsv(stats: HeartbeatStatsResponse): string {
  const to = new Date(Date.parse(stats.end) + 60_000).toISOString();
  const rows = stats.heartbeats.map((entry) => {
    const tally = heartbeatTally(entry.counts);
    return [
      entry.label,
      entry.projectLabel,
      entry.nodeLabel,
      entry.cron === null ? scheduleText(entry) : `${entry.cron} (${scheduleText(entry)})`,
      iso(stats.from),
      to,
      percent(tally.share),
      tally.due,
      tally.onTime,
      tally.late,
      tally.missed,
      tally.failed,
      entry.incidents,
    ];
  });
  return (
    [HEARTBEAT_CSV_HEADINGS, ...rows].map((row) => row.map(field).join(",")).join("\r\n") + "\r\n"
  );
}
