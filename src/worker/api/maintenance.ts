import { Hono } from "hono";
import {
  type ErrorResponse,
  type ExtendMaintenanceRequest,
  MAINTENANCE_LIMITS,
  type MaintenanceRequest,
  type MaintenanceResponse,
  type MaintenanceWindowView,
} from "../../shared/api";
import {
  cancelWindow,
  countOpenWindows,
  listWindows,
  type MaintenanceWindow,
  moveWindowEnd,
  readWindow,
  saveWindow,
  statusAt,
  toView,
} from "../db/maintenance";
import { topology } from "../topology";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How far back completed windows are listed, matching the incidents list. */
const LOOKBACK_DAYS = 90;
/** A start this far in the past still counts as now, allowing for a slow form. */
const START_GRACE_MS = 5 * MINUTE_MS;

interface Invalid {
  error: string;
}

/**
 * Checks a request to schedule or edit a window, turning it into the window's times and monitors.
 * Only enabled monitors and heartbeats in the topology can be chosen.
 */
export function validateRequest(
  body: unknown,
  now: number,
): Omit<MaintenanceWindow, "id"> | Invalid {
  if (typeof body !== "object" || body === null) return { error: "not an object" };
  const request = body as Partial<Record<keyof MaintenanceRequest, unknown>>;
  const title = typeof request.title === "string" ? request.title.trim() : "";
  if (title === "" || title.length > MAINTENANCE_LIMITS.titleLength) return { error: "title" };
  const noteText = request.note ?? "";
  if (typeof noteText !== "string" || noteText.trim().length > MAINTENANCE_LIMITS.noteLength) {
    return { error: "note" };
  }

  let start = now;
  if (request.startsAt !== null && request.startsAt !== undefined) {
    if (typeof request.startsAt !== "string") return { error: "startsAt" };
    const parsed = Date.parse(request.startsAt);
    if (Number.isNaN(parsed) || parsed < now - START_GRACE_MS) return { error: "startsAt" };
    if (parsed > now + MAINTENANCE_LIMITS.maxDaysAhead * DAY_MS) return { error: "startsAt" };
    start = Math.max(parsed, now);
  }

  const openEnded = request.minutes === null || request.minutes === undefined;
  const minutes = openEnded ? MAINTENANCE_LIMITS.maxMinutes : request.minutes;
  if (
    typeof minutes !== "number" ||
    !Number.isInteger(minutes) ||
    minutes < MAINTENANCE_LIMITS.minMinutes ||
    minutes > MAINTENANCE_LIMITS.maxMinutes
  ) {
    return { error: "minutes" };
  }

  // Enabled monitors and heartbeats, whose IDs share one namespace.
  const enabled = new Set([
    ...topology.monitors.filter((m) => m.enabled).map((m) => m.id),
    ...topology.heartbeats.map((heartbeat) => heartbeat.id),
  ]);
  if (
    !Array.isArray(request.monitorIds) ||
    request.monitorIds.length === 0 ||
    !request.monitorIds.every((id) => typeof id === "string" && enabled.has(id))
  ) {
    return { error: "monitorIds" };
  }

  const end = new Date(start + minutes * MINUTE_MS).toISOString();
  return {
    title,
    note: noteText.trim() === "" ? null : noteText.trim(),
    startsAt: new Date(start).toISOString(),
    endsAt: end,
    plannedEndsAt: end,
    openEnded,
    monitorIds: [...new Set(request.monitorIds as string[])].sort(),
  };
}

function invalid(c: { json: (body: ErrorResponse, status: 400) => Response }): Response {
  return c.json({ error: "invalid_request" }, 400);
}

export const maintenanceApi = new Hono<{ Bindings: Env }>();

/** Windows in progress and upcoming, and those completed in the last 90 days. */
maintenanceApi.get("/", async (c) => {
  const now = new Date();
  const windows = await listWindows(
    c.env.DB,
    new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS).toISOString(),
  );
  return c.json<MaintenanceResponse>({
    windows: windows.map((window) => toView(window, now.toISOString())),
  });
});

/** Schedules a window, starting now or later. */
maintenanceApi.post("/", async (c) => {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const parsed = validateRequest(await c.req.json().catch(() => null), now);
  if ("error" in parsed) return invalid(c);
  if ((await countOpenWindows(c.env.DB, at)) >= MAINTENANCE_LIMITS.maxOpenWindows) {
    return c.json<ErrorResponse>({ error: "conflict" }, 409);
  }
  const window: MaintenanceWindow = { id: crypto.randomUUID(), ...parsed };
  await c.env.DB.batch(saveWindow(c.env.DB, window, at, true));
  console.log(JSON.stringify({ event: "maintenance_scheduled", id: window.id }));
  return c.json<MaintenanceWindowView>(toView(window, at), 201);
});

/** Edits an upcoming window. One in progress can only be extended or ended. */
maintenanceApi.put("/:id", async (c) => {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const existing = await readWindow(c.env.DB, c.req.param("id"));
  if (existing === null || existing.cancelled) {
    return c.json<ErrorResponse>({ error: "not_found" }, 404);
  }
  if (statusAt(existing, at) !== "upcoming")
    return c.json<ErrorResponse>({ error: "conflict" }, 409);
  const parsed = validateRequest(await c.req.json().catch(() => null), now);
  if ("error" in parsed) return invalid(c);
  const window: MaintenanceWindow = { id: existing.id, ...parsed };
  await c.env.DB.batch(saveWindow(c.env.DB, window, at, false));
  console.log(JSON.stringify({ event: "maintenance_edited", id: window.id }));
  return c.json<MaintenanceWindowView>(toView(window, at));
});

/** Cancels an upcoming window. */
maintenanceApi.delete("/:id", async (c) => {
  const at = new Date().toISOString();
  const existing = await readWindow(c.env.DB, c.req.param("id"));
  if (existing === null || existing.cancelled) {
    return c.json<ErrorResponse>({ error: "not_found" }, 404);
  }
  if (statusAt(existing, at) !== "upcoming")
    return c.json<ErrorResponse>({ error: "conflict" }, 409);
  await cancelWindow(c.env.DB, existing.id, at).run();
  console.log(JSON.stringify({ event: "maintenance_cancelled", id: existing.id }));
  return c.body(null, 204);
});

/** Ends a window in progress now. Its monitors start afresh from their next check. */
maintenanceApi.post("/:id/end", async (c) => {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const existing = await readWindow(c.env.DB, c.req.param("id"));
  if (existing === null || existing.cancelled) {
    return c.json<ErrorResponse>({ error: "not_found" }, 404);
  }
  if (statusAt(existing, at) !== "active") return c.json<ErrorResponse>({ error: "conflict" }, 409);
  // A window always ends after it starts, even one ended the moment it began.
  const endsAt = new Date(Math.max(now, Date.parse(existing.startsAt) + 1000)).toISOString();
  await moveWindowEnd(c.env.DB, existing.id, endsAt, existing.plannedEndsAt, at).run();
  console.log(JSON.stringify({ event: "maintenance_ended", id: existing.id }));
  // Judged at its new end, so it reads as completed even if ended the moment it began.
  return c.json<MaintenanceWindowView>(toView({ ...existing, endsAt }, endsAt));
});

/** Extends a window in progress by some minutes, to at most 24 hours from now. */
maintenanceApi.post("/:id/extend", async (c) => {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const body: unknown = await c.req.json().catch(() => null);
  const minutes =
    typeof body === "object" && body !== null
      ? (body as Partial<ExtendMaintenanceRequest>).minutes
      : undefined;
  if (
    typeof minutes !== "number" ||
    !Number.isInteger(minutes) ||
    minutes < MAINTENANCE_LIMITS.minMinutes ||
    minutes > MAINTENANCE_LIMITS.maxMinutes
  ) {
    return invalid(c);
  }
  const existing = await readWindow(c.env.DB, c.req.param("id"));
  if (existing === null || existing.cancelled) {
    return c.json<ErrorResponse>({ error: "not_found" }, 404);
  }
  if (statusAt(existing, at) !== "active") return c.json<ErrorResponse>({ error: "conflict" }, 409);
  const endsAt = new Date(
    Math.min(
      Date.parse(existing.endsAt) + minutes * MINUTE_MS,
      now + MAINTENANCE_LIMITS.maxMinutes * MINUTE_MS,
    ),
  ).toISOString();
  await moveWindowEnd(c.env.DB, existing.id, endsAt, endsAt, at).run();
  console.log(JSON.stringify({ event: "maintenance_extended", id: existing.id }));
  return c.json<MaintenanceWindowView>(toView({ ...existing, endsAt, plannedEndsAt: endsAt }, at));
});
