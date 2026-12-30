import { describe, expect, it } from "vitest";
import type { IncidentSummary } from "../../shared/api";
import { downtimeByDay, durationParts, durationText, median } from "./format";

function incident(openedAt: string, recoveredAt: string | null): IncidentSummary {
  return {
    id: openedAt,
    monitorId: "site",
    monitorLabel: "Site",
    drill: false,
    kind: "monitor",
    status: recoveredAt === null ? "open" : "recovered",
    openedAt,
    openingRunId: "r",
    firstFailureRunId: "r",
    openingReason: "timeout",
    recoveredAt,
    recoveryRunId: recoveredAt === null ? null : "r",
    host: "site.example.com",
    project: null,
    projectLabel: "Site",
    icon: null,
    emails: { alert: "sent", recovery: recoveredAt === null ? null : "sent" },
    latestUpdate: null,
    updateCount: 0,
  };
}

describe("durations", () => {
  it.each([
    [0.4, "0 min"],
    [14, "14 min"],
    [60, "1h"],
    [98, "1h 38min"],
    [1440 * 2 + 240, "2d 4h"],
  ])("%f minutes reads %s", (minutes, text) => {
    expect(durationText(minutes)).toBe(text);
  });

  it("splits into number and unit for display", () => {
    expect(durationParts(98)).toEqual([
      [1, "h"],
      [38, "min"],
    ]);
  });
});

describe("downtimeByDay", () => {
  it("adds each incident's minutes to the day it opened, with an open one counting to now", () => {
    const now = new Date(2026, 10, 22, 15, 0).getTime();
    const days = downtimeByDay(
      [
        incident(new Date(2026, 10, 22, 14, 0).toISOString(), null),
        incident(
          new Date(2026, 10, 20, 9, 0).toISOString(),
          new Date(2026, 10, 20, 9, 14).toISOString(),
        ),
        incident(new Date(2026, 9, 1).toISOString(), new Date(2026, 9, 1, 0, 5).toISOString()),
      ],
      7,
      now,
    );
    expect(days).toHaveLength(7);
    expect(days.at(-1)?.minutes).toBe(60);
    expect(days.at(-3)?.minutes).toBe(14);
    expect(days.reduce((sum, day) => sum + day.incidents.length, 0)).toBe(2);
  });
});

describe("median", () => {
  it("takes the middle value, or the mean of the middle two", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
