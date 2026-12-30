import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { CheckResult } from "../monitor/check";
import { insertCheckResult } from "./checks";
import { bucketEnd, bucketOf, readRollups, refreshRollups, rollupSql } from "./rollups";

function check(
  monitorId: string,
  runId: string,
  outcome: "success" | "failure",
  latencyMs: number | null,
  statusCode: number | null = outcome === "success" ? 200 : 503,
): D1PreparedStatement {
  const result: CheckResult = {
    monitorId,
    outcome,
    failureReason: outcome === "success" ? null : "unexpected_status",
    statusCode,
    latencyMs,
    assertionPassed: outcome === "success" ? true : null,
    finalHost: "example.com",
    checkedAt: `${runId.slice(0, 16)}:02.000Z`,
  };
  return insertCheckResult(env.DB, runId, result);
}

async function rollupsFor(monitorId: string) {
  return (await readRollups(env.DB, [monitorId], "2000-01-01T00:00Z")).get(monitorId) ?? [];
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM check_results"),
    env.DB.prepare("DELETE FROM check_rollups"),
  ]);
});

describe("bucketOf and bucketEnd", () => {
  it("finds the 15-minute window a run falls in, and the next one", () => {
    expect(bucketOf("2026-11-21T08:14Z")).toBe("2026-11-21T08:00Z");
    expect(bucketOf("2026-11-21T08:15Z")).toBe("2026-11-21T08:15Z");
    expect(bucketOf("2026-11-21T23:59Z")).toBe("2026-11-21T23:45Z");
    expect(bucketEnd("2026-11-21T23:45Z")).toBe("2026-11-22T00:00Z");
  });
});

describe("refreshRollups", () => {
  it("summarises a window's checks: counts, latency bands, slowest and the latest failure", async () => {
    await env.DB.batch([
      check("site", "2026-11-21T08:15Z", "success", 40),
      check("site", "2026-11-21T08:16Z", "success", 180),
      check("site", "2026-11-21T08:17Z", "failure", 94, 503),
      check("site", "2026-11-21T08:18Z", "success", 5000),
      check("site", "2026-11-21T08:19Z", "failure", null, null),
      // Outside the window, and another monitor: neither counts.
      check("site", "2026-11-21T08:30Z", "success", 40),
      check("other", "2026-11-21T08:16Z", "success", 40),
    ]);
    const refresh = refreshRollups(env.DB, ["site"], "2026-11-21T08:19Z");
    if (refresh === null) throw new Error("expected a statement");
    await refresh.run();

    const [row, ...rest] = await rollupsFor("site");
    expect(rest).toEqual([]);
    expect(row).toEqual({
      bucket: "2026-11-21T08:15Z",
      checks: 5,
      failures: 2,
      latency: { bands: [1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], max: 5000 },
      // The latest failure had no response.
      lastFailure: { reason: "unexpected_status", statusCode: null },
    });
  });

  it("rewrites the same row when run again, so a retried cycle never double-counts", async () => {
    await env.DB.batch([check("site", "2026-11-21T08:15Z", "success", 40)]);
    const refresh = refreshRollups(env.DB, ["site"], "2026-11-21T08:15Z");
    if (refresh === null) throw new Error("expected a statement");
    await refresh.run();
    await refresh.run();
    expect((await rollupsFor("site"))[0]?.checks).toBe(1);

    await env.DB.batch([check("site", "2026-11-21T08:16Z", "failure", 90, 500)]);
    await refreshRollups(env.DB, ["site"], "2026-11-21T08:16Z")?.run();
    expect(await rollupsFor("site")).toMatchObject([
      { checks: 2, failures: 1, lastFailure: { reason: "unexpected_status", statusCode: 500 } },
    ]);
  });

  it("does nothing for a cycle that checked no monitors", () => {
    expect(refreshRollups(env.DB, [], "2026-11-21T08:15Z")).toBeNull();
  });

  it("backfills every window from history with the migration's statement", async () => {
    await env.DB.batch([
      check("site", "2026-11-21T08:14Z", "success", 40),
      check("site", "2026-11-21T08:15Z", "success", 60),
      check("other", "2026-11-21T09:00Z", "failure", null, null),
    ]);
    await env.DB.prepare(rollupSql(null)).run();
    expect((await rollupsFor("site")).map((row) => [row.bucket, row.checks])).toEqual([
      ["2026-11-21T08:00Z", 1],
      ["2026-11-21T08:15Z", 1],
    ]);
    expect(await rollupsFor("other")).toMatchObject([
      { bucket: "2026-11-21T09:00Z", failures: 1, latency: { max: null } },
    ]);
  });
});
