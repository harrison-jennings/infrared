import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { MonitorStatsDetail, MonitorStatsResponse } from "../../shared/api";
import { insertCheckResult } from "../db/checks";
import { rollupSql } from "../db/rollups";
import { saveWindow } from "../db/maintenance";
import { recordLastCycle } from "../db/system-state";
import { topology } from "../topology";
import { coveredMinutes, parseUtcOffset, sliceStarts } from "./stats";

const origin = "http://localhost";
const enabled = topology.monitors.filter((monitor) => monitor.enabled);
const monitor = enabled[0];
if (monitor === undefined) throw new Error("Expected an enabled monitor in the topology");

const END = Date.UTC(2026, 10, 21, 12, 7);
const runIdAt = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

/** A check `minutesAgo` before the end: failing at 3 and 4 minutes ago and 3 hours ago. */
function check(minutesAgo: number) {
  const at = END - minutesAgo * 60_000;
  const failing = minutesAgo === 3 || minutesAgo === 4 || minutesAgo === 180;
  return insertCheckResult(env.DB, runIdAt(at), {
    monitorId: monitor?.id ?? "",
    outcome: failing ? "failure" : "success",
    failureReason: failing ? "unexpected_status" : null,
    statusCode: failing ? 503 : 200,
    latencyMs: failing ? 90 : 100 + (minutesAgo % 5) * 20,
    assertionPassed: failing ? null : true,
    finalHost: "example.com",
    checkedAt: new Date(at + 2000).toISOString(),
  });
}

beforeAll(async () => {
  // A day of minute-by-minute history, rolled up as the migration would, ending at END.
  const statements = Array.from({ length: 24 * 60 }, (_, minutesAgo) => check(minutesAgo));
  for (let start = 0; start < statements.length; start += 200) {
    await env.DB.batch(statements.slice(start, start + 200));
  }
  await env.DB.batch([
    env.DB.prepare(rollupSql(null)),
    // A 20-minute incident two hours before the end.
    env.DB.prepare(
      `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id,
         opening_reason, recovered_at, recovery_run_id)
       VALUES (?, ?, 'recovered', ?, ?, ?, 'timeout', ?, ?)`,
    ).bind(
      `${monitor.id}-stats-test`,
      monitor.id,
      new Date(END - 120 * 60_000).toISOString(),
      runIdAt(END - 120 * 60_000),
      runIdAt(END - 121 * 60_000),
      new Date(END - 100 * 60_000).toISOString(),
      runIdAt(END - 100 * 60_000),
    ),
    // A maintenance window over the incident's last 10 minutes and the 10 after it.
    ...saveWindow(
      env.DB,
      {
        id: "stats-window",
        title: "Upgrade",
        note: null,
        startsAt: new Date(END - 110 * 60_000).toISOString(),
        endsAt: new Date(END - 90 * 60_000).toISOString(),
        plannedEndsAt: new Date(END - 90 * 60_000).toISOString(),
        openEnded: false,
        monitorIds: [monitor.id],
      },
      new Date(END).toISOString(),
      true,
    ),
    recordLastCycle(env.DB, {
      runId: runIdAt(END),
      completedAt: new Date(END + 4000).toISOString(),
      checked: enabled.length,
      failed: 0,
      observerSuspect: false,
    }),
  ]);
});

describe("sliceStarts", () => {
  it("slices each window so the last slice holds the end", () => {
    const end = "2026-11-21T12:07Z";
    const hour = sliceStarts("1h", end);
    expect([hour.length, hour[0], hour.at(-1)]).toEqual([60, "2026-11-21T11:08Z", end]);
    const day = sliceStarts("24h", end);
    expect([day.length, day[0], day.at(-1)]).toEqual([
      96,
      "2026-11-20T12:15Z",
      "2026-11-21T12:00Z",
    ]);
    const week = sliceStarts("7d", end);
    expect([week.length, week[0], week.at(-1)]).toEqual([
      84,
      "2026-11-14T14:00Z",
      "2026-11-21T12:00Z",
    ]);
  });
});

describe("day-long slices", () => {
  it("run from the viewer's midnight to the next", () => {
    // 12:07 UTC is 23:07 in Sydney (UTC+11), so the last day starts at 13:00 UTC the day before.
    const month = sliceStarts("30d", "2026-11-21T12:07Z", 660);
    expect([month.length, month[0], month.at(-1)]).toEqual([
      30,
      "2026-10-22T13:00Z",
      "2026-11-20T13:00Z",
    ]);
    const quarter = sliceStarts("90d", "2026-11-21T12:07Z", -300);
    expect([quarter.length, quarter.at(-1)]).toEqual([90, "2026-11-21T05:00Z"]);
  });

  it("accept only real UTC offsets", () => {
    expect(["", "660", "-300", "0", "-840"].map((value) => parseUtcOffset(value))).toEqual([
      0, 660, -300, 0, -840,
    ]);
    expect(["7", "900", "abc", "1.5"].map((value) => parseUtcOffset(value))).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("coveredMinutes", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 21, 0, minute)).toISOString();
  const from = Date.parse(at(0));
  const to = Date.parse(at(60));

  it("counts overlapping incidents once, clips them to the range, and runs open ones to its end", () => {
    expect(
      coveredMinutes(
        [
          { openedAt: at(-10), recoveredAt: at(5) },
          { openedAt: at(10), recoveredAt: at(20) },
          { openedAt: at(15), recoveredAt: at(25) },
          { openedAt: at(50), recoveredAt: null },
        ],
        from,
        to,
      ),
    ).toBe(5 + 15 + 10);
  });
});

describe("GET /api/monitors/stats", () => {
  async function stats(window: string, query = "") {
    const response = await exports.default.fetch(
      `${origin}/api/monitors/stats?window=${window}${query}`,
    );
    return { status: response.status, body: await response.json<MonitorStatsResponse>() };
  }

  it("covers every enabled monitor, ending at the last cycle", async () => {
    const { status, body } = await stats("24h");
    expect(status).toBe(200);
    expect(body.end).toBe("2026-11-21T12:07Z");
    expect(body.monitors.map((entry) => entry.monitorId)).toEqual(enabled.map((m) => m.id));
  });

  it("counts the last hour minute by minute from raw checks", async () => {
    const { body } = await stats("1h");
    const entry = body.monitors[0];
    expect(entry).toMatchObject({ checks: 60, failures: 2 });
    expect(entry?.uptime).toBeCloseTo(58 / 60);
    expect(entry?.buckets).toHaveLength(60);
    expect(entry?.buckets.at(-4)).toMatchObject({
      checks: 1,
      failures: 1,
      lastFailure: { reason: "unexpected_status", statusCode: 503 },
    });
    // A minute's median is that minute's latency.
    expect(entry?.buckets.at(-1)?.medianMs).toBe(100);
  });

  it("builds 24 hours from 15-minute rollups and 7 days from 2-hour slices", async () => {
    const day = (await stats("24h")).body.monitors[0];
    expect(day?.buckets).toHaveLength(96);
    expect(day?.failures).toBe(3);
    expect(day?.medianMs).toBeGreaterThan(100);
    expect(day?.medianMs).toBeLessThanOrEqual(200);

    const week = (await stats("7d")).body.monitors[0];
    expect(week?.buckets).toHaveLength(84);
    expect(week?.checks).toBe(24 * 60);
    expect(week?.buckets[0]).toMatchObject({ checks: 0, medianMs: null, lastFailure: null });
    expect(week?.buckets.reduce((sum, bucket) => sum + bucket.checks, 0)).toBe(24 * 60);
  });

  it("counts time in an incident, from the monitor's first data in the window, leaving out maintenance", async () => {
    const day = (await stats("24h")).body.monitors[0];
    // Half the 20-minute incident fell in the window, so only 10 minutes count.
    expect(day).toMatchObject({ downMinutes: 10, maintenanceMinutes: 20, incidents: 1 });
    // From the first rollup in the window (12:15 the day before) to the end of the last cycle,
    // less the 20 minutes of maintenance.
    expect(day?.availability).toBeCloseTo(1 - 10 / 1413, 6);
    expect(day?.buckets.reduce((sum, bucket) => sum + bucket.downMinutes, 0)).toBe(10);
    expect(day?.buckets.reduce((sum, bucket) => sum + bucket.maintenanceMinutes, 0)).toBe(20);
  });

  it("builds 30 and 90 days from day-long slices on the viewer's clock", async () => {
    const quarter = (await stats("90d", "&utcOffset=660")).body.monitors[0];
    expect(quarter?.buckets).toHaveLength(90);
    expect(quarter?.buckets.at(-1)).toMatchObject({ start: "2026-11-20T13:00Z", minutes: 1440 });
    expect(quarter?.checks).toBe(24 * 60);
    expect(quarter?.downMinutes).toBe(10);
    const month = (await stats("30d")).body.monitors[0];
    expect(month?.buckets).toHaveLength(30);
    expect(month?.buckets.at(-1)?.start).toBe("2026-11-21T00:00Z");
  });

  it("rejects an unknown window or offset", async () => {
    expect((await stats("1y")).status).toBe(400);
    expect((await stats("24h", "&utcOffset=7")).status).toBe(400);
  });
});

describe("GET /api/monitors/:id/stats", () => {
  it("adds the window's most recent failures, newest first", async () => {
    const response = await exports.default.fetch(
      `${origin}/api/monitors/${monitor.id}/stats?window=24h`,
    );
    const body = await response.json<MonitorStatsDetail>();
    expect(body).toMatchObject({ monitorId: monitor.id, window: "24h", checks: 1440 - 7 });
    expect(body.recentFailures.map((check) => check.runId)).toEqual([
      runIdAt(END - 3 * 60_000),
      runIdAt(END - 4 * 60_000),
      runIdAt(END - 180 * 60_000),
    ]);
  });

  it("returns 404 for an unknown monitor", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/nope/stats`);
    expect(response.status).toBe(404);
  });
});
