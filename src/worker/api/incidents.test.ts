import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  IncidentDetail,
  IncidentsResponse,
  MonitorSummary,
  SummaryResponse,
} from "../../shared/api";
import { emailDeliveries, notificationId, queueNotifications } from "../db/notifications";
import { runCycle, toRunId } from "../monitor/cycle";
import { fakeDependencies } from "../test/fixtures";
import { topology } from "../topology";

const origin = "http://localhost";
const monitor = topology.monitors.find((candidate) => candidate.assertion.type === "exact");
if (monitor === undefined) throw new Error("Expected an exact-assertion monitor in the topology");

let healthy = true;
const { deps } = fakeDependencies({
  [monitor.url]: () => (healthy ? new Response("ok") : new Response("down", { status: 503 })),
});

const runIdAt = (minute: number) => toRunId(Date.UTC(2026, 10, 21, 9, minute));

beforeAll(async () => {
  // F F S S: one recovered incident. Then F F: one open incident.
  for (const [minute, outcome] of ["F", "F", "S", "S", "F", "F"].entries()) {
    healthy = outcome === "S";
    await runCycle(env.DB, [monitor], runIdAt(minute), deps);
  }
});

const recoveredId = `${monitor.id}-20261121T0901Z`;
const openId = `${monitor.id}-20261121T0905Z`;

describe("GET /api/incidents", () => {
  it("lists open and recovered incidents with monitor labels", async () => {
    const response = await exports.default.fetch(`${origin}/api/incidents`);
    const body = await response.json<IncidentsResponse>();

    expect(response.status).toBe(200);
    expect(body.open.map((incident) => incident.id)).toEqual([openId]);
    expect(body.recovered.map((incident) => incident.id)).toEqual([recoveredId]);
    expect(body.open[0]).toMatchObject({
      monitorId: monitor.id,
      monitorLabel: monitor.label,
      status: "open",
      openingReason: "unexpected_status",
      recoveredAt: null,
      // No recipients are configured in tests, so no alert was queued.
      alert: "none",
      emails: { alert: "none", recovery: null },
      host: new URL(monitor.url).host,
    });
    expect(body.recovered[0]).not.toHaveProperty("alert");
    expect(body.recovered[0]?.emails).toEqual({ alert: "none", recovery: "none" });
    expect(body.recovered[0]?.projectLabel).toBe(
      topology.projects.find((project) => project.id === monitor.project)?.label,
    );
  });
});

describe("GET /api/incidents/:id", () => {
  it("returns the timeline of a recovered incident", async () => {
    const response = await exports.default.fetch(`${origin}/api/incidents/${recoveredId}`);
    const incident = await response.json<IncidentDetail>();

    expect(incident).toMatchObject({
      id: recoveredId,
      status: "recovered",
      firstFailureRunId: runIdAt(0),
      openingRunId: runIdAt(1),
      recoveryRunId: runIdAt(3),
      checksTruncated: false,
    });
    expect(incident.events.map((event) => [event.type, event.runId])).toEqual([
      ["opened", runIdAt(1)],
      ["recovered", runIdAt(3)],
    ]);
    expect(incident.checks.map((check) => check.outcome)).toEqual([
      "failure",
      "failure",
      "success",
      "success",
    ]);
  });

  it("returns the checks so far for an open incident", async () => {
    const response = await exports.default.fetch(`${origin}/api/incidents/${openId}`);
    const incident = await response.json<IncidentDetail>();
    expect(incident.status).toBe("open");
    expect(incident.checks.map((check) => check.runId)).toEqual([runIdAt(4), runIdAt(5)]);
  });

  it("adds the checks either side, how far it spread, where to look and the policy", async () => {
    const recovered = await (
      await exports.default.fetch(`${origin}/api/incidents/${recoveredId}`)
    ).json<IncidentDetail>();
    // Nothing ran before the first failure; the next incident's checks follow recovery.
    expect(recovered.before).toEqual([]);
    expect(recovered.after.map((check) => check.runId)).toEqual([runIdAt(4), runIdAt(5)]);
    expect(recovered.scope).toMatchObject({ kind: "alone", others: [] });
    expect(recovered.links.map((link) => link.kind)).toContain("site");
    expect(recovered.links.find((link) => link.kind === "site")?.url).toBe(monitor.url);
    expect(recovered.policy).toEqual({ ...monitor.incidentPolicy, timeoutMs: monitor.timeoutMs });

    const open = await (
      await exports.default.fetch(`${origin}/api/incidents/${openId}`)
    ).json<IncidentDetail>();
    expect(open.before.map((check) => check.outcome)).toEqual([
      "failure",
      "failure",
      "success",
      "success",
    ]);
    expect(open.after).toEqual([]);
  });

  it("lists provider events on the endpoint's path that overlapped the incident", async () => {
    const project = topology.projects.find((candidate) => candidate.id === monitor.project);
    const runtime = project?.nodes.find((node) => node.kind === "runtime");
    if (runtime?.kind !== "runtime") throw new Error("Expected a runtime on the monitor's path");
    const mapping = runtime.providers[0];
    const component = mapping?.components[0];
    if (mapping === undefined || component === undefined) throw new Error("Expected providers");
    const fetchDetail = async () =>
      (
        await exports.default.fetch(`${origin}/api/incidents/${recoveredId}`)
      ).json<IncidentDetail>();
    const before = await fetchDetail();
    const shift = (iso: string, minutes: number) =>
      new Date(Date.parse(iso) + minutes * 60_000).toISOString();
    // Began 10 minutes before the incident opened, and ended 10 minutes after it recovered.
    const began = shift(before.openedAt, -10);
    const ended = shift(before.recoveredAt ?? before.openedAt, 10);
    await env.DB.prepare(
      `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, url, started_at,
         ended_at, components, first_seen_at, updated_at)
       VALUES (?, 'overlap', 'incident', 'Elevated errors', 'major', 'resolved', NULL, ?, ?, ?, ?, ?)`,
    )
      .bind(mapping.provider, began, ended, JSON.stringify([component]), began, ended)
      .run();
    const body = await fetchDetail();
    expect(body.providers?.from).toBe(shift(body.openedAt, -30));
    expect(body.providers?.events.map((event) => [event.title, event.pathComponents])).toEqual([
      ["Elevated errors", [component]],
    ]);
    expect(body.providers?.checked.map((item) => item.provider)).toContain(mapping.provider);
    // No feed was read before these test incidents, so the page says when reading began.
    expect(body.providers?.readingSince).not.toBeNull();
  });

  it("returns 404 for an unknown incident", async () => {
    const response = await exports.default.fetch(`${origin}/api/incidents/unknown`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("monitor state in /api/monitors", () => {
  it("shows the outage and its open incident", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors`);
    const monitors = await response.json<MonitorSummary[]>();
    const summary = monitors.find((candidate) => candidate.id === monitor.id);

    expect(summary?.state).toMatchObject({
      runtimeState: "outage",
      openIncidentId: openId,
      recovering: false,
      lastFailureReason: "unexpected_status",
    });
  });

  it("shows never-checked monitors as unknown", async () => {
    const response = await exports.default.fetch(`${origin}/api/monitors`);
    const monitors = await response.json<MonitorSummary[]>();
    const unchecked = monitors.filter((candidate) => candidate.id !== monitor.id);

    expect(unchecked.length).toBeGreaterThan(0);
    for (const candidate of unchecked) {
      expect(candidate.state).toEqual({
        runtimeState: "unknown",
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        since: null,
        recovering: false,
        lastFailureReason: null,
        openIncidentId: null,
        maintenance: null,
      });
    }
  });
});

describe("GET /api/summary", () => {
  it("summarises monitoring, the last cycle, monitor states and open incidents", async () => {
    const response = await exports.default.fetch(`${origin}/api/summary`);
    const summary = await response.json<SummaryResponse>();
    const enabled = topology.monitors.filter((candidate) => candidate.enabled).length;

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(summary).toMatchObject({
      monitoring: "disabled",
      lastCycle: { runId: runIdAt(5), checked: 1, failed: 1 },
      monitors: { total: topology.monitors.length, enabled },
      openIncidents: 1,
      displayName: env.DISPLAY_NAME.trim() === "" ? null : env.DISPLAY_NAME.trim(),
    });
    expect(summary.monitors.byState).toMatchObject({ outage: 1, unknown: enabled - 1 });
  });
});

describe("emailDeliveries", () => {
  const at = "2026-11-21T09:30:00.000Z";

  it("calls an email sent when any recipient's copy was sent", async () => {
    await env.DB.batch(
      queueNotifications(env.DB, "opened", "alert-a", Array<null>(2).fill(null), at),
    );
    await env.DB.prepare("UPDATE notification_log SET status = 'sent', sent_at = ? WHERE id = ?")
      .bind(at, notificationId("opened", "alert-a", 1))
      .run();
    expect((await emailDeliveries(env.DB, ["alert-a"])).get("alert-a")).toEqual({
      alert: "sent",
      recovery: "none",
    });
  });

  it("reports pending and failed emails, and none when nothing was queued", async () => {
    await env.DB.batch(
      queueNotifications(env.DB, "opened", "alert-b", Array<null>(1).fill(null), at),
    );
    await env.DB.batch(
      queueNotifications(env.DB, "opened", "alert-c", Array<null>(1).fill(null), at),
    );
    await env.DB.prepare("UPDATE notification_log SET status = 'failed' WHERE id = ?")
      .bind(notificationId("opened", "alert-c", 0))
      .run();
    const deliveries = await emailDeliveries(env.DB, ["alert-b", "alert-c", "alert-d"]);
    expect(Object.fromEntries([...deliveries].map(([id, value]) => [id, value.alert]))).toEqual({
      "alert-b": "pending",
      "alert-c": "failed",
      "alert-d": "none",
    });
  });

  it("keeps the alert and the recovery email apart", async () => {
    await env.DB.batch(
      queueNotifications(env.DB, "recovered", "alert-e", Array<null>(1).fill(null), at),
    );
    expect((await emailDeliveries(env.DB, ["alert-e"])).get("alert-e")).toEqual({
      alert: "none",
      recovery: "pending",
    });
  });

  it("handles more incidents than one query can take", async () => {
    const ids = Array.from({ length: 230 }, (_, index) => `bulk-${String(index)}`);
    await env.DB.batch(
      queueNotifications(env.DB, "opened", "bulk-229", Array<null>(1).fill(null), at),
    );
    const deliveries = await emailDeliveries(env.DB, ids);
    expect(deliveries.size).toBe(230);
    expect(deliveries.get("bulk-229")?.alert).toBe("pending");
    expect(deliveries.get("bulk-0")?.alert).toBe("none");
  });

  it("reads nothing for no incidents", async () => {
    expect((await emailDeliveries(env.DB, [])).size).toBe(0);
  });
});

describe("heartbeat incidents", () => {
  const heartbeat = topology.heartbeats[0];

  it("names a heartbeat's incident and its project, with nothing a monitor's has", async () => {
    if (heartbeat === undefined) return;
    const id = `${heartbeat.id}-20261121T0904Z`;
    await env.DB.prepare(
      `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason)
       VALUES (?, ?, 'open', '2026-11-21T09:04:00.000Z', '2026-11-21T09:04Z', '2026-11-21T09:04Z', 'missed')`,
    )
      .bind(id, heartbeat.id)
      .run();
    const list = await (
      await exports.default.fetch(`${origin}/api/incidents`)
    ).json<IncidentsResponse>();
    expect(list.open.find((incident) => incident.id === id)).toMatchObject({
      kind: "heartbeat",
      monitorLabel: heartbeat.label,
      project: heartbeat.project,
      host: null,
      openingReason: "missed",
    });
    const detail = await (
      await exports.default.fetch(`${origin}/api/incidents/${id}`)
    ).json<IncidentDetail>();
    // It looks at what the heartbeat runs on: its Worker, the Worker's cron triggers and builds,
    // and the repository; and at deploys and provider events there.
    expect(detail).toMatchObject({
      kind: "heartbeat",
      policy: null,
      scope: null,
      providers: { events: [] },
      deploys: { project: heartbeat.project },
      heartbeat: {
        id: heartbeat.id,
        label: heartbeat.label,
        node: heartbeat.on,
        cron: heartbeat.cron,
        graceMinutes: heartbeat.graceMinutes,
        runs: [],
        reporter: { id: heartbeat.reporter, lastAcceptedAt: null, lastRefusal: null },
      },
    });
    expect(detail.links.map((link) => link.kind)).toEqual(["logs", "crons", "deploys", "commits"]);
    expect(detail.links[1]?.url).toMatch(/\/workers\/services\/view\/[^/]+\/production\/settings$/);
    // Open, so it says when the next run is due.
    expect(detail.heartbeat?.nextDue).not.toBeNull();

    // A monitor's incident overlapping it isn't counted as spreading to the heartbeat.
    const monitorIncident = await (
      await exports.default.fetch(`${origin}/api/incidents/${openId}`)
    ).json<IncidentDetail>();
    expect(monitorIncident.kind).toBe("monitor");
    expect(monitorIncident.scope?.others.map((other) => other.monitorId)).not.toContain(
      heartbeat.id,
    );
    await env.DB.prepare("DELETE FROM incidents WHERE id = ?").bind(id).run();
  });

  it("gives a recovered heartbeat incident its runs up to the one that recovered it", async () => {
    if (heartbeat === undefined) return;
    const id = `${heartbeat.id}-20261119T0332Z`;
    const run = env.DB.prepare(
      `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, started_at, ended_at, report_id)
       VALUES (?, ?, ?, ?, ?, 'r')`,
    );
    await env.DB.batch([
      run.bind(
        heartbeat.id,
        "2026-11-18T03:17Z",
        "passed",
        "2026-11-18T03:17:01.000Z",
        "2026-11-18T03:17:02.000Z",
      ),
      run.bind(heartbeat.id, "2026-11-19T03:17Z", "missed", null, null),
      run.bind(
        heartbeat.id,
        "2026-11-20T03:17Z",
        "late",
        "2026-11-20T03:40:00.000Z",
        "2026-11-20T03:40:01.000Z",
      ),
      run.bind(
        heartbeat.id,
        "2026-11-21T03:17Z",
        "passed",
        "2026-11-21T03:17:01.000Z",
        "2026-11-21T03:17:02.000Z",
      ),
      env.DB.prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id,
           opening_reason, recovered_at, recovery_run_id)
         VALUES (?, ?, 'recovered', '2026-11-19T03:32:00.000Z', '2026-11-19T03:17Z', '2026-11-19T03:17Z',
           'missed', '2026-11-20T03:41:00.000Z', '2026-11-20T03:17Z')`,
      ).bind(id, heartbeat.id),
    ]);
    const detail = await (
      await exports.default.fetch(`${origin}/api/incidents/${id}`)
    ).json<IncidentDetail>();
    expect(detail.heartbeat?.runs.map((entry) => [entry.due, entry.state])).toEqual([
      ["2026-11-18T03:17Z", "passed"],
      ["2026-11-19T03:17Z", "missed"],
      ["2026-11-20T03:17Z", "late"],
    ]);
    // Recovered, so nothing is due.
    expect(detail.heartbeat?.nextDue).toBeNull();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM incidents WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM heartbeat_runs WHERE heartbeat_id = ?").bind(heartbeat.id),
    ]);
  });
});
