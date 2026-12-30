import type {
  HeartbeatCounts,
  HeartbeatDetailResponse,
  HeartbeatLineView,
  HeartbeatRunView,
  HeartbeatShownState,
} from "../../shared/api";
import { formatUptime } from "../monitors/format";
import type { HeartbeatRunState } from "../../shared/heartbeats";
import { ageText, runDuration, scheduleWords } from "../topology/delivery-words";
import { clockOrDay } from "../topology/provider-words";

/* A heartbeat's panel in words, from fixed templates. */

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** A time as a clock time today, or with its date otherwise: "3:17 AM", "Dec 7, 1:17 AM". */
export function dayAndClock(iso: string, now: number): string {
  const at = Date.parse(iso);
  return sameDay(at, now) ? CLOCK.format(at) : `${DAY.format(at)}, ${CLOCK.format(at)}`;
}

/**
 * Each run's label in the panel's list: its date, with its time where it shares that date with
 * another run (a heartbeat due more than once a day).
 */
export function runLabels(runs: readonly HeartbeatRunView[]): string[] {
  const days = runs.map((run) => new Date(Date.parse(run.due)).toDateString());
  return runs.map((run, index) => {
    const at = Date.parse(run.due);
    const shared = days.filter((day) => day === days[index]).length > 1;
    return shared ? `${DAY.format(at)}, ${CLOCK.format(at)}` : DAY.format(at);
  });
}

/** Each run's mark under the strip: the day of the month, only on a day's first run. */
export function stripLabels(runs: readonly HeartbeatRunView[]): string[] {
  return runs.map((run, index) => {
    const at = new Date(Date.parse(run.due));
    const previous = runs[index - 1];
    return previous !== undefined && sameDay(Date.parse(previous.due), at.getTime())
      ? ""
      : String(at.getDate());
  });
}

const RUN_WORDS: Record<HeartbeatRunState, string> = {
  passed: "On time",
  late: "Late",
  missed: "Missed",
  failed: "Failed",
  running: "Started",
};

/** A stored run's heart: a run that passed on time "ran". */
export function heartOf(state: HeartbeatRunState): HeartbeatShownState {
  return state === "passed" ? "ran" : state;
}

function durationOf(run: HeartbeatRunView): number | null {
  return run.startedAt === null || run.endedAt === null
    ? null
    : Date.parse(run.endedAt) - Date.parse(run.startedAt);
}

/** "13 of 14 reported · 12 on time · usually 1.4 s", counted from the runs given. */
export function runsSummary(runs: readonly HeartbeatRunView[]): string {
  const settled = runs.filter((run) => run.state !== "running");
  const reported = settled.filter((run) => run.state !== "missed").length;
  const onTime = settled.filter((run) => run.state === "passed").length;
  const durations = runs
    .map(durationOf)
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);
  const median = durations[Math.floor(durations.length / 2)];
  return [
    `${String(reported)} of ${String(settled.length)} reported`,
    `${String(onTime)} on time`,
    ...(median === undefined ? [] : [`usually ${runDuration(median)}`]),
  ].join(" · ");
}

/** What a run did: "On time · 1.4 s", "Late · reported 3:41 am", "Missed". */
export function runWords(run: HeartbeatRunView, now: number): string {
  const took = durationOf(run);
  return [
    RUN_WORDS[run.state],
    run.state === "late" && run.endedAt !== null
      ? `reported ${clockOrDay(run.endedAt, now)}`
      : null,
    took === null ? null : runDuration(took),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** Its newest report: "Passed · 3:17 am", "Started · 2 min ago"; "None yet" before the first. */
export function lastReport(runs: readonly HeartbeatRunView[], now: number): string {
  for (const run of [...runs].reverse()) {
    if (run.endedAt !== null) {
      return `${run.state === "failed" ? "Failed" : "Passed"} · ${clockOrDay(run.endedAt, now)}`;
    }
    if (run.startedAt !== null) return `Started · ${clockOrDay(run.startedAt, now)}`;
  }
  return "None yet";
}

/** "Daily 03:17 · UTC" for a cron, or "Every 6 h after its last pass". */
export function scheduleText(
  heartbeat: Pick<HeartbeatDetailResponse, "cron" | "timezone" | "everyMinutes">,
): string {
  if (heartbeat.cron !== null) {
    // Beside the cron as written, a schedule with no words for it says only its time zone.
    const words = scheduleWords(heartbeat.cron, heartbeat.timezone);
    return words.startsWith(`${heartbeat.cron} · `)
      ? words.slice(heartbeat.cron.length + 3)
      : words;
  }
  const minutes = heartbeat.everyMinutes ?? 0;
  const every =
    minutes % 1_440 === 0
      ? `${String(minutes / 1_440)} d`
      : minutes % 60 === 0
        ? `${String(minutes / 60)} h`
        : `${String(minutes)} min`;
  return `Every ${every} after its last pass`;
}

/** A heartbeat's newest run on the Monitors page: "Missed" with "due 3:17 AM" beneath. */
export function rowState(
  line: HeartbeatLineView,
  now: number,
): {
  tone: "operational" | "suspect" | "outage" | "running" | "none";
  word: string;
  detail: string;
} {
  const due = line.due === null ? "" : clockOrDay(line.due, now);
  switch (line.state) {
    case "ran":
      return {
        tone: "operational",
        word: "Reported",
        detail: line.durationMs === null ? due : `${due} · ${runDuration(line.durationMs)}`,
      };
    case "late":
      return {
        tone: "suspect",
        word: "Late",
        detail: `reported ${clockOrDay(line.at ?? "", now)}`,
      };
    case "missed":
      return { tone: "outage", word: "Missed", detail: `due ${due}` };
    case "failed":
      return { tone: "outage", word: "Failed", detail: `due ${due}` };
    case "running":
      return { tone: "running", word: "Started", detail: `${ageText(line.at ?? "", now)} ago` };
    case "waiting":
      return { tone: "none", word: "Waiting", detail: "not reported yet" };
  }
}

/** Its runs of the last 14 days: "92.85%" on time, and "13 of 14 reported". */
export function onTimeWords(counts: Pick<HeartbeatCounts, "settled" | "reported" | "onTime">): {
  share: string;
  reported: string;
} {
  if (counts.settled === 0) return { share: "—", reported: "None yet" };
  return {
    share: formatUptime(counts.onTime / counts.settled),
    reported: `${String(counts.reported)} of ${String(counts.settled)} reported`,
  };
}

/** A period's times due split by how each went, for the summary and the export. */
export function heartbeatTally(counts: HeartbeatCounts): {
  due: number;
  onTime: number;
  late: number;
  missed: number;
  failed: number;
  /** On time of due, 0 to 1; null when nothing was due. */
  share: number | null;
} {
  return {
    due: counts.settled,
    onTime: counts.onTime,
    late: counts.reported - counts.onTime - counts.failed,
    missed: counts.settled - counts.reported,
    failed: counts.failed,
    share: counts.settled === 0 ? null : counts.onTime / counts.settled,
  };
}
