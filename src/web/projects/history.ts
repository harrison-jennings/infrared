import type {
  HistoryCommitView,
  HistoryHeartbeatView,
  HistoryIncidentView,
  HistoryMaintenanceView,
  HistoryOutsideView,
  HistoryReleaseView,
  HistoryScheduledView,
  IncidentProviderEvent,
  ProjectHistoryResponse,
} from "../../shared/api";
import { durationText, startOfDay } from "../incidents/format";

/*
 * What the project page shows of a project's history: its records as one timeline grouped into the
 * viewer's days, the activity strip's columns, and the words both use. Built only from the records
 * and calculated times; timing, never cause.
 */

/** The history's filters, in the order the page offers them. */
export const HISTORY_KINDS = [
  "commits",
  "deploys",
  "incidents",
  "heartbeats",
  "releases",
  "providers",
  "scheduled",
] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export const KIND_WORDS: Record<HistoryKind, string> = {
  commits: "Commits",
  deploys: "Deploys",
  incidents: "Incidents",
  heartbeats: "Heartbeats",
  releases: "Releases",
  providers: "Providers",
  scheduled: "Scheduled",
};

/** One row of the timeline, placed at when it began. */
export type HistoryEntry =
  | { type: "commit"; at: string; commit: HistoryCommitView }
  | { type: "outside"; at: string; outside: HistoryOutsideView }
  | { type: "incident"; at: string; incident: HistoryIncidentView }
  | { type: "release"; at: string; release: HistoryReleaseView }
  | { type: "provider"; at: string; event: IncidentProviderEvent }
  | { type: "scheduled"; at: string; scheduled: HistoryScheduledView }
  | { type: "heartbeat"; at: string; heartbeat: HistoryHeartbeatView }
  | { type: "maintenance"; at: string; window: HistoryMaintenanceView };

/** The filters a row shows under: a commit that deployed is a deploy too, and a heartbeat's incident is a heartbeat's. */
export function entryKinds(entry: HistoryEntry): HistoryKind[] {
  switch (entry.type) {
    case "commit": {
      const deploy = entry.commit.stages.deploy;
      const deployed = deploy === "passed" || deploy === "failed" || deploy === "running";
      return deployed ? ["commits", "deploys"] : ["commits"];
    }
    case "outside":
      return ["deploys"];
    case "incident":
      return entry.incident.kind === "heartbeat" ? ["incidents", "heartbeats"] : ["incidents"];
    case "heartbeat":
      return ["heartbeats"];
    case "release":
      return ["releases"];
    case "provider":
      return ["providers"];
    case "scheduled":
    case "maintenance":
      return ["scheduled"];
  }
}

/**
 * Every record as a timeline row, newest first. Something that began before the range (an incident
 * or provider event still going) is placed at the range's start.
 */
export function historyEntries(view: ProjectHistoryResponse): HistoryEntry[] {
  const clamp = (at: string) => (at < view.from ? view.from : at);
  const entries: HistoryEntry[] = [
    ...view.commits.map((commit) => ({ type: "commit" as const, at: commit.committedAt, commit })),
    ...view.outside.map((outside) => ({
      type: "outside" as const,
      at: outside.deployment.createdAt,
      outside,
    })),
    ...view.incidents.map((incident) => ({
      type: "incident" as const,
      at: clamp(incident.openedAt),
      incident,
    })),
    ...view.releases.map((release) => ({
      type: "release" as const,
      at: release.publishedAt,
      release,
    })),
    ...view.providerEvents.map((event) => ({
      type: "provider" as const,
      at: clamp(event.startedAt),
      event,
    })),
    ...view.scheduled.map((scheduled) => ({
      type: "scheduled" as const,
      at: scheduled.run.startedAt ?? scheduled.run.endedAt ?? view.to,
      scheduled,
    })),
    ...view.heartbeats.map((heartbeat) => ({
      type: "heartbeat" as const,
      at: heartbeat.due,
      heartbeat,
    })),
    ...view.maintenance.map((window) => ({
      type: "maintenance" as const,
      at: clamp(window.startsAt),
      window,
    })),
  ];
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}

/** How many rows each filter shows. */
export function kindCounts(entries: readonly HistoryEntry[]): Record<HistoryKind, number> {
  const counts = Object.fromEntries(HISTORY_KINDS.map((kind) => [kind, 0])) as Record<
    HistoryKind,
    number
  >;
  for (const entry of entries) for (const kind of entryKinds(entry)) counts[kind] += 1;
  return counts;
}

/** Rows grouped by the viewer's day, newest day first; each day keeps its rows newest first. */
export function groupByDay(
  entries: readonly HistoryEntry[],
): { start: number; entries: HistoryEntry[] }[] {
  const days: { start: number; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const start = startOfDay(Date.parse(entry.at));
    const last = days.at(-1);
    if (last?.start === start) last.entries.push(entry);
    else days.push({ start, entries: [entry] });
  }
  return days;
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** A day's heading: "Today" over "Mon 30 Nov", or "Wed 25 Nov" over "5 days ago". */
export function dayHeading(start: number, now: number): { title: string; detail: string } {
  const days = Math.round((startOfDay(now) - start) / 86_400_000);
  const date = WEEKDAY.format(start);
  if (days === 0) return { title: "Today", detail: date };
  if (days === 1) return { title: "Yesterday", detail: date };
  return { title: date, detail: `${String(days)} days ago` };
}

/** A span in seconds: "51 s", "2 min 51 s", or the minutes' words beyond an hour. */
export function secondsText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${String(whole)} s`;
  if (whole < 3600) {
    const rest = whole % 60;
    const minutes = Math.floor(whole / 60);
    return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`;
  }
  return durationText(whole / 60);
}

/** One day in the activity strip. */
export interface StripDay {
  /** The viewer's midnight. */
  start: number;
  deploys: { state: "passed" | "failed" | "running"; kind: "run" | "outside" }[];
  releases: string[];
  /**
   * Minutes any of the project's endpoints was in an incident that day, counting overlap once. A
   * heartbeat that didn't report isn't time down, so its incidents don't count.
   */
  downMinutes: number;
}

/** Minutes the spans cover between two times (in ms), counting any overlap once. */
function covered(spans: readonly { from: number; to: number }[], from: number, to: number): number {
  const clipped = spans
    .map((span) => ({ from: Math.max(from, span.from), to: Math.min(to, span.to) }))
    .filter((span) => span.to > span.from)
    .sort((a, b) => a.from - b.from);
  let total = 0;
  let reach = from;
  for (const span of clipped) {
    if (span.to <= reach) continue;
    total += span.to - Math.max(span.from, reach);
    reach = span.to;
  }
  return total / 60_000;
}

/** Each of the viewer's days from the range's start to today, oldest first. */
export function stripDays(view: ProjectHistoryResponse, now: number): StripDay[] {
  // The range starts at the viewer's midnight in today's offset; across a daylight-saving change
  // that's 11 PM the night before, so the first day is the one the range is mostly in.
  const first = startOfDay(Date.parse(view.from) + 12 * 3_600_000);
  const today = startOfDay(now);
  const starts: number[] = [];
  // Stepping a calendar day at a time keeps midnights right across daylight-saving changes.
  for (let day = new Date(first); day.getTime() <= today; day.setDate(day.getDate() + 1)) {
    starts.push(day.getTime());
  }
  const spans = view.incidents
    .filter((incident) => incident.kind === "monitor")
    .map((incident) => ({
      from: Date.parse(incident.openedAt),
      to: incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt),
    }));
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? startOfDay(start + 36 * 3_600_000);
    const inDay = (at: string) => {
      const ms = Date.parse(at);
      return ms >= start && ms < end;
    };
    return {
      start,
      deploys: view.deploys
        .filter((deploy) => inDay(deploy.at))
        .map((deploy) => ({ state: deploy.state, kind: deploy.kind })),
      releases: view.releases
        .filter((release) => inDay(release.publishedAt))
        .map((release) => release.tag),
      downMinutes: Math.round(covered(spans, start, Math.min(end, now))),
    };
  });
}

/** The most marks a strip day shows; past that it shows how many more. */
export const STRIP_MARKS = 4;

/** One mark on a strip day: a deploy's dot or a release's diamond. */
export type StripMark =
  | { kind: "deploy"; state: StripDay["deploys"][number]["state"]; from: "run" | "outside" }
  | { kind: "release"; tag: string };

/** Which marks show first when a day has more than fit: failures, releases, the rest. */
function markRank(mark: StripMark): number {
  if (mark.kind === "release") return 1;
  if (mark.state === "failed") return 0;
  if (mark.from === "outside") return 2;
  return mark.state === "running" ? 3 : 4;
}

/**
 * A day's marks, at most `cap` of them, failures first, and how many more it had. A busy day keeps
 * the strip's height; its tooltip and the history below still count every one.
 */
export function stripMarks(
  day: StripDay,
  cap: number = STRIP_MARKS,
): { marks: StripMark[]; more: number } {
  const all: StripMark[] = [
    ...day.deploys.map((deploy): StripMark => ({
      kind: "deploy",
      state: deploy.state,
      from: deploy.kind,
    })),
    ...day.releases.map((tag): StripMark => ({ kind: "release", tag })),
  ];
  // A stable sort keeps each kind in the day's order.
  all.sort((a, b) => markRank(a) - markRank(b));
  return { marks: all.slice(0, cap), more: Math.max(0, all.length - cap) };
}

/** A strip day's summary, for its tooltip and screen readers. */
export function stripDayWords(day: StripDay, now: number): string {
  const parts: string[] = [];
  const deploys = day.deploys.length;
  if (deploys > 0) {
    const failed = day.deploys.filter((deploy) => deploy.state === "failed").length;
    const outside = day.deploys.filter((deploy) => deploy.kind === "outside").length;
    let words = `${String(deploys)} ${deploys === 1 ? "deploy" : "deploys"}`;
    if (failed > 0) words += `, ${String(failed)} failed`;
    if (outside > 0) words += `, ${String(outside)} not from a commit`;
    parts.push(words);
  }
  for (const tag of day.releases) parts.push(`Released ${tag}`);
  if (day.downMinutes > 0) parts.push(`${durationText(day.downMinutes)} down`);
  const { title } = dayHeading(day.start, now);
  return [title, ...(parts.length === 0 ? ["Nothing recorded"] : parts)].join(" · ");
}

/** What a heartbeat did, as a row's title: "Session cleanup didn't report". */
export function heartbeatDid(label: string, failed: boolean): string {
  return failed ? `${label} reported a failure` : `${label} didn’t report`;
}

/** A heartbeat incident's title: what it did, and once over, how long until it recovered. */
export function heartbeatIncidentTitle(incident: HistoryIncidentView, minutes: number): string {
  const did = heartbeatDid(incident.monitorLabel, incident.openingReason === "reported_failure");
  return incident.recoveredAt === null
    ? did
    : `${did}, and recovered after ${durationText(minutes)}`;
}

/** Why a missed or failed time opened no incident of its own. */
export const HEARTBEAT_CONTEXT: Record<HistoryHeartbeatView["context"], string> = {
  incident: "During its incident",
  maintenance: "In maintenance, so no incident",
  streak: "Not enough in a row to open an incident",
};
