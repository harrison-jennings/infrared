import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type {
  MaintenanceRequest,
  MaintenanceResponse,
  MaintenanceWindowView,
  MonitorSummary,
  SummaryResponse,
} from "../../shared/api";
import { topology } from "../topology";
import { validateRequest } from "./maintenance";
import { effectiveRuntimeState } from "./views";
import type { MonitorState } from "../monitor/state-machine";

const origin = "http://localhost";
const [first, second] = topology.monitors.filter((monitor) => monitor.enabled);
if (first === undefined || second === undefined) throw new Error("Expected two enabled monitors");

const HOUR = 3_600_000;

interface Reply<T> {
  status: number;
  body: T;
}

async function call(path: string, method = "GET", body?: unknown): Promise<Reply<unknown>> {
  const response = await exports.default.fetch(`${origin}/api/maintenance${path}`, {
    method,
    headers: { origin, "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json(),
  };
}

function request(overrides: Partial<MaintenanceRequest> = {}): MaintenanceRequest {
  return {
    title: "DNS provider change",
    note: "Moving the zone's nameservers.",
    startsAt: null,
    minutes: 30,
    monitorIds: [first?.id ?? ""],
    ...overrides,
  };
}

describe("validateRequest", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");

  it("turns a request into the window's times, trimming text and sorting monitors", () => {
    expect(
      validateRequest(
        request({
          title: "  Upgrade  ",
          note: "  ",
          startsAt: "2026-11-24T02:00:00Z",
          minutes: 60,
          monitorIds: [second.id, first.id, first.id],
        }),
        now,
      ),
    ).toEqual({
      title: "Upgrade",
      note: null,
      startsAt: "2026-11-24T02:00:00.000Z",
      endsAt: "2026-11-24T03:00:00.000Z",
      plannedEndsAt: "2026-11-24T03:00:00.000Z",
      openEnded: false,
      monitorIds: [first.id, second.id].sort(),
    });
  });

  it("covers heartbeats too, which share the monitors' IDs", () => {
    const heartbeat = topology.heartbeats[0];
    if (heartbeat === undefined) return;
    expect(validateRequest(request({ monitorIds: [heartbeat.id] }), now)).toMatchObject({
      monitorIds: [heartbeat.id],
    });
    expect(validateRequest(request({ monitorIds: ["no-such-heartbeat"] }), now)).toEqual({
      error: "monitorIds",
    });
  });

  it("runs a window until it's ended for at most 24 hours", () => {
    expect(validateRequest(request({ minutes: null }), now)).toMatchObject({
      startsAt: "2026-11-23T12:00:00.000Z",
      endsAt: "2026-11-24T12:00:00.000Z",
      openEnded: true,
    });
  });

  it.each<[string, Partial<MaintenanceRequest>]>([
    ["an empty title", { title: "   " }],
    ["a title that's too long", { title: "x".repeat(121) }],
    ["a note that's too long", { note: "x".repeat(501) }],
    ["no monitors", { monitorIds: [] }],
    ["a monitor that isn't in the topology", { monitorIds: ["nope"] }],
    ["a window shorter than 5 minutes", { minutes: 2 }],
    ["a window longer than a day", { minutes: 24 * 60 + 1 }],
    ["part of a minute", { minutes: 30.5 }],
    ["a start in the past", { startsAt: "2026-11-23T11:00:00Z" }],
    ["a start more than 90 days ahead", { startsAt: "2027-03-01T00:00:00Z" }],
    ["a start that isn't a time", { startsAt: "soon" }],
  ])("refuses %s", (_, overrides) => {
    expect(validateRequest(request(overrides), now)).toHaveProperty("error");
  });
});

describe("effectiveRuntimeState", () => {
  const stored = (runtimeState: MonitorState["runtimeState"]): MonitorState => ({
    runtimeState,
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    stateChangedAt: "2026-11-23T10:00:00.000Z",
    failingSinceRunId: null,
    lastFailureReason: null,
    openIncidentId: null,
  });
  const window = {
    id: "w",
    title: "Upgrade",
    startsAt: "2026-11-23T10:00:00.000Z",
    endsAt: "2026-11-23T11:00:00.000Z",
    openEnded: false,
  };

  it("puts a monitor in maintenance as soon as its window starts, unless it's in an incident", () => {
    expect(effectiveRuntimeState(stored("operational"), window)).toBe("maintenance");
    expect(effectiveRuntimeState(undefined, window)).toBe("maintenance");
    expect(effectiveRuntimeState(stored("outage"), window)).toBe("outage");
  });

  it("reads a monitor whose window has ended by its latest check, as the next cycle will", () => {
    expect(effectiveRuntimeState(stored("maintenance"), null, "success")).toBe("operational");
    expect(effectiveRuntimeState(stored("maintenance"), null, "failure")).toBe("suspect");
    expect(effectiveRuntimeState(stored("maintenance"), null)).toBe("unknown");
    expect(effectiveRuntimeState(stored("suspect"), null, "success")).toBe("suspect");
  });
});

describe("/api/maintenance", () => {
  it("refuses changes from another site", async () => {
    const response = await exports.default.fetch(`${origin}/api/maintenance`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify(request()),
    });
    expect(response.status).toBe(403);
  });

  it("schedules, lists, edits and cancels an upcoming window", async () => {
    const startsAt = new Date(Date.now() + 2 * HOUR).toISOString();
    const created = (await call(
      "",
      "POST",
      request({ startsAt, monitorIds: [second.id] }),
    )) as Reply<MaintenanceWindowView>;
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: "upcoming", monitorIds: [second.id] });

    const edited = (await call(
      `/${created.body.id}`,
      "PUT",
      request({ title: "Renamed", startsAt, minutes: 45, monitorIds: [first.id, second.id] }),
    )) as Reply<MaintenanceWindowView>;
    expect(edited.body).toMatchObject({ title: "Renamed", status: "upcoming" });
    expect(Date.parse(edited.body.endsAt) - Date.parse(edited.body.startsAt)).toBe(45 * 60_000);

    const listed = (await call("")) as Reply<MaintenanceResponse>;
    expect(listed.body.windows.find((w) => w.id === created.body.id)?.monitorIds).toEqual(
      [first.id, second.id].sort(),
    );

    expect((await call(`/${created.body.id}`, "DELETE")).status).toBe(204);
    const after = (await call("")) as Reply<MaintenanceResponse>;
    expect(after.body.windows.some((w) => w.id === created.body.id)).toBe(false);
    expect((await call(`/${created.body.id}`, "DELETE")).status).toBe(404);
  });

  it("puts a window starting now in effect, extends it and ends it early", async () => {
    const created = (await call(
      "",
      "POST",
      request({ minutes: 30 }),
    )) as Reply<MaintenanceWindowView>;
    expect(created.body.status).toBe("active");

    const monitors = await exports.default.fetch(`${origin}/api/monitors`);
    const mine = (await monitors.json<MonitorSummary[]>()).find((m) => m.id === first.id);
    expect(mine?.state.maintenance).toMatchObject({ id: created.body.id, openEnded: false });
    // In maintenance from the moment the window starts, before any cycle has run.
    expect(mine?.state).toMatchObject({
      runtimeState: "maintenance",
      since: created.body.startsAt,
    });
    const summary = await (
      await exports.default.fetch(`${origin}/api/summary`)
    ).json<SummaryResponse>();
    expect(summary.monitors.byState.maintenance).toBeGreaterThanOrEqual(1);

    // A window in progress can't be edited or cancelled, only extended or ended.
    expect((await call(`/${created.body.id}`, "PUT", request())).status).toBe(409);
    expect((await call(`/${created.body.id}`, "DELETE")).status).toBe(409);

    const extended = (await call(`/${created.body.id}/extend`, "POST", {
      minutes: 30,
    })) as Reply<MaintenanceWindowView>;
    expect(Date.parse(extended.body.endsAt) - Date.parse(created.body.endsAt)).toBe(30 * 60_000);
    expect(extended.body.plannedEndsAt).toBe(extended.body.endsAt);
    expect((await call(`/${created.body.id}/extend`, "POST", { minutes: 1 })).status).toBe(400);

    const ended = (await call(`/${created.body.id}/end`, "POST")) as Reply<MaintenanceWindowView>;
    expect(ended.body.status).toBe("completed");
    // Now, or a second after its start for a window ended the moment it began.
    expect(Date.parse(ended.body.endsAt)).toBeLessThanOrEqual(
      Math.max(Date.now(), Date.parse(ended.body.startsAt) + 1000),
    );
    expect(ended.body.plannedEndsAt).toBe(extended.body.endsAt);
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, Date.parse(ended.body.endsAt) - Date.now()) + 20),
    );
    expect((await call(`/${created.body.id}/end`, "POST")).status).toBe(409);
  });

  it("refuses an invalid request", async () => {
    expect((await call("", "POST", request({ monitorIds: ["nope"] }))).status).toBe(400);
    expect((await call("", "POST", "not json")).status).toBe(400);
  });
});
