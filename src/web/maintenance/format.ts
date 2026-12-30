import type { MaintenanceWindowView } from "../../shared/api";
import { durationText } from "../incidents/format";

const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const MINUTE_MS = 60_000;

/** The viewer's time zone, such as "AEDT (UTC+11)", for the form to say which times it means. */
export function timeZoneLabel(at = new Date()): string {
  const name =
    new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value ?? "";
  const offset = -at.getTimezoneOffset();
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  const utc = `UTC${offset < 0 ? "−" : "+"}${String(hours)}${minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`}`;
  return name === "" || name.startsWith("GMT") || name.startsWith("UTC") ? utc : `${name} (${utc})`;
}

/** A window's day, such as "Sat 29 Nov", or the two days when it spans midnight. */
export function windowDay(window: Pick<MaintenanceWindowView, "startsAt" | "endsAt">): string {
  const start = new Date(window.startsAt);
  const end = new Date(Date.parse(window.endsAt) - 1);
  const first = DAY.format(start);
  const last = DAY.format(end);
  return first === last ? first : `${first} – ${last}`;
}

/** A window's times, such as "2:00 – 3:00 AM" or "11:54 PM – 12:39 AM". */
export function windowTimes(window: Pick<MaintenanceWindowView, "startsAt" | "endsAt">): string {
  const start = new Date(window.startsAt);
  const end = new Date(window.endsAt);
  // Within a day the locale can share the AM or PM; across midnight its range would repeat both
  // dates, which the day label already gives.
  return DAY.format(start) === DAY.format(new Date(end.getTime() - 1))
    ? CLOCK.formatRange(start, end)
    : `${CLOCK.format(start)} – ${CLOCK.format(end)}`;
}

/** How long a window lasts, such as "45 min" or "1h 30min". */
export function windowLength(window: Pick<MaintenanceWindowView, "startsAt" | "endsAt">): string {
  return durationText((Date.parse(window.endsAt) - Date.parse(window.startsAt)) / MINUTE_MS);
}

/** How a completed window went: "Ended 5 min early", or "Ran to time". */
export function windowOutcome(
  window: Pick<MaintenanceWindowView, "endsAt" | "plannedEndsAt">,
): string {
  const early = (Date.parse(window.plannedEndsAt) - Date.parse(window.endsAt)) / MINUTE_MS;
  return early >= 1 ? `Ended ${durationText(early)} early` : "Ran to time";
}

/** A time on the viewer's clock, such as "11:30 PM". */
export function clock(iso: string): string {
  return CLOCK.format(new Date(iso));
}

/** The date and time inputs' values for a moment on the viewer's clock. */
export function localInputs(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  const local = new Date(at.getTime() - at.getTimezoneOffset() * MINUTE_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** The moment the date and time inputs name on the viewer's clock, or null when they're incomplete. */
export function fromLocalInputs(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const at = new Date(`${date}T${time}`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** Windows in progress, upcoming and completed, in the order each list shows them. */
export function sortWindows(windows: readonly MaintenanceWindowView[]): {
  active: MaintenanceWindowView[];
  upcoming: MaintenanceWindowView[];
  completed: MaintenanceWindowView[];
} {
  const by = (status: MaintenanceWindowView["status"]) =>
    windows.filter((window) => window.status === status);
  return {
    active: by("active").sort((a, b) => a.endsAt.localeCompare(b.endsAt)),
    upcoming: by("upcoming").sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    completed: by("completed").sort((a, b) => b.startsAt.localeCompare(a.startsAt)),
  };
}

/** Minutes of maintenance (across monitors) on each day starting at `dayStarts`. */
export function maintenanceByDay(
  windows: readonly MaintenanceWindowView[],
  dayStarts: readonly number[],
  now: number,
  include: (monitorId: string) => boolean = () => true,
): number[] {
  return dayStarts.map((start) => {
    const end = new Date(start).setDate(new Date(start).getDate() + 1);
    return windows.reduce((sum, window) => {
      const from = Math.max(start, Date.parse(window.startsAt));
      const to = Math.min(end, Date.parse(window.endsAt), now);
      if (to <= from) return sum;
      const monitors = window.monitorIds.filter(include).length;
      return sum + ((to - from) / MINUTE_MS) * monitors;
    }, 0);
  });
}

/** "2 monitors are", "1 monitor and 1 heartbeat are", "1 heartbeat is". */
export function chosenWords(monitors: number, heartbeats: number): string {
  const part = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${String(n)} ${one}s`);
  const parts = [
    ...(monitors === 0 ? [] : [part(monitors, "monitor")]),
    ...(heartbeats === 0 ? [] : [part(heartbeats, "heartbeat")]),
  ];
  return `${parts.join(" and ")} ${monitors + heartbeats === 1 ? "is" : "are"}`;
}
