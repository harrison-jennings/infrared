/**
 * State dimensions. Runtime, delivery and provider state are deliberately separate: a failed
 * deployment, an unreachable site and a degraded upstream provider are different facts, so each is
 * reported on its own and none changes another.
 */

export type RuntimeState =
  "operational" | "suspect" | "degraded" | "outage" | "maintenance" | "unknown";

export type DeliveryState = "idle" | "building" | "deploying" | "succeeded" | "failed" | "unknown";

export type ProviderState = "operational" | "degraded" | "major_outage" | "maintenance" | "unknown";

export const RUNTIME_STATES: readonly RuntimeState[] = [
  "operational",
  "suspect",
  "degraded",
  "outage",
  "maintenance",
  "unknown",
];

/**
 * Runtime states from most to least severe, for rolling several monitors up into one state.
 * `unknown` ranks above `operational` so an unchecked endpoint never makes a project look healthy.
 */
const SEVERITY: readonly RuntimeState[] = [
  "outage",
  "suspect",
  "degraded",
  "unknown",
  "maintenance",
  "operational",
];

/** The most severe of `states`, or `unknown` when there are none. */
export function worstRuntimeState(states: readonly RuntimeState[]): RuntimeState {
  if (states.length === 0) return "unknown";
  return states.reduce((worst, state) =>
    SEVERITY.indexOf(state) < SEVERITY.indexOf(worst) ? state : worst,
  );
}
