import { describe, expect, it } from "vitest";
import type { MaintenanceWindowView } from "../../shared/api";
import {
  chosenWords,
  fromLocalInputs,
  localInputs,
  maintenanceByDay,
  sortWindows,
  timeZoneLabel,
  windowLength,
  windowOutcome,
} from "./format.ts";

function window(
  id: string,
  status: MaintenanceWindowView["status"],
  startsAt: string,
  endsAt: string,
  monitorIds = ["a"],
): MaintenanceWindowView {
  return {
    id,
    title: id,
    note: null,
    startsAt,
    endsAt,
    plannedEndsAt: endsAt,
    openEnded: false,
    status,
    monitorIds,
  };
}

describe("maintenance formatting", () => {
  it("names the viewer's time zone with its UTC offset", () => {
    expect(timeZoneLabel()).toMatch(/UTC[+−]\d{1,2}(:\d{2})?\)?$/);
  });

  it("says how long a window lasts and how a finished one went", () => {
    const done = window("w", "completed", "2026-11-20T09:00:00Z", "2026-11-20T09:25:00Z");
    expect(windowLength(done)).toBe("25 min");
    expect(windowOutcome({ ...done, plannedEndsAt: "2026-11-20T09:30:00Z" })).toBe(
      "Ended 5 min early",
    );
    expect(windowOutcome(done)).toBe("Ran to time");
  });

  it("round-trips a moment through the date and time inputs on the viewer's clock", () => {
    const iso = "2026-11-28T15:00:00.000Z";
    const { date, time } = localInputs(iso);
    expect(fromLocalInputs(date, time)).toBe(iso);
    expect(fromLocalInputs("", "02:00")).toBeNull();
  });

  it("orders windows: in progress by end, upcoming by start, completed newest first", () => {
    const sorted = sortWindows([
      window("later", "upcoming", "2026-12-02T00:00:00Z", "2026-12-02T01:00:00Z"),
      window("old", "completed", "2026-11-01T00:00:00Z", "2026-11-01T01:00:00Z"),
      window("soon", "upcoming", "2026-11-29T00:00:00Z", "2026-11-29T01:00:00Z"),
      window("recent", "completed", "2026-11-20T00:00:00Z", "2026-11-20T01:00:00Z"),
      window("now", "active", "2026-11-23T00:00:00Z", "2026-11-23T01:00:00Z"),
    ]);
    expect(sorted.active.map((w) => w.id)).toEqual(["now"]);
    expect(sorted.upcoming.map((w) => w.id)).toEqual(["soon", "later"]);
    expect(sorted.completed.map((w) => w.id)).toEqual(["recent", "old"]);
  });

  it("adds up each day's maintenance across the monitors it covers, never past now", () => {
    const day = Date.parse("2026-11-20T00:00:00Z");
    const minutes = maintenanceByDay(
      [
        window("two", "completed", "2026-11-20T10:00:00Z", "2026-11-20T10:30:00Z", ["a", "b"]),
        window("running", "active", "2026-11-21T10:00:00Z", "2026-11-21T12:00:00Z"),
      ],
      [day, day + 86_400_000],
      Date.parse("2026-11-21T11:00:00Z"),
    );
    expect(minutes).toEqual([60, 60]);
  });
});

describe("chosenWords", () => {
  it("counts monitors and heartbeats", () => {
    expect(chosenWords(1, 0)).toBe("1 monitor is");
    expect(chosenWords(2, 0)).toBe("2 monitors are");
    expect(chosenWords(0, 1)).toBe("1 heartbeat is");
    expect(chosenWords(1, 1)).toBe("1 monitor and 1 heartbeat are");
    expect(chosenWords(3, 2)).toBe("3 monitors and 2 heartbeats are");
  });
});
