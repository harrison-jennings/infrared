import { describe, expect, it } from "vitest";
import type { HeartbeatIncidentView, HeartbeatRunView, IncidentSummary } from "../../shared/api";
import { dayAndClock } from "../controlroom/heartbeat-words";
import { clockOrDay } from "../topology/provider-words";
import {
  badRuns,
  dueOf,
  failedRunFact,
  heartbeatReason,
  incidentHeart,
  openedNote,
  recoveredWhy,
  recoversWhen,
  reportBefore,
  reportedNote,
  reporterSince,
  scheduleFact,
  stillOpen,
  summaryReason,
} from "./heartbeat-incident";

const NOW = Date.parse("2026-12-06T09:00:00.000Z");
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function run(
  due: string,
  state: HeartbeatRunView["state"],
  endedAt: string | null = null,
  errors: string[] = [],
): HeartbeatRunView {
  const startedAt = endedAt === null ? null : new Date(Date.parse(endedAt) - 1_400).toISOString();
  return { due, state, startedAt, endedAt, errors };
}

const runs = [
  run("2026-12-04T03:17Z", "passed", "2026-12-04T03:17:01.400Z"),
  run("2026-12-05T03:17Z", "late", "2026-12-05T03:40:01.400Z"),
  run("2026-12-06T03:17Z", "missed"),
];

const missed = {
  status: "open",
  openingReason: "missed",
  openingRunId: "2026-12-06T03:17Z",
  firstFailureRunId: "2026-12-06T03:17Z",
  recoveryRunId: null,
} satisfies Pick<
  IncidentSummary,
  "status" | "openingReason" | "openingRunId" | "firstFailureRunId" | "recoveryRunId"
>;

const heartbeat: HeartbeatIncidentView = {
  id: "session-cleanup",
  label: "Session cleanup",
  node: "site-worker",
  runsOn: "site-worker · Cloudflare Worker",
  cron: "17 3 * * *",
  timezone: null,
  everyMinutes: null,
  graceMinutes: 15,
  failuresToOpen: 1,
  successesToRecover: 1,
  runs,
  nextDue: "2026-12-07T03:17:00.000Z",
  reporter: { id: "site", label: "Site Worker", lastAcceptedAt: null, lastRefusal: null },
};

const due = dueOf(missed);

describe("a heartbeat's incident in words", () => {
  it("names when it was due and what happened", () => {
    expect(due).toBe("2026-12-06T03:17:00.000Z");
    const at = CLOCK.format(Date.parse(due));
    expect(heartbeatReason(missed)).toBe(`Missed ${at}`);
    expect(heartbeatReason({ ...missed, openingReason: "reported_failure" })).toBe(`Failed ${at}`);
    expect(summaryReason(missed, heartbeat, NOW)).toBe(
      `Reason: due ${dayAndClock(due, NOW)}, nothing reported within 15 min.`,
    );
  });

  it("shows a red heart while open, a failed one for a reported failure, and green after", () => {
    expect(incidentHeart(missed)).toBe("missed");
    expect(incidentHeart({ ...missed, openingReason: "reported_failure" })).toBe("failed");
    expect(incidentHeart({ ...missed, status: "recovered" })).toBe("ran");
  });

  it("counts the times it missed or failed while open", () => {
    expect(badRuns(missed, runs)).toEqual({ label: "Missed", count: 1 });
    const failed = [...runs, run("2026-12-07T03:17Z", "failed", "2026-12-07T03:17:09.000Z")];
    expect(badRuns(missed, failed)).toEqual({ label: "Missed or failed", count: 2 });
    // A run after the one that recovered it isn't counted.
    expect(
      badRuns({ ...missed, status: "recovered", recoveryRunId: "2026-12-07T03:17Z" }, failed),
    ).toEqual({ label: "Missed", count: 1 });
    expect(reportedNote(runs)).toBe("Reported 2 of the last 3 times");
  });

  it("says why it opened and what recovers it", () => {
    expect(openedNote(missed, heartbeat)).toBe("Nothing reported in 15 min");
    expect(openedNote({ ...missed, openingReason: "reported_failure" }, heartbeat)).toBe(
      "It reported a failure",
    );
    expect(openedNote(missed, { ...heartbeat, failuresToOpen: 2 })).toBe(
      "After missing or failing 2 times in a row",
    );
    expect(recoversWhen(heartbeat)).toBe("when it next passes");
    expect(recoversWhen(heartbeat, true)).toBe("When it next passes");
    expect(recoversWhen({ successesToRecover: 3 })).toBe("after it passes 3 times in a row");
  });

  it("gives its schedule and its last report before it", () => {
    expect(scheduleFact(heartbeat)).toBe("17 3 * * * (Daily 03:17 · UTC)");
    expect(scheduleFact({ ...heartbeat, cron: null, everyMinutes: 360 })).toBe(
      "Every 6 h after its last pass",
    );
    expect(reportBefore(missed, runs, NOW)).toBe(
      `${dayAndClock("2026-12-05T03:40:01.400Z", NOW)} · Late · reported ${clockOrDay("2026-12-05T03:40:01.400Z", NOW)} · 1.4 s`,
    );
    expect(reportBefore(missed, [run("2026-12-06T03:17Z", "missed")], NOW)).toBe(
      "No earlier report on record",
    );
  });

  it("says when a failed run reported", () => {
    const failed = { ...missed, openingReason: "reported_failure" as const };
    const ended = "2026-12-06T03:17:09.000Z";
    expect(failedRunFact(failed, [run("2026-12-06T03:17Z", "failed", ended, ["boom"])], NOW)).toBe(
      `${clockOrDay(ended, NOW)} · Failed · 1.4 s`,
    );
    expect(failedRunFact(failed, runs, NOW)).toBeNull();
  });

  it("says whether its reporter is still sending since it was due, never what it sent", () => {
    const since = clockOrDay(due, NOW);
    expect(reporterSince(heartbeat, due, NOW)).toBe(
      `Site Worker hasn’t sent anything since ${since}.`,
    );
    // A report accepted before it was due says nothing about since.
    const before = { ...heartbeat.reporter, lastAcceptedAt: "2026-12-05T03:40:00.000Z" };
    expect(reporterSince({ ...heartbeat, reporter: before }, due, NOW)).toBe(
      `Site Worker hasn’t sent anything since ${since}.`,
    );
    const accepted = { ...heartbeat.reporter, lastAcceptedAt: "2026-12-06T05:00:00.000Z" };
    expect(reporterSince({ ...heartbeat, reporter: accepted }, due, NOW)).toBe(
      `Site Worker is still sending reports: the latest arrived at ${clockOrDay("2026-12-06T05:00:00.000Z", NOW)}.`,
    );
    const refusal = { reason: "stale" as const, at: "2026-12-06T06:00:00.000Z" };
    const refused = clockOrDay(refusal.at, NOW);
    expect(
      reporterSince({ ...heartbeat, reporter: { ...accepted, lastRefusal: refusal } }, due, NOW),
    ).toBe(
      `Site Worker is still sending reports: the latest arrived at ${clockOrDay("2026-12-06T05:00:00.000Z", NOW)}. One at ${refused} was refused because it was signed too long ago.`,
    );
    expect(
      reporterSince(
        { ...heartbeat, reporter: { ...heartbeat.reporter, lastRefusal: refusal } },
        due,
        NOW,
      ),
    ).toBe(
      `Site Worker hasn’t had a report accepted since ${since}. One at ${refused} was refused because it was signed too long ago.`,
    );
  });

  it("ends an open incident's timeline with what recovers it, and a recovered one with how", () => {
    expect(stillOpen(missed, heartbeat, NOW)).toEqual({
      what: "Still missing",
      why: `It recovers when it next passes. Next due ${dayAndClock("2026-12-07T03:17:00.000Z", NOW)}.`,
    });
    const failing = [
      ...runs.slice(0, 2),
      run("2026-12-06T03:17Z", "failed", "2026-12-06T03:17:09Z"),
    ];
    expect(
      stillOpen(missed, { ...heartbeat, runs: failing, nextDue: null, successesToRecover: 2 }, NOW),
    ).toEqual({ what: "Still failing", why: "It recovers after passing 2 times in a row." });
    const recovered = {
      ...missed,
      status: "recovered" as const,
      recoveryRunId: "2026-12-07T03:17Z",
    };
    expect(recoveredWhy(recovered, heartbeat, "1 d", NOW)).toBe(
      `Passed when due ${dayAndClock("2026-12-07T03:17:00.000Z", NOW)}, 1 d after it opened.`,
    );
    expect(recoveredWhy(recovered, { ...heartbeat, successesToRecover: 2 }, "2 d", NOW)).toBe(
      "Passed 2 times in a row, 2 d after it opened.",
    );
  });
});
