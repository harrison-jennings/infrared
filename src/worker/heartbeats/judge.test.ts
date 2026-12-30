import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Heartbeat } from "../../shared/topology";
import { judgeHeartbeats } from "./judge";

const nightly: Heartbeat = {
  id: "nightly-export",
  label: "Nightly export",
  project: "stock-api",
  on: "stock-runtime",
  reporter: "ci-box",
  cron: "0 3 * * *",
  timezone: null,
  everyMinutes: null,
  graceMinutes: 15,
  incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 },
};
const quiet: Heartbeat = { ...nightly, id: "never-reported" };
const alerts = { labels: ["Ops"] };
const INCIDENT = "nightly-export-20261206T0300Z";

async function insert(
  due: string,
  state: string,
  endedAt: string | null = null,
  judged: string | null = due,
) {
  await env.DB.prepare(
    `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, ended_at, report_id, judged_run_id)
     VALUES ('nightly-export', ?, ?, ?, 'r', ?)`,
  )
    .bind(due, state, endedAt, judged)
    .run();
}

async function runs() {
  return (
    await env.DB.prepare(
      "SELECT heartbeat_id, due_run_id, state, judged_run_id FROM heartbeat_runs ORDER BY due_run_id",
    ).all()
  ).results;
}

async function incidents() {
  return (
    await env.DB.prepare(
      "SELECT id, monitor_id, status, opened_at, opening_reason, recovered_at FROM incidents",
    ).all()
  ).results;
}

async function events() {
  return (
    await env.DB.prepare(
      "SELECT event_type, summary FROM incident_events ORDER BY occurred_at, event_type DESC",
    ).all()
  ).results;
}

async function emails() {
  return (
    await env.DB.prepare(
      "SELECT incident_id, event_type, recipient_label FROM notification_log ORDER BY created_at",
    ).all()
  ).results;
}

async function stateOf(id: string) {
  return env.DB.prepare(
    "SELECT runtime_state, open_incident_id FROM monitor_state WHERE monitor_id = ?",
  )
    .bind(id)
    .first();
}

beforeEach(async () => {
  await env.DB.batch(
    [
      "heartbeat_runs",
      "notification_log",
      "incident_events",
      "incidents",
      "monitor_state",
      "maintenance_window_monitors",
      "maintenance_windows",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  // Yesterday's run passed: today's is due at 03:00.
  await insert("2026-12-05T03:00Z", "passed", "2026-12-05T03:00:02.000Z");
});

describe("judgeHeartbeats", () => {
  it("leaves a heartbeat that has never reported alone", async () => {
    await env.DB.prepare("DELETE FROM heartbeat_runs").run();
    expect(await judgeHeartbeats(env.DB, [quiet], "2026-12-09T04:00Z", alerts)).toEqual({
      missed: 0,
      opened: 0,
      recovered: 0,
    });
    expect(await runs()).toEqual([]);
    expect(await stateOf("never-reported")).toBeNull();
  });

  it("marks a run missed once its grace has passed, and opens its incident with emails", async () => {
    expect(await judgeHeartbeats(env.DB, [nightly, quiet], "2026-12-06T03:14Z", alerts)).toEqual({
      missed: 0,
      opened: 0,
      recovered: 0,
    });
    expect(await judgeHeartbeats(env.DB, [nightly, quiet], "2026-12-06T03:15Z", alerts)).toEqual({
      missed: 1,
      opened: 1,
      recovered: 0,
    });
    expect(await runs()).toMatchObject([
      { state: "passed" },
      { due_run_id: "2026-12-06T03:00Z", state: "missed", judged_run_id: "2026-12-06T03:15Z" },
    ]);
    expect(await incidents()).toEqual([
      {
        id: INCIDENT,
        monitor_id: "nightly-export",
        status: "open",
        opened_at: "2026-12-06T03:15:00.000Z",
        opening_reason: "missed",
        recovered_at: null,
      },
    ]);
    expect(await events()).toEqual([
      {
        event_type: "opened",
        summary: "Due 2026-12-06 03:00 UTC, it didn't report within its grace (15 min).",
      },
    ]);
    expect(await emails()).toEqual([
      { incident_id: INCIDENT, event_type: "opened", recipient_label: "Ops" },
    ]);
    expect(await stateOf("nightly-export")).toEqual({
      runtime_state: "outage",
      open_incident_id: INCIDENT,
    });

    // A retried or later cycle applies nothing twice.
    expect(await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:15Z", alerts)).toEqual({
      missed: 0,
      opened: 0,
      recovered: 0,
    });
    expect(await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:16Z", alerts)).toEqual({
      missed: 0,
      opened: 0,
      recovered: 0,
    });
    expect(await emails()).toHaveLength(1);
  });

  it("recovers when the missed run reports late", async () => {
    await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:15Z", alerts);
    // As a late `passed` leaves it: settled again, and not yet applied.
    await env.DB.prepare(
      `UPDATE heartbeat_runs SET state = 'late', ended_at = '2026-12-06T03:40:00.000Z',
         judged_run_id = NULL WHERE due_run_id = '2026-12-06T03:00Z'`,
    ).run();
    expect(await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:41Z", alerts)).toEqual({
      missed: 0,
      opened: 0,
      recovered: 1,
    });
    expect(await incidents()).toMatchObject([
      { status: "recovered", recovered_at: "2026-12-06T03:40:00.000Z" },
    ]);
    expect((await events()).at(-1)).toEqual({
      event_type: "recovered",
      summary: "Due 2026-12-06 03:00 UTC, it passed.",
    });
    expect(await emails()).toMatchObject([{ event_type: "opened" }, { event_type: "recovered" }]);
    expect(await stateOf("nightly-export")).toEqual({
      runtime_state: "operational",
      open_incident_id: null,
    });
  });

  it("opens on a reported failure when it arrives", async () => {
    await insert("2026-12-06T03:00Z", "failed", "2026-12-06T03:00:40.000Z", null);
    expect(await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:01Z", alerts)).toMatchObject({
      opened: 1,
    });
    expect(await incidents()).toMatchObject([
      { opened_at: "2026-12-06T03:00:40.000Z", opening_reason: "reported_failure" },
    ]);
    expect(await events()).toMatchObject([
      { summary: "Due 2026-12-06 03:00 UTC, it reported a failure." },
    ]);
  });

  it("marks a run still going past its grace missed", async () => {
    await insert("2026-12-06T03:00Z", "running", null, null);
    await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:15Z", alerts);
    expect((await runs()).at(-1)).toMatchObject({ state: "missed" });
    expect(await incidents()).toHaveLength(1);
  });

  it("waits for as many failures as its policy asks", async () => {
    const patient = { ...nightly, incidentPolicy: { failuresToOpen: 2, successesToRecover: 1 } };
    await judgeHeartbeats(env.DB, [patient], "2026-12-06T03:15Z", alerts);
    expect(await incidents()).toEqual([]);
    expect(await stateOf("nightly-export")).toMatchObject({ runtime_state: "suspect" });
    await judgeHeartbeats(env.DB, [patient], "2026-12-07T03:15Z", alerts);
    expect(await incidents()).toMatchObject([{ id: "nightly-export-20261207T0300Z" }]);
    expect(await events()).toMatchObject([
      {
        summary:
          "Opened after it missed or failed 2 times in a row; the last time, due 2026-12-07 03:00 UTC, it didn't report within its grace (15 min).",
      },
    ]);
  });

  it("opens nothing for a run due in a maintenance window", async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO maintenance_windows (id, title, starts_at, ends_at, planned_ends_at, created_at, updated_at)
         VALUES ('w', 'Moving the database', '2026-12-06T02:30:00.000Z', '2026-12-06T03:10:00.000Z',
                 '2026-12-06T03:10:00.000Z', '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')`,
      ),
      env.DB.prepare(
        "INSERT INTO maintenance_window_monitors (window_id, monitor_id) VALUES ('w', 'nightly-export')",
      ),
    ]);
    expect(await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:15Z", alerts)).toMatchObject({
      missed: 1,
      opened: 0,
    });
    expect(await incidents()).toEqual([]);
    expect(await stateOf("nightly-export")).toMatchObject({ runtime_state: "maintenance" });
  });

  it("never overwrites a run a report wrote meanwhile", async () => {
    await insert("2026-12-06T03:00Z", "passed", "2026-12-06T03:00:05.000Z", null);
    await judgeHeartbeats(env.DB, [nightly], "2026-12-06T03:20Z", alerts);
    expect(await runs()).toMatchObject([{ state: "passed" }, { state: "passed" }]);
    expect(await incidents()).toEqual([]);
  });
});
