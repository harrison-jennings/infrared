import type {
  AlertDelivery,
  OpenIncidentSummary,
  SummaryResponse,
  TopologyProjectView,
} from "../../shared/api";
import { clockOrDay } from "../topology/provider-words";

/** A short greeting for the time of day, with the person's name when one is configured. */
export function greeting(hour: number, name: string | null): string {
  const part =
    hour < 5
      ? "Working late"
      : hour < 12
        ? "Good morning"
        : hour < 18
          ? "Good afternoon"
          : "Good evening";
  return name === null ? part : `${part}, ${name}`;
}

/** For example "45 s", "23 min", "1 h 12 min" or "2 d 4 h". */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return minutes % 60 === 0
      ? `${String(hours)} h`
      : `${String(hours)} h ${String(minutes % 60)} min`;
  return `${String(Math.floor(hours / 24))} d ${String(hours % 24)} h`;
}

/** A running clock for an open incident: "4:07", or "1:04:07" past an hour. */
export function stopwatch(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${String(minutes)}:${seconds}`;
}

export const ALERT_PHRASES: Record<AlertDelivery, string> = {
  opened: "alert opened",
  delivered: "alert delivered",
  sent: "alert sent",
  bounced: "alert bounced",
  pending: "alert sending",
  failed: "alert failed to send",
  suppressed: "alert held back",
  none: "no alert email",
};

/** Endpoint names by monitor ID, from the topology: the hostname people know the site by. */
export function monitorNames(projects: readonly TopologyProjectView[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" && node.monitor !== undefined)
        names.set(node.monitor, node.label);
    }
  }
  return names;
}

export type Tone = "operational" | "suspect" | "outage" | "unknown";

export interface Headline {
  tone: Tone;
  title: string;
  lead: string;
}

/** Monitors currently suspect, with how many more failures would open an incident. */
interface Watched {
  name: string;
  remaining: number | null;
}

function watched(projects: readonly TopologyProjectView[]): Watched[] {
  const out: Watched[] = [];
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind !== "endpoint" || node.state?.runtimeState !== "suspect") continue;
      const remaining =
        node.checks === null
          ? null
          : Math.max(1, node.checks.failuresToOpen - node.state.consecutiveFailures);
      out.push({ name: node.label, remaining });
    }
  }
  return out;
}

/**
 * "Session cleanup didn't report.", "… reported a failure.", or for several, "2 heartbeats didn't
 * report." ("didn't report or reported a failure" when they differ).
 */
export function heartbeatSentence(incidents: readonly OpenIncidentSummary[]): string {
  const only = incidents.length === 1 ? incidents[0] : undefined;
  if (only !== undefined) {
    return only.openingReason === "reported_failure"
      ? `${only.monitorLabel} reported a failure.`
      : `${only.monitorLabel} didn’t report.`;
  }
  const failed = incidents.filter((incident) => incident.openingReason === "reported_failure");
  const what =
    failed.length === 0
      ? "didn’t report"
      : failed.length === incidents.length
        ? "reported failures"
        : "didn’t report or reported a failure";
  return `${String(incidents.length)} heartbeats ${what}.`;
}

/**
 * The Control Room's one-line verdict and the sentence under it, in priority order: monitoring not
 * running, outages, heartbeats missed or failed, monitors to watch, unchecked monitors, then all
 * clear.
 */
export function headline(
  summary: SummaryResponse,
  open: readonly OpenIncidentSummary[],
  projects: readonly TopologyProjectView[],
  now: number,
): Headline {
  const { byState, enabled } = summary.monitors;
  const names = monitorNames(projects);
  const nameOf = (incident: OpenIncidentSummary) =>
    names.get(incident.monitorId) ?? incident.monitorLabel;

  if (summary.scheduler === "disabled" && summary.environment !== "preview") {
    return {
      tone: "unknown",
      title: "Monitoring is paused.",
      lead: "Nothing is being checked and no alerts will go out.",
    };
  }
  if (summary.scheduler === "never_run") {
    return {
      tone: "unknown",
      title: "Waiting for the first cycle.",
      lead: "No monitoring cycle has completed yet.",
    };
  }
  if (summary.scheduler === "stale") {
    return {
      tone: "suspect",
      title: "Monitoring has stalled.",
      lead: "No cycle has finished on schedule, so what's shown below may be out of date.",
    };
  }

  const suspects = watched(projects);
  // A heartbeat that missed or failed is an incident but never an outage: it follows any outages,
  // and comes before monitors to watch.
  const heartbeats = open
    .filter((incident) => incident.kind === "heartbeat")
    .sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt));
  const heartbeatNote = heartbeats.length === 0 ? "" : ` ${heartbeatSentence(heartbeats)}`;
  const watchSuffix =
    (byState.suspect > 0
      ? ` ${String(byState.suspect)} more to watch.`
      : heartbeats.length > 0
        ? ""
        : " Everything else is passing.") + heartbeatNote;

  if (byState.outage > 0) {
    // Down monitors' incidents only: a heartbeat's doesn't mean a site is down.
    const oldest = open
      .filter((incident) => incident.kind === "monitor")
      .sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt))[0];
    if (byState.outage === 1 && oldest !== undefined) {
      return {
        tone: "outage",
        title: `${nameOf(oldest)} is down.`,
        lead: `Down ${elapsed(now - Date.parse(oldest.openedAt))}, ${ALERT_PHRASES[oldest.alert]}.${watchSuffix}`,
      };
    }
    return {
      tone: "outage",
      title: `${String(byState.outage)} monitors are down.`,
      lead:
        (oldest === undefined
          ? `${String(enabled - byState.outage)} of ${String(enabled)} are still passing.`
          : `Longest is ${nameOf(oldest)}, down ${elapsed(now - Date.parse(oldest.openedAt))}.`) +
        heartbeatNote,
    };
  }

  const first = heartbeats[0];
  if (first !== undefined) {
    const due = clockOrDay(first.openingRunId, now);
    const rest =
      byState.suspect > 0
        ? `${String(byState.suspect)} more to watch.`
        : byState.operational === enabled
          ? `All ${String(enabled)} monitors passed their last check.`
          : "The monitors are passing.";
    return {
      tone: "suspect",
      title: heartbeatSentence(heartbeats),
      lead:
        heartbeats.length === 1
          ? `It was due ${due}, ${ALERT_PHRASES[first.alert]}. ${rest}`
          : `The first, ${first.monitorLabel}, was due ${due}. ${rest}`,
    };
  }

  if (byState.suspect > 0) {
    const only = suspects.length === 1 ? suspects[0] : undefined;
    if (byState.suspect === 1) {
      const next =
        only?.remaining === null || only === undefined
          ? "An incident opens if it keeps failing."
          : only.remaining === 1
            ? "One more failure opens an incident."
            : `${String(only.remaining)} more failures open an incident.`;
      return {
        tone: "suspect",
        title: "One to watch.",
        lead: `${only?.name ?? "A monitor"} failed its last check. ${next}`,
      };
    }
    return {
      tone: "suspect",
      title: `${String(byState.suspect)} to watch.`,
      lead: "Each failed its last check. An incident opens if they keep failing.",
    };
  }

  if (byState.unknown === enabled) {
    return {
      tone: "unknown",
      title: "Waiting for the first checks.",
      lead: "Nothing has been checked yet.",
    };
  }
  if (byState.unknown > 0) {
    return {
      tone: "operational",
      title: `${String(enabled - byState.unknown)} of ${String(enabled)} checked.`,
      lead: "Those checked are passing; the rest haven't been checked yet.",
    };
  }
  const inMaintenance = maintenanceNote(projects);
  return {
    tone: "operational",
    title: "All clear.",
    lead:
      inMaintenance === null
        ? `All ${String(enabled)} monitors passed the last check.`
        : `No outages and nothing suspect. ${inMaintenance}`,
  };
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Which monitors are in maintenance and until when, as a sentence; null when none are. */
export function maintenanceNote(projects: readonly TopologyProjectView[]): string | null {
  const inWindow = projects.flatMap((project) =>
    project.nodes.filter(
      (node) => node.kind === "endpoint" && node.state?.runtimeState === "maintenance",
    ),
  );
  const [only] = inWindow;
  if (only === undefined) return null;
  if (inWindow.length > 1) {
    return `${String(inWindow.length)} monitors are in maintenance, so their failing checks don’t count.`;
  }
  const window = only.state?.maintenance;
  const until =
    window == null || window.openEnded ? "" : ` until ${CLOCK.format(Date.parse(window.endsAt))}`;
  return `${only.label} is in maintenance${until}, so its failing checks don’t count.`;
}

/** One minute of monitoring in the history strip. */
export interface CycleCell {
  runId: string;
  /** Start of the scheduled minute, in milliseconds. */
  at: number;
  checked: number;
  /** Endpoint names that failed in this cycle. */
  failed: string[];
  /** Endpoint names that failed in this cycle during a maintenance window. */
  maintenance: string[];
  /**
   * `bad` when a failure was part of an outage, `warn` for isolated failures, `maintenance` when
   * the only failures were in a maintenance window, `none` if no cycle ran.
   */
  level: "ok" | "warn" | "bad" | "maintenance" | "none";
}

export const CYCLE_HISTORY = 60;

function runIdOf(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16)}Z`;
}

/**
 * The last `count` minutes of monitoring, ending at the last completed cycle, built from each
 * endpoint's recent checks. A failure counts as part of an outage when it belongs to a streak long
 * enough to open an incident. Minutes with no results show as no cycle.
 */
export function cycleHistory(
  projects: readonly TopologyProjectView[],
  lastRunId: string | null,
  count = CYCLE_HISTORY,
): CycleCell[] {
  if (lastRunId === null) return [];
  const end = Date.parse(lastRunId);
  if (Number.isNaN(end)) return [];

  const runs = new Map<
    string,
    { checked: number; failed: string[]; maintenance: string[]; outage: boolean }
  >();
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind !== "endpoint" || node.checks === null) continue;
      const { recent, failuresToOpen } = node.checks;
      // Checks since the monitor's current maintenance window began never count towards a streak.
      const windowStart = node.state?.maintenance?.startsAt;
      const inWindow = (runId: string) =>
        windowStart !== undefined && Date.parse(runId) >= Date.parse(windowStart) - 59_999;
      // Mark the failures that belong to a long enough streak.
      const inOutage: boolean[] = recent.map(() => false);
      let streakStart = -1;
      recent.forEach((check, index) => {
        if (check.outcome === "failure" && !inWindow(check.runId)) {
          if (streakStart < 0) streakStart = index;
          const next = recent[index + 1];
          const atEnd = next?.outcome !== "failure" || inWindow(next.runId);
          if (atEnd) {
            if (index - streakStart + 1 >= failuresToOpen) {
              for (let k = streakStart; k <= index; k += 1) inOutage[k] = true;
            }
            streakStart = -1;
          }
        }
      });
      recent.forEach((check, index) => {
        const run = runs.get(check.runId) ?? {
          checked: 0,
          failed: [],
          maintenance: [],
          outage: false,
        };
        run.checked += 1;
        if (check.outcome === "failure" && inWindow(check.runId)) {
          run.maintenance.push(node.label);
        } else if (check.outcome === "failure") {
          run.failed.push(node.label);
          if (inOutage[index] === true) run.outage = true;
        }
        runs.set(check.runId, run);
      });
    }
  }

  const cells: CycleCell[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const at = end - back * 60_000;
    const runId = runIdOf(at);
    const run = runs.get(runId);
    cells.push(
      run === undefined
        ? { runId, at, checked: 0, failed: [], maintenance: [], level: "none" }
        : {
            runId,
            at,
            checked: run.checked,
            failed: run.failed,
            maintenance: run.maintenance,
            level:
              run.failed.length > 0
                ? run.outage
                  ? "bad"
                  : "warn"
                : run.maintenance.length > 0
                  ? "maintenance"
                  : "ok",
          },
    );
  }
  return cells;
}
