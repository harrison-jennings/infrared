import { Hono } from "hono";
import type { SummaryResponse } from "../../shared/api";
import { RUNTIME_STATES, type RuntimeState } from "../../shared/state";
import { latestChecks } from "../db/checks";
import { countOpenIncidents } from "../db/incidents";
import { activeMaintenance } from "../db/maintenance";
import { readMonitorStates } from "../db/monitor-state";
import { readLastCycle } from "../db/system-state";
import { isMonitoringEnabled } from "../monitor/run";
import { environmentOf } from "../environment";
import { DRILL_ID } from "../../shared/drill";
import { liveTopology } from "../drill";
import { schedulerStatus } from "./scheduler";
import { effectiveRuntimeState } from "./views";

export const summaryApi = new Hono<{ Bindings: Env }>();

summaryApi.get("/", async (c) => {
  const { topology, drill } = await liveTopology(c.env.DB, c.env.DASHBOARD_ORIGIN);
  const [states, lastCycle, openIncidents, maintenance] = await Promise.all([
    readMonitorStates(c.env.DB),
    readLastCycle(c.env.DB),
    countOpenIncidents(c.env.DB, DRILL_ID, drill.active ? drill.startedAt : null),
    activeMaintenance(c.env.DB, new Date().toISOString()),
  ]);

  const enabled = topology.monitors.filter((monitor) => monitor.enabled);
  const byState = Object.fromEntries(RUNTIME_STATES.map((state) => [state, 0])) as Record<
    RuntimeState,
    number
  >;
  // Monitors stored as in maintenance whose window has ended read by their latest check. That's
  // rare (only until the next cycle, or on a Preview), so their checks are read only then.
  const ended = enabled
    .filter(
      (monitor) =>
        states.get(monitor.id)?.runtimeState === "maintenance" && !maintenance.has(monitor.id),
    )
    .map((monitor) => monitor.id);
  const latest = await latestChecks(c.env.DB, ended);
  for (const monitor of enabled) {
    byState[
      effectiveRuntimeState(
        states.get(monitor.id),
        maintenance.get(monitor.id) ?? null,
        latest.get(monitor.id)?.outcome,
      )
    ]++;
  }

  const monitoring = isMonitoringEnabled(c.env);
  return c.json<SummaryResponse>({
    environment: environmentOf(c.env, c.req.url),
    displayName: c.env.DISPLAY_NAME.trim() === "" ? null : c.env.DISPLAY_NAME.trim(),
    monitoring: monitoring ? "enabled" : "disabled",
    scheduler: schedulerStatus(monitoring, lastCycle, Date.now()),
    lastCycle,
    monitors: { total: topology.monitors.length, enabled: enabled.length, byState },
    openIncidents,
    drill: {
      active: drill.active,
      failing: drill.failing,
      startedAt: drill.active ? drill.startedAt : null,
      openIncidentId: drill.active ? (states.get(DRILL_ID)?.openIncidentId ?? null) : null,
    },
  });
});
