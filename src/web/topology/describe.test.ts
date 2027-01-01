import { describe, expect, it } from "vitest";
import type {
  CheckRecord,
  EndpointChecksView,
  MonitorStateView,
  TopologyNodeView,
} from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import {
  curve,
  draftMode,
  endpointFacts,
  endpointFoot,
  projectSummary,
  relationshipLabels,
  toneOf,
  wireMode,
} from "./describe";

const NOW = Date.parse("2026-11-21T12:00:00Z");

function check(outcome: "success" | "failure", statusCode: number | null): CheckRecord {
  return {
    runId: "2026-11-21T11:59Z",
    checkedAt: "2026-11-21T11:59:02Z",
    outcome,
    failureReason: outcome === "failure" ? "unexpected_status" : null,
    statusCode,
    latencyMs: 120,
    assertionPassed: outcome === "success",
    finalHost: "www.example.com",
  };
}

function endpoint(
  state: Partial<MonitorStateView> | null,
  latest: CheckRecord | null,
): TopologyNodeView {
  const checks: EndpointChecksView = {
    latestCheck: latest,
    recent: [],
    intervalSeconds: 60,
    failuresToOpen: 2,
    successesToRecover: 2,
  };
  return {
    id: "site-endpoint",
    kind: "endpoint",
    label: "www.example.com",
    monitor: "site",
    state:
      state === null
        ? null
        : {
            runtimeState: "operational",
            consecutiveFailures: 0,
            consecutiveSuccesses: 3,
            since: "2026-11-21T11:37:00Z",
            recovering: false,
            lastFailureReason: null,
            openIncidentId: null,
            maintenance: null,
            ...state,
          },
    providerStatus: [],
    delivery: null,
    attached: [],
    checks,
  };
}

describe("projectSummary", () => {
  it("needs attention when its monitors pass but a heartbeat missed or failed, never an outage", () => {
    const missed = {
      kind: "heartbeat-missed" as const,
      node: "w",
      heartbeat: "nightly",
      label: "Nightly",
      due: "2026-12-06T03:00:00.000Z",
    };
    expect(projectSummary({ nodes: [endpoint("operational")], items: [missed] })).toEqual({
      tone: "attention",
      text: "Needs attention",
    });
    // A monitor's own state comes first, in its own words.
    expect(projectSummary({ nodes: [endpoint("suspect")], items: [missed] })).toEqual({
      tone: "suspect",
      text: "1 suspect",
    });
  });

  it("says when a project was last checked once monitoring has paused or stalled", () => {
    const project = { nodes: [endpoint("operational")] };
    const lastCheckedAt = new Date(2026, 10, 28, 22, 42).toISOString();
    const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
      Date.parse(lastCheckedAt),
    );
    expect(
      projectSummary(project, { fresh: false, lastCheckedAt }, Date.parse(lastCheckedAt) + 600_000),
    ).toEqual({
      tone: "none",
      text: `Not checked since ${clock}`,
    });
    expect(projectSummary(project, { fresh: true, lastCheckedAt })).toEqual({
      tone: "operational",
      text: "All operational",
    });
    // Nothing monitored stays "Not monitored".
    expect(projectSummary({ nodes: [] }, { fresh: false, lastCheckedAt })).toEqual({
      tone: "none",
      text: "Not monitored",
    });
  });

  const endpoint = (state: RuntimeState | null, monitored = true): TopologyNodeView => ({
    id: `e-${String(state)}-${String(Math.random())}`,
    kind: "endpoint",
    label: "example.com",
    state: state === null ? null : ({ runtimeState: state } as MonitorStateView),
    providerStatus: [],
    delivery: null,
    attached: [],
    checks: monitored ? ({} as EndpointChecksView) : null,
  });

  it("counts what isn't fine in the monitors' own words, worst first", () => {
    expect(projectSummary({ nodes: [endpoint("operational"), endpoint("suspect")] })).toEqual({
      tone: "suspect",
      text: "1 suspect",
    });
    expect(
      projectSummary({ nodes: [endpoint("suspect"), endpoint("outage"), endpoint("degraded")] }),
    ).toEqual({ tone: "outage", text: "1 outage · 2 suspect" });
  });

  it("says all operational, or not monitored when nothing is checked", () => {
    expect(projectSummary({ nodes: [endpoint("operational")] })).toEqual({
      tone: "operational",
      text: "All operational",
    });
    expect(projectSummary({ nodes: [endpoint(null, false)] })).toEqual({
      tone: "none",
      text: "Not monitored",
    });
    expect(projectSummary({ nodes: [endpoint(null)] })).toEqual({
      tone: "none",
      text: "1 not checked yet",
    });
  });
});

describe("toneOf", () => {
  it.each([
    ["operational", "operational"],
    ["suspect", "suspect"],
    ["degraded", "suspect"],
    ["outage", "outage"],
    ["maintenance", "maintenance"],
    ["unknown", "none"],
  ] as const)("reads %s as %s", (state, tone) => {
    expect(toneOf(state)).toBe(tone);
  });
});

describe("wireMode", () => {
  it("breaks a line into an endpoint in outage and stutters into a suspect one", () => {
    expect(wireMode(endpoint({ runtimeState: "outage" }, check("failure", 503)), true)).toBe(
      "fail",
    );
    expect(wireMode(endpoint({ runtimeState: "suspect" }, check("failure", 503)), true)).toBe(
      "suspect",
    );
    expect(wireMode(endpoint({}, check("success", 200)), true)).toBe("ok");
  });

  it("quiets lines into things infrared doesn't observe", () => {
    const unmonitored = { ...endpoint({}, null), providerStatus: [], checks: null };
    expect(wireMode(unmonitored, true)).toBe("dim");
    const runtime: TopologyNodeView = {
      id: "run",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      providers: [],
      label: "Cloud Run",
      platform: "google-cloud-run",
      source: null,
      state: null,
      providerStatus: [],
      delivery: null,
      attached: [],
      checks: null,
    };
    expect(wireMode(runtime, true)).toBe("dim");
    expect(wireMode(runtime, false)).toBe("ok");

    // Read by a connector, it's observed, until the connector stops reading.
    const version = { line: "version", sha: "f4f1b72", version: null, at: null } as const;
    expect(wireMode({ ...runtime, delivery: version }, true)).toBe("ok");
    const stale = { line: "stale", connector: "cloudflare", since: null } as const;
    expect(wireMode({ ...runtime, delivery: stale }, true)).toBe("dim");
  });
});

describe("endpointFoot", () => {
  it("names the open incident, its age and its cause", () => {
    const node = endpoint(
      {
        runtimeState: "outage",
        lastFailureReason: "unexpected_status",
        since: "2026-11-21T11:37:00Z",
      },
      check("failure", 503),
    );
    expect(endpointFoot(node, NOW)).toBe("Incident open 23 min · Unexpected status (503)");
  });

  it("counts passing checks while an incident recovers", () => {
    const node = endpoint(
      { runtimeState: "outage", recovering: true, consecutiveSuccesses: 1 },
      check("success", 200),
    );
    expect(endpointFoot(node, NOW)).toBe("Recovering · 1 of 2 passing checks");
  });

  it("says when an incident would open for a suspect endpoint", () => {
    const node = endpoint(
      { runtimeState: "suspect", lastFailureReason: "unexpected_status", consecutiveFailures: 1 },
      check("failure", 503),
    );
    expect(endpointFoot(node, NOW)).toBe("Unexpected status (503) · 1 more opens an incident");
  });

  it("summarises a passing check and the waiting states", () => {
    expect(endpointFoot(endpoint({}, check("success", 200)), NOW)).toBe("HTTP 200 · check passed");
    expect(endpointFoot(endpoint(null, null), NOW)).toBe("Waiting for the first check");
    expect(endpointFoot({ ...endpoint({}, null), providerStatus: [], checks: null }, NOW)).toBe(
      "Not monitored",
    );
  });
});

describe("curve", () => {
  it("runs from one handle to the other", () => {
    const geometry = curve(0, 0, 100, 0);
    expect(geometry.length).toBeCloseTo(100, 5);
    expect(geometry.pointAt(0)).toEqual({ x: 0, y: 0 });
    expect(geometry.pointAt(1).x).toBeCloseTo(100, 5);
    expect(geometry.pointAt(0.5).x).toBeCloseTo(50, 0);
  });

  it("is longer than the straight line when the ends are at different heights", () => {
    const geometry = curve(0, 0, 100, 80);
    expect(geometry.length).toBeGreaterThan(Math.hypot(100, 80));
    expect(geometry.pointAt(1).y).toBeCloseTo(80, 5);
  });
});

describe("relationshipLabels", () => {
  it("names a node's lines only where they differ", () => {
    const labels = relationshipLabels([
      { from: "repo", to: "a", relationship: "deploys-through" },
      { from: "repo", to: "b", relationship: "deploys-through" },
      { from: "proxy", to: "site", relationship: "serves" },
      { from: "proxy", to: "run", relationship: "proxies-to" },
    ]);
    expect([...labels]).toEqual([
      ["proxy->site", "Serves"],
      ["proxy->run", "Proxies to"],
    ]);
  });
});

describe("endpointFacts", () => {
  it("is live only while checks are landing", () => {
    const node = endpoint({ runtimeState: "operational" }, check("success", 200));
    expect(endpointFacts(node, Date.parse("2026-11-21T12:00:00Z")).fresh).toBe(true);
    expect(endpointFacts(node, Date.parse("2026-11-21T12:10:00Z")).fresh).toBe(false);
    expect(endpointFacts(endpoint({ runtimeState: "unknown" }, null), NOW).fresh).toBe(false);
  });
});

describe("an endpoint in maintenance", () => {
  const node = endpoint(
    {
      runtimeState: "maintenance",
      maintenance: {
        id: "w",
        title: "DNS provider change",
        startsAt: "2026-11-21T11:45:00.000Z",
        endsAt: "2026-11-21T12:30:00.000Z",
        openEnded: false,
      },
    },
    check("failure", 522),
  );

  it("keeps its light flowing and explains the window, with the time until it ends", () => {
    expect(wireMode(node, true)).toBe("ok");
    expect(endpointFoot(node, NOW)).toMatch(/^DNS provider change · until /);
    const facts = endpointFacts(node, NOW);
    expect(facts).toMatchObject({ tone: "maintenance", stateLabel: "In maintenance" });
    expect(facts.since).toBe("30 min");
  });
});

describe("the builder's lines", () => {
  const draft = (lines: Record<string, string>) => ({
    line: (id: string) => (id in lines ? { state: lines[id] ?? "" } : null),
  });
  const node = (id: string, kind: TopologyNodeView["kind"]) => ({ id, kind }) as TopologyNodeView;

  it("flow into an endpoint or listing the draft sets up, and are dotted otherwise", () => {
    const lines = draft({ site: "ready", paused: "shown", ext: "ready", bare: "todo" });
    expect(draftMode(lines, node("site", "endpoint"), true)).toBe("ok");
    expect(draftMode(lines, node("paused", "endpoint"), true)).toBe("dim");
    expect(draftMode(lines, node("ext", "listing"), true)).toBe("ok");
    expect(draftMode(lines, node("bare", "listing"), true)).toBe("dim");
  });

  it("flow into the last node on a path when the draft sets up its reading", () => {
    const lines = draft({ worker: "ready", tables: "shown" });
    expect(draftMode(lines, node("worker", "runtime"), true)).toBe("ok");
    expect(draftMode(lines, node("tables", "runtime"), true)).toBe("dim");
  });

  it("leave every other line, and the dashboard's, to what infrared has read", () => {
    expect(draftMode(draft({ worker: "shown" }), node("worker", "runtime"), false)).toBeNull();
    expect(draftMode(null, node("site", "endpoint"), true)).toBeNull();
  });
});
