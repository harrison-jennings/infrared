import { ABSOLUTE_MAX_ENABLED_MONITORS } from "../shared/budget";
import { DRILL_ID, drillMonitor, withDrill } from "../shared/drill";
import type { CompiledTopology, Monitor } from "../shared/topology";
import { readMonitorStates } from "./db/monitor-state";
import { type DrillState, readDrill, recordDrill } from "./db/system-state";
import { topology } from "./topology";

/**
 * The topology as it stands right now: the compiled one, plus the failure drill's project and
 * monitor while a drill runs. Everything users see and everything the cycle checks follows this, so
 * a drill exercises the whole product and leaves no trace in it afterwards.
 */
export async function liveTopology(
  db: D1Database,
  origin: string,
): Promise<{ topology: CompiledTopology; drill: DrillState }> {
  const drill = await readDrill(db);
  return { topology: drill.active ? withDrill(topology, origin) : topology, drill };
}

/** The compiled topology with the drill added regardless, for naming a drill's past incidents. */
export function namingTopology(origin = ""): CompiledTopology {
  return withDrill(topology, origin);
}

/**
 * Whether an incident counts in instance-wide views: always for real monitors, and for the drill
 * only while the drill it belongs to is running.
 */
export function countsIncident(
  incident: { monitorId: string; openedAt: string },
  drill: DrillState,
): boolean {
  if (incident.monitorId !== DRILL_ID) return true;
  return drill.active && drill.startedAt !== null && incident.openedAt >= drill.startedAt;
}

/** A drill adds one monitor to the cycle, so it needs room under the absolute monitor limit. */
export function drillAvailable(): boolean {
  return (
    topology.monitors.filter((monitor) => monitor.enabled).length < ABSOLUTE_MAX_ENABLED_MONITORS
  );
}

/** The drill's monitor, if a drill is running, to check alongside the topology's. */
export async function drillMonitorToCheck(db: D1Database, origin: string): Promise<Monitor | null> {
  const drill = await readDrill(db);
  return drill.active ? drillMonitor(origin) : null;
}

/**
 * Ends the running drill once its target passes again and its incident has recovered (or never
 * opened). Runs after each cycle.
 */
export async function finishDrillIfDone(db: D1Database, now: number): Promise<boolean> {
  const drill = await readDrill(db);
  if (!drill.active || drill.failing) return false;
  const state = (await readMonitorStates(db)).get(DRILL_ID);
  if (state?.openIncidentId != null) return false;
  await recordDrill(
    db,
    {
      active: false,
      failing: false,
      startedAt: drill.startedAt,
      finishedAt: new Date(now).toISOString(),
    },
    new Date(now).toISOString(),
  ).run();
  console.log(JSON.stringify({ event: "drill_finished" }));
  return true;
}
