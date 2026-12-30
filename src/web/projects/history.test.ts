import { describe, expect, it } from "vitest";
import type {
  HistoryCommitView,
  HistoryIncidentView,
  ProjectHistoryResponse,
} from "../../shared/api";
import {
  dayHeading,
  entryKinds,
  groupByDay,
  heartbeatDid,
  heartbeatIncidentTitle,
  historyEntries,
  kindCounts,
  secondsText,
  stripDays,
  stripDayWords,
  stripMarks,
  type StripDay,
} from "./history";

const NOW = new Date(2026, 10, 30, 12, 0).getTime();
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 10, day, hours, minutes).toISOString();

const commit = (
  sha: string,
  committedAt: string,
  deploy: "passed" | "skipped",
): HistoryCommitView => ({
  sha: sha.padEnd(40, "0"),
  message: sha,
  author: null,
  committedAt,
  url: "",
  stages: { ci: "passed", deploy, version: null, check: null, release: null },
  liveAt: null,
  failed: null,
});

const view = (overrides: Partial<ProjectHistoryResponse> = {}): ProjectHistoryResponse => ({
  project: "website",
  range: "7d",
  from: new Date(2026, 10, 24).toISOString(),
  to: new Date(NOW).toISOString(),
  figures: {
    availability: null,
    deploys: null,
    incidents: { count: 0, longestMinutes: null, downMinutes: 0 },
    commitToLive: null,
    releases: null,
    heartbeats: null,
  },
  commits: [],
  deploys: [],
  outside: [],
  incidents: [],
  releases: [],
  providerEvents: [],
  scheduled: [],
  heartbeats: [],
  maintenance: [],
  connectors: [],
  truncated: false,
  ...overrides,
});

describe("project history", () => {
  it("orders every record newest first, placing what began before the range at its start", () => {
    const history = view({
      commits: [commit("a", at(30, 9), "passed"), commit("b", at(28, 9), "skipped")],
      incidents: [
        {
          id: "old",
          kind: "monitor",
          monitorId: "website",
          monitorLabel: "Website",
          host: null,
          // Began before the range, still open.
          openedAt: at(20, 9),
          recoveredAt: null,
          openingReason: "timeout",
          openingRunId: "2026-11-20T09:00Z",
          latestUpdate: null,
          deploysOnPath: 0,
        },
      ],
    });
    const entries = historyEntries(history);
    expect(entries.map((entry) => entry.type)).toEqual(["commit", "commit", "incident"]);
    expect(entries[2]?.at).toBe(history.from);
    // A commit that deployed is a deploy too; one that didn't is only a commit.
    expect(entries.map(entryKinds)).toEqual([["commits", "deploys"], ["commits"], ["incidents"]]);
    expect(kindCounts(entries)).toMatchObject({
      commits: 2,
      deploys: 1,
      incidents: 1,
      releases: 0,
    });
    expect(groupByDay(entries).map((day) => day.entries.length)).toEqual([1, 1, 1]);
  });

  it("files a heartbeat's incident under heartbeats too, and its missed or failed times there alone", () => {
    const incident: HistoryIncidentView = {
      id: "consent-1",
      kind: "heartbeat",
      monitorId: "session-cleanup",
      monitorLabel: "Session cleanup",
      host: null,
      openedAt: at(29, 3, 32),
      recoveredAt: at(30, 3, 18),
      openingReason: "missed",
      openingRunId: "2026-11-28T16:17Z",
      latestUpdate: null,
      deploysOnPath: 0,
    };
    const history = view({
      incidents: [incident],
      heartbeats: [
        {
          heartbeat: "session-cleanup",
          label: "Session cleanup",
          due: at(30, 9),
          state: "failed",
          reportedAt: at(30, 9, 1),
          error: null,
          incidentId: null,
          context: "maintenance",
        },
      ],
    });
    const entries = historyEntries(history);
    expect(entries.map((entry) => entry.type)).toEqual(["heartbeat", "incident"]);
    expect(entries.map(entryKinds)).toEqual([["heartbeats"], ["incidents", "heartbeats"]]);
    expect(kindCounts(entries)).toMatchObject({ incidents: 1, heartbeats: 2 });
    // A heartbeat that didn't report isn't time down.
    expect(stripDays(history, NOW).every((day) => day.downMinutes === 0)).toBe(true);

    expect(heartbeatDid("Session cleanup", false)).toBe("Session cleanup didn’t report");
    expect(heartbeatDid("Session cleanup", true)).toBe("Session cleanup reported a failure");
    expect(heartbeatIncidentTitle(incident, 1_426)).toBe(
      "Session cleanup didn’t report, and recovered after 23h 46min",
    );
    expect(
      heartbeatIncidentTitle(
        { ...incident, recoveredAt: null, openingReason: "reported_failure" },
        60,
      ),
    ).toBe("Session cleanup reported a failure");
  });

  it("names days the way the page heads them", () => {
    expect(dayHeading(new Date(2026, 10, 30).getTime(), NOW).title).toBe("Today");
    expect(dayHeading(new Date(2026, 10, 29).getTime(), NOW).title).toBe("Yesterday");
    expect(dayHeading(new Date(2026, 10, 25).getTime(), NOW).detail).toBe("5 days ago");
  });

  it("puts each deploy, release and minute down on the viewer's day", () => {
    const days = stripDays(
      view({
        deploys: [
          { at: at(29, 10), node: "build", state: "passed", kind: "run" },
          { at: at(29, 11), node: "build", state: "failed", kind: "run" },
          { at: at(30, 8), node: "worker", state: "passed", kind: "outside" },
        ],
        releases: [
          {
            tag: "v1.2.0",
            name: null,
            publishedAt: at(29, 12),
            url: null,
            run: null,
            listings: [],
          },
        ],
        // 30 minutes down across midnight, and an overlapping incident counted once.
        incidents: [
          {
            id: "a",
            kind: "monitor",
            monitorId: "website",
            monitorLabel: "Website",
            host: null,
            openedAt: at(29, 23, 50),
            recoveredAt: at(30, 0, 20),
            openingReason: "timeout",
            openingRunId: "2026-11-29T23:50Z",
            latestUpdate: null,
            deploysOnPath: 0,
          },
          {
            id: "b",
            kind: "monitor",
            monitorId: "docs",
            monitorLabel: "Docs",
            host: null,
            openedAt: at(30, 0, 0),
            recoveredAt: at(30, 0, 10),
            openingReason: "timeout",
            openingRunId: "2026-11-29T23:50Z",
            latestUpdate: null,
            deploysOnPath: 0,
          },
        ],
      }),
      NOW,
    );
    expect(days).toHaveLength(7);
    const [yesterday, today] = days.slice(-2);
    if (yesterday === undefined || days[0] === undefined) throw new Error("expected 7 days");
    expect(yesterday).toMatchObject({ releases: ["v1.2.0"], downMinutes: 10 });
    expect(yesterday.deploys).toHaveLength(2);
    expect(today).toMatchObject({ downMinutes: 20, deploys: [{ kind: "outside" }] });
    expect(stripDayWords(yesterday, NOW)).toBe(
      "Yesterday · 2 deploys, 1 failed · Released v1.2.0 · 10 min down",
    );
    expect(stripDayWords(days[0], NOW)).toMatch(/Nothing recorded$/);
  });

  it("shows a busy day's failures and releases first, and counts the marks past the cap", () => {
    const passed: StripDay["deploys"][number] = { state: "passed", kind: "run" };
    const day: StripDay = {
      start: NOW,
      deploys: [
        passed,
        passed,
        { state: "running", kind: "run" },
        passed,
        { state: "passed", kind: "outside" },
        { state: "failed", kind: "run" },
        passed,
        { state: "failed", kind: "outside" },
      ],
      releases: ["v2.0.0"],
      downMinutes: 0,
    };
    const { marks, more } = stripMarks(day);
    expect(marks).toEqual([
      { kind: "deploy", state: "failed", from: "run" },
      { kind: "deploy", state: "failed", from: "outside" },
      { kind: "release", tag: "v2.0.0" },
      { kind: "deploy", state: "passed", from: "outside" },
    ]);
    expect(more).toBe(5);
    expect(stripMarks({ ...day, deploys: [passed, passed], releases: [] })).toEqual({
      marks: [
        { kind: "deploy", state: "passed", from: "run" },
        { kind: "deploy", state: "passed", from: "run" },
      ],
      more: 0,
    });
  });

  it("starts on the range's first full day when daylight saving moved its midnight", () => {
    // Midnight in today's offset, an hour before the viewer's midnight on the first day.
    const days = stripDays(view({ from: new Date(2026, 10, 23, 23, 0).toISOString() }), NOW);
    expect(days).toHaveLength(7);
    expect(days[0]?.start).toBe(new Date(2026, 10, 24).getTime());
  });

  it("says how long in seconds, minutes and beyond", () => {
    expect(secondsText(51)).toBe("51 s");
    expect(secondsText(184)).toBe("3 min 4 s");
    expect(secondsText(120)).toBe("2 min");
    expect(secondsText(5400)).toBe("1h 30min");
  });
});
