import type { FailureReason } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type { IncidentPolicy } from "../../shared/topology";

/** A monitor's stored runtime state. */
export interface MonitorState {
  runtimeState: RuntimeState;
  /** Capped at the policy's failuresToOpen. */
  consecutiveFailures: number;
  /** Capped at the policy's successesToRecover. */
  consecutiveSuccesses: number;
  /** When runtimeState last changed. */
  stateChangedAt: string;
  /** Run ID of the first failure in the current failing streak. */
  failingSinceRunId: string | null;
  lastFailureReason: FailureReason | null;
  openIncidentId: string | null;
}

export interface Observation {
  runId: string;
  checkedAt: string;
  outcome: "success" | "failure";
  failureReason: FailureReason | null;
}

export type IncidentChange =
  | {
      type: "opened";
      incidentId: string;
      firstFailureRunId: string;
      reason: FailureReason;
      consecutiveFailures: number;
    }
  | { type: "recovered"; incidentId: string; consecutiveSuccesses: number };

export interface Transition {
  state: MonitorState;
  /** Whether the stored state must be written. False in steady operation. */
  changed: boolean;
  incident: IncidentChange | null;
}

/** Deterministic incident ID from the monitor and the run that opened it. */
export function incidentIdFor(monitorId: string, runId: string): string {
  return `${monitorId}-${runId.replace(/[-:]/g, "")}`;
}

const NEVER_CHECKED: MonitorState = {
  runtimeState: "unknown",
  consecutiveFailures: 0,
  consecutiveSuccesses: 0,
  stateChangedAt: "",
  failingSinceRunId: null,
  lastFailureReason: null,
  openIncidentId: null,
};

/**
 * Applies one check result to a monitor's state.
 *
 * - A failure outside an outage makes the monitor suspect; `failuresToOpen` consecutive failures
 *   open an incident and move it to outage.
 * - While in outage, failures keep it there and reset any recovery progress.
 * - `successesToRecover` consecutive successes recover the incident and make it operational.
 * - A success outside an outage makes it operational.
 * - In a maintenance window, a monitor that isn't in an incident is in maintenance: its result is
 *   noted, but it builds no failing streak and opens no incident, so it starts afresh when the
 *   window ends. An incident already open carries on as usual and can still recover.
 */
export function applyObservation(
  monitorId: string,
  previous: MonitorState | null,
  observation: Observation,
  policy: IncidentPolicy,
  inMaintenance = false,
): Transition {
  const prior = previous ?? NEVER_CHECKED;
  let next: MonitorState;
  let incident: IncidentChange | null = null;

  if (inMaintenance && prior.runtimeState !== "outage") {
    next = {
      ...prior,
      runtimeState: "maintenance",
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      failingSinceRunId: null,
      lastFailureReason:
        observation.outcome === "failure"
          ? (observation.failureReason ?? "internal_error")
          : prior.lastFailureReason,
    };
  } else if (observation.outcome === "failure") {
    const reason = observation.failureReason ?? "internal_error";
    const consecutiveFailures = Math.min(prior.consecutiveFailures + 1, policy.failuresToOpen);
    const failingSinceRunId =
      prior.consecutiveFailures === 0 || prior.failingSinceRunId === null
        ? observation.runId
        : prior.failingSinceRunId;
    const base = {
      ...prior,
      consecutiveFailures,
      consecutiveSuccesses: 0,
      failingSinceRunId,
      lastFailureReason: reason,
    };

    if (prior.runtimeState === "outage") {
      next = { ...base, runtimeState: "outage" };
    } else if (consecutiveFailures >= policy.failuresToOpen) {
      const incidentId = incidentIdFor(monitorId, observation.runId);
      next = { ...base, runtimeState: "outage", openIncidentId: incidentId };
      incident = {
        type: "opened",
        incidentId,
        firstFailureRunId: failingSinceRunId,
        reason,
        consecutiveFailures,
      };
    } else {
      next = { ...base, runtimeState: "suspect" };
    }
  } else {
    const consecutiveSuccesses = Math.min(
      prior.consecutiveSuccesses + 1,
      policy.successesToRecover,
    );
    const base = { ...prior, consecutiveFailures: 0, consecutiveSuccesses };

    if (prior.runtimeState !== "outage") {
      next = { ...base, runtimeState: "operational", failingSinceRunId: null };
    } else if (consecutiveSuccesses >= policy.successesToRecover) {
      next = {
        ...base,
        // Recovering inside a window leaves the monitor in maintenance until the window ends.
        runtimeState: inMaintenance ? "maintenance" : "operational",
        failingSinceRunId: null,
        openIncidentId: null,
      };
      if (prior.openIncidentId !== null) {
        incident = {
          type: "recovered",
          incidentId: prior.openIncidentId,
          consecutiveSuccesses,
        };
      }
    } else {
      next = { ...base, runtimeState: "outage" };
    }
  }

  if (next.runtimeState !== prior.runtimeState) {
    next = { ...next, stateChangedAt: observation.checkedAt };
  }

  return { state: next, changed: previous === null || !sameState(prior, next), incident };
}

function sameState(a: MonitorState, b: MonitorState): boolean {
  return (
    a.runtimeState === b.runtimeState &&
    a.consecutiveFailures === b.consecutiveFailures &&
    a.consecutiveSuccesses === b.consecutiveSuccesses &&
    a.stateChangedAt === b.stateChangedAt &&
    a.failingSinceRunId === b.failingSinceRunId &&
    a.lastFailureReason === b.lastFailureReason &&
    a.openIncidentId === b.openIncidentId
  );
}
