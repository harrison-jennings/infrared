import type { IncidentSummary } from "../../shared/api";

/** A duration in minutes as number-and-unit parts: 98 → [1, "h"], [38, "min"]. */
export function durationParts(minutes: number): [number, string][] {
  const total = Math.max(0, Math.round(minutes));
  if (total < 1) return [[0, "min"]];
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const rest = total % 60;
  if (days > 0)
    return hours > 0
      ? [
          [days, "d"],
          [hours, "h"],
        ]
      : [[days, "d"]];
  if (hours > 0)
    return rest > 0
      ? [
          [hours, "h"],
          [rest, "min"],
        ]
      : [[hours, "h"]];
  return [[rest, "min"]];
}

/** The same as plain text: "1h 38min", "14 min" or "2d 4h". */
export function durationText(minutes: number): string {
  const parts = durationParts(minutes);
  if (parts.length === 1 && parts[0]?.[1] === "min") return `${String(parts[0][0])} min`;
  return parts.map(([value, unit]) => `${String(value)}${unit}`).join(" ");
}

/** How long an incident lasted, or has lasted so far, in minutes. */
export function incidentMinutes(incident: IncidentSummary, now: number): number {
  const end = incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt);
  return Math.max(0, (end - Date.parse(incident.openedAt)) / 60_000);
}

export function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export interface DayDowntime {
  start: number;
  minutes: number;
  incidents: IncidentSummary[];
  /** Minutes of maintenance across monitors that day, shown beside downtime but never counted. */
  maintenance?: number;
}

/** Minutes in incidents for each of the last `days` days, by the day each incident opened. */
export function downtimeByDay(
  incidents: readonly IncidentSummary[],
  days: number,
  now: number,
): DayDowntime[] {
  const today = startOfDay(now);
  const result: DayDowntime[] = Array.from({ length: days }, (_, index) => ({
    start: new Date(today).setDate(new Date(today).getDate() - (days - 1 - index)),
    minutes: 0,
    incidents: [],
  }));
  for (const incident of incidents) {
    const day = startOfDay(Date.parse(incident.openedAt));
    const slot = result.find((entry) => entry.start === day);
    if (slot === undefined) continue;
    slot.minutes += incidentMinutes(incident, now);
    slot.incidents.push(incident);
  }
  return result;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}
