import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { insertCheckResult } from "../db/checks";
import { writeMonitorState } from "../db/monitor-state";
import { readLastCleanup } from "../db/system-state";
import { toRunId } from "../monitor/cycle";
import { retentionCutoffs, runRetentionIfDue } from "./retention";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 31, 12, 0);

function check(monitorId: string, ageDays: number) {
  const time = now - ageDays * DAY;
  return insertCheckResult(env.DB, toRunId(time), {
    monitorId,
    outcome: "success",
    failureReason: null,
    statusCode: 200,
    latencyMs: 50,
    assertionPassed: true,
    finalHost: "example.com",
    checkedAt: new Date(time).toISOString(),
  });
}

function notification(id: string, ageDays: number, status: "sent" | "pending" | "failed") {
  const createdAt = new Date(now - ageDays * DAY).toISOString();
  return env.DB.prepare(
    `INSERT INTO notification_log (id, incident_id, event_type, recipient_slot, status, created_at, sent_at)
     VALUES (?, 'incident', 'opened', 0, ?, ?, ?)`,
  ).bind(id, status, createdAt, status === "sent" ? createdAt : null);
}

/** A 15-minute rollup for the window `ageDays` ago, inserted directly. */
function rollup(monitorId: string, ageDays: number) {
  return env.DB.prepare(
    `INSERT INTO check_rollups (monitor_id, bucket, checks, failures, latency_count, latency_sum, latency_max,
       h_50, h_100, h_150, h_200, h_300, h_400, h_600, h_800, h_1200, h_2000, h_4000, h_over)
     VALUES (?, ?, 15, 0, 15, 750, 50, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`,
  ).bind(monitorId, toRunId(now - ageDays * DAY));
}

function cycleRecord(ageDays: number) {
  const time = now - ageDays * DAY;
  return env.DB.prepare(
    `INSERT INTO cycles (run_id, completed_at, duration_ms, checked, failed, subrequests)
     VALUES (?, ?, 800, 2, 0, 2)`,
  ).bind(toRunId(time), new Date(time).toISOString());
}

function usageDay(ageDays: number) {
  return env.DB.prepare("INSERT INTO usage_days (day, cycles) VALUES (?, 1440)").bind(
    new Date(now - ageDays * DAY).toISOString().slice(0, 10),
  );
}

function state(monitorId: string) {
  return writeMonitorState(env.DB, monitorId, {
    runtimeState: "operational",
    consecutiveFailures: 0,
    consecutiveSuccesses: 2,
    stateChangedAt: new Date(now).toISOString(),
    failingSinceRunId: null,
    lastFailureReason: null,
    openIncidentId: null,
  });
}

async function remaining(sql: string): Promise<string[]> {
  const { results } = await env.DB.prepare(sql).all<{ key: string }>();
  return results.map((row) => row.key);
}

describe("retentionCutoffs", () => {
  it("keeps 30 days of check results, 90 of rollups, notifications, usage, delivery records and heartbeat runs, a day of cycles and 3 days of webhook deliveries", () => {
    expect(retentionCutoffs(now)).toEqual({
      checkResultsBeforeRunId: "2026-12-01T12:00Z",
      rollupsBeforeBucket: "2026-10-02T12:00Z",
      notificationsBefore: "2026-10-02T12:00:00.000Z",
      cyclesBeforeRunId: "2026-12-30T12:00Z",
      usageBeforeDay: "2026-10-02",
      deliveryBefore: "2026-10-02T12:00:00.000Z",
      webhookDeliveriesBefore: "2026-12-28T12:00:00.000Z",
      heartbeatRunsBeforeRunId: "2026-10-02T12:00Z",
    });
  });
});

describe("runRetentionIfDue", () => {
  beforeAll(async () => {
    await env.DB.batch([
      state("alpha"),
      // A monitor no longer in the topology still has its history cleaned up.
      state("removed"),
      check("alpha", 45),
      check("alpha", 31),
      check("alpha", 29),
      check("alpha", 1),
      check("removed", 40),
      rollup("alpha", 100),
      rollup("alpha", 45),
      rollup("removed", 95),
      notification("old-sent", 120, "sent"),
      notification("old-failed", 91, "failed"),
      notification("old-pending", 100, "pending"),
      notification("recent", 30, "sent"),
      cycleRecord(2),
      cycleRecord(0.5),
      usageDay(91),
      usageDay(89),
    ]);
  });

  it("deletes only expired check results, rollups and settled notification records", async () => {
    const outcome = await runRetentionIfDue(env.DB, now);

    expect(outcome).toMatchObject({
      status: "completed",
      date: "2026-12-31",
      checkResultsDeleted: 3,
      rollupsDeleted: 2,
      notificationsDeleted: 2,
    });
    expect(
      await remaining("SELECT monitor_id || ':' || bucket AS key FROM check_rollups ORDER BY key"),
    ).toEqual([`alpha:${toRunId(now - 45 * DAY)}`]);
    expect(
      await remaining("SELECT monitor_id || ':' || run_id AS key FROM check_results ORDER BY key"),
    ).toEqual([`alpha:${toRunId(now - 29 * DAY)}`, `alpha:${toRunId(now - DAY)}`]);
    expect(await remaining("SELECT id AS key FROM notification_log ORDER BY id")).toEqual([
      "old-pending",
      "recent",
    ]);
    expect(await remaining("SELECT run_id AS key FROM cycles")).toEqual([toRunId(now - 0.5 * DAY)]);
    expect(await remaining("SELECT day AS key FROM usage_days")).toEqual([
      new Date(now - 89 * DAY).toISOString().slice(0, 10),
    ]);
  });

  it("runs at most once per UTC day", async () => {
    await env.DB.batch([check("alpha", 60)]);
    await expect(runRetentionIfDue(env.DB, now + 60_000)).resolves.toEqual({ status: "not_due" });
    await expect(runRetentionIfDue(env.DB, now + DAY)).resolves.toMatchObject({
      status: "completed",
      date: "2027-01-01",
      checkResultsDeleted: 1,
    });
    await expect(readLastCleanup(env.DB)).resolves.toMatchObject({ date: "2027-01-01" });
  });

  it("continues on later cycles when a batch hits its limit", async () => {
    const later = now + 2 * DAY;
    await env.DB.batch([check("alpha", 50), check("alpha", 49), check("alpha", 48)]);

    await expect(runRetentionIfDue(env.DB, later, 2)).resolves.toMatchObject({
      status: "partial",
      checkResultsDeleted: 2,
    });
    let passes = 1;
    let outcome = await runRetentionIfDue(env.DB, later, 2);
    while (outcome.status === "partial" && passes < 10) {
      passes++;
      outcome = await runRetentionIfDue(env.DB, later, 2);
    }

    expect(outcome.status).toBe("completed");
    const cutoff = retentionCutoffs(later).checkResultsBeforeRunId;
    const { results } = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM check_results WHERE run_id < ?",
    )
      .bind(cutoff)
      .all<{ count: number }>();
    expect(results[0]?.count).toBe(0);
  });

  it("cleans connectors' records too, and completes without them when their tables are missing", async () => {
    const day = now + 10 * DAY;
    await env.DB.prepare(
      `INSERT INTO webhook_deliveries (source, id, received_at) VALUES ('github', 'old', ?)`,
    )
      .bind(new Date(day - 4 * DAY).toISOString())
      .run();
    await env.DB.prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state) VALUES
         ('nightly', ?, 'missed'), ('nightly', ?, 'missed')`,
    )
      .bind(toRunId(day - 91 * DAY), toRunId(day - 89 * DAY))
      .run();
    await env.DB.prepare(
      `INSERT INTO domain_events (domain, at, kind, before, after) VALUES
         ('example.com', ?, 'name_servers', '[]', '[]'),
         ('example.com', ?, 'name_servers', '[]', '[]')`,
    )
      .bind(new Date(day - 91 * DAY).toISOString(), new Date(day - 89 * DAY).toISOString())
      .run();
    await expect(runRetentionIfDue(env.DB, day)).resolves.toMatchObject({ status: "completed" });
    expect(await remaining("SELECT at AS key FROM domain_events")).toEqual([
      new Date(day - 89 * DAY).toISOString(),
    ]);
    await env.DB.prepare("DELETE FROM domain_events").run();
    expect(await remaining("SELECT id AS key FROM webhook_deliveries")).toEqual([]);
    expect(await remaining("SELECT due_run_id AS key FROM heartbeat_runs")).toEqual([
      toRunId(day - 89 * DAY),
    ]);
    await env.DB.prepare("DELETE FROM heartbeat_runs").run();

    // As if migration 0012 weren't applied yet: monitoring's own cleanup still completes.
    await env.DB.prepare("ALTER TABLE webhook_deliveries RENAME TO webhook_deliveries_aside").run();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(runRetentionIfDue(env.DB, day + DAY)).resolves.toMatchObject({
        status: "completed",
      });
      expect(error).toHaveBeenCalledWith(expect.stringContaining("delivery_retention_failed"));
    } finally {
      error.mockRestore();
      await env.DB.prepare(
        "ALTER TABLE webhook_deliveries_aside RENAME TO webhook_deliveries",
      ).run();
    }
  });

  it("never deletes incidents or incident events", async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason)
         VALUES ('ancient', 'alpha', 'open', '2020-01-01T00:00:00Z', '2020-01-01T00:00Z', '2020-01-01T00:00Z', 'timeout')`,
      ),
      env.DB.prepare(
        `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id)
         VALUES ('ancient', '2020-01-01T00:00:00Z', 'opened', 'Opened.', '2020-01-01T00:00Z')`,
      ),
    ]);
    await runRetentionIfDue(env.DB, now + 10 * DAY);

    expect(await remaining("SELECT id AS key FROM incidents WHERE id = 'ancient'")).toEqual([
      "ancient",
    ]);
    expect(
      await remaining(
        "SELECT incident_id AS key FROM incident_events WHERE incident_id = 'ancient'",
      ),
    ).toEqual(["ancient"]);
  });
});
