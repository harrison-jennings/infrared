import { describe, expect, it } from "vitest";
import { type RuntimeState, worstRuntimeState } from "./state.ts";

describe("worstRuntimeState", () => {
  it.each<[RuntimeState[], RuntimeState]>([
    [[], "unknown"],
    [["operational"], "operational"],
    [["operational", "operational"], "operational"],
    [["operational", "suspect"], "suspect"],
    [["suspect", "outage", "operational"], "outage"],
    [["operational", "unknown"], "unknown"],
    [["unknown", "suspect"], "suspect"],
    [["maintenance", "operational"], "maintenance"],
  ])("%j → %s", (states, expected) => {
    expect(worstRuntimeState(states)).toBe(expected);
  });
});
