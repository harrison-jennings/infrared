import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  AttachedItemView,
  HeartbeatDetailResponse,
  HeartbeatLineView,
  HeartbeatStatsResponse,
  HeartbeatSummary,
} from "../../shared/api";
import { runIdOf } from "../../shared/heartbeats";
import type { Heartbeat } from "../../shared/topology";
import { heartbeatItems, heartbeatLine, withHeartbeats } from "./heartbeats";

const origin = "http://localhost";

const nightly: Heartbeat = {
  id: "nightly",
  label: "Nightly export",
  project: "stock",
  on: "stock-worker",
  reporter: "ci",
  cron: "0 3 * * *",
  timezone: null,
  everyMinutes: null,
  graceMinutes: 15,
  incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 },
};
const melbourne: Heartbeat = { ...nightly, id: "melbourne", timezone: "Australia/Melbourne" };
const sixHourly: Heartbeat = { ...nightly, id: "backup", cron: null, everyMinutes: 360 };

const cron = (schedule: string): AttachedItemView => ({
  kind: "cron",
  id: `stock-worker:cron:${schedule}`,
  schedule,
  heartbeat: null,
});

describe("heartbeatLine", () => {
  it("waits before the first report, then reads the newest run", () => {
    expect(heartbeatLine(nightly, undefined)).toEqual({
      id: "nightly",
      label: "Nightly export",
      state: "waiting",
      due: null,
      at: null,
      durationMs: null,
    });
    const run = {
      dueRunId: "2026-12-06T03:00Z",
      startedAt: "2026-12-06T03:00:01.000Z",
      endedAt: "2026-12-06T03:00:02.400Z",
      errors: [],
    };
    expect(heartbeatLine(nightly, { ...run, state: "passed" })).toMatchObject({
      state: "ran",
      due: "2026-12-06T03:00:00.000Z",
      at: "2026-12-06T03:00:02.400Z",
      durationMs: 1_400,
    });
    expect(heartbeatLine(nightly, { ...run, state: "running", endedAt: null })).toMatchObject({
      state: "running",
      at: "2026-12-06T03:00:01.000Z",
      durationMs: null,
    });
    expect(heartbeatLine(nightly, { ...run, state: "late" })).toMatchObject({ state: "late" });
    expect(heartbeatLine(nightly, { ...run, state: "failed" })).toMatchObject({ state: "failed" });
  });
});

describe("withHeartbeats", () => {
  const lines = new Map(
    [nightly, melbourne, sixHourly].map((heartbeat) => [
      heartbeat.id,
      heartbeatLine(heartbeat, undefined),
    ]),
  );

  it("joins a UTC heartbeat to the cron trigger on its schedule, and lists the rest after", () => {
    const items = withHeartbeats(
      "stock-worker",
      [cron("0 3 * * *"), cron("*/5 * * * *")],
      [nightly, melbourne, sixHourly],
      lines,
    );
    expect(items).toEqual([
      { ...cron("0 3 * * *"), heartbeat: lines.get("nightly") },
      cron("*/5 * * * *"),
      // A cron trigger runs in UTC, so one in Melbourne time is its own row.
      {
        kind: "heartbeat",
        id: "stock-worker:heartbeat:melbourne",
        schedule: "0 3 * * *",
        heartbeat: lines.get("melbourne"),
      },
      {
        kind: "heartbeat",
        id: "stock-worker:heartbeat:backup",
        schedule: "Every 6 h",
        heartbeat: lines.get("backup"),
      },
    ]);
  });

  it("leaves other nodes alone", () => {
    expect(withHeartbeats("stock-build", [], [nightly], lines)).toEqual([]);
  });
});

describe("heartbeatItems", () => {
  it("puts a missed or failed heartbeat on its own project only", () => {
    const missed: HeartbeatLineView = {
      ...heartbeatLine(nightly, undefined),
      state: "missed",
      due: "x",
    };
    const failed: HeartbeatLineView = {
      ...heartbeatLine(sixHourly, undefined),
      state: "failed",
      due: "y",
    };
    const lines = new Map([
      ["nightly", missed],
      ["backup", failed],
    ]);
    expect(heartbeatItems({ id: "stock" }, [nightly, sixHourly], lines)).toEqual([
      {
        kind: "heartbeat-missed",
        node: "stock-worker",
        heartbeat: "nightly",
        label: "Nightly export",
        due: "x",
      },
      {
        kind: "heartbeat-failed",
        node: "stock-worker",
        heartbeat: "backup",
        label: "Nightly export",
        due: "y",
      },
    ]);
    expect(heartbeatItems({ id: "other" }, [nightly], lines)).toEqual([]);
    expect(
      heartbeatItems(
        { id: "stock" },
        [nightly],
        new Map([["nightly", { ...missed, state: "ran" }]]),
      ),
    ).toEqual([]);
  });
});

describe("GET /api/heartbeats/:id", () => {
  async function detail(id: string) {
    const response = await exports.default.fetch(`${origin}/api/heartbeats/${id}`);
    return { status: response.status, body: await response.json<HeartbeatDetailResponse>() };
  }

  beforeEach(async () => {
    await env.DB.batch(
      ["heartbeat_runs", "notification_log", "incident_events", "incidents", "monitor_state"].map(
        (table) => env.DB.prepare(`DELETE FROM ${table}`),
      ),
    );
  });

  it("is not found for a heartbeat the topology doesn't declare", async () => {
    expect((await detail("nope")).status).toBe(404);
  });

  it("gives its schedule, its runs oldest first, the next due time and any open incident", async () => {
    const run = env.DB.prepare(
      `INSERT INTO heartbeat_runs
         (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, errors)
       VALUES ('session-cleanup', ?, ?, ?, ?, 'r', ?)`,
    );
    await env.DB.batch([
      run.bind(
        "2026-12-04T03:17Z",
        "passed",
        "2026-12-04T03:17:00.000Z",
        "2026-12-04T03:17:01.400Z",
        null,
      ),
      run.bind(
        "2026-12-05T03:17Z",
        "failed",
        null,
        "2026-12-05T03:17:09.000Z",
        JSON.stringify(["D1_ERROR: no such table"]),
      ),
      run.bind("2026-12-06T03:17Z", "missed", null, null, null),
      env.DB.prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id,
           first_failure_run_id, opening_reason)
         VALUES ('session-cleanup-20261206T0332Z', 'session-cleanup', 'open',
           '2026-12-06T03:32:00.000Z', '2026-12-06T03:17Z', '2026-12-06T03:17Z', 'missed')`,
      ),
      env.DB.prepare(
        `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures,
           consecutive_successes, state_changed_at, open_incident_id)
         VALUES ('session-cleanup', 'outage', 1, 0, '2026-12-06T03:32:00.000Z',
           'session-cleanup-20261206T0332Z')`,
      ),
    ]);
    const { status, body } = await detail("session-cleanup");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      label: "Session cleanup",
      project: "atlas",
      node: "atlas-site-worker",
      cron: "17 3 * * *",
      timezone: null,
      graceMinutes: 15,
      line: { state: "missed", due: "2026-12-06T03:17:00.000Z" },
      reporter: { id: "atlas-worker" },
      incident: {
        id: "session-cleanup-20261206T0332Z",
        openedAt: "2026-12-06T03:32:00.000Z",
        alert: "none",
      },
    });
    expect(body.runs.map((run) => [run.due, run.state, run.errors])).toEqual([
      ["2026-12-04T03:17Z", "passed", []],
      ["2026-12-05T03:17Z", "failed", ["D1_ERROR: no such table"]],
      ["2026-12-06T03:17Z", "missed", []],
    ]);
    // Its next 03:17 UTC, whatever the time now.
    expect(body.nextDue).toMatch(/T03:17:00\.000Z$/);
    expect(Date.parse(body.nextDue ?? "")).toBeGreaterThan(Date.now());
  });
});

describe("GET /api/heartbeats", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["heartbeat_runs", "monitor_state"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    );
  });

  it("lists every heartbeat with its last 14 days of runs counted and drawn", async () => {
    const day = 86_400_000;
    const now = Date.now();
    const due = (daysAgo: number) => runIdOf(now - daysAgo * day);
    const run = env.DB.prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, started_at, ended_at, report_id)
       VALUES ('session-cleanup', ?, ?, ?, ?, 'r')`,
    );
    const at = (daysAgo: number) => new Date(now - daysAgo * day).toISOString();
    await env.DB.batch([
      // Older than 14 days: neither counted nor drawn.
      run.bind(due(20), "missed", null, null),
      run.bind(due(4), "passed", at(4), at(4)),
      run.bind(due(3), "late", at(3), at(3)),
      run.bind(due(2), "failed", at(2), at(2)),
      run.bind(due(1), "missed", null, null),
      env.DB.prepare(
        `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures,
           consecutive_successes, state_changed_at, open_incident_id)
         VALUES ('session-cleanup', 'outage', 1, 0, ?, 'session-cleanup-x')`,
      ).bind(at(1)),
    ]);
    const response = await exports.default.fetch(`${origin}/api/heartbeats`);
    expect(response.status).toBe(200);
    const list = await response.json<HeartbeatSummary[]>();
    expect(list.map((heartbeat) => heartbeat.id)).toEqual([
      "session-cleanup",
      "sitemap-refresh",
      "nightly-import",
    ]);
    const [consent, graph] = list;
    expect(consent).toMatchObject({
      label: "Session cleanup",
      projectLabel: "Atlas",
      node: "atlas-site-worker",
      nodeLabel: "atlas",
      cron: "17 3 * * *",
      line: { state: "missed" },
      counts: { settled: 4, reported: 3, onTime: 1, failed: 1 },
      lastReportAt: at(2),
      incidentId: "session-cleanup-x",
    });
    expect(consent?.bars.map((bar) => bar.state)).toEqual(["passed", "late", "failed", "missed"]);
    // One that has never reported.
    expect(graph).toMatchObject({
      line: { state: "waiting" },
      counts: { settled: 0, reported: 0, onTime: 0, failed: 0 },
      bars: [],
      lastReportAt: null,
      incidentId: null,
    });
  });
});

describe("GET /api/heartbeats/stats", () => {
  beforeEach(async () => {
    await env.DB.batch(
      ["heartbeat_runs", "incidents", "system_state"].map((table) =>
        env.DB.prepare(`DELETE FROM ${table}`),
      ),
    );
  });

  it("refuses a window it doesn't know", async () => {
    const response = await exports.default.fetch(
      `${origin}/api/heartbeats/stats?window=2d&utcOffset=0`,
    );
    expect(response.status).toBe(400);
  });

  it("counts each heartbeat's times due in the window, and its incidents in it", async () => {
    const day = 86_400_000;
    const now = Date.now();
    const due = (daysAgo: number) => runIdOf(now - daysAgo * day);
    const at = (daysAgo: number) => new Date(now - daysAgo * day).toISOString();
    const run = env.DB.prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, started_at, ended_at, report_id)
       VALUES ('session-cleanup', ?, ?, ?, ?, 'r')`,
    );
    const incident = env.DB.prepare(
      `INSERT INTO incidents (id, monitor_id, status, opened_at, recovered_at, opening_run_id,
         first_failure_run_id, recovery_run_id, opening_reason)
       VALUES (?, 'session-cleanup', ?, ?, ?, ?, ?, ?, 'missed')`,
    );
    await env.DB.batch([
      // Before the 7 days: not counted.
      run.bind(due(9), "missed", null, null),
      run.bind(due(5), "passed", at(5), at(5)),
      run.bind(due(4), "late", at(4), at(4)),
      run.bind(due(3), "failed", at(3), at(3)),
      run.bind(due(2), "missed", null, null),
      run.bind(due(1), "passed", at(1), at(1)),
      run.bind(due(0), "running", at(0), null),
      // One recovered before the window, one in it.
      incident.bind("old", "recovered", at(9), at(8), due(9), due(9), due(8)),
      incident.bind("new", "recovered", at(2), at(1), due(2), due(2), due(1)),
    ]);
    const response = await exports.default.fetch(
      `${origin}/api/heartbeats/stats?window=7d&utcOffset=0`,
    );
    expect(response.status).toBe(200);
    const body = await response.json<HeartbeatStatsResponse>();
    expect(body.window).toBe("7d");
    expect(body.heartbeats.map((heartbeat) => heartbeat.id)).toEqual([
      "session-cleanup",
      "sitemap-refresh",
      "nightly-import",
    ]);
    expect(body.heartbeats[0]).toMatchObject({
      label: "Session cleanup",
      projectLabel: "Atlas",
      nodeLabel: "atlas",
      cron: "17 3 * * *",
      counts: { settled: 5, reported: 4, onTime: 2, failed: 1 },
      incidents: 1,
    });
    expect(body.heartbeats[1]).toMatchObject({
      counts: { settled: 0, reported: 0, onTime: 0, failed: 0 },
      incidents: 0,
    });
  });
});
