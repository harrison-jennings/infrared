import { describe, expect, it } from "vitest";
import type { StatsBucket } from "../../shared/api";
import { formatUptime, joinSlices, sliceLength, sliceWhen } from "./format.ts";

function slice(index: number, failures = 0): StatsBucket {
  return {
    start: `2026-11-23T${String(index).padStart(2, "0")}:00Z`,
    minutes: 15,
    checks: 15,
    failures,
    medianMs: 120,
    p95Ms: 300,
    lastFailure: failures > 0 ? { reason: "timeout", statusCode: null } : null,
    downMinutes: failures > 0 ? 4 : 0,
    maintenanceMinutes: 0,
  };
}

describe("joinSlices", () => {
  it("leaves a strip alone when it already fits", () => {
    const buckets = [slice(0), slice(1)];
    expect(joinSlices(buckets, 48)).toEqual(buckets);
  });

  it("joins neighbours in pairs, keeping the newest slice whole, and adds up checks and failures", () => {
    const joined = joinSlices([slice(0), slice(1, 2), slice(2), slice(3, 1), slice(4)], 3);
    expect(
      joined.map((bucket) => [bucket.start, bucket.minutes, bucket.checks, bucket.failures]),
    ).toEqual([
      ["2026-11-23T00:00Z", 15, 15, 0],
      ["2026-11-23T01:00Z", 30, 30, 2],
      ["2026-11-23T03:00Z", 30, 30, 1],
    ]);
    expect(joined[1]).toMatchObject({ medianMs: null, lastFailure: { reason: "timeout" } });
  });

  it("turns a day of 96 slices into 48 of half an hour", () => {
    const day = Array.from({ length: 96 }, (_, index) => slice(index));
    const joined = joinSlices(day, 48);
    expect(joined).toHaveLength(48);
    expect(sliceLength(joined[0]?.minutes ?? 0)).toBe("30 minutes");
  });

  it("joins in fours or more when pairs aren't enough, so lengths stay round", () => {
    const day = Array.from({ length: 96 }, (_, index) => slice(index));
    expect(joinSlices(day, 30).map((bucket) => bucket.minutes)).toEqual(Array(24).fill(60));
  });
});

describe("sliceLength", () => {
  it("says minutes under an hour and hours on the hour, long or short", () => {
    expect(sliceLength(1)).toBe("1 minute");
    expect(sliceLength(60)).toBe("1 hour");
    expect(sliceLength(240)).toBe("4 hours");
    expect(sliceLength(90)).toBe("90 minutes");
    expect(sliceLength(30, true)).toBe("30 min");
    expect(sliceLength(240, true)).toBe("4 h");
    expect(sliceLength(2880)).toBe("2 days");
    expect(sliceLength(5760, true)).toBe("4 d");
  });
});

describe("formatUptime", () => {
  it("never shows 100% unless nothing was missed", () => {
    expect(formatUptime(1)).toBe("100%");
    expect(formatUptime(0.99996)).toBe("99.99%");
    expect(formatUptime(0.98765)).toBe("98.76%");
    expect(formatUptime(null)).toBe("—");
  });
});

describe("sliceWhen", () => {
  it("names whole days by their date, and a run of days by its span", () => {
    const day = { ...slice(0), start: "2026-10-08T00:00Z", minutes: 1440 };
    expect(sliceWhen(day)).not.toMatch(/\d:\d\d/);
    expect(sliceWhen({ ...day, minutes: 5760 })).toMatch(/ – .* · 4 days$/);
    expect(sliceWhen({ ...day, minutes: 15 })).toMatch(/ · 15 min · /);
  });
});
