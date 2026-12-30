import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { countingD1 } from "./counting";
import {
  type CycleUsage,
  readCycles,
  readUsageDay,
  recordApiUsage,
  recordConnectorUsage,
  recordCycleUsage,
  recordProviderUsage,
  recordStepUsage,
  utcDay,
} from "./usage";

const NO_D1 = { queries: 0, rowsRead: 0, rowsWritten: 0 };

function cycle(runId: string, overrides: Partial<CycleUsage> = {}): CycleUsage {
  return {
    runId,
    completedAt: `${runId.slice(0, 16)}:04.000Z`,
    durationMs: 820,
    checked: 6,
    failed: 1,
    subrequests: 7,
    stepAttempts: 1,
    d1: { queries: 12, rowsRead: 40, rowsWritten: 14 },
    watchdog: null,
    ...overrides,
  };
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM usage_days"),
    env.DB.prepare("DELETE FROM cycles"),
    env.DB.prepare("DELETE FROM system_state"),
  ]);
});

describe("countingD1", () => {
  it("adds D1's reported rows for every way of running a query", async () => {
    const { db, totals } = countingD1(env.DB);
    await db
      .prepare("INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)")
      .bind("a", "1", "now")
      .run();
    await db.batch([
      db.prepare("INSERT INTO system_state (key, value, updated_at) VALUES ('b', '2', 'now')"),
      db.prepare("INSERT INTO system_state (key, value, updated_at) VALUES ('c', '3', 'now')"),
    ]);
    expect(totals).toEqual({ queries: 3, rowsRead: expect.any(Number) as number, rowsWritten: 3 });

    const before = totals.rowsRead;
    const all = await db
      .prepare("SELECT key FROM system_state ORDER BY key")
      .all<{ key: string }>();
    expect(all.results.map((row) => row.key)).toEqual(["a", "b", "c"]);
    expect(await db.prepare("SELECT key FROM system_state ORDER BY key").first("key")).toBe("a");
    expect(
      await db.prepare("SELECT key, value FROM system_state WHERE key = ?").bind("b").first(),
    ).toEqual({ key: "b", value: "2" });
    expect(await db.prepare("SELECT key FROM system_state WHERE key = 'z'").first()).toBeNull();
    expect(totals.queries).toBe(7);
    expect(totals.rowsRead).toBeGreaterThan(before + 6);
  });
});

describe("recordCycleUsage", () => {
  it("adds each cycle to the day and keeps its record", async () => {
    await env.DB.batch(recordCycleUsage(env.DB, cycle("2026-11-22T08:00Z")));
    await env.DB.batch(
      recordCycleUsage(
        env.DB,
        cycle("2026-11-22T08:01Z", { subrequests: 11, failed: 0, watchdog: 200 }),
      ),
    );

    expect(await readUsageDay(env.DB, "2026-11-22")).toEqual({
      day: "2026-11-22",
      firstRunId: "2026-11-22T08:00Z",
      cycles: 2,
      stepAttempts: 2,
      checks: 12,
      rowsRead: 80,
      // Each cycle's own writes plus its counters row and its record.
      rowsWritten: 2 * (14 + 2),
      apiRequests: 0,
      providerReads: 0,
      connectorReads: 0,
      reports: 0,
      peakSubrequests: 11,
      firstDay: true,
    });
    expect(await readCycles(env.DB, "2026-11-22T08:01Z")).toEqual([
      {
        runId: "2026-11-22T08:01Z",
        completedAt: "2026-11-22T08:01:04.000Z",
        durationMs: 820,
        checked: 6,
        failed: 0,
        subrequests: 11,
        watchdog: 200,
      },
    ]);
  });

  it("counts a retry's step attempt and reads, but not another cycle", async () => {
    await env.DB.batch(recordCycleUsage(env.DB, cycle("2026-11-22T08:00Z")));
    await env.DB.batch(
      recordCycleUsage(
        env.DB,
        cycle("2026-11-22T08:00Z", {
          checked: 0,
          failed: 0,
          durationMs: 90,
          subrequests: 0,
          d1: { queries: 3, rowsRead: 6, rowsWritten: 0 },
        }),
      ),
    );

    expect(await readUsageDay(env.DB, "2026-11-22")).toMatchObject({
      cycles: 1,
      stepAttempts: 2,
      checks: 6,
      rowsRead: 46,
      rowsWritten: 14 + 2 + 1,
    });
    expect(await readCycles(env.DB, "2026-11-22T00:00Z")).toMatchObject([{ durationMs: 820 }]);
  });

  it("counts the attempts a successful retry stands in for", async () => {
    await env.DB.batch(recordCycleUsage(env.DB, cycle("2026-11-22T08:00Z", { stepAttempts: 2 })));
    expect(await readUsageDay(env.DB, "2026-11-22")).toMatchObject({ cycles: 1, stepAttempts: 2 });
  });
});

describe("recordApiUsage", () => {
  it("adds requests to the day without marking when counting began", async () => {
    const at = Date.parse("2026-11-22T09:30:00Z");
    await recordApiUsage(env.DB, at, { queries: 2, rowsRead: 120, rowsWritten: 0 }).run();
    await recordApiUsage(env.DB, at, { queries: 1, rowsRead: 30, rowsWritten: 0 }).run();
    expect(await readUsageDay(env.DB, utcDay(at))).toMatchObject({
      firstRunId: null,
      apiRequests: 2,
      rowsRead: 150,
      rowsWritten: 2,
      cycles: 0,
    });

    await env.DB.batch(recordCycleUsage(env.DB, cycle("2026-11-22T09:31Z", { d1: NO_D1 })));
    expect(await readUsageDay(env.DB, "2026-11-22")).toMatchObject({
      firstRunId: "2026-11-22T09:31Z",
      cycles: 1,
      apiRequests: 2,
    });
  });
});

describe("provider and connector usage", () => {
  it("counts a provider read's further steps as steps, not as another run", async () => {
    const at = Date.parse("2026-11-22T09:30:00Z");
    const d1 = { queries: 1, rowsRead: 10, rowsWritten: 2 };
    await recordProviderUsage(env.DB, at, 1, d1).run();
    // Its listings step and its domains and certificates step.
    await recordStepUsage(env.DB, at, 1, d1).run();
    await recordStepUsage(env.DB, at, 2, d1).run();
    await recordConnectorUsage(env.DB, at, 1, d1).run();
    expect(await readUsageDay(env.DB, utcDay(at))).toMatchObject({
      providerReads: 1,
      connectorReads: 1,
      stepAttempts: 5,
      rowsRead: 40,
      // Each record's own rows plus its write to the counters row.
      rowsWritten: 12,
    });
  });
});

describe("readUsageDay", () => {
  it("is null for a day with nothing counted, and knows a later day isn't the first", async () => {
    expect(await readUsageDay(env.DB, "2026-11-22")).toBeNull();
    await env.DB.batch([
      ...recordCycleUsage(env.DB, cycle("2026-11-21T23:59Z")),
      ...recordCycleUsage(env.DB, cycle("2026-11-22T00:00Z")),
    ]);
    expect(await readUsageDay(env.DB, "2026-11-21")).toMatchObject({ firstDay: true });
    expect(await readUsageDay(env.DB, "2026-11-22")).toMatchObject({ firstDay: false });
  });
});
