import { describe, expect, it } from "vitest";
import type { RuntimeState } from "../../shared/state";
import type { IncidentPolicy } from "../../shared/topology";
import {
  applyObservation,
  incidentIdFor,
  type MonitorState,
  type Observation,
  type Transition,
} from "./state-machine";

const DEFAULT_POLICY: IncidentPolicy = { failuresToOpen: 2, successesToRecover: 2 };

function observation(step: number, outcome: "S" | "F"): Observation {
  const minute = String(step).padStart(2, "0");
  return {
    runId: `2026-11-21T08:${minute}Z`,
    checkedAt: `2026-11-21T08:${minute}:05.000Z`,
    outcome: outcome === "S" ? "success" : "failure",
    failureReason: outcome === "S" ? null : "unexpected_status",
  };
}

/**
 * Applies a sequence such as "FFSS" from the never-checked state and returns every transition. In
 * `maintenance`, an "M" marks a step inside a maintenance window.
 */
function run(sequence: string, policy = DEFAULT_POLICY, maintenance = ""): Transition[] {
  const transitions: Transition[] = [];
  let state: MonitorState | null = null;
  Array.from(sequence).forEach((outcome, step) => {
    const transition = applyObservation(
      "site",
      state,
      observation(step, outcome as "S" | "F"),
      policy,
      maintenance[step] === "M",
    );
    transitions.push(transition);
    state = transition.state;
  });
  return transitions;
}

const states = (transitions: Transition[]): RuntimeState[] =>
  transitions.map((transition) => transition.state.runtimeState);

const events = (transitions: Transition[]): (string | null)[] =>
  transitions.map((transition) => transition.incident?.type ?? null);

describe("applyObservation with the default policy (2 failures to open, 2 successes to recover)", () => {
  it.each<[string, RuntimeState[], (string | null)[]]>([
    ["S", ["operational"], [null]],
    ["F", ["suspect"], [null]],
    ["SS", ["operational", "operational"], [null, null]],
    ["SF", ["operational", "suspect"], [null, null]],
    ["FS", ["suspect", "operational"], [null, null]],
    ["FF", ["suspect", "outage"], [null, "opened"]],
    ["SFF", ["operational", "suspect", "outage"], [null, null, "opened"]],
    ["SFSF", ["operational", "suspect", "operational", "suspect"], [null, null, null, null]],
    ["FFF", ["suspect", "outage", "outage"], [null, "opened", null]],
    [
      "FFFFF",
      ["suspect", "outage", "outage", "outage", "outage"],
      [null, "opened", null, null, null],
    ],
    ["FFS", ["suspect", "outage", "outage"], [null, "opened", null]],
    ["FFSS", ["suspect", "outage", "outage", "operational"], [null, "opened", null, "recovered"]],
    [
      "FFSFSS",
      ["suspect", "outage", "outage", "outage", "outage", "operational"],
      [null, "opened", null, null, null, "recovered"],
    ],
    [
      "FFSSFF",
      ["suspect", "outage", "outage", "operational", "suspect", "outage"],
      [null, "opened", null, "recovered", null, "opened"],
    ],
    [
      "FFSSS",
      ["suspect", "outage", "outage", "operational", "operational"],
      [null, "opened", null, "recovered", null],
    ],
  ])("%s", (sequence, expectedStates, expectedEvents) => {
    const transitions = run(sequence);
    expect(states(transitions)).toEqual(expectedStates);
    expect(events(transitions)).toEqual(expectedEvents);
  });

  it("one failure produces suspect, not an incident", () => {
    const [transition] = run("F");
    expect(transition?.state.runtimeState).toBe("suspect");
    expect(transition?.incident).toBeNull();
    expect(transition?.state.openIncidentId).toBeNull();
  });

  it("opens an incident with a deterministic ID, the first failure and the reason", () => {
    const transitions = run("SFF");
    expect(transitions[2]?.incident).toEqual({
      type: "opened",
      incidentId: "site-20261121T0802Z",
      firstFailureRunId: "2026-11-21T08:01Z",
      reason: "unexpected_status",
      consecutiveFailures: 2,
    });
    expect(transitions[2]?.state.openIncidentId).toBe("site-20261121T0802Z");
  });

  it("recovers the incident that was opened", () => {
    const transitions = run("FFSS");
    expect(transitions[3]?.incident).toEqual({
      type: "recovered",
      incidentId: "site-20261121T0801Z",
      consecutiveSuccesses: 2,
    });
    expect(transitions[3]?.state.openIncidentId).toBeNull();
  });

  it("keeps the incident open, without a second opening, through repeated failures", () => {
    const transitions = run("FFFFFF");
    expect(transitions.filter((transition) => transition.incident !== null)).toHaveLength(1);
    expect(new Set(transitions.slice(1).map((t) => t.state.openIncidentId))).toEqual(
      new Set(["site-20261121T0801Z"]),
    );
  });

  it("records when the runtime state last changed", () => {
    const transitions = run("SSFF");
    expect(transitions.map((transition) => transition.state.stateChangedAt)).toEqual([
      "2026-11-21T08:00:05.000Z",
      "2026-11-21T08:00:05.000Z",
      "2026-11-21T08:02:05.000Z",
      "2026-11-21T08:03:05.000Z",
    ]);
  });

  it("records the most recent failure reason and keeps it after recovery", () => {
    const transitions = run("FFSS");
    expect(transitions[3]?.state.lastFailureReason).toBe("unexpected_status");
  });
});

describe("state writes", () => {
  it("always writes the first state", () => {
    expect(run("S")[0]?.changed).toBe(true);
  });

  it("writes nothing once a healthy monitor's counters reach their cap", () => {
    expect(run("SSSSS").map((transition) => transition.changed)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("writes nothing while an outage continues with the same failure", () => {
    expect(run("FFFFF").map((transition) => transition.changed)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("writes when the failure reason changes during an outage", () => {
    let state = run("FF").at(-1)?.state ?? null;
    const transition = applyObservation(
      "site",
      state,
      { ...observation(2, "F"), failureReason: "timeout" },
      DEFAULT_POLICY,
    );
    state = transition.state;
    expect(transition.changed).toBe(true);
    expect(state.lastFailureReason).toBe("timeout");
  });

  it("caps consecutive counters at the policy thresholds", () => {
    const healthy = run("SSSSSSSS").at(-1)?.state;
    const failing = run("FFFFFFFF").at(-1)?.state;
    expect(healthy?.consecutiveSuccesses).toBe(2);
    expect(failing?.consecutiveFailures).toBe(2);
  });
});

describe("applyObservation with other policies", () => {
  it.each<[IncidentPolicy, string, RuntimeState[], (string | null)[]]>([
    [
      { failuresToOpen: 1, successesToRecover: 1 },
      "FSF",
      ["outage", "operational", "outage"],
      ["opened", "recovered", "opened"],
    ],
    [
      { failuresToOpen: 3, successesToRecover: 1 },
      "FFFS",
      ["suspect", "suspect", "outage", "operational"],
      [null, null, "opened", "recovered"],
    ],
    [
      { failuresToOpen: 3, successesToRecover: 3 },
      "FFSFFFSSFSSS",
      [
        "suspect",
        "suspect",
        "operational",
        "suspect",
        "suspect",
        "outage",
        "outage",
        "outage",
        "outage",
        "outage",
        "outage",
        "operational",
      ],
      [null, null, null, null, null, "opened", null, null, null, null, null, "recovered"],
    ],
  ])("%j: %s", (policy, sequence, expectedStates, expectedEvents) => {
    const transitions = run(sequence, policy);
    expect(states(transitions)).toEqual(expectedStates);
    expect(events(transitions)).toEqual(expectedEvents);
  });

  it("tracks the first failure of the streak that opened the incident", () => {
    const transitions = run("SFSFFF", { failuresToOpen: 3, successesToRecover: 2 });
    expect(transitions[5]?.incident).toMatchObject({
      type: "opened",
      firstFailureRunId: "2026-11-21T08:03Z",
    });
  });
});

describe("applyObservation in a maintenance window", () => {
  it("opens no incident however many checks fail, and starts afresh when the window ends", () => {
    const transitions = run("FFFFFF", DEFAULT_POLICY, "MMMM");
    expect(states(transitions)).toEqual([
      "maintenance",
      "maintenance",
      "maintenance",
      "maintenance",
      "suspect",
      "outage",
    ]);
    expect(events(transitions)).toEqual([null, null, null, null, null, "opened"]);
    // The streak that opens the incident after the window starts with its first failure after it.
    expect(transitions[5]?.state.failingSinceRunId).toBe("2026-11-21T08:04Z");
  });

  it("notes the last failure reason for display, without counting it", () => {
    const [transition] = run("F", DEFAULT_POLICY, "M");
    expect(transition?.state).toMatchObject({
      runtimeState: "maintenance",
      consecutiveFailures: 0,
      lastFailureReason: "unexpected_status",
    });
  });

  it("keeps an incident already open, and lets it recover into maintenance", () => {
    const transitions = run("FFFSS", DEFAULT_POLICY, "  MMM");
    expect(states(transitions)).toEqual(["suspect", "outage", "outage", "outage", "maintenance"]);
    expect(events(transitions)).toEqual([null, "opened", null, null, "recovered"]);
  });

  it("returns to operational with the first passing check after the window", () => {
    expect(states(run("SSS", DEFAULT_POLICY, "MM"))).toEqual([
      "maintenance",
      "maintenance",
      "operational",
    ]);
  });
});

describe("incidentIdFor", () => {
  it("combines the monitor ID with the run ID without separators", () => {
    expect(incidentIdFor("atlas-site", "2026-11-21T08:15Z")).toBe("atlas-site-20261121T0815Z");
  });
});
