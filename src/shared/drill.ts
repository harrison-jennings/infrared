import type { CompiledTopology, Monitor, Project } from "./topology";

/**
 * infrared's built-in failure drill. Its monitor and project are defined here, not in anyone's
 * topology (the compiler reserves the ID), and appear only while a drill runs.
 */
export const DRILL_ID = "failure-drill";

/** The drill's target, served by infrared itself while a drill runs. */
export const DRILL_PATH = "/hooks/drill";

export function drillMonitor(origin: string): Monitor {
  return {
    id: DRILL_ID,
    label: "Failure drill",
    project: DRILL_ID,
    url: `${origin}${DRILL_PATH}`,
    // A drill never appears on the public status page.
    public: null,
    enabled: true,
    method: "GET",
    intervalSeconds: 60,
    timeoutMs: 10_000,
    assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
    incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
  };
}

/** The drill's icon, the product's own mark, served with the web app from /icons/. */
export const DRILL_ICON_FILE = "infrared.svg";

export function drillProject(): Project {
  return {
    id: DRILL_ID,
    label: "Failure drill",
    // No repository: there's no code to look at for a drill.
    repository: "",
    icon: `/icons/${DRILL_ICON_FILE}`,
    nodes: [
      {
        id: `${DRILL_ID}-worker`,
        kind: "runtime",
        reportedBy: null,
        tool: null,
        label: "infrared",
        platform: "cloudflare-workers",
        source: null,
        // The drill's Worker is infrared itself, whose providers the System page shows.
        providers: [],
      },
      { id: `${DRILL_ID}-endpoint`, kind: "endpoint", label: "Failure drill", monitor: DRILL_ID },
    ],
    edges: [{ from: `${DRILL_ID}-worker`, to: `${DRILL_ID}-endpoint`, relationship: "serves" }],
  };
}

/** The topology with the drill's project and monitor added. */
export function withDrill(topology: CompiledTopology, origin: string): CompiledTopology {
  return {
    ...topology,
    projects: [...topology.projects, drillProject()],
    monitors: [...topology.monitors, drillMonitor(origin)],
  };
}
