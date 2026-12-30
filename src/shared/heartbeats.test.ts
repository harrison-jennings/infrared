import { describe, expect, it } from "vitest";
import {
  durationMinutes,
  type HeartbeatSchedule,
  missedRuns,
  type NewestRun,
  nextDueAfter,
  onTime,
  runIdOf,
  slotFor,
} from "./heartbeats";

const at = (text: string) => Date.parse(text);

const nightly: HeartbeatSchedule = {
  cron: "17 3 * * *",
  timezone: null,
  everyMinutes: null,
  graceMinutes: 15,
};
const sixHourly: HeartbeatSchedule = {
  cron: null,
  timezone: null,
  everyMinutes: 360,
  graceMinutes: 15,
};

function newest(dueRunId: string, state: NewestRun["state"], endedAt: string | null = null) {
  return { dueRunId, state, endedAt };
}

describe("durations and run IDs", () => {
  it("reads minutes, hours and days", () => {
    expect(durationMinutes("15m")).toBe(15);
    expect(durationMinutes("6h")).toBe(360);
    expect(durationMinutes("7d")).toBe(10_080);
  });

  it("writes an instant's minute as a run ID", () => {
    expect(runIdOf(at("2026-12-06T03:17:42.500Z"))).toBe("2026-12-06T03:17Z");
  });
});

describe("slotFor", () => {
  it("puts a cron's report in the run due most recently, a minute early included", () => {
    expect(slotFor(nightly, null, at("2026-12-06T03:17:05Z"))).toBe("2026-12-06T03:17Z");
    expect(slotFor(nightly, null, at("2026-12-06T03:16:30Z"))).toBe("2026-12-06T03:17Z");
    expect(slotFor(nightly, null, at("2026-12-06T09:00:00Z"))).toBe("2026-12-06T03:17Z");
    expect(slotFor(nightly, null, at("2026-12-06T03:10:00Z"))).toBe("2026-12-05T03:17Z");
  });

  it("starts an every heartbeat from its first report, then a period after its last pass", () => {
    expect(slotFor(sixHourly, null, at("2026-12-06T00:04:00Z"))).toBe("2026-12-06T00:04Z");
    const passed = newest("2026-12-06T00:00Z", "passed", "2026-12-06T00:02:30.000Z");
    // Early: the next run, due 06:02.
    expect(slotFor(sixHourly, passed, at("2026-12-06T05:50:00Z"))).toBe("2026-12-06T06:02Z");
    // After two periods of silence: the newest due time.
    expect(slotFor(sixHourly, passed, at("2026-12-06T13:00:00Z"))).toBe("2026-12-06T12:02Z");
    // After a missed run, due times keep their spacing.
    const missed = newest("2026-12-06T06:02Z", "missed");
    expect(slotFor(sixHourly, missed, at("2026-12-06T12:05:00Z"))).toBe("2026-12-06T12:02Z");
  });
});

describe("onTime", () => {
  it("is on time up to and including the grace", () => {
    expect(onTime(nightly, "2026-12-06T03:17Z", at("2026-12-06T03:32:00Z"))).toBe(true);
    expect(onTime(nightly, "2026-12-06T03:17Z", at("2026-12-06T03:32:01Z"))).toBe(false);
  });
});

describe("missedRuns", () => {
  it("judges nothing before a heartbeat's first report", () => {
    expect(missedRuns(nightly, null, at("2026-12-09T00:00:00Z"))).toEqual({
      overdue: null,
      missed: [],
    });
  });

  it("marks a run missed once its grace has passed", () => {
    const yesterday = newest("2026-12-05T03:17Z", "passed", "2026-12-05T03:17:02.000Z");
    expect(missedRuns(nightly, yesterday, at("2026-12-06T03:31:00Z")).missed).toEqual([]);
    expect(missedRuns(nightly, yesterday, at("2026-12-06T03:32:00Z")).missed).toEqual([
      "2026-12-06T03:17Z",
    ]);
  });

  it("marks a run still going past its grace overdue", () => {
    const running = newest("2026-12-06T03:17Z", "running");
    expect(missedRuns(nightly, running, at("2026-12-06T03:31:00Z")).overdue).toBeNull();
    expect(missedRuns(nightly, running, at("2026-12-06T03:32:00Z")).overdue).toBe(
      "2026-12-06T03:17Z",
    );
  });

  it("catches up on due times missed while infrared was down, newest first, at most ten", () => {
    const old = newest("2026-12-01T03:17Z", "passed", "2026-12-01T03:17:02.000Z");
    expect(missedRuns(nightly, old, at("2026-12-04T04:00:00Z")).missed).toEqual([
      "2026-12-04T03:17Z",
      "2026-12-03T03:17Z",
      "2026-12-02T03:17Z",
    ]);
    const fiveMinutely = { ...nightly, cron: "*/5 * * * *", graceMinutes: 2 };
    const hourAgo = newest("2026-12-06T02:00Z", "passed", "2026-12-06T02:00:05.000Z");
    expect(missedRuns(fiveMinutely, hourAgo, at("2026-12-06T03:00:00Z")).missed).toHaveLength(10);
  });

  it("follows an every heartbeat's last pass", () => {
    const passed = newest("2026-12-06T00:00Z", "passed", "2026-12-06T00:02:30.000Z");
    expect(missedRuns(sixHourly, passed, at("2026-12-06T06:16:00Z")).missed).toEqual([]);
    expect(missedRuns(sixHourly, passed, at("2026-12-06T06:17:00Z")).missed).toEqual([
      "2026-12-06T06:02Z",
    ]);
  });
});

describe("nextDueAfter", () => {
  it("gives a cron's next due time, or an every heartbeat's next period after its last pass", () => {
    expect(nextDueAfter(nightly, null, at("2026-12-06T03:17:00Z"))).toBe(
      at("2026-12-07T03:17:00Z"),
    );
    expect(nextDueAfter(nightly, null, at("2026-12-06T03:16:00Z"))).toBe(
      at("2026-12-06T03:17:00Z"),
    );
    expect(nextDueAfter(sixHourly, null, at("2026-12-06T03:00:00Z"))).toBeNull();
    const passed = newest("2026-12-06T00:00Z", "passed", "2026-12-06T00:02:30.000Z");
    expect(nextDueAfter(sixHourly, passed, at("2026-12-06T03:00:00Z"))).toBe(
      at("2026-12-06T06:02:00Z"),
    );
    expect(nextDueAfter(sixHourly, passed, at("2026-12-06T13:00:00Z"))).toBe(
      at("2026-12-06T18:02:00Z"),
    );
  });
});
