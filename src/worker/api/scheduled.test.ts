import { describe, expect, it } from "vitest";
import { cadenceOf, missedDue } from "./scheduled";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-29T12:00:00Z");
/** Weekly starts, the newest `newestDaysAgo` days before NOW. */
const weekly = (count: number, newestDaysAgo: number) =>
  Array.from({ length: count }, (_, index) =>
    new Date(NOW - (newestDaysAgo + 7 * index) * DAY).toISOString(),
  );

describe("cadenceOf", () => {
  it("takes the median gap between runs, so one late start doesn't move it", () => {
    expect(cadenceOf(weekly(8, 1))).toBe(7 * DAY);
    const late = weekly(8, 1);
    late[3] = new Date(Date.parse(late[3] ?? "") + 9 * 3_600_000).toISOString();
    expect(cadenceOf(late)).toBe(7 * DAY);
  });

  it("says nothing with fewer than three runs", () => {
    expect(cadenceOf(weekly(2, 1))).toBeNull();
    expect(cadenceOf([])).toBeNull();
  });
});

describe("missedDue", () => {
  it("waits one and a half gaps after the newest run before calling the next one missed", () => {
    // Ten days after a weekly run: overdue by three days, but within one and a half weeks.
    expect(missedDue(weekly(8, 10), NOW)).toBeNull();
    // Thirteen days after: missed, and the run was due six days ago.
    expect(missedDue(weekly(8, 13), NOW)).toBe(new Date(NOW - 6 * DAY).toISOString());
  });

  it("never judges a workflow with too little history", () => {
    expect(missedDue(weekly(2, 60), NOW)).toBeNull();
  });
});
