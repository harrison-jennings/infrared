import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ABSOLUTE_MAX_ENABLED_MONITORS } from "../../shared/budget";
import type { CompiledTopology } from "../../shared/topology";
import { checksSince, insertCheckResult } from "../db/checks";
import { readIncidentTimeline } from "../db/incidents";
import { saveWindow } from "../db/maintenance";
import { readRollups } from "../db/rollups";
import { readMonitorStates } from "../db/monitor-state";
import { readLastCycle } from "../db/system-state";
import { CANONICAL_PAGE, fakeDependencies, htmlMonitor } from "../test/fixtures";
import type { CheckResult } from "./check";
import {
  looksLikeObserverFailure,
  MonitorLimitExceededError,
  monitorsToCheck,
  runCycle,
  toRunId,
} from "./cycle";

const page = () => new Response(CANONICAL_PAGE);

const monitors = [
  htmlMonitor({ id: "alpha", url: "https://alpha.example.com/" }),
  htmlMonitor({ id: "beta", url: "https://beta.example.com/" }),
  htmlMonitor({
    id: "gamma",
    url: "https://gamma.example.com/healthy",
    assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
  }),
];

function topologyWith(overrides: Partial<CompiledTopology>): CompiledTopology {
  return {
    version: 1,
    hash: "sha256-test",
    maxEnabledMonitors: 12,
    dailyAlertEmailCap: 100,
    alertEmail: { timeZone: "UTC" },
    providers: [],
    privacy: "full",
    cloudflare: { workersDev: null, accountId: null },
    reporters: [],
    heartbeats: [],
    domains: [],
    statusPage: null,
    projects: [],
    monitors,
    ...overrides,
  };
}

async function storedRunIds(monitorId: string): Promise<string[]> {
  return (await checksSince(env.DB, monitorId, "")).map((check) => check.runId);
}

describe("toRunId", () => {
  it.each([
    [Date.UTC(2026, 10, 21, 8, 15, 0, 0), "2026-11-21T08:15Z"],
    [Date.UTC(2026, 10, 21, 8, 15, 59, 999), "2026-11-21T08:15Z"],
    [Date.UTC(2026, 11, 31, 23, 59, 30), "2026-12-31T23:59Z"],
  ])("derives the scheduled minute from %i", (time, expected) => {
    expect(toRunId(time)).toBe(expected);
  });

  it("sorts chronologically as text", () => {
    const ids = [Date.UTC(2026, 10, 21, 9, 5), Date.UTC(2026, 10, 21, 10, 0)].map(toRunId);
    expect([...ids].sort()).toEqual(ids);
  });
});

describe("monitorsToCheck", () => {
  it("checks only enabled monitors", () => {
    const topology = topologyWith({
      monitors: [monitors[0], { ...htmlMonitor({ id: "off" }), enabled: false }].filter(
        (monitor) => monitor !== undefined,
      ),
    });
    expect(monitorsToCheck(topology).map((monitor) => monitor.id)).toEqual(["alpha"]);
  });

  it("refuses to run above the compiled limit", () => {
    expect(() => monitorsToCheck(topologyWith({ maxEnabledMonitors: 2 }))).toThrow(
      MonitorLimitExceededError,
    );
  });

  it("never exceeds the absolute limit, whatever the compiled topology says", () => {
    const many = Array.from({ length: ABSOLUTE_MAX_ENABLED_MONITORS + 1 }, (_, index) =>
      htmlMonitor({ id: `m${String(index)}`, url: `https://m${String(index)}.example.com/` }),
    );
    expect(() =>
      monitorsToCheck(topologyWith({ maxEnabledMonitors: 100, monitors: many })),
    ).toThrow(MonitorLimitExceededError);
  });
});

describe("runCycle", () => {
  it("stores one result per monitor and records the cycle", async () => {
    const { deps } = fakeDependencies({
      "https://alpha.example.com/": page,
      "https://beta.example.com/": page,
      "https://gamma.example.com/healthy": () => new Response("ok"),
    });
    const summary = await runCycle(env.DB, monitors, "2026-11-21T08:15Z", deps);

    expect(summary).toEqual({
      runId: "2026-11-21T08:15Z",
      checked: 3,
      failed: 0,
      skipped: 0,
      opened: 0,
      recovered: 0,
    });
    for (const monitor of monitors) {
      expect(await storedRunIds(monitor.id)).toEqual(["2026-11-21T08:15Z"]);
    }
    await expect(readLastCycle(env.DB)).resolves.toMatchObject({
      runId: "2026-11-21T08:15Z",
      checked: 3,
      failed: 0,
    });
  });

  it("checks monitors concurrently", async () => {
    let inFlight = 0;
    let peak = 0;
    const slow = async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight--;
      return page();
    };
    const { deps } = fakeDependencies({
      "https://alpha.example.com/": slow,
      "https://beta.example.com/": slow,
      "https://gamma.example.com/healthy": slow,
    });
    await runCycle(env.DB, monitors, "2026-11-21T08:16Z", deps);
    expect(peak).toBe(monitors.length);
  });

  it("stores every other result when one monitor fails", async () => {
    const { deps } = fakeDependencies({
      "https://alpha.example.com/": page,
      "https://gamma.example.com/healthy": () => new Response("ok"),
    });
    const summary = await runCycle(env.DB, monitors, "2026-11-21T08:17Z", deps);

    expect(summary.failed).toBe(1);
    const [beta] = await checksSince(env.DB, "beta", "2026-11-21T08:17Z");
    expect(beta).toMatchObject({ outcome: "failure", failureReason: "network_error" });
    expect(await storedRunIds("alpha")).toContain("2026-11-21T08:17Z");
    expect(await storedRunIds("gamma")).toContain("2026-11-21T08:17Z");
  });

  it("does not duplicate results when the same run is retried", async () => {
    const failing = fakeDependencies({});
    await runCycle(env.DB, monitors, "2026-11-21T08:18Z", failing.deps);

    const healthy = fakeDependencies({
      "https://alpha.example.com/": page,
      "https://beta.example.com/": page,
      "https://gamma.example.com/healthy": () => new Response("ok"),
    });
    const retry = await runCycle(env.DB, monitors, "2026-11-21T08:18Z", healthy.deps);

    expect(retry).toMatchObject({ checked: 0, skipped: 3 });
    expect(healthy.requests).toHaveLength(0);
    const checks = await checksSince(env.DB, "alpha", "2026-11-21T08:18Z");
    expect(checks).toHaveLength(1);
    expect(checks[0]?.outcome).toBe("failure");
  });

  it("keeps the 15-minute rollup in step, without double-counting a retried run", async () => {
    const healthy = fakeDependencies({
      "https://alpha.example.com/": page,
      "https://beta.example.com/": page,
      "https://gamma.example.com/healthy": () => new Response("ok"),
    });
    await runCycle(env.DB, monitors, "2026-11-21T08:31Z", healthy.deps);
    await runCycle(env.DB, monitors, "2026-11-21T08:32Z", healthy.deps);
    await runCycle(env.DB, monitors, "2026-11-21T08:32Z", healthy.deps);

    const rollups = await readRollups(env.DB, ["alpha"], "2026-11-21T08:30Z");
    expect(rollups.get("alpha")).toMatchObject([
      { bucket: "2026-11-21T08:30Z", checks: 2, failures: 0 },
    ]);
  });

  it("still stores results and records the cycle if the rollup can't be written", async () => {
    await env.DB.prepare("ALTER TABLE check_rollups RENAME TO check_rollups_away").run();
    try {
      const healthy = fakeDependencies({
        "https://alpha.example.com/": page,
        "https://beta.example.com/": page,
        "https://gamma.example.com/healthy": () => new Response("ok"),
      });
      const summary = await runCycle(env.DB, monitors, "2026-11-21T08:40Z", healthy.deps);
      expect(summary).toMatchObject({ checked: 3, failed: 0 });
      expect(await storedRunIds("alpha")).toContain("2026-11-21T08:40Z");
    } finally {
      await env.DB.prepare("ALTER TABLE check_rollups_away RENAME TO check_rollups").run();
    }
  });

  it("never lets an older cycle overwrite the latest cycle record", async () => {
    const { deps } = fakeDependencies({});
    await runCycle(env.DB, monitors, "2026-11-21T09:00Z", deps);
    await runCycle(env.DB, monitors, "2026-11-21T08:59Z", deps);
    await expect(readLastCycle(env.DB)).resolves.toMatchObject({ runId: "2026-11-21T09:00Z" });
  });
});

describe("check result storage", () => {
  it("writes a single D1 row per result", async () => {
    const [result] = await env.DB.batch([
      insertCheckResult(env.DB, "2026-11-21T10:00Z", {
        monitorId: "alpha",
        outcome: "success",
        failureReason: null,
        statusCode: 200,
        latencyMs: 40,
        assertionPassed: true,
        finalHost: "alpha.example.com",
        checkedAt: "2026-11-21T10:00:01.000Z",
      }),
    ]);
    expect(result?.meta.rows_written).toBe(1);
  });
});

describe("maintenance windows", () => {
  const monitor = htmlMonitor({ id: "theta", url: "https://theta.example.com/" });
  const target = fakeDependencies({
    "https://theta.example.com/": () => new Response("down", { status: 503 }),
  });
  const at = (minute: number) => Date.UTC(2026, 10, 23, 0, minute);

  it("checks a monitor in a window but opens no incident or alert until the window ends", async () => {
    await env.DB.batch(
      saveWindow(
        env.DB,
        {
          id: "window-theta",
          title: "Upgrade",
          note: null,
          startsAt: new Date(at(0)).toISOString(),
          endsAt: new Date(at(3)).toISOString(),
          plannedEndsAt: new Date(at(3)).toISOString(),
          openEnded: false,
          monitorIds: ["theta"],
        },
        new Date(at(0)).toISOString(),
        true,
      ),
    );
    for (let minute = 0; minute < 3; minute++) {
      const summary = await runCycle(env.DB, [monitor], toRunId(at(minute)), target.deps, {
        labels: ["Inbox"],
      });
      expect(summary).toMatchObject({ checked: 1, failed: 1, opened: 0 });
    }
    expect(await storedRunIds("theta")).toHaveLength(3);
    expect((await readMonitorStates(env.DB)).get("theta")?.runtimeState).toBe("maintenance");
    const queued = await env.DB.prepare("SELECT COUNT(*) AS count FROM notification_log").first<{
      count: number;
    }>();

    // After the window, the failing streak starts afresh: suspect, then an incident.
    await runCycle(env.DB, [monitor], toRunId(at(3)), target.deps, { labels: ["Inbox"] });
    expect((await readMonitorStates(env.DB)).get("theta")?.runtimeState).toBe("suspect");
    const opened = await runCycle(env.DB, [monitor], toRunId(at(4)), target.deps, {
      labels: ["Inbox"],
    });
    expect(opened.opened).toBe(1);
    const after = await env.DB.prepare("SELECT COUNT(*) AS count FROM notification_log").first<{
      count: number;
    }>();
    expect((after?.count ?? 0) - (queued?.count ?? 0)).toBe(1);
  });
});

describe("incident lifecycle", () => {
  const monitor = htmlMonitor({ id: "delta", url: "https://delta.example.com/" });
  let healthy = true;
  const target = fakeDependencies({
    "https://delta.example.com/": () => (healthy ? page() : new Response("down", { status: 503 })),
  });
  let minute = 0;

  /** Runs one cycle for `delta` at the next minute with the given health. */
  async function cycle(outcome: "S" | "F") {
    healthy = outcome === "S";
    const runId = toRunId(Date.UTC(2026, 10, 22, 0, minute++));
    return runCycle(env.DB, [monitor], runId, target.deps);
  }

  async function incidents() {
    const { results } = await env.DB.prepare(
      "SELECT id, status FROM incidents WHERE monitor_id = 'delta' ORDER BY opened_at",
    ).all<{ id: string; status: string }>();
    return results;
  }

  async function state() {
    return (await readMonitorStates(env.DB)).get("delta");
  }

  it("makes a monitor suspect after one failure without opening an incident", async () => {
    await cycle("S");
    const summary = await cycle("F");
    expect(summary.opened).toBe(0);
    expect((await state())?.runtimeState).toBe("suspect");
    expect(await incidents()).toEqual([]);
  });

  it("opens exactly one incident on the second consecutive failure", async () => {
    const summary = await cycle("F");
    expect(summary.opened).toBe(1);

    const [incident] = await incidents();
    expect(incident).toEqual({ id: "delta-20261122T0002Z", status: "open" });
    expect(await state()).toMatchObject({
      runtimeState: "outage",
      openIncidentId: "delta-20261122T0002Z",
    });
  });

  it("keeps the same incident open through further failures", async () => {
    await cycle("F");
    await cycle("F");
    expect(await incidents()).toHaveLength(1);
  });

  it("does not close the incident after one successful check", async () => {
    const summary = await cycle("S");
    expect(summary.recovered).toBe(0);
    expect(await incidents()).toEqual([{ id: "delta-20261122T0002Z", status: "open" }]);
    expect(await state()).toMatchObject({ runtimeState: "outage", consecutiveSuccesses: 1 });
  });

  it("closes the incident after two consecutive successful checks", async () => {
    const summary = await cycle("S");
    expect(summary.recovered).toBe(1);
    expect(await incidents()).toEqual([{ id: "delta-20261122T0002Z", status: "recovered" }]);
    expect(await state()).toMatchObject({ runtimeState: "operational", openIncidentId: null });
  });

  it("records a timeline from the first failure to recovery", async () => {
    const timeline = await readIncidentTimeline(env.DB, "delta-20261122T0002Z");
    expect(timeline?.incident).toMatchObject({
      firstFailureRunId: "2026-11-22T00:01Z",
      openingRunId: "2026-11-22T00:02Z",
      openingReason: "unexpected_status",
      recoveryRunId: "2026-11-22T00:06Z",
    });
    expect(timeline?.events.map((event) => event.type)).toEqual(["opened", "recovered"]);
    expect(timeline?.checks.map((check) => check.outcome)).toEqual([
      "failure",
      "failure",
      "failure",
      "failure",
      "success",
      "success",
    ]);
    expect(timeline?.checksTruncated).toBe(false);
  });

  it("opens a new incident if the monitor fails again later", async () => {
    await cycle("F");
    await cycle("F");
    expect((await incidents()).map((incident) => incident.status)).toEqual(["recovered", "open"]);
  });

  it("changes nothing when a processed run is retried", async () => {
    const before = { incidents: await incidents(), state: await state() };
    const runId = toRunId(Date.UTC(2026, 10, 22, 0, minute - 1));
    healthy = true;
    const retry = await runCycle(env.DB, [monitor], runId, target.deps);

    expect(retry).toMatchObject({ checked: 0, skipped: 1, opened: 0, recovered: 0 });
    expect(await incidents()).toEqual(before.incidents);
    expect(await state()).toEqual(before.state);
  });

  it("ignores a late cycle older than the latest stored result", async () => {
    const late = await runCycle(
      env.DB,
      [monitor],
      toRunId(Date.UTC(2026, 10, 22, 0, 0)),
      target.deps,
    );
    expect(late).toMatchObject({ checked: 0, skipped: 1 });
  });
});

describe("concurrent cycles", () => {
  it("never stores a second open incident; the conflicting batch fails as a whole", async () => {
    const monitor = htmlMonitor({ id: "epsilon", url: "https://epsilon.example.com/" });
    const failing = fakeDependencies({});
    await runCycle(env.DB, [monitor], "2026-11-23T00:00Z", failing.deps);

    // Simulate another cycle that opened an incident after this one read the monitor's state.
    await env.DB.prepare(
      `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason)
       VALUES ('epsilon-other', 'epsilon', 'open', '2026-11-23T00:00:30Z', '2026-11-23T00:00Z', '2026-11-23T00:00Z', 'network_error')`,
    ).run();

    await expect(runCycle(env.DB, [monitor], "2026-11-23T00:01Z", failing.deps)).rejects.toThrow();

    const { results } = await env.DB.prepare(
      "SELECT id FROM incidents WHERE monitor_id = 'epsilon'",
    ).all<{ id: string }>();
    expect(results.map((row) => row.id)).toEqual(["epsilon-other"]);
    expect(await checksSince(env.DB, "epsilon", "2026-11-23T00:01Z")).toEqual([]);
  });
});

describe("observer failure", () => {
  const result = (overrides: Partial<CheckResult>): CheckResult => ({
    monitorId: "x",
    outcome: "failure",
    failureReason: "network_error",
    statusCode: null,
    latencyMs: null,
    assertionPassed: null,
    finalHost: null,
    checkedAt: "2026-11-21T08:15:00.000Z",
    ...overrides,
  });

  it.each<[string, CheckResult[], boolean]>([
    ["every check failing the same way", [result({}), result({}), result({})], true],
    [
      "every check returning the same error status",
      [
        result({ failureReason: "unexpected_status", statusCode: 522 }),
        result({ failureReason: "unexpected_status", statusCode: 522 }),
      ],
      true,
    ],
    ["different reasons", [result({}), result({ failureReason: "timeout" })], false],
    [
      "different statuses",
      [
        result({ failureReason: "unexpected_status", statusCode: 503 }),
        result({ failureReason: "unexpected_status", statusCode: 404 }),
      ],
      false,
    ],
    [
      "one success",
      [result({}), result({ outcome: "success", failureReason: null, statusCode: 200 })],
      false,
    ],
    ["a single check", [result({})], false],
    ["no checks", [], false],
  ])("%s → %s", (_name, results, expected) => {
    expect(looksLikeObserverFailure(results)).toBe(expected);
  });

  it("flags the cycle record but still opens incidents normally", async () => {
    const zeta = [
      htmlMonitor({ id: "zeta-1", url: "https://zeta-1.example.com/" }),
      htmlMonitor({ id: "zeta-2", url: "https://zeta-2.example.com/" }),
    ];
    const { deps } = fakeDependencies({});
    await runCycle(env.DB, zeta, "2026-11-24T00:00Z", deps);
    const second = await runCycle(env.DB, zeta, "2026-11-24T00:01Z", deps);

    expect(second.opened).toBe(2);
    await expect(readLastCycle(env.DB)).resolves.toMatchObject({
      runId: "2026-11-24T00:01Z",
      observerSuspect: true,
    });
  });
});
