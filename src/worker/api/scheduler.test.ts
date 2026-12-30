import { describe, expect, it } from "vitest";
import type { LastCycle } from "../db/system-state";
import { schedulerStatus } from "./scheduler";

const completedAt = "2026-11-21T08:15:10.000Z";
const cycle: LastCycle = {
  runId: "2026-11-21T08:15Z",
  completedAt,
  checked: 6,
  failed: 0,
  observerSuspect: false,
};
const at = (seconds: number) => Date.parse(completedAt) + seconds * 1000;

describe("schedulerStatus", () => {
  it.each<[boolean, LastCycle | null, number, string]>([
    [false, cycle, at(10), "disabled"],
    [false, null, at(10), "disabled"],
    [true, null, at(10), "never_run"],
    [true, cycle, at(60), "healthy"],
    [true, cycle, at(150), "healthy"],
    [true, cycle, at(151), "stale"],
    [true, cycle, at(3_600), "stale"],
  ])("enabled=%s, cycle=%j, now=%i is %s", (enabled, last, now, expected) => {
    expect(schedulerStatus(enabled, last, now)).toBe(expected);
  });
});
