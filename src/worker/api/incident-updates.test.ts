import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import {
  INCIDENT_UPDATE_LIMITS,
  type IncidentDetail,
  type IncidentsResponse,
  type IncidentUpdateRequest,
  type IncidentUpdateView,
} from "../../shared/api";
import { DRILL_ID } from "../../shared/drill";
import { insertUpdate, latestUpdates } from "../db/incident-updates";
import { runCycle, toRunId } from "../monitor/cycle";
import { fakeDependencies } from "../test/fixtures";
import { topology } from "../topology";
import { latestOf, validateUpdate } from "./incidents";

const origin = "http://localhost";
const monitor = topology.monitors.find((candidate) => candidate.assertion.type === "exact");
if (monitor === undefined) throw new Error("Expected an exact-assertion monitor in the topology");

const { deps } = fakeDependencies({ [monitor.url]: () => new Response("down", { status: 503 }) });
const openId = `${monitor.id}-20261122T1001Z`;
const drillId = `${DRILL_ID}-20261122T1101Z`;

beforeAll(async () => {
  // Two failures open an incident.
  for (const minute of [0, 1]) {
    await runCycle(env.DB, [monitor], toRunId(Date.UTC(2026, 10, 22, 10, minute)), deps);
  }
  // A past drill's incident.
  await env.DB.prepare(
    `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id)
     VALUES (?, ?, 'recovered', '2026-11-22T11:01:00.000Z', '2026-11-22T11:01Z', '2026-11-22T11:00Z', 'unexpected_status', '2026-11-22T11:03:00.000Z', '2026-11-22T11:03Z')`,
  )
    .bind(drillId, DRILL_ID)
    .run();
});

interface Reply<T> {
  status: number;
  body: T;
}

async function call<T>(
  path: string,
  method = "GET",
  body?: unknown,
  from = origin,
): Promise<Reply<T>> {
  const response = await exports.default.fetch(`${origin}/api/incidents${path}`, {
    method,
    headers: { origin: from, "content-type": "application/json" },
    body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: (response.status === 204 ? null : await response.json()) as T,
  };
}

const post = (body: unknown, incident = openId) =>
  call<IncidentUpdateView>(`/${incident}/updates`, "POST", body);

describe("validateUpdate", () => {
  it("trims the message and keeps an update's status", () => {
    expect(validateUpdate("update", { status: "identified", message: "  Found it.  " })).toEqual({
      status: "identified",
      message: "Found it.",
    });
  });

  it("gives a note no status", () => {
    expect(validateUpdate("note", { message: "Rolled back." })).toEqual({
      status: null,
      message: "Rolled back.",
    });
    expect(validateUpdate("note", { status: null, message: "Rolled back." })).toMatchObject({
      status: null,
    });
  });

  it.each([
    ["an update without a status", "update", { message: "x" }],
    ["an unknown status", "update", { status: "fixed", message: "x" }],
    ["a note with a status", "note", { status: "resolved", message: "x" }],
    ["an empty message", "update", { status: "resolved", message: "   " }],
    ["a message that isn't text", "note", { message: 42 }],
    [
      "a message over the limit",
      "note",
      { message: "x".repeat(INCIDENT_UPDATE_LIMITS.messageLength + 1) },
    ],
  ] as const)("refuses %s", (_name, kind, body) => {
    expect(validateUpdate(kind, body)).toHaveProperty("error");
  });

  it("accepts a message exactly at the limit", () => {
    const message = "x".repeat(INCIDENT_UPDATE_LIMITS.messageLength);
    expect(validateUpdate("note", { message })).toEqual({ status: null, message });
  });
});

describe("latestOf", () => {
  it("skips notes when picking the latest update", () => {
    const base = { message: "m", editedAt: null };
    expect(
      latestOf([
        { ...base, id: "a", kind: "update", status: "investigating", createdAt: "1" },
        { ...base, id: "b", kind: "update", status: "identified", createdAt: "2" },
        { ...base, id: "c", kind: "note", status: null, createdAt: "3" },
      ]),
    ).toEqual({ latest: { status: "identified", message: "m", createdAt: "2" }, count: 2 });
    expect(
      latestOf([{ ...base, id: "c", kind: "note", status: null, createdAt: "3" }]),
    ).toBeUndefined();
  });
});

describe("writing, editing and deleting updates", () => {
  it("writes updates and notes, shown oldest first on the incident", async () => {
    const first = await post({
      kind: "update",
      status: "investigating",
      message: "Looking into it.",
    } satisfies IncidentUpdateRequest);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      kind: "update",
      status: "investigating",
      message: "Looking into it.",
      editedAt: null,
    });
    const note = await post({
      kind: "note",
      status: null,
      message: "Deploy 3f2a9c1 is the cause.",
    });
    expect(note.status).toBe(201);
    expect(note.body).toMatchObject({ kind: "note", status: null });

    const detail = await call<IncidentDetail>(`/${openId}`);
    expect(detail.body.updates.map((update) => update.id)).toEqual([first.body.id, note.body.id]);
    // Listed on the status page exactly when the snapshot lists its monitor.
    expect(detail.body.onStatusPage).toBe(monitor.public !== null && monitor.enabled);
    // The note doesn't count as the incident's written status.
    expect(detail.body.latestUpdate).toMatchObject({ status: "investigating" });
    expect(detail.body.updateCount).toBe(1);
  });

  it("lists the latest update and the count of updates, never a note", async () => {
    await post({ kind: "note", status: null, message: "A private note, written last." });
    const list = await call<IncidentsResponse>("");
    const incident = list.body.open.find((candidate) => candidate.id === openId);
    expect(incident?.latestUpdate).toEqual({
      status: "investigating",
      message: "Looking into it.",
      createdAt: expect.any(String) as string,
    });
    expect(incident?.updateCount).toBe(1);
    expect(JSON.stringify(list.body)).not.toContain("private note");
  });

  it("edits an update's status and message, marking when", async () => {
    const created = await post({ kind: "update", status: "identified", message: "Found it." });
    const edited = await call<IncidentUpdateView>(`/${openId}/updates/${created.body.id}`, "PUT", {
      status: "monitoring",
      message: "Fixed, watching it.",
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      id: created.body.id,
      kind: "update",
      status: "monitoring",
      message: "Fixed, watching it.",
      createdAt: created.body.createdAt,
    });
    expect(edited.body.editedAt).not.toBeNull();
    const detail = await call<IncidentDetail>(`/${openId}`);
    expect(detail.body.updates.find((update) => update.id === created.body.id)).toEqual(
      edited.body,
    );
  });

  it("won't give a note a status when editing it", async () => {
    const note = await post({ kind: "note", status: null, message: "Private." });
    const edited = await call(`/${openId}/updates/${note.body.id}`, "PUT", {
      status: "resolved",
      message: "Now public?",
    });
    expect(edited.status).toBe(400);
  });

  it("deletes an update, then reports it gone", async () => {
    const created = await post({ kind: "note", status: null, message: "Delete me." });
    expect((await call(`/${openId}/updates/${created.body.id}`, "DELETE")).status).toBe(204);
    expect((await call(`/${openId}/updates/${created.body.id}`, "DELETE")).status).toBe(404);
    const detail = await call<IncidentDetail>(`/${openId}`);
    expect(detail.body.updates.some((update) => update.id === created.body.id)).toBe(false);
  });

  it("finds an update only through its own incident", async () => {
    const created = await post({ kind: "note", status: null, message: "Mine." });
    const other = `${monitor.id}-20991231T0000Z`;
    expect(
      (await call(`/${other}/updates/${created.body.id}`, "PUT", { message: "x" })).status,
    ).toBe(404);
    expect((await call(`/${other}/updates/${created.body.id}`, "DELETE")).status).toBe(404);
  });
});

describe("refusals", () => {
  it.each([
    ["a body that isn't JSON", "not json"],
    ["an array", [{ kind: "note", message: "x" }]],
    ["an unknown kind", { kind: "comment", status: null, message: "x" }],
    ["an update without a status", { kind: "update", message: "x" }],
    ["a note with a status", { kind: "note", status: "resolved", message: "x" }],
    ["an empty message", { kind: "note", status: null, message: "" }],
  ])("refuses %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("refuses writes from another site", async () => {
    const reply = await call(
      `/${openId}/updates`,
      "POST",
      { kind: "note", status: null, message: "x" },
      "https://evil.example",
    );
    expect(reply.status).toBe(403);
  });

  it("reports an unknown incident", async () => {
    expect((await post({ kind: "note", status: null, message: "x" }, "nope")).status).toBe(404);
  });

  it("says whether an incident's updates reach the status page", async () => {
    const listed = topology.monitors.find((m) => m.public !== null && m.enabled);
    const unlisted = topology.monitors.find((m) => m.public === null);
    if (listed === undefined || unlisted === undefined) {
      throw new Error("Expected a listed and an unlisted monitor in the topology");
    }
    for (const [candidate, minute] of [
      [listed, 13],
      [unlisted, 14],
    ] as const) {
      await env.DB.prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id)
         VALUES (?, ?, 'recovered', ?, ?, ?, 'timeout', ?, ?)`,
      )
        .bind(
          `${candidate.id}-20261122T${String(minute)}01Z`,
          candidate.id,
          `2026-11-22T${String(minute)}:01:00.000Z`,
          `2026-11-22T${String(minute)}:01Z`,
          `2026-11-22T${String(minute)}:00Z`,
          `2026-11-22T${String(minute)}:05:00.000Z`,
          `2026-11-22T${String(minute)}:05Z`,
        )
        .run();
    }
    expect((await call<IncidentDetail>(`/${listed.id}-20261122T1301Z`)).body.onStatusPage).toBe(
      true,
    );
    expect((await call<IncidentDetail>(`/${unlisted.id}-20261122T1401Z`)).body.onStatusPage).toBe(
      false,
    );
    expect((await call<IncidentDetail>(`/${drillId}`)).body.onStatusPage).toBe(false);
  });

  it("keeps drills free of updates", async () => {
    expect((await post({ kind: "note", status: null, message: "x" }, drillId)).status).toBe(409);
  });

  it("stops at the limit for one incident", async () => {
    const id = `${monitor.id}-20261122T1201Z`;
    await env.DB.prepare(
      `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id)
       VALUES (?, ?, 'recovered', '2026-11-22T12:01:00.000Z', '2026-11-22T12:01Z', '2026-11-22T12:00Z', 'timeout', '2026-11-22T12:05:00.000Z', '2026-11-22T12:05Z')`,
    )
      .bind(id, monitor.id)
      .run();
    await env.DB.batch(
      Array.from({ length: INCIDENT_UPDATE_LIMITS.maxPerIncident }, (_, index) =>
        insertUpdate(env.DB, id, {
          id: `filler-${String(index)}`,
          kind: "note",
          status: null,
          message: "x",
          createdAt: "2026-11-22T12:10:00.000Z",
          editedAt: null,
        }),
      ),
    );
    expect((await post({ kind: "note", status: null, message: "One more." }, id)).status).toBe(409);
  });
});

describe("latestUpdates", () => {
  it("handles more incidents than one query can take, and none", async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `missing-${String(index)}`);
    expect((await latestUpdates(env.DB, [...ids, openId])).has(openId)).toBe(true);
    expect((await latestUpdates(env.DB, [])).size).toBe(0);
  });
});
