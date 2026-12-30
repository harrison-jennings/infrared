import { describe, expect, it } from "vitest";
import { projectDailyUsage } from "../../shared/budget";
import type { UsageDay } from "../db/usage";
import { summariseUsage } from "./usage";

const projection = projectDailyUsage(6);
const at = (time: string) => Date.parse(`2026-11-22T${time}:00Z`);

function day(overrides: Partial<UsageDay> = {}): UsageDay {
  return {
    day: "2026-11-22",
    firstRunId: "2026-11-22T00:00Z",
    cycles: 0,
    stepAttempts: 0,
    checks: 0,
    rowsRead: 0,
    rowsWritten: 0,
    apiRequests: 0,
    providerReads: 0,
    connectorReads: 0,
    reports: 0,
    peakSubrequests: 0,
    firstDay: false,
    ...overrides,
  };
}

describe("summariseUsage", () => {
  it("starts the day empty, projecting the whole day ahead", () => {
    const usage = summariseUsage(null, projection, 0, at("00:00"));
    expect(usage).toMatchObject({
      day: "2026-11-22",
      since: "2026-11-22T00:00:00.000Z",
      cycles: 0,
      expectedCycles: 0,
      // 1,440 monitoring cycles and 288 provider reads a day.
      workflowSteps: { used: 0, projected: 1_728, limit: 16_667, status: "on_track" },
      // The same, plus 96 GitHub reconciles and 96 Cloudflare reads: Workflow instances, set up or not.
      requests: { used: 0, projected: 1_920, limit: 333_333, basis: "pace", status: "on_track" },
      d1RowsWritten: { used: 0, projected: projection.d1RowsWrittenPerDay.projected },
      alertEmails: { used: 0, projected: 100, limit: 100, basis: "cap", status: "on_track" },
    });
  });

  it("is on track at the projected pace, and flags a pace 15% above it", () => {
    const onPace = summariseUsage(
      day({ cycles: 720, providerReads: 144, stepAttempts: 864 }),
      projection,
      0,
      at("12:00"),
    );
    expect(onPace.expectedCycles).toBe(720);
    expect(onPace.workflowSteps).toMatchObject({ projected: 1_728, status: "on_track" });

    const retrying = summariseUsage(
      day({ cycles: 720, providerReads: 144, stepAttempts: 1_080 }),
      projection,
      0,
      at("12:00"),
    );
    expect(retrying.workflowSteps).toMatchObject({ projected: 1_944, status: "above_pace" });
  });

  it("expects the cycle at midnight, and each minute's once it has had 10 seconds to finish", () => {
    const expected = (time: string) =>
      summariseUsage(null, projection, 0, Date.parse(`2026-11-22T${time}Z`)).expectedCycles;
    expect(expected("00:00:05")).toBe(0);
    expect(expected("00:00:20")).toBe(1);
    expect(expected("12:00:05")).toBe(720);
    expect(expected("12:00:20")).toBe(721);
  });

  it("counts from the first cycle on the first day infrared counted", () => {
    const usage = summariseUsage(
      day({ firstRunId: "2026-11-22T10:00Z", firstDay: true, cycles: 120, stepAttempts: 120 }),
      projection,
      0,
      at("12:00"),
    );
    expect(usage).toMatchObject({ since: "2026-11-22T10:00:00.000Z", expectedCycles: 120 });
    expect(usage.workflowSteps.status).toBe("on_track");
  });

  it("expects the daily cleanup's deletes up front, and leaves the dashboard's writes out of the pace", () => {
    const { retentionDeletes, projected } = projection.d1RowsWrittenPerDay;
    const perMinute = (projected - retentionDeletes) / 1_440;
    const cycleWrites = Math.round(retentionDeletes + 60 * perMinute);
    const dashboard = 240;
    const usage = summariseUsage(
      day({ rowsWritten: cycleWrites + dashboard, apiRequests: dashboard }),
      projection,
      0,
      at("01:00"),
    );
    expect(usage.d1RowsWritten).toMatchObject({
      used: cycleWrites + dashboard,
      projected: Math.round(cycleWrites + dashboard + 1_380 * perMinute),
      status: "on_track",
    });
  });

  it("projects reads from today's pace", () => {
    const usage = summariseUsage(day({ rowsRead: 6_000 }), projection, 0, at("01:00"));
    expect(usage.d1RowsRead).toEqual({
      used: 6_000,
      projected: 6_000 * 24,
      limit: 833_333_333,
      basis: "pace",
      status: "on_track",
    });
  });

  it("counts requests as the cycles, provider reads, connector runs, dashboard requests and reports, projected at today's pace", () => {
    const usage = summariseUsage(
      // An hour of runs: 4 GitHub reconciles and 4 Cloudflare reads.
      day({ cycles: 60, providerReads: 12, connectorReads: 8, apiRequests: 240, reports: 10 }),
      projection,
      0,
      at("01:00"),
    );
    expect(usage.requests).toMatchObject({ used: 330, projected: 1_920 + 250 * 24 });
  });

  it("keeps requests on track on a day like production's, with every connector set up", () => {
    // By noon: 720 cycles, 144 provider reads (each with its listings and domains steps, which
    // aren't Workflow instances of their own), 48 GitHub reconciles and 48 Cloudflare reads.
    const usage = summariseUsage(
      day({ cycles: 720, providerReads: 144, connectorReads: 96, stepAttempts: 1_248 }),
      projectDailyUsage(6, 100, true, true, true, true),
      0,
      at("12:00"),
    );
    expect(usage.requests.status).toBe("on_track");
    expect(usage.workflowSteps.status).toBe("on_track");
  });

  it("flags a measure heading past infrared's 30% of a day's included share", () => {
    // 11 million rows by 01:00 heads for 264 million by midnight: 32% of a day's 833 million.
    const busy = summariseUsage(day({ rowsRead: 11_000_000 }), projection, 0, at("01:00"));
    expect(busy.d1RowsRead.status).toBe("high");
  });

  it("flags the email cap once reached, using the topology's cap", () => {
    const capped = summariseUsage(null, projectDailyUsage(6, 40), 40, at("09:00"));
    expect(capped.alertEmails).toMatchObject({ projected: 40, limit: 100, status: "capped" });
  });
});
