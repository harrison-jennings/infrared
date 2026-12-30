import { Hono } from "hono";
import {
  CHECK_WINDOWS,
  type CheckWindow,
  type ErrorResponse,
  type MaintenanceRef,
  MANUAL_CHECK_INTERVAL_SECONDS,
  type ManualCheckResponse,
  type MonitorChecksResponse,
  type MonitorDetail,
  type MonitorStatsDetail,
  type MonitorStatsResponse,
  type MonitorSummary,
  STATS_WINDOWS,
  type StatsWindow,
} from "../../shared/api";
import type { CompiledTopology, Monitor } from "../../shared/topology";
import { checksSince, latestChecks, recentFailures } from "../db/checks";
import { claimManualCheck, readLastCycle } from "../db/system-state";
import { runCheck } from "../monitor/check";
import { readMonitorStates } from "../db/monitor-state";
import type { MonitorState } from "../monitor/state-machine";
import { toRunId } from "../monitor/cycle";
import { liveTopology } from "../drill";
import { monitorStats, parseUtcOffset, sliceStarts } from "./stats";
import { toStateView } from "./views";
import { activeMaintenance } from "../db/maintenance";
import { domainViews, hostDomain } from "./domains";
import { certificatesStatus, hostCertificate } from "./certificates";
import { certificateHost } from "../../shared/certificates";

const WINDOW_MS: Record<CheckWindow, number> = { "1h": 3_600_000, "24h": 86_400_000 };

function isCheckWindow(value: string): value is CheckWindow {
  return (CHECK_WINDOWS as readonly string[]).includes(value);
}

function isStatsWindow(value: string): value is StatsWindow {
  return (STATS_WINDOWS as readonly string[]).includes(value);
}

/** Windows end at the last completed cycle, so a quiet Preview still shows its data. */
export async function windowEnd(db: D1Database): Promise<string> {
  return (await readLastCycle(db))?.runId ?? toRunId(Date.now());
}

const RECENT_FAILURES = 8;

function findMonitor(topology: CompiledTopology, id: string): Monitor | undefined {
  return topology.monitors.find((monitor) => monitor.id === id);
}

function summarise(
  topology: CompiledTopology,
  monitor: Monitor,
  state: MonitorState | undefined,
  latest: MonitorSummary["latestCheck"],
  maintenance: MaintenanceRef | null,
): MonitorSummary {
  const project = topology.projects.find((candidate) => candidate.id === monitor.project);
  return {
    id: monitor.id,
    label: monitor.label,
    project: monitor.project,
    projectLabel: project?.label ?? monitor.project,
    icon: project?.icon ?? null,
    url: monitor.url,
    enabled: monitor.enabled,
    state: toStateView(state, maintenance, latest?.outcome),
    latestCheck: latest,
  };
}

export const monitorsApi = new Hono<{ Bindings: Env }>();

monitorsApi.get("/", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const [states, latest, maintenance] = await Promise.all([
    readMonitorStates(c.env.DB),
    latestChecks(
      c.env.DB,
      topology.monitors.map((monitor) => monitor.id),
    ),
    activeMaintenance(c.env.DB, new Date().toISOString()),
  ]);
  return c.json<MonitorSummary[]>(
    topology.monitors.map((monitor) =>
      summarise(
        topology,
        monitor,
        states.get(monitor.id),
        latest.get(monitor.id) ?? null,
        maintenance.get(monitor.id) ?? null,
      ),
    ),
  );
});

monitorsApi.get("/stats", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const window = c.req.query("window") ?? "24h";
  if (!isStatsWindow(window)) return c.json<ErrorResponse>({ error: "invalid_window" }, 400);
  const utcOffset = parseUtcOffset(c.req.query("utcOffset"));
  if (utcOffset === null) return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  const end = await windowEnd(c.env.DB);
  const ids = topology.monitors.filter((monitor) => monitor.enabled).map((monitor) => monitor.id);
  return c.json<MonitorStatsResponse>({
    window,
    end,
    monitors: await monitorStats(c.env.DB, ids, window, end, utcOffset),
  });
});

monitorsApi.get("/:id", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const monitor = findMonitor(topology, c.req.param("id"));
  if (monitor === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);

  const now = Date.now();
  const host = monitor.enabled ? certificateHost(monitor.url) : null;
  const [states, latest, maintenance, domains, certificates] = await Promise.all([
    readMonitorStates(c.env.DB),
    latestChecks(c.env.DB, [monitor.id]),
    activeMaintenance(c.env.DB, new Date(now).toISOString()),
    domainViews(c.env.DB, topology.domains, now),
    certificatesStatus(c.env.DB, c.env, host === null ? [] : [host], now),
  ]);
  return c.json<MonitorDetail>({
    ...summarise(
      topology,
      monitor,
      states.get(monitor.id),
      latest.get(monitor.id) ?? null,
      maintenance.get(monitor.id) ?? null,
    ),
    intervalSeconds: monitor.intervalSeconds,
    timeoutMs: monitor.timeoutMs,
    assertion: monitor.assertion,
    incidentPolicy: monitor.incidentPolicy,
    domain: hostDomain(domains, monitor.url, now),
    certificate: hostCertificate(certificates.hosts, monitor.url),
  });
});

monitorsApi.get("/:id/checks", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const monitor = findMonitor(topology, c.req.param("id"));
  if (monitor === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);

  const window = c.req.query("window") ?? "24h";
  if (!isCheckWindow(window)) return c.json<ErrorResponse>({ error: "invalid_window" }, 400);

  const checks = await checksSince(c.env.DB, monitor.id, toRunId(Date.now() - WINDOW_MS[window]));
  return c.json<MonitorChecksResponse>({ monitorId: monitor.id, window, checks });
});

monitorsApi.get("/:id/stats", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const monitor = findMonitor(topology, c.req.param("id"));
  if (monitor === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  const window = c.req.query("window") ?? "24h";
  if (!isStatsWindow(window)) return c.json<ErrorResponse>({ error: "invalid_window" }, 400);
  const utcOffset = parseUtcOffset(c.req.query("utcOffset"));
  if (utcOffset === null) return c.json<ErrorResponse>({ error: "invalid_request" }, 400);

  const end = await windowEnd(c.env.DB);
  const from = sliceStarts(window, end, utcOffset)[0] ?? end;
  const [[stats], failures] = await Promise.all([
    monitorStats(c.env.DB, [monitor.id], window, end, utcOffset),
    recentFailures(c.env.DB, monitor.id, from, RECENT_FAILURES),
  ]);
  if (stats === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);
  return c.json<MonitorStatsDetail>({ ...stats, window, end, recentFailures: failures });
});

/**
 * Checks a monitor now, at most once every 30 seconds. The result is returned, logged and never
 * stored: it doesn't open or close incidents, and the scheduled check still runs as usual.
 */
monitorsApi.post("/:id/check", async (c) => {
  const { topology } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const monitor = findMonitor(topology, c.req.param("id"));
  if (monitor === undefined) return c.json<ErrorResponse>({ error: "not_found" }, 404);

  const now = Date.now();
  const claim = await claimManualCheck(c.env.DB, monitor.id, now, MANUAL_CHECK_INTERVAL_SECONDS);
  if (!claim.claimed) {
    c.header("Retry-After", String(claim.retryAfterSeconds));
    return c.json<ErrorResponse>(
      { error: "rate_limited", retryAfterSeconds: claim.retryAfterSeconds },
      429,
    );
  }

  const result = await runCheck(monitor, { fetch: c.get("outbound"), now: () => Date.now() });
  console.log(
    JSON.stringify({
      event: "manual_check",
      monitorId: monitor.id,
      outcome: result.outcome,
      failureReason: result.failureReason,
      statusCode: result.statusCode,
    }),
  );
  return c.json<ManualCheckResponse>({
    monitorId: monitor.id,
    check: {
      checkedAt: result.checkedAt,
      outcome: result.outcome,
      failureReason: result.failureReason,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      assertionPassed: result.assertionPassed,
      finalHost: result.finalHost,
    },
  });
});
