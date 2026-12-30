import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DRILL_ID } from "../../shared/drill";
import { recordDrill } from "../db/system-state";
import { topology } from "../topology";
import { isMonitoringEnabled } from "./run";

async function countCheckResults(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM check_results").first<{
    count: number;
  }>();
  return row?.count ?? 0;
}

describe("isMonitoringEnabled", () => {
  it.each([
    ["true", true],
    ["false", false],
    ["TRUE", false],
    ["1", false],
    ["", false],
  ])("treats %j as %s", (value, expected) => {
    expect(isMonitoringEnabled({ MONITORING_ENABLED: value })).toBe(expected);
  });
});

describe("MonitorCycle", () => {
  it("does nothing while monitoring is disabled", async () => {
    await using instance = await introspectWorkflowInstance(env.MONITOR_CYCLE, "disabled-run");
    await env.MONITOR_CYCLE.create({ id: "disabled-run" });

    await instance.waitForStatus("complete");
    expect(await instance.getOutput()).toEqual({ status: "disabled" });
    expect(await countCheckResults()).toBe(0);
  });

  it("checks every enabled monitor in one durable step when enabled", async () => {
    const original = env.MONITORING_ENABLED;
    (env as { MONITORING_ENABLED: string }).MONITORING_ENABLED = "true";
    try {
      await using instance = await introspectWorkflowInstance(env.MONITOR_CYCLE, "enabled-run");
      await env.MONITOR_CYCLE.create({ id: "enabled-run" });

      await instance.waitForStatus("complete");
      const enabled = topology.monitors.filter((monitor) => monitor.enabled).length;
      const output = (await instance.getOutput()) as { runId: string };

      // Outbound requests are blocked in tests, so every check fails with an unexpected status.
      expect(await instance.waitForStepResult({ name: "monitoring cycle" })).toEqual({
        runId: output.runId,
        checked: enabled,
        failed: enabled,
        skipped: 0,
        opened: 0,
        recovered: 0,
        notifications: { sent: 0, failed: 0, suppressed: 0, retrying: 0 },
        notices: { sent: 0, failed: 0, suppressed: 0, retrying: 0 },
        retention: "completed",
        statusPage: "published",
        // No WATCHDOG_URL in tests.
        watchdog: null,
      });
      expect(output).toMatchObject({ status: "completed", checked: enabled });
      // The cycle also wrote the public status page's snapshot.
      const snapshot = await env.STATUS_KV.get<{ groups: unknown[] }>("snapshot", "json");
      expect(snapshot?.groups.length).toBeGreaterThan(0);
      expect(output.runId).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
      expect(await countCheckResults()).toBe(enabled);

      const usage = await env.DB.prepare(
        "SELECT first_run_id, cycles, step_attempts, checks, rows_read, rows_written FROM usage_days",
      ).first<Record<string, number | string>>();
      expect(usage).toMatchObject({
        first_run_id: output.runId,
        cycles: 1,
        step_attempts: 1,
        checks: enabled,
      });
      // At least the stored results and this record itself; D1 reports the exact counts.
      expect(usage?.rows_written).toBeGreaterThanOrEqual(enabled + 2);
      expect(usage?.rows_read).toBeGreaterThan(0);
      const cycle = await env.DB.prepare("SELECT * FROM cycles").first();
      expect(cycle).toMatchObject({ run_id: output.runId, checked: enabled, failed: enabled });
      // One request per check: the blocked responses are not redirects.
      expect(cycle?.subrequests).toBe(enabled);
    } finally {
      (env as { MONITORING_ENABLED: string }).MONITORING_ENABLED = original;
    }
  });

  it("pings the watchdog when WATCHDOG_URL is set", async () => {
    const original = env.MONITORING_ENABLED;
    const settings = env as { MONITORING_ENABLED: string; WATCHDOG_URL?: string };
    settings.MONITORING_ENABLED = "true";
    settings.WATCHDOG_URL = "https://uptime.betterstack.com/api/v1/heartbeat/test";
    try {
      await using instance = await introspectWorkflowInstance(env.MONITOR_CYCLE, "watchdog-run");
      await env.MONITOR_CYCLE.create({ id: "watchdog-run" });
      await instance.waitForStatus("complete");
      // Outbound requests are blocked in tests, so whatever answered, it's an answer or a 0.
      const output = (await instance.getOutput()) as { watchdog: number | null };
      expect(typeof output.watchdog).toBe("number");
    } finally {
      settings.MONITORING_ENABLED = original;
      delete settings.WATCHDOG_URL;
    }
  });

  it("checks the failure drill's monitor too while a drill runs", async () => {
    const original = env.MONITORING_ENABLED;
    (env as { MONITORING_ENABLED: string }).MONITORING_ENABLED = "true";
    await recordDrill(
      env.DB,
      { active: true, failing: true, startedAt: new Date().toISOString(), finishedAt: null },
      new Date().toISOString(),
    ).run();
    try {
      await using instance = await introspectWorkflowInstance(env.MONITOR_CYCLE, "drill-run");
      await env.MONITOR_CYCLE.create({ id: "drill-run" });
      await instance.waitForStatus("complete");
      // The real monitors may already have this minute's results from the test above, and be
      // skipped; the drill's monitor is checked regardless.
      const output = (await instance.getOutput()) as { checked: number };
      expect(output.checked).toBeGreaterThanOrEqual(1);
      const drillChecks = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM check_results WHERE monitor_id = ?",
      )
        .bind(DRILL_ID)
        .first<number>("count");
      expect(drillChecks).toBe(1);
    } finally {
      (env as { MONITORING_ENABLED: string }).MONITORING_ENABLED = original;
      await env.DB.prepare("DELETE FROM system_state WHERE key = 'drill'").run();
    }
  });
});
