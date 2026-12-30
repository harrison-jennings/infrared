import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { SAFEGUARDS } from "../../shared/budget";
import { notificationsForIncident } from "../db/notifications";
import { judgeHeartbeats } from "../heartbeats/judge";
import { runCycle, toRunId } from "../monitor/cycle";
import { topology } from "../topology";
import { incidentIdFor } from "../monitor/state-machine";
import { fakeDependencies, htmlMonitor } from "../test/fixtures";
import type { AlertConfig, AlertConfigResult } from "./config";
import { deliverPendingNotifications, emailSettings, MAX_DELIVERY_ATTEMPTS } from "./deliver";
import { RESEND_ENDPOINT } from "./resend";

const EMAIL = { dailyCap: SAFEGUARDS.defaultDailyAlertEmailCap, timeZone: "UTC" };

const recipients = [
  { address: "first@example.com", label: "Personal inbox" },
  { address: "second@example.com", label: null },
];
const baseConfig: AlertConfig = {
  apiKey: "re_test",
  from: "infrared <alerts@infrared.example.com>",
  dashboardOrigin: "https://infrared.example.com",
  recipients,
};
const alerts: AlertConfigResult = { ok: true, config: baseConfig };

let healthy = true;
let resendStatus = 200;
let monitorCounter = 0;
let minute = 0;

const { deps, requests } = fakeDependencies(
  {
    [RESEND_ENDPOINT]: () =>
      Response.json(resendStatus === 200 ? { id: "msg" } : { name: "application_error" }, {
        status: resendStatus,
      }),
  },
  Date.UTC(2026, 10, 21, 8, 0),
);

/** A fresh monitor whose health is controlled by `healthy`. */
function newMonitor() {
  monitorCounter++;
  const url = `https://m${String(monitorCounter)}.example.com/`;
  const route = () => (healthy ? new Response("ok") : new Response("down", { status: 503 }));
  (deps as { fetch: typeof deps.fetch }).fetch = wrapFetch(deps.fetch, url, route);
  return htmlMonitor({
    id: `m${String(monitorCounter)}`,
    url,
    assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
  });
}

function wrapFetch(next: typeof deps.fetch, url: string, route: () => Response) {
  return (input: URL, init: RequestInit) =>
    input.href === url ? Promise.resolve(route()) : next(input, init);
}

type TestMonitor = ReturnType<typeof htmlMonitor>;

/** Runs one cycle for `monitor` at the next minute; returns the summary and the incident ID it would open. */
async function cycle(
  monitor: TestMonitor,
  outcome: "S" | "F",
  targets: Parameters<typeof runCycle>[4] = {
    labels: recipients.map((recipient) => recipient.label),
  },
) {
  healthy = outcome === "S";
  const runId = toRunId(Date.UTC(2026, 10, 21, 8, minute++));
  const summary = await runCycle(env.DB, [monitor], runId, deps, targets);
  return { summary, incidentId: incidentIdFor(monitor.id, runId) };
}

/** Fails the monitor twice and returns the ID of the incident that opens. */
async function openIncident(monitor: TestMonitor, targets?: Parameters<typeof runCycle>[4]) {
  await cycle(monitor, "F", targets);
  const { incidentId } = await cycle(monitor, "F", targets);
  return incidentId;
}

const emails = () => requests.filter((request) => request.url === RESEND_ENDPOINT);

beforeEach(async () => {
  resendStatus = 200;
  requests.length = 0;
  // Each test starts with an empty delivery queue.
  await env.DB.prepare(
    "UPDATE notification_log SET status = 'failed', failure_code = 'test_reset' WHERE status = 'pending'",
  ).run();
});

describe("incident emails", () => {
  let monitor: TestMonitor;
  let incidentId: string;

  it("sends one opening email per recipient, then nothing more while the incident stays open", async () => {
    monitor = newMonitor();
    incidentId = await openIncident(monitor);

    await expect(deliverPendingNotifications(env.DB, alerts, deps, EMAIL)).resolves.toEqual({
      sent: 2,
      failed: 0,
      suppressed: 0,
      retrying: 0,
    });
    const sent = emails();
    expect(
      sent.map((email) => (JSON.parse(email.init.body as string) as { to: string[] }).to),
    ).toEqual([["first@example.com"], ["second@example.com"]]);
    expect(sent.map((email) => new Headers(email.init.headers).get("idempotency-key"))).toEqual([
      `incident-opened/${incidentId}/0`,
      `incident-opened/${incidentId}/1`,
    ]);
    const body = JSON.parse(sent[0]?.init.body as string) as { text: string };
    expect(body.text).toMatch(/\nOpened: +21 Nov 2026, 8:\d\d am UTC\n/);

    requests.length = 0;
    await cycle(monitor, "F");
    await cycle(monitor, "F");
    await deliverPendingNotifications(env.DB, alerts, deps, EMAIL);
    expect(emails()).toHaveLength(0);
  });

  it("sends no recovery email after one success, and one per recipient after two", async () => {
    await cycle(monitor, "S");
    await deliverPendingNotifications(env.DB, alerts, deps, EMAIL);
    expect(emails()).toHaveLength(0);

    await cycle(monitor, "S");
    await expect(deliverPendingNotifications(env.DB, alerts, deps, EMAIL)).resolves.toMatchObject({
      sent: 2,
    });
    const [first] = emails();
    // Test monitors are not in the production topology, so the monitor ID serves as the label.
    expect((JSON.parse(first?.init.body as string) as { subject: string }).subject).toMatch(
      new RegExp(`^Recovered: ${monitor.id}, after `),
    );
  });

  it("records delivery metadata without addresses", async () => {
    const notifications = await notificationsForIncident(env.DB, incidentId);
    expect(notifications.map((n) => [n.event, n.recipientSlot, n.status])).toEqual([
      ["opened", 0, "sent"],
      ["opened", 1, "sent"],
      ["recovered", 0, "sent"],
      ["recovered", 1, "sent"],
    ]);
    expect(JSON.stringify(notifications)).not.toContain("@example.com");
  });

  it("does not send again when delivery runs twice", async () => {
    await deliverPendingNotifications(env.DB, alerts, deps, EMAIL);
    expect(emails()).toHaveLength(0);
  });
});

describe("provider failures", () => {
  it("retries transient failures with an identical request, then gives up", async () => {
    const monitor = newMonitor();
    const incidentId = await openIncident(monitor, { labels: [null] });
    resendStatus = 500;

    for (let attempt = 1; attempt < MAX_DELIVERY_ATTEMPTS; attempt++) {
      await expect(deliverPendingNotifications(env.DB, alerts, deps, EMAIL)).resolves.toMatchObject(
        {
          retrying: 1,
        },
      );
    }
    await expect(deliverPendingNotifications(env.DB, alerts, deps, EMAIL)).resolves.toMatchObject({
      failed: 1,
    });

    const attempts = emails();
    expect(attempts).toHaveLength(MAX_DELIVERY_ATTEMPTS);
    expect(new Set(attempts.map((a) => a.init.body)).size).toBe(1);
    expect(
      new Set(attempts.map((a) => new Headers(a.init.headers).get("idempotency-key"))).size,
    ).toBe(1);

    const [notification] = await notificationsForIncident(env.DB, incidentId);
    expect(notification).toMatchObject({
      status: "failed",
      attempts: MAX_DELIVERY_ATTEMPTS,
      failureCode: "application_error",
    });
  });

  it("keeps monitoring when email fails", async () => {
    const monitor = newMonitor();
    resendStatus = 500;
    await cycle(monitor, "F");
    const { summary } = await cycle(monitor, "F");
    await deliverPendingNotifications(env.DB, alerts, deps, EMAIL);
    expect(summary.opened).toBe(1);
    expect((await cycle(monitor, "S")).summary).toMatchObject({ checked: 1 });
  });
});

describe("alert configuration", () => {
  it("records a failed notification when configuration is invalid", async () => {
    const monitor = newMonitor();
    const incidentId = await openIncident(monitor, { problem: "invalid_recipients" });

    const [notification] = await notificationsForIncident(env.DB, incidentId);
    expect(notification).toMatchObject({ status: "failed", failureCode: "invalid_recipients" });
    expect(emails()).toHaveLength(0);
  });

  it("queues nothing when the recipient list is empty", async () => {
    const monitor = newMonitor();
    const incidentId = await openIncident(monitor, { labels: [] });
    expect(await notificationsForIncident(env.DB, incidentId)).toEqual([]);
  });

  it("fails pending notifications when configuration becomes invalid before delivery", async () => {
    const monitor = newMonitor();
    await cycle(monitor, "F");
    await cycle(monitor, "F");
    await expect(
      deliverPendingNotifications(env.DB, { ok: false, problem: "missing_api_key" }, deps, EMAIL),
    ).resolves.toMatchObject({ failed: 2 });
    expect(emails()).toHaveLength(0);
  });

  it("fails a notification whose recipient was removed from the list", async () => {
    const monitor = newMonitor();
    await cycle(monitor, "F");
    await cycle(monitor, "F");
    const oneRecipient: AlertConfigResult = {
      ok: true,
      config: { ...baseConfig, recipients: [{ address: "first@example.com", label: null }] },
    };
    await expect(
      deliverPendingNotifications(env.DB, oneRecipient, deps, EMAIL),
    ).resolves.toMatchObject({
      sent: 1,
      failed: 1,
    });
  });
});

describe("limits", () => {
  it("delivers at most the per-cycle limit and leaves the rest for the next cycle", async () => {
    const reserve = SAFEGUARDS.maxEmailsPerCycle;
    const monitor = newMonitor();
    await openIncident(monitor, { labels: Array<null>(reserve + 2).fill(null) });
    const many: AlertConfigResult = {
      ok: true,
      config: {
        ...baseConfig,
        recipients: Array.from({ length: reserve + 2 }, (_, i) => ({
          address: `r${String(i)}@example.com`,
          label: null,
        })),
      },
    };

    await expect(deliverPendingNotifications(env.DB, many, deps, EMAIL)).resolves.toMatchObject({
      sent: reserve,
    });
    await expect(deliverPendingNotifications(env.DB, many, deps, EMAIL)).resolves.toMatchObject({
      sent: 2,
    });
  });

  it("suppresses email beyond the topology's daily cap", async () => {
    const cap = 3;
    const today = new Date(deps.now()).toISOString().slice(0, 10);
    const { count } = (await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM notification_log WHERE status = 'sent' AND sent_at >= ?",
    )
      .bind(`${today}T00:00:00.000Z`)
      .first<{ count: number }>()) ?? { count: 0 };
    // Earlier tests may already have sent the cap's worth today.
    const missing = Math.max(0, cap - count);
    if (missing > 0) {
      await env.DB.batch(
        Array.from({ length: missing }, (_, i) =>
          env.DB.prepare(
            `INSERT INTO notification_log (id, incident_id, event_type, recipient_slot, status, created_at, sent_at, attempts)
             VALUES (?, 'seed', 'opened', ?, 'sent', ?, ?, 1)`,
          ).bind(`seed/${String(i)}`, i, `${today}T00:00:01.000Z`, `${today}T00:00:01.000Z`),
        ),
      );
    }

    const monitor = newMonitor();
    await cycle(monitor, "F");
    await cycle(monitor, "F");
    await expect(
      deliverPendingNotifications(env.DB, alerts, deps, { ...EMAIL, dailyCap: cap }),
    ).resolves.toEqual({
      sent: 0,
      failed: 0,
      suppressed: 2,
      retrying: 0,
    });
    expect(emails()).toHaveLength(0);
  });
});

describe("heartbeat emails", () => {
  const heartbeat = topology.heartbeats[0];
  const labels = { labels: recipients.map((recipient) => recipient.label) };
  const subjects = () =>
    emails().map((email) => (JSON.parse(email.init.body as string) as { subject: string }).subject);

  it("sends a missed run's email in the heartbeat's own words, then its recovery", async () => {
    if (heartbeat?.cron !== "17 3 * * *") return;
    await env.DB.prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, judged_run_id)
       VALUES (?, '2026-12-04T03:17Z', 'passed', '2026-12-04T03:17:01.000Z', '2026-12-04T03:17:02.400Z', 'r', '2026-12-04T03:17Z')`,
    )
      .bind(heartbeat.id)
      .run();
    await judgeHeartbeats(env.DB, [heartbeat], "2026-12-05T03:32Z", labels);
    await deliverPendingNotifications(env.DB, alerts, deps, {
      ...EMAIL,
      timeZone: "Australia/Melbourne",
    });
    expect(subjects()).toEqual([
      "Missed: Session cleanup (due 2:17 pm AEDT)",
      "Missed: Session cleanup (due 2:17 pm AEDT)",
    ]);
    const body = JSON.parse(emails()[0]?.init.body as string) as { text: string };
    expect(body.text).toContain("Last report:");
    expect(body.text).toContain("· took 1.4 s");

    requests.length = 0;
    await env.DB.prepare(
      `UPDATE heartbeat_runs SET state = 'late', ended_at = '2026-12-05T04:00:00.000Z', judged_run_id = NULL
       WHERE heartbeat_id = ? AND due_run_id = '2026-12-05T03:17Z'`,
    )
      .bind(heartbeat.id)
      .run();
    await judgeHeartbeats(env.DB, [heartbeat], "2026-12-05T04:01Z", labels);
    await deliverPendingNotifications(env.DB, alerts, deps, EMAIL);
    expect(subjects()[0]).toBe("Recovered: Session cleanup, after 28 min");
  });
});

describe("emailSettings", () => {
  it("reads the daily cap and time zone from the topology", () => {
    expect(emailSettings(topology)).toEqual({
      dailyCap: topology.dailyAlertEmailCap,
      timeZone: topology.alertEmail.timeZone,
    });
  });
});
