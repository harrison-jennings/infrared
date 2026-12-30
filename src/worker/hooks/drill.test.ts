import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  DrillView,
  IncidentsResponse,
  MonitorSummary,
  SummaryResponse,
  TopologyResponse,
} from "../../shared/api";
import { DRILL_ID } from "../../shared/drill";
import { IDLE_DRILL, readDrill, recordDrill } from "../db/system-state";
import { countsIncident, finishDrillIfDone } from "../drill";

const origin = "http://localhost";
const get = async <T>(path: string) => (await exports.default.fetch(`${origin}${path}`)).json<T>();
const drill = (action: unknown, headers: Record<string, string> = { Origin: origin }) =>
  exports.default.fetch(`${origin}/api/system/drill`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ action }),
  });

function incident(id: string, openedAt: string, status: "open" | "recovered" = "open") {
  return env.DB.prepare(
    `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id,
       opening_reason, recovered_at, recovery_run_id)
     VALUES (?, ?, ?, ?, '2026-11-22T10:00Z', '2026-11-22T10:00Z', 'unexpected_status', ?, ?)`,
  ).bind(
    id,
    DRILL_ID,
    status,
    openedAt,
    status === "recovered" ? openedAt : null,
    status === "recovered" ? "2026-11-22T10:05Z" : null,
  );
}

function drillState(openIncidentId: string | null) {
  return env.DB.prepare(
    `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures, consecutive_successes,
       state_changed_at, failing_since_run_id, last_failure_reason, open_incident_id)
     VALUES (?, ?, 0, 0, '2026-11-22T10:00:00Z', NULL, NULL, ?)`,
  ).bind(DRILL_ID, openIncidentId === null ? "operational" : "outage", openIncidentId);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM system_state WHERE key = 'drill'"),
    env.DB.prepare("DELETE FROM incidents WHERE monitor_id = ?").bind(DRILL_ID),
    env.DB.prepare("DELETE FROM monitor_state WHERE monitor_id = ?").bind(DRILL_ID),
  ]);
});

describe("the failure drill", () => {
  it("exists nowhere between drills", async () => {
    expect((await exports.default.fetch(`${origin}/hooks/drill`)).status).toBe(404);
    const topology = await get<TopologyResponse>("/api/topology");
    expect(topology.projects.map((project) => project.id)).not.toContain(DRILL_ID);
    const monitors = await get<MonitorSummary[]>("/api/monitors");
    expect(monitors.map((monitor) => monitor.id)).not.toContain(DRILL_ID);
    expect((await get<SummaryResponse>("/api/summary")).drill).toEqual({
      active: false,
      failing: false,
      startedAt: null,
      openIncidentId: null,
    });
  });

  it("appears everywhere while it runs, with a failing target until ended", async () => {
    const started = await drill("simulate");
    expect(started.status).toBe(200);
    expect(await started.json<DrillView>()).toMatchObject({
      active: true,
      failing: true,
      available: true,
    });

    const target = await exports.default.fetch(`${origin}/hooks/drill`);
    expect(target.status).toBe(503);
    expect(await target.text()).toBe("failing (drill)");
    const topology = await get<TopologyResponse>("/api/topology");
    expect(topology.projects.map((project) => project.id)).toContain(DRILL_ID);
    const monitors = await get<MonitorSummary[]>("/api/monitors");
    expect(monitors.find((monitor) => monitor.id === DRILL_ID)).toMatchObject({
      label: "Failure drill",
      url: `${env.DASHBOARD_ORIGIN}/hooks/drill`,
    });
    expect((await get<SummaryResponse>("/api/summary")).drill).toMatchObject({
      active: true,
      failing: true,
    });

    expect((await drill("end")).status).toBe(200);
    expect((await exports.default.fetch(`${origin}/hooks/drill`)).status).toBe(200);
    expect(await readDrill(env.DB)).toMatchObject({ active: true, failing: false });
  });

  it("ends itself once its incident has recovered, and only then", async () => {
    await drill("simulate");
    await env.DB.batch([incident("drill-1", new Date().toISOString()), drillState("drill-1")]);
    expect(await finishDrillIfDone(env.DB, Date.now())).toBe(false);

    await drill("end");
    expect(await finishDrillIfDone(env.DB, Date.now())).toBe(false);

    await env.DB.prepare("UPDATE monitor_state SET open_incident_id = NULL WHERE monitor_id = ?")
      .bind(DRILL_ID)
      .run();
    expect(await finishDrillIfDone(env.DB, Date.now())).toBe(true);
    const finished = await readDrill(env.DB);
    expect(finished).toMatchObject({ active: false, failing: false });
    expect(finished.finishedAt).not.toBeNull();
    expect((await exports.default.fetch(`${origin}/hooks/drill`)).status).toBe(404);
  });

  it("shows its incident only while that drill runs", async () => {
    await env.DB.batch([incident("old-drill", "2026-11-01T10:00:00.000Z", "recovered")]);
    const before = await get<IncidentsResponse>("/api/incidents");
    expect([...before.open, ...before.recovered].map((entry) => entry.id)).not.toContain(
      "old-drill",
    );

    await drill("simulate");
    await env.DB.batch([
      incident("this-drill", new Date().toISOString()),
      drillState("this-drill"),
    ]);
    const during = await get<IncidentsResponse>("/api/incidents");
    expect(during.open.find((entry) => entry.id === "this-drill")).toMatchObject({
      drill: true,
      monitorLabel: "Failure drill",
    });
    expect([...during.open, ...during.recovered].map((entry) => entry.id)).not.toContain(
      "old-drill",
    );
    expect((await get<SummaryResponse>("/api/summary")).openIncidents).toBeGreaterThan(0);
    expect((await get<SummaryResponse>("/api/summary")).drill.openIncidentId).toBe("this-drill");

    // The page of a past drill's incident still works, for the Test zone's link.
    const page = await exports.default.fetch(`${origin}/api/incidents/old-drill`);
    expect(page.status).toBe(200);
  });

  it("starts each drill from a clean slate", async () => {
    await env.DB.batch([drillState(null)]);
    await drill("simulate");
    const row = await env.DB.prepare("SELECT 1 FROM monitor_state WHERE monitor_id = ?")
      .bind(DRILL_ID)
      .first();
    expect(row).toBeNull();
  });

  it("refuses to end a drill that isn't running, unknown actions and other sites", async () => {
    expect((await drill("end")).status).toBe(409);
    expect((await drill("explode")).status).toBe(400);
    expect((await drill("simulate", { Origin: "https://elsewhere.example" })).status).toBe(403);
    expect(await readDrill(env.DB)).toEqual(IDLE_DRILL);
  });

  it("answers only reads on its target", async () => {
    await recordDrill(
      env.DB,
      { active: true, failing: false, startedAt: new Date().toISOString(), finishedAt: null },
      new Date().toISOString(),
    ).run();
    const post = await exports.default.fetch(`${origin}/hooks/drill`, { method: "POST" });
    expect(post.status).toBe(405);
    const head = await exports.default.fetch(`${origin}/hooks/drill`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect((await exports.default.fetch(`${origin}/hooks/anything`)).status).toBe(404);
  });
});

describe("countsIncident", () => {
  const running = {
    ...IDLE_DRILL,
    active: true,
    startedAt: "2026-11-22T10:00:00.000Z",
  };

  it("always counts real monitors' incidents", () => {
    expect(
      countsIncident({ monitorId: "site", openedAt: "2020-01-01T00:00:00Z" }, IDLE_DRILL),
    ).toBe(true);
  });

  it("counts a drill's incident only during its own drill", () => {
    const now = { monitorId: DRILL_ID, openedAt: "2026-11-22T10:02:00.000Z" };
    const earlier = { monitorId: DRILL_ID, openedAt: "2026-11-21T10:02:00.000Z" };
    expect(countsIncident(now, running)).toBe(true);
    expect(countsIncident(earlier, running)).toBe(false);
    expect(countsIncident(now, IDLE_DRILL)).toBe(false);
  });
});
