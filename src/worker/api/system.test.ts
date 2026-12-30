import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { BudgetResponse, SummaryResponse, SystemResponse } from "../../shared/api";
import { ABSOLUTE_MAX_ENABLED_MONITORS, projectDailyUsage, RETENTION } from "../../shared/budget";
import { topology } from "../topology";
import { releaseView } from "./system";

const origin = "http://localhost";
const enabled = topology.monitors.filter((monitor) => monitor.enabled).length;

describe("GET /api/system", () => {
  it("lists the GitHub connector, not set up until its secrets are, for each repository read", async () => {
    const system = await (
      await exports.default.fetch(`${origin}/api/system`)
    ).json<SystemResponse>();
    const github = system.connectors.find((connector) => connector.id === "github");
    expect(github?.hosts).toEqual(["api.github.com"]);
    expect(github?.status).toMatchObject({
      app: "off",
      webhook: "off",
      problem: null,
      lastReadAt: null,
    });
    expect(github?.status?.repositories.map((entry) => entry.repository)).toContain(
      "example-org/inkwell",
    );
  });

  it("reports the Worker's name, version, scheduler, topology and retention policy", async () => {
    const response = await exports.default.fetch(`${origin}/api/system`);
    const system = await response.json<SystemResponse>();

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(typeof system.version.id).toBe("string");
    expect(system).toMatchObject({
      worker: env.WORKER_NAME,
      monitoring: "disabled",
      scheduler: { status: "disabled", staleAfterSeconds: 150, lastCycle: null },
      topology: {
        hash: topology.hash,
        projects: topology.projects.length,
        monitors: topology.monitors.length,
        enabledMonitors: enabled,
        maxEnabledMonitors: topology.maxEnabledMonitors,
      },
      retention: { ...RETENTION, incidents: "indefinite" },
      lastCleanup: null,
      cycles: [],
    });
  });

  it("reports today's usage, the email channel without addresses, and the last hour's cycles", async () => {
    const runId = `${new Date(Date.now() - 5 * 60_000).toISOString().slice(0, 16)}Z`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO cycles (run_id, completed_at, duration_ms, checked, failed, subrequests)
         VALUES (?, ?, 640, 6, 1, 7)`,
      ).bind(runId, new Date().toISOString()),
      env.DB.prepare(
        "INSERT INTO cycles (run_id, completed_at, duration_ms, checked, failed, subrequests) VALUES ('2020-01-01T00:00Z', '2020-01-01T00:00:01Z', 500, 6, 0, 6)",
      ),
    ]);
    const system = await (
      await exports.default.fetch(`${origin}/api/system`)
    ).json<SystemResponse>();

    expect(system.cycles).toEqual([{ runId, durationMs: 640, checked: 6, failed: 1 }]);
    expect(system.usage.day).toBe(new Date().toISOString().slice(0, 10));
    expect(system.usage.workflowSteps).toMatchObject({ limit: 16_667, basis: "topology" });
    expect(system.usage.requests).toMatchObject({ limit: 333_333, basis: "pace" });
    expect(system.alerts).toMatchObject({
      // The test environment configures one recipient and an API key.
      status: "ready",
      problem: null,
      from: "alerts@infrared.harrisonjennings.au",
      recipients: 1,
      sentToday: 0,
      dailyCap: 100,
      lastEmail: null,
    });
    expect(JSON.stringify(system.alerts)).not.toMatch(/"to"|recipients":\s*\[/);
  });

  it("counts each API request's database rows towards the day", async () => {
    const day = new Date().toISOString().slice(0, 10);
    const before = await env.DB.prepare("SELECT api_requests FROM usage_days WHERE day = ?")
      .bind(day)
      .first<number>("api_requests");
    await exports.default.fetch(`${origin}/api/summary`);
    await vi.waitFor(async () => {
      const row = await env.DB.prepare(
        "SELECT api_requests, rows_read FROM usage_days WHERE day = ?",
      )
        .bind(day)
        .first<{ api_requests: number; rows_read: number }>();
      expect(row?.api_requests).toBe((before ?? 0) + 1);
      expect(row?.rows_read).toBeGreaterThan(0);
    });
  });
});

describe("GET /api/system/budget", () => {
  it("returns the projection for the enabled monitors, with limits and safeguards", async () => {
    const budget = await (
      await exports.default.fetch(`${origin}/api/system/budget`)
    ).json<BudgetResponse>();
    // The production topology reads GitHub and has listings and domains.
    expect(budget.projection).toEqual(projectDailyUsage(enabled, 100, true, true, true, true));
    expect(budget.absoluteMaxEnabledMonitors).toBe(ABSOLUTE_MAX_ENABLED_MONITORS);
    expect(budget.included.workflowStepsPerMonth).toBe(500_000);
    expect(budget.resendFree.emailsPerDay).toBe(100);
    expect(budget.dailyAlertEmailCap).toBe(100);
  });
});

describe("GET /api/summary", () => {
  it("reports the scheduler as disabled while monitoring is off", async () => {
    const summary = await (
      await exports.default.fetch(`${origin}/api/summary`)
    ).json<SummaryResponse>();
    expect(summary.scheduler).toBe("disabled");
  });
});

describe("releaseView", () => {
  const latest = (version: string | null) => ({ version, checkedAt: "2026-12-31T12:00:00.000Z" });

  it("offers a newer release, and nothing when the install is current or ahead", () => {
    expect(releaseView("0.1.0", true, latest("0.2.0"))).toEqual({
      version: "0.1.0",
      check: "on",
      newer: "0.2.0",
      checkedAt: "2026-12-31T12:00:00.000Z",
    });
    expect(releaseView("0.2.0", true, latest("0.2.0")).newer).toBeNull();
    expect(releaseView("0.3.0-rc.1", true, latest("0.2.0")).newer).toBeNull();
    expect(releaseView("0.1.0", true, latest(null)).newer).toBeNull();
    expect(releaseView("0.1.0", true, null)).toMatchObject({ newer: null, checkedAt: null });
  });

  it("offers nothing when the check is off or the build is for development", () => {
    expect(releaseView("0.1.0", false, latest("0.2.0"))).toEqual({
      version: "0.1.0",
      check: "off",
      newer: null,
      checkedAt: null,
    });
    expect(releaseView("0.0.0", true, latest("0.2.0"))).toMatchObject({
      check: "development",
      newer: null,
    });
  });

  it("is part of the System response", async () => {
    const response = await exports.default.fetch("http://localhost/api/system");
    const body = await response.json<SystemResponse>();
    expect(body.release).toMatchObject({ check: expect.any(String) as string, newer: null });
  });
});
