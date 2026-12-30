import { Hono } from "hono";
import { listedMonitors } from "../status/publish";
import {
  type EditIncidentUpdateRequest,
  type ErrorResponse,
  HEARTBEAT_RUNS_SHOWN,
  type HeartbeatIncidentView,
  INCIDENT_UPDATE_LIMITS,
  type IncidentDetail,
  type IncidentRecord,
  type IncidentsResponse,
  type IncidentSummary,
  type IncidentUpdateKind,
  type IncidentUpdateView,
  type LatestIncidentUpdate,
  type UpdateStatus,
} from "../../shared/api";
import {
  countUpdates,
  deleteUpdate,
  editUpdate,
  insertUpdate,
  latestUpdates,
  readUpdate,
  updatesForIncident,
} from "../db/incident-updates";
import {
  listIncidents,
  overlappingIncidents,
  readIncidentTimeline,
  RECOVERED_LOOKBACK_DAYS,
} from "../db/incidents";
import { type EmailDelivery, emailDeliveries, notificationsForIncident } from "../db/notifications";
import { DRILL_ID } from "../../shared/drill";
import { countsIncident, liveTopology, namingTopology } from "../drill";
import { topology } from "../topology";
import { heartbeatLinks, incidentLinks, incidentScope } from "./incident-context";
import { heartbeatPath, monitorPath, providersOnPath, providerWindow } from "./incident-providers";
import { deploysOnPath } from "./incident-deploys";
import { readRunsUpTo } from "../db/heartbeats";
import { readReporterStates } from "../db/reports";
import { runsOn } from "../notify/heartbeat-alert";
import { nextDueAfter } from "../../shared/heartbeats";
import type { Heartbeat } from "../../shared/topology";
import { readDefaultBranches } from "../connectors/github/state";
import { readEventsBetween, readFeedGaps, readFeedStatuses } from "../db/providers";
import { monitorLabel } from "./views";
import { domainViews, hostDomain } from "./domains";
import { certificatesStatus, hostCertificate } from "./certificates";
import { certificateHost } from "../../shared/certificates";

const DAY_MS = 86_400_000;

/**
 * An incident with its monitor's names and icon from the topology (the drill's included, so past
 * drill incidents keep their names), and its emails' delivery.
 */
function summarise(
  incident: IncidentRecord,
  delivery: EmailDelivery | undefined,
  written: { latest: LatestIncidentUpdate; count: number } | undefined,
  origin: string,
): IncidentSummary {
  const names = namingTopology(origin);
  const monitor = names.monitors.find((candidate) => candidate.id === incident.monitorId);
  const heartbeat = names.heartbeats.find((candidate) => candidate.id === incident.monitorId);
  const project = names.projects.find(
    (candidate) => candidate.id === (monitor?.project ?? heartbeat?.project),
  );
  return {
    ...incident,
    drill: incident.monitorId === DRILL_ID,
    kind: heartbeat === undefined ? "monitor" : "heartbeat",
    monitorLabel: monitorLabel(incident.monitorId),
    host: monitor === undefined ? null : new URL(monitor.url).host,
    project: incident.monitorId === DRILL_ID ? null : (project?.id ?? null),
    projectLabel: project?.label ?? null,
    icon: project?.icon ?? null,
    emails: {
      alert: delivery?.alert ?? "none",
      recovery: incident.status === "open" ? null : (delivery?.recovery ?? "none"),
    },
    latestUpdate: written?.latest ?? null,
    updateCount: written?.count ?? 0,
  };
}

export const incidentsApi = new Hono<{ Bindings: Env }>();

incidentsApi.get("/", async (c) => {
  const since = new Date(Date.now() - RECOVERED_LOOKBACK_DAYS * DAY_MS).toISOString();
  const [{ open: allOpen, recovered: allRecovered }, { drill }] = await Promise.all([
    listIncidents(c.env.DB, since),
    liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN),
  ]);
  // A drill's incident shows only while that drill runs, so drills never linger in the history.
  const open = allOpen.filter((incident) => countsIncident(incident, drill));
  const recovered = allRecovered.filter((incident) => countsIncident(incident, drill));
  const ids = [...open, ...recovered].map((incident) => incident.id);
  const [deliveries, written] = await Promise.all([
    emailDeliveries(c.env.DB, ids),
    latestUpdates(c.env.DB, ids),
  ]);
  const describe = (incident: IncidentRecord) =>
    summarise(
      incident,
      deliveries.get(incident.id),
      written.get(incident.id),
      c.env.DASHBOARD_ORIGIN,
    );
  return c.json<IncidentsResponse>({
    open: open.map((incident) => {
      const summary = describe(incident);
      return { ...summary, alert: summary.emails.alert };
    }),
    recovered: recovered.map(describe),
  });
});

incidentsApi.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [timeline, notifications, deliveries, updates] = await Promise.all([
    readIncidentTimeline(c.env.DB, id),
    notificationsForIncident(c.env.DB, id),
    emailDeliveries(c.env.DB, [id]),
    updatesForIncident(c.env.DB, id),
  ]);
  if (timeline === null) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  const { incident } = timeline;
  const drill = incident.monitorId === DRILL_ID;
  const live = (await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN)).topology;
  // A drill has nothing to investigate or compare; a real incident is compared with real monitors.
  const monitor = drill
    ? namingTopology(c.env.DASHBOARD_ORIGIN).monitors.find((m) => m.id === DRILL_ID)
    : topology.monitors.find((candidate) => candidate.id === incident.monitorId);
  // Failures start a little before an incident opens; look a few minutes either side.
  const start = new Date(Date.parse(incident.openedAt) - 5 * 60_000).toISOString();
  const end = incident.recoveredAt ?? new Date().toISOString();
  const overlapping =
    monitor === undefined || drill
      ? []
      : (await overlappingIncidents(c.env.DB, monitor.id, start, end)).filter(
          // Other monitors' incidents only: a heartbeat's says nothing about a site's reach.
          (other) =>
            other.monitorId !== DRILL_ID &&
            topology.monitors.some((candidate) => candidate.id === other.monitorId),
        );
  // A heartbeat's incident looks at the node it hangs beneath, and what deploys it.
  const heartbeat = topology.heartbeats.find((candidate) => candidate.id === incident.monitorId);
  const path =
    monitor !== undefined && !drill
      ? monitorPath(topology, monitor)
      : heartbeat === undefined
        ? null
        : heartbeatPath(topology, heartbeat);
  // What providers reported meanwhile, on something this endpoint runs on.
  const now = Date.now();
  const window = providerWindow(incident.openedAt, incident.recoveredAt, now);
  const providers =
    path === null
      ? null
      : providersOnPath(topology, path, window, {
          statuses: await readFeedStatuses(c.env.DB),
          events: await readEventsBetween(c.env.DB, window.from, window.to),
          gaps: await readFeedGaps(c.env.DB, window.from, window.to),
          now,
        });
  // The listed domain the endpoint's host is on, as last read, for a failure to connect.
  const domain =
    monitor === undefined || drill
      ? null
      : hostDomain(await domainViews(c.env.DB, topology.domains, now), monitor.url, now);
  // And its HTTPS host's certificate, as Certificate Transparency last showed it.
  const host = monitor === undefined || drill ? null : certificateHost(monitor.url);
  const certificate =
    monitor === undefined || host === null
      ? null
      : hostCertificate(
          (await certificatesStatus(c.env.DB, c.env, [host], now)).hosts,
          monitor.url,
        );
  return c.json<IncidentDetail>({
    ...summarise(incident, deliveries.get(id), latestOf(updates), c.env.DASHBOARD_ORIGIN),
    domain,
    certificate,
    events: timeline.events,
    notifications,
    checks: timeline.checks,
    checksTruncated: timeline.checksTruncated,
    before: timeline.before,
    after: timeline.after,
    scope: monitor === undefined || drill ? null : incidentScope(live, monitor, overlapping),
    links:
      monitor !== undefined && !drill
        ? incidentLinks(topology, monitor)
        : heartbeat === undefined
          ? []
          : heartbeatLinks(topology, heartbeat),
    policy:
      monitor === undefined ? null : { ...monitor.incidentPolicy, timeoutMs: monitor.timeoutMs },
    updates,
    providers,
    deploys:
      path === null
        ? null
        : await deploysOnPath(
            c.env.DB,
            path,
            incident,
            window,
            await readDefaultBranches(c.env.DB),
            now,
          ),
    // Whether its updates reach the public page: the snapshot lists the same monitors. A drill's never do.
    onStatusPage:
      !drill && listedMonitors(topology).some((listed) => listed.monitorId === incident.monitorId),
    heartbeat:
      heartbeat === undefined ? null : await heartbeatView(c.env.DB, heartbeat, incident, now),
  });
});

/** A heartbeat's incident's evidence: the heartbeat, its runs around it and its reporter. */
async function heartbeatView(
  db: D1Database,
  heartbeat: Heartbeat,
  incident: IncidentRecord,
  now: number,
): Promise<HeartbeatIncidentView> {
  const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
  const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
  const reporter = topology.reporters.find((candidate) => candidate.id === heartbeat.reporter);
  const [runs, states] = await Promise.all([
    readRunsUpTo(db, heartbeat.id, incident.recoveryRunId ?? "9999", HEARTBEAT_RUNS_SHOWN),
    readReporterStates(db, [heartbeat.reporter]),
  ]);
  const newest = runs[0];
  const next =
    incident.status === "open"
      ? nextDueAfter(
          heartbeat,
          newest === undefined
            ? null
            : { dueRunId: newest.dueRunId, state: newest.state, endedAt: newest.endedAt },
          now,
        )
      : null;
  const state = states.get(heartbeat.reporter);
  return {
    id: heartbeat.id,
    label: heartbeat.label,
    node: heartbeat.on,
    runsOn: runsOn(node),
    cron: heartbeat.cron,
    timezone: heartbeat.timezone,
    everyMinutes: heartbeat.everyMinutes,
    graceMinutes: heartbeat.graceMinutes,
    failuresToOpen: heartbeat.incidentPolicy.failuresToOpen,
    successesToRecover: heartbeat.incidentPolicy.successesToRecover,
    runs: [...runs].reverse().map((run) => ({
      due: run.dueRunId,
      state: run.state,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      errors: run.errors,
    })),
    nextDue: next === null ? null : new Date(next).toISOString(),
    reporter: {
      id: heartbeat.reporter,
      label: reporter?.label ?? heartbeat.reporter,
      lastAcceptedAt: state?.lastAcceptedAt ?? null,
      lastRefusal: state?.lastRefusal ?? null,
    },
  };
}

const STATUSES: ReadonlySet<string> = new Set<UpdateStatus>([
  "investigating",
  "identified",
  "monitoring",
  "resolved",
]);

/** The latest update and the count of updates, notes left out, as the incidents list reports them. */
export function latestOf(
  updates: readonly IncidentUpdateView[],
): { latest: LatestIncidentUpdate; count: number } | undefined {
  const written = updates.filter((update) => update.kind === "update");
  const last = written.at(-1);
  if (last?.status == null) return undefined;
  return {
    latest: { status: last.status, message: last.message, createdAt: last.createdAt },
    count: written.length,
  };
}

/**
 * Checks the status and message of an update or note. An update needs one of the four statuses; a
 * note must have none. The message is trimmed and kept as plain text.
 */
export function validateUpdate(
  kind: IncidentUpdateKind,
  body: Partial<Record<keyof EditIncidentUpdateRequest, unknown>>,
): { status: UpdateStatus | null; message: string } | { error: string } {
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message === "" || message.length > INCIDENT_UPDATE_LIMITS.messageLength) {
    return { error: "message" };
  }
  if (kind === "note") {
    if (body.status !== null && body.status !== undefined) return { error: "status" };
    return { status: null, message };
  }
  if (typeof body.status !== "string" || !STATUSES.has(body.status)) return { error: "status" };
  return { status: body.status as UpdateStatus, message };
}

/** Reads a JSON object body, or null when the body isn't one. */
async function objectBody(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

/**
 * The incident an update is for, if it may have updates. A drill's incidents can't: drills leave
 * nothing behind once they end.
 */
async function writableIncident(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not_found" | "conflict" }> {
  const row = await db
    .prepare("SELECT monitor_id FROM incidents WHERE id = ?")
    .bind(id)
    .first<{ monitor_id: string }>();
  if (row === null) return { ok: false, error: "not_found" };
  if (row.monitor_id === DRILL_ID) return { ok: false, error: "conflict" };
  return { ok: true };
}

/** Writes an update or a note on an incident. */
incidentsApi.post("/:id/updates", async (c) => {
  const incidentId = c.req.param("id");
  const body = await objectBody(c.req.raw);
  const kind = body?.kind;
  if (body === null || (kind !== "update" && kind !== "note")) {
    return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  }
  const parsed = validateUpdate(kind, body);
  if ("error" in parsed) return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  const target = await writableIncident(c.env.DB, incidentId);
  if (!target.ok)
    return c.json<ErrorResponse>({ error: target.error }, target.error === "not_found" ? 404 : 409);
  if ((await countUpdates(c.env.DB, incidentId)) >= INCIDENT_UPDATE_LIMITS.maxPerIncident) {
    return c.json<ErrorResponse>({ error: "conflict" }, 409);
  }
  const update: IncidentUpdateView = {
    id: crypto.randomUUID(),
    kind,
    status: parsed.status,
    message: parsed.message,
    createdAt: new Date().toISOString(),
    editedAt: null,
  };
  await insertUpdate(c.env.DB, incidentId, update).run();
  console.log(
    JSON.stringify({ event: "incident_update_written", incidentId, id: update.id, kind }),
  );
  return c.json<IncidentUpdateView>(update, 201);
});

/** Edits an update's status and message, or a note's message. */
incidentsApi.put("/:id/updates/:updateId", async (c) => {
  const incidentId = c.req.param("id");
  const body = await objectBody(c.req.raw);
  if (body === null) return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  const existing = await readUpdate(c.env.DB, incidentId, c.req.param("updateId"));
  if (existing === null) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  const parsed = validateUpdate(existing.kind, body);
  if ("error" in parsed) return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  const at = new Date().toISOString();
  await editUpdate(c.env.DB, incidentId, existing.id, parsed.status, parsed.message, at).run();
  console.log(JSON.stringify({ event: "incident_update_edited", incidentId, id: existing.id }));
  return c.json<IncidentUpdateView>({ ...existing, ...parsed, editedAt: at });
});

/** Deletes an update or a note. */
incidentsApi.delete("/:id/updates/:updateId", async (c) => {
  const incidentId = c.req.param("id");
  const result = await deleteUpdate(c.env.DB, incidentId, c.req.param("updateId")).run();
  if (result.meta.changes === 0) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  console.log(JSON.stringify({ event: "incident_update_deleted", incidentId }));
  return c.body(null, 204);
});
