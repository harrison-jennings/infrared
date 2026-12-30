import type { MaintenanceRef, MonitorStateView } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type { MonitorState } from "../monitor/state-machine";
import { namingTopology } from "../drill";

/**
 * A monitor's runtime state as shown now, without waiting for the next cycle (which on a Preview
 * never comes):
 *
 * - in a window, a monitor that isn't in an incident is in maintenance from the moment it starts;
 *   an incident already open keeps its outage;
 * - once a window has ended, a monitor still stored as in maintenance reads as the next cycle will
 *   make it: operational if its latest check passed, suspect if it failed.
 */
export function effectiveRuntimeState(
  state: MonitorState | undefined,
  maintenance: MaintenanceRef | null,
  latestOutcome?: "success" | "failure",
): RuntimeState {
  const stored = state?.runtimeState ?? "unknown";
  if (maintenance !== null) return stored === "outage" ? "outage" : "maintenance";
  if (stored !== "maintenance") return stored;
  if (latestOutcome === "failure") return "suspect";
  return latestOutcome === "success" ? "operational" : "unknown";
}

export function toStateView(
  state: MonitorState | undefined,
  maintenance: MaintenanceRef | null = null,
  latestOutcome?: "success" | "failure",
): MonitorStateView {
  if (state === undefined) {
    return {
      runtimeState: effectiveRuntimeState(state, maintenance),
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      since: maintenance?.startsAt ?? null,
      recovering: false,
      lastFailureReason: null,
      openIncidentId: null,
      maintenance,
    };
  }
  const runtimeState = effectiveRuntimeState(state, maintenance, latestOutcome);
  // A window that ended since the last cycle: the state is known, but not yet when it began.
  const afterWindow = state.runtimeState === "maintenance" && runtimeState !== "maintenance";
  return {
    runtimeState,
    consecutiveFailures:
      runtimeState === "maintenance"
        ? 0
        : afterWindow
          ? Number(runtimeState === "suspect")
          : state.consecutiveFailures,
    consecutiveSuccesses: state.consecutiveSuccesses,
    // Until a cycle records it, the window's start is when maintenance began.
    since:
      runtimeState === "maintenance" && state.runtimeState !== "maintenance" && maintenance !== null
        ? maintenance.startsAt
        : afterWindow
          ? null
          : state.stateChangedAt,
    recovering: state.runtimeState === "outage" && state.consecutiveSuccesses > 0,
    lastFailureReason: state.lastFailureReason,
    openIncidentId: state.openIncidentId,
    maintenance,
  };
}

/**
 * The monitor's or heartbeat's label (the drill's included), or its ID if it is no longer in the
 * topology.
 */
export function monitorLabel(monitorId: string): string {
  const names = namingTopology();
  return (
    names.monitors.find((monitor) => monitor.id === monitorId)?.label ??
    names.heartbeats.find((heartbeat) => heartbeat.id === monitorId)?.label ??
    monitorId
  );
}
