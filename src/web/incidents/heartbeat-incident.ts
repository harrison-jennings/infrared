import type {
  HeartbeatIncidentView,
  HeartbeatRunView,
  HeartbeatShownState,
  IncidentSummary,
  ReportRefusal,
} from "../../shared/api";
import { dayAndClock, runWords, scheduleText } from "../controlroom/heartbeat-words";
import { clockOrDay } from "../topology/provider-words";

/* A heartbeat's incident page in words, from fixed templates. Its history stands in for checks. */

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

type Incident = Pick<
  IncidentSummary,
  "status" | "openingReason" | "openingRunId" | "firstFailureRunId" | "recoveryRunId"
>;

/** When the run that opened it was due, as an ISO time. Its run ID is that time to the minute. */
export function dueOf(incident: Pick<IncidentSummary, "openingRunId">): string {
  return new Date(Date.parse(incident.openingRunId)).toISOString();
}

/** The heart a heartbeat's incident shows: its opening run's while open, a green one after. */
export function incidentHeart(incident: Pick<IncidentSummary, "status" | "openingReason">) {
  const state: HeartbeatShownState =
    incident.status !== "open"
      ? "ran"
      : incident.openingReason === "reported_failure"
        ? "failed"
        : "missed";
  return state;
}

/** "Missed 3:17 AM" or "Failed 3:17 AM", as its card says. */
export function heartbeatReason(incident: Pick<IncidentSummary, "openingReason" | "openingRunId">) {
  const due = CLOCK.format(Date.parse(dueOf(incident)));
  return incident.openingReason === "reported_failure" ? `Failed ${due}` : `Missed ${due}`;
}

/** Why a report was refused, finishing "One at 3:20 PM was refused because …". */
const REFUSAL_BECAUSE: Record<ReportRefusal, string> = {
  stale: "it was signed too long ago",
  invalid: "it wasn’t a valid report",
  out_of_scope: "it was about something this reporter doesn’t write",
  rate: "the reporter sent more than 60 a minute",
  cap: "the reporter was over its daily cap",
};

/** The runs from the first that counted against it up to, not including, the one that recovered it. */
function runsDuring(incident: Incident, runs: readonly HeartbeatRunView[]): HeartbeatRunView[] {
  return runs.filter(
    (run) =>
      run.due >= incident.firstFailureRunId &&
      (incident.recoveryRunId === null || run.due < incident.recoveryRunId),
  );
}

/** Its runs that missed or failed while it was open: the count, and what to call them. */
export function badRuns(
  incident: Incident,
  runs: readonly HeartbeatRunView[],
): { label: string; count: number } {
  const bad = runsDuring(incident, runs).filter(
    (run) => run.state === "missed" || run.state === "failed",
  );
  const missed = bad.filter((run) => run.state === "missed").length;
  const label = missed === bad.length ? "Missed" : missed === 0 ? "Failed" : "Missed or failed";
  return { label, count: bad.length };
}

/** "Reported 13 of the last 14 times": how often it reported, of the times shown. */
export function reportedNote(runs: readonly HeartbeatRunView[]): string {
  const settled = runs.filter((run) => run.state !== "running");
  const reported = settled.filter((run) => run.state !== "missed").length;
  return `Reported ${String(reported)} of the last ${String(settled.length)} times`;
}

/** Why it opened, under the Opened tile and in the timeline. */
export function openedNote(incident: Incident, heartbeat: HeartbeatIncidentView): string {
  if (heartbeat.failuresToOpen > 1) {
    return `After missing or failing ${String(heartbeat.failuresToOpen)} times in a row`;
  }
  return incident.openingReason === "reported_failure"
    ? "It reported a failure"
    : `Nothing reported in ${String(heartbeat.graceMinutes)} min`;
}

/** What recovers it: "when it next passes", "after it passes 2 times in a row". */
export function recoversWhen(
  heartbeat: Pick<HeartbeatIncidentView, "successesToRecover">,
  sentence = false,
): string {
  if (heartbeat.successesToRecover === 1) {
    return sentence ? "When it next passes" : "when it next passes";
  }
  const after = `it passes ${String(heartbeat.successesToRecover)} times in a row`;
  return sentence ? `After ${after}` : `after ${after}`;
}

/** Its schedule as the facts give it: "17 3 * * * (Daily 03:17 · UTC)". */
export function scheduleFact(heartbeat: HeartbeatIncidentView): string {
  return heartbeat.cron === null
    ? scheduleText(heartbeat)
    : `${heartbeat.cron} (${scheduleText(heartbeat)})`;
}

/** Its last report before it missed or failed: "Dec 5, 3:17 AM · On time · 1.4 s". */
export function reportBefore(
  incident: Incident,
  runs: readonly HeartbeatRunView[],
  now: number,
): string {
  const last = runs
    .filter((run) => run.due < incident.firstFailureRunId && run.endedAt !== null)
    .at(-1);
  return last?.endedAt == null
    ? "No earlier report on record"
    : `${dayAndClock(last.endedAt, now)} · ${runWords(last, now)}`;
}

/** When a reported failure came in, and how long that took: "3:17 AM · Failed · 9 s". */
export function failedRunFact(
  incident: Incident,
  runs: readonly HeartbeatRunView[],
  now: number,
): string | null {
  const run = runs.find((candidate) => candidate.due === incident.openingRunId);
  if (run?.endedAt == null) return null;
  return `${clockOrDay(run.endedAt, now)} · ${runWords(run, now)}`;
}

/**
 * Whether its reporter is still sending reports since it was due, for a missed run: a reporter that
 * is tells you the work didn't report, rather than the reporter. Never what a report said.
 */
export function reporterSince(heartbeat: HeartbeatIncidentView, due: string, now: number): string {
  const { label, lastAcceptedAt, lastRefusal } = heartbeat.reporter;
  const since = clockOrDay(due, now);
  const accepted = lastAcceptedAt !== null && lastAcceptedAt > due ? lastAcceptedAt : null;
  const refused = lastRefusal !== null && lastRefusal.at > due ? lastRefusal : null;
  const first =
    accepted !== null
      ? `${label} is still sending reports: the latest arrived at ${clockOrDay(accepted, now)}.`
      : refused !== null
        ? `${label} hasn’t had a report accepted since ${since}.`
        : `${label} hasn’t sent anything since ${since}.`;
  return refused === null
    ? first
    : `${first} One at ${clockOrDay(refused.at, now)} was refused because ${REFUSAL_BECAUSE[refused.reason]}.`;
}

/** The live line at the foot of an open incident's timeline. */
export function stillOpen(
  incident: Incident,
  heartbeat: HeartbeatIncidentView,
  now: number,
): { what: string; why: string } {
  const newest = runsDuring(incident, heartbeat.runs).at(-1);
  const recover =
    heartbeat.successesToRecover === 1
      ? "It recovers when it next passes."
      : `It recovers after passing ${String(heartbeat.successesToRecover)} times in a row.`;
  return {
    what: newest?.state === "failed" ? "Still failing" : "Still missing",
    why:
      heartbeat.nextDue === null
        ? recover
        : `${recover} Next due ${dayAndClock(heartbeat.nextDue, now)}.`,
  };
}

/** Why it recovered, in the timeline. */
export function recoveredWhy(
  incident: Incident,
  heartbeat: HeartbeatIncidentView,
  lasted: string,
  now: number,
): string {
  if (heartbeat.successesToRecover > 1 || incident.recoveryRunId === null) {
    return `Passed ${String(heartbeat.successesToRecover)} times in a row, ${lasted} after it opened.`;
  }
  const due = dayAndClock(new Date(Date.parse(incident.recoveryRunId)).toISOString(), now);
  return `Passed when due ${due}, ${lasted} after it opened.`;
}

/** The reason line of the copied summary. */
export function summaryReason(
  incident: Pick<IncidentSummary, "openingReason" | "openingRunId">,
  heartbeat: HeartbeatIncidentView,
  now: number,
): string {
  const due = dayAndClock(dueOf(incident), now);
  return incident.openingReason === "reported_failure"
    ? `Reason: due ${due}, it reported a failure.`
    : `Reason: due ${due}, nothing reported within ${String(heartbeat.graceMinutes)} min.`;
}
