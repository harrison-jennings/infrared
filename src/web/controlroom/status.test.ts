import { describe, expect, it } from "vitest";
import type {
  OpenIncidentSummary,
  RecentCheck,
  SummaryResponse,
  TopologyNodeView,
  TopologyProjectView,
} from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import { cycleHistory, elapsed, greeting, headline, stopwatch } from "./status";
import { clockOrDay } from "../topology/provider-words";

const NOW = Date.parse("2026-11-22T03:30:00.000Z");

function summary(
  byState: Partial<Record<RuntimeState, number>>,
  extra: Partial<SummaryResponse> = {},
): SummaryResponse {
  const states = {
    operational: 0,
    suspect: 0,
    degraded: 0,
    outage: 0,
    maintenance: 0,
    unknown: 0,
    ...byState,
  };
  const enabled = Object.values(states).reduce((a, b) => a + b, 0);
  return {
    environment: "production",
    displayName: "Alex",
    monitoring: "enabled",
    scheduler: "healthy",
    lastCycle: {
      runId: "2026-11-22T03:29Z",
      completedAt: "2026-11-22T03:29:04.000Z",
      checked: enabled,
      failed: 0,
      observerSuspect: false,
    },
    monitors: { total: enabled, enabled, byState: states },
    drill: { active: false, failing: false, startedAt: null, openIncidentId: null },
    openIncidents: states.outage,
    ...extra,
  };
}

function endpoint(
  monitor: string,
  label: string,
  state: RuntimeState,
  recent: RecentCheck[] = [],
  consecutiveFailures = 0,
): TopologyNodeView {
  return {
    id: `${monitor}-endpoint`,
    kind: "endpoint",
    label,
    monitor,
    state: {
      runtimeState: state,
      consecutiveFailures,
      consecutiveSuccesses: 0,
      since: null,
      recovering: false,
      lastFailureReason: null,
      openIncidentId: null,
      maintenance: null,
    },
    providerStatus: [],
    delivery: null,
    attached: [],
    checks: {
      latestCheck: null,
      recent,
      intervalSeconds: 60,
      failuresToOpen: 2,
      successesToRecover: 2,
    },
  };
}

function project(nodes: TopologyNodeView[]): TopologyProjectView {
  return {
    id: "site",
    label: "Site",
    repository: "example-org/site",
    icon: null,
    runtimeState: "operational",
    nodes,
    edges: [],
    latestChange: null,
    items: [],
  };
}

function incident(
  monitorId: string,
  minutesAgo: number,
  alert: OpenIncidentSummary["alert"] = "sent",
): OpenIncidentSummary {
  return {
    id: `${monitorId}-incident`,
    monitorId,
    monitorLabel: `${monitorId} label`,
    drill: false,
    kind: "monitor",
    status: "open",
    openedAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
    openingRunId: "r",
    firstFailureRunId: "r",
    openingReason: "unexpected_status",
    recoveredAt: null,
    recoveryRunId: null,
    host: `${monitorId}.example.com`,
    project: null,
    projectLabel: monitorId,
    icon: null,
    emails: { alert, recovery: null },
    latestUpdate: null,
    updateCount: 0,
    alert,
  };
}

describe("greeting", () => {
  it.each([
    [3, "Working late, Alex"],
    [9, "Good morning, Alex"],
    [14, "Good afternoon, Alex"],
    [21, "Good evening, Alex"],
  ])("at %i:00 says %s", (hour, expected) => {
    expect(greeting(hour, "Alex")).toBe(expected);
  });

  it("leaves the name out when none is set", () => {
    expect(greeting(9, null)).toBe("Good morning");
  });
});

describe("elapsed and stopwatch", () => {
  it.each([
    [45_000, "45 s"],
    [23 * 60_000, "23 min"],
    [72 * 60_000, "1 h 12 min"],
    [120 * 60_000, "2 h"],
    [52 * 3_600_000, "2 d 4 h"],
  ])("elapsed(%i) is %s", (ms, expected) => {
    expect(elapsed(ms)).toBe(expected);
  });

  it("runs as minutes and seconds, then hours", () => {
    expect(stopwatch(247_000)).toBe("4:07");
    expect(stopwatch(3_847_000)).toBe("1:04:07");
  });
});

describe("headline", () => {
  const sites = [
    project([
      endpoint("www", "www.example.com", "operational"),
      endpoint("shop", "shop.example.com", "outage"),
      endpoint("api", "api.example.com", "suspect", [], 1),
    ]),
  ];

  it("names a single outage by its hostname, with how long and the alert", () => {
    expect(
      headline(summary({ operational: 2, outage: 1 }), [incident("shop", 23)], sites, NOW),
    ).toEqual({
      tone: "outage",
      title: "shop.example.com is down.",
      lead: "Down 23 min, alert sent. Everything else is passing.",
    });
  });

  it("names the down monitor, not an older heartbeat incident", () => {
    const heartbeat = {
      ...incident("nightly-export", 300),
      kind: "heartbeat" as const,
      host: null,
    };
    expect(
      headline(
        summary({ operational: 2, outage: 1 }),
        [heartbeat, incident("shop", 23)],
        sites,
        NOW,
      ).title,
    ).toBe("shop.example.com is down.");
  });

  describe("heartbeats", () => {
    // Missed its 03:17 UTC run; opened at its grace.
    const missed = (id: string, reason: OpenIncidentSummary["openingReason"] = "missed") => ({
      ...incident(id, 13),
      kind: "heartbeat" as const,
      host: null,
      monitorLabel: id === "consent" ? "Session cleanup" : "Sitemap refresh",
      openingRunId: "2026-11-22T03:17Z",
      openingReason: reason,
    });
    const due = clockOrDay("2026-11-22T03:17Z", NOW);

    it("leads with a missed heartbeat when nothing is down, never as an outage", () => {
      expect(headline(summary({ operational: 3 }), [missed("consent")], sites, NOW)).toEqual({
        tone: "suspect",
        title: "Session cleanup didn’t report.",
        lead: `It was due ${due}, alert sent. All 3 monitors passed their last check.`,
      });
      expect(
        headline(summary({ operational: 2, suspect: 1 }), [missed("consent")], sites, NOW).lead,
      ).toBe(`It was due ${due}, alert sent. 1 more to watch.`);
      expect(
        headline(
          summary({ operational: 3 }),
          [missed("consent"), missed("graph", "reported_failure")],
          sites,
          NOW,
        ),
      ).toMatchObject({
        title: "2 heartbeats didn’t report or reported a failure.",
        lead: `The first, Session cleanup, was due ${due}. All 3 monitors passed their last check.`,
      });
      expect(
        headline(summary({ operational: 3 }), [missed("graph", "reported_failure")], sites, NOW)
          .title,
      ).toBe("Sitemap refresh reported a failure.");
    });

    it("follows an outage", () => {
      expect(
        headline(
          summary({ operational: 2, outage: 1 }),
          [missed("consent"), incident("shop", 23)],
          sites,
          NOW,
        ),
      ).toEqual({
        tone: "outage",
        title: "shop.example.com is down.",
        lead: "Down 23 min, alert sent. Session cleanup didn’t report.",
      });
    });
  });

  it("mentions monitors to watch alongside an outage, and an alert that wasn't sent", () => {
    expect(
      headline(
        summary({ operational: 1, outage: 1, suspect: 1 }),
        [incident("shop", 5, "none")],
        sites,
        NOW,
      ).lead,
    ).toBe("Down 5 min, no alert email. 1 more to watch.");
  });

  it("leads several outages with the longest", () => {
    const result = headline(
      summary({ outage: 2, operational: 1 }),
      [incident("shop", 10), incident("www", 40)],
      sites,
      NOW,
    );
    expect(result.title).toBe("2 monitors are down.");
    expect(result.lead).toBe("Longest is www.example.com, down 40 min.");
  });

  it("says how many failures are left before an incident", () => {
    expect(headline(summary({ operational: 2, suspect: 1 }), [], sites, NOW)).toEqual({
      tone: "suspect",
      title: "One to watch.",
      lead: "api.example.com failed its last check. One more failure opens an incident.",
    });
  });

  it("calls a fully passing set all clear", () => {
    expect(headline(summary({ operational: 6 }), [], [], NOW)).toEqual({
      tone: "operational",
      title: "All clear.",
      lead: "All 6 monitors passed the last check.",
    });
  });

  it("puts monitoring that isn't running first", () => {
    expect(
      headline(
        summary({ outage: 1 }, { scheduler: "disabled", monitoring: "disabled" }),
        [],
        [],
        NOW,
      ).title,
    ).toBe("Monitoring is paused.");
    expect(headline(summary({ outage: 1 }, { scheduler: "stale" }), [], [], NOW).title).toBe(
      "Monitoring has stalled.",
    );
    expect(
      headline(summary({ unknown: 6 }, { scheduler: "never_run", lastCycle: null }), [], [], NOW)
        .title,
    ).toBe("Waiting for the first cycle.");
  });

  it("doesn't call a Preview paused, since Previews never run checks", () => {
    const preview = summary(
      { operational: 6 },
      { scheduler: "disabled", monitoring: "disabled", environment: "preview" },
    );
    expect(headline(preview, [], [], NOW).title).toBe("All clear.");
  });
});

describe("cycleHistory", () => {
  const ok = (runId: string): RecentCheck => ({
    runId,
    outcome: "success",
    latencyMs: 100,
    failureReason: null,
    statusCode: 200,
  });
  const bad = (runId: string): RecentCheck => ({
    runId,
    outcome: "failure",
    latencyMs: null,
    failureReason: "unexpected_status",
    statusCode: 503,
  });

  it("returns one cell per minute ending at the last cycle, marking minutes with no results", () => {
    const cells = cycleHistory(
      [project([endpoint("www", "www.example.com", "operational", [ok("2026-11-22T03:29Z")])])],
      "2026-11-22T03:29Z",
      3,
    );
    expect(cells.map((cell) => [cell.runId, cell.level])).toEqual([
      ["2026-11-22T03:27Z", "none"],
      ["2026-11-22T03:28Z", "none"],
      ["2026-11-22T03:29Z", "ok"],
    ]);
  });

  it("separates isolated failures from failures that opened an incident", () => {
    const www = endpoint("www", "www.example.com", "operational", [
      bad("2026-11-22T03:25Z"),
      ok("2026-11-22T03:26Z"),
      ok("2026-11-22T03:27Z"),
      ok("2026-11-22T03:28Z"),
      ok("2026-11-22T03:29Z"),
    ]);
    const shop = endpoint("shop", "shop.example.com", "outage", [
      ok("2026-11-22T03:25Z"),
      ok("2026-11-22T03:26Z"),
      ok("2026-11-22T03:27Z"),
      bad("2026-11-22T03:28Z"),
      bad("2026-11-22T03:29Z"),
    ]);
    const cells = cycleHistory([project([www, shop])], "2026-11-22T03:29Z", 5);
    expect(cells.map((cell) => cell.level)).toEqual(["warn", "ok", "ok", "bad", "bad"]);
    expect(cells[4]).toMatchObject({ checked: 2, failed: ["shop.example.com"] });
  });

  it("is empty before any cycle has completed", () => {
    expect(cycleHistory([], null)).toEqual([]);
  });
});
