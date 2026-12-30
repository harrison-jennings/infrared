import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type ErrorResponse,
  MANUAL_CHECK_INTERVAL_SECONDS,
  type ManualCheckResponse,
  type MonitorChecksResponse,
  type MonitorDetail,
  type MonitorSummary,
} from "../../shared/api";
import { insertCheckResult } from "../db/checks";
import { claimManualCheck } from "../db/system-state";
import { toRunId } from "../monitor/cycle";
import { topology } from "../topology";

const origin = "http://localhost";
const [first] = topology.monitors;
if (first === undefined) throw new Error("The production topology has no monitors");

// Read once, so the run IDs the checks are stored with match the ones the tests expect even if a
// minute turns over between them.
const loadedAt = Date.now();
const minutesAgo = (minutes: number) => toRunId(loadedAt - minutes * 60_000);

function seed(runId: string, outcome: "success" | "failure") {
  return insertCheckResult(env.DB, runId, {
    monitorId: first?.id ?? "",
    outcome,
    failureReason: outcome === "success" ? null : "unexpected_status",
    statusCode: outcome === "success" ? 200 : 503,
    latencyMs: 120,
    assertionPassed: outcome === "success" ? true : null,
    finalHost: "www.example.com",
    checkedAt: new Date().toISOString(),
  });
}

beforeAll(async () => {
  await env.DB.batch([
    seed(minutesAgo(26 * 60), "success"),
    seed(minutesAgo(90), "failure"),
    seed(minutesAgo(30), "success"),
    seed(minutesAgo(1), "success"),
  ]);
});

describe("GET /api/monitors", () => {
  it("lists every monitor with its latest check", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors`);
    const monitors = await response.json<MonitorSummary[]>();

    expect(response.status).toBe(200);
    expect(monitors.map((monitor) => monitor.id)).toEqual(topology.monitors.map((m) => m.id));
    expect(monitors[0]?.latestCheck).toMatchObject({ runId: minutesAgo(1), outcome: "success" });
    expect(monitors[1]?.latestCheck).toBeNull();
  });
});

describe("GET /api/monitors/:id", () => {
  it("returns the monitor's configuration and latest check", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/${first.id}`);
    const monitor = await response.json<MonitorDetail>();

    expect(monitor).toMatchObject({
      id: first.id,
      assertion: first.assertion,
      incidentPolicy: first.incidentPolicy,
      latestCheck: { runId: minutesAgo(1) },
    });
  });

  it("names the monitor's project and passes its site icon through", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/${first.id}`);
    const monitor = await response.json<MonitorDetail>();
    const project = topology.projects.find((candidate) => candidate.id === first.project);
    expect(monitor.projectLabel).toBe(project?.label);
    expect(monitor.icon).toBe(project?.icon ?? null);
  });

  it("returns 404 for an unknown monitor", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/unknown`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("GET /api/monitors/:id/checks", () => {
  it("returns the last 24 hours oldest first by default", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/${first.id}/checks`);
    const body = await response.json<MonitorChecksResponse>();

    expect(body.window).toBe("24h");
    expect(body.checks.map((check) => check.runId)).toEqual([
      minutesAgo(90),
      minutesAgo(30),
      minutesAgo(1),
    ]);
  });

  it("supports a one-hour window", async () => {
    const response = await exports.default.fetch(
      `${origin}/api/monitors/${first.id}/checks?window=1h`,
    );
    const body = await response.json<MonitorChecksResponse>();
    expect(body.checks.map((check) => check.runId)).toEqual([minutesAgo(30), minutesAgo(1)]);
  });

  it("rejects an unsupported window", async () => {
    const response = await exports.default.fetch(
      `${origin}/api/monitors/${first.id}/checks?window=7d`,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_window" });
  });

  it("returns 404 for an unknown monitor", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors/unknown/checks`);
    expect(response.status).toBe(404);
  });
});

describe("POST /api/monitors/:id/check", () => {
  const post = (id: string, headers: Record<string, string> = { Origin: origin }) =>
    exports.default.fetch(`${origin}/api/monitors/${id}/check`, { method: "POST", headers });

  async function storedChecks(): Promise<number> {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM check_results WHERE monitor_id = ?",
    )
      .bind(first?.id ?? "")
      .first<number>("count");
    return row ?? 0;
  }

  it("checks now without storing the result, then limits how often", async () => {
    const before = await storedChecks();
    const response = await post(first.id);
    expect(response.status).toBe(200);
    const body = await response.json<ManualCheckResponse>();
    // Outbound requests are blocked in tests, so the check fails like any unreachable site.
    expect(body).toMatchObject({ monitorId: first.id, check: { outcome: "failure" } });
    expect(body.check.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await storedChecks()).toBe(before);
    const states = await env.DB.prepare("SELECT COUNT(*) AS count FROM incidents").first<number>(
      "count",
    );
    expect(states).toBe(0);

    const again = await post(first.id);
    expect(again.status).toBe(429);
    const limited = await again.json<ErrorResponse>();
    expect(limited.error).toBe("rate_limited");
    expect(limited.retryAfterSeconds).toBeGreaterThan(0);
    expect(limited.retryAfterSeconds).toBeLessThanOrEqual(MANUAL_CHECK_INTERVAL_SECONDS);
    expect(again.headers.get("retry-after")).toBe(String(limited.retryAfterSeconds));
  });

  it("refuses requests from another site, or with no origin", async () => {
    expect((await post(first.id, { Origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await post(first.id, {})).status).toBe(403);
  });

  it("returns 404 for an unknown monitor", async () => {
    expect((await post("unknown")).status).toBe(404);
  });
});

describe("claimManualCheck", () => {
  it("lets one request in per interval, even when two arrive at once", async () => {
    const now = Date.parse("2026-11-22T10:00:00Z");
    const [a, b] = await Promise.all([
      claimManualCheck(env.DB, "race", now, 30),
      claimManualCheck(env.DB, "race", now, 30),
    ]);
    expect([a.claimed, b.claimed].sort()).toEqual([false, true]);
    expect(await claimManualCheck(env.DB, "race", now + 12_000, 30)).toEqual({
      claimed: false,
      retryAfterSeconds: 18,
    });
    expect(await claimManualCheck(env.DB, "race", now + 30_000, 30)).toEqual({ claimed: true });
  });
});
