import { describe, expect, it } from "vitest";
import { cronGaps, dueTimesAfter, dueTimesBefore, latestDue, nextDue, parseCron } from "./cron";

const DAY = 86_400_000;
const iso = (times: number[]) => times.map((time) => new Date(time).toISOString());

function cron(expression: string) {
  const parsed = parseCron(expression);
  if (parsed === null) throw new Error(`invalid: ${expression}`);
  return parsed;
}

describe("parseCron", () => {
  it("reads numbers, ranges, steps, lists and stars", () => {
    const parsed = cron("*/15 1,14 1-7 * 1-5");
    expect(parsed.minutes).toEqual([0, 15, 30, 45]);
    expect(parsed.hours).toEqual([1, 14]);
    expect([...parsed.days]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(parsed.months.size).toBe(12);
    expect([...parsed.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect(parsed.anyDay).toBe(false);
    expect(cron("5/20 * * * *").minutes).toEqual([5, 25, 45]);
    expect([...cron("0 0 * * 7").weekdays]).toEqual([0]);
  });

  it("refuses anything that isn't five valid plain fields", () => {
    for (const bad of [
      "* * * *",
      "60 * * * *",
      "* 24 * * *",
      "* * 0 * *",
      "5-1 * * * *",
      "*/0 * * * *",
      "0 0 * * MON",
      "@daily",
    ]) {
      expect(parseCron(bad)).toBeNull();
    }
  });
});

describe("due times", () => {
  const daily = cron("17 3 * * *");

  it("finds the newest due times before an instant, newest first", () => {
    const now = Date.parse("2026-12-06T03:20:00Z");
    expect(iso(dueTimesBefore(daily, null, now - 3 * DAY, now, 10))).toEqual([
      "2026-12-06T03:17:00.000Z",
      "2026-12-05T03:17:00.000Z",
      "2026-12-04T03:17:00.000Z",
    ]);
    expect(iso(dueTimesBefore(cron("17 1,14 * * *"), null, now - DAY, now, 2))).toEqual([
      "2026-12-06T01:17:00.000Z",
      "2026-12-05T14:17:00.000Z",
    ]);
  });

  it("finds the next due time after an instant, and the latest at or before one", () => {
    const at = Date.parse("2026-12-06T03:17:00Z");
    expect(new Date(nextDue(daily, null, at, 8 * DAY) ?? 0).toISOString()).toBe(
      "2026-12-07T03:17:00.000Z",
    );
    expect(new Date(latestDue(daily, null, at, 8 * DAY) ?? 0).toISOString()).toBe(
      "2026-12-06T03:17:00.000Z",
    );
    expect(iso(dueTimesAfter(cron("0 */6 * * *"), null, at, at + DAY, 3))).toEqual([
      "2026-12-06T06:00:00.000Z",
      "2026-12-06T12:00:00.000Z",
      "2026-12-06T18:00:00.000Z",
    ]);
  });

  it("works in a time zone's wall clock", () => {
    // 03:17 in Melbourne, which is UTC+11 in December.
    const at = Date.parse("2026-12-06T00:00:00Z");
    expect(new Date(nextDue(daily, "Australia/Melbourne", at, 8 * DAY) ?? 0).toISOString()).toBe(
      "2026-12-06T16:17:00.000Z",
    );
  });

  it("puts a time a clock change skips an hour on, and a repeated one at its first occurrence", () => {
    // Melbourne clocks go forward from 02:00 to 03:00 on 4 October 2026, and back from 03:00 to
    // 02:00 on 5 April 2026.
    const skipped = cron("30 2 * * *");
    const forward = Date.parse("2026-10-03T12:00:00Z");
    expect(new Date(nextDue(skipped, "Australia/Melbourne", forward, DAY) ?? 0).toISOString()).toBe(
      "2026-10-03T16:30:00.000Z", // 03:30 AEDT
    );
    const back = Date.parse("2026-04-04T12:00:00Z");
    expect(new Date(nextDue(skipped, "Australia/Melbourne", back, DAY) ?? 0).toISOString()).toBe(
      "2026-04-04T15:30:00.000Z", // 02:30 AEDT, the first time round
    );
  });

  it("is due on a day matching either restricted day field, as cron does", () => {
    // The 1st of the month or any Monday.
    const either = cron("0 0 1 * 1");
    const from = Date.parse("2026-12-01T00:00:00Z") - 1;
    expect(iso(dueTimesAfter(either, null, from, from + 10 * DAY, 5))).toEqual([
      "2026-12-01T00:00:00.000Z",
      "2026-12-07T00:00:00.000Z",
    ]);
  });
});

describe("cronGaps", () => {
  const from = Date.parse("2026-01-01T00:00:00Z");

  it("measures the shortest and longest gaps over a year", () => {
    expect(cronGaps(cron("17 1,14 * * *"), null, from, 5 * 60_000)).toEqual({
      min: 11 * 3_600_000,
      max: 13 * 3_600_000,
    });
    expect(cronGaps(cron("0 0 1 * *"), null, from, 5 * 60_000)?.max).toBe(31 * DAY);
  });

  it("stops early at a gap shorter than the shortest allowed", () => {
    expect(cronGaps(cron("* * * * *"), null, from, 5 * 60_000)?.min).toBe(60_000);
  });

  it("is null for a cron due less than twice a year", () => {
    expect(cronGaps(cron("0 0 1 1 *"), null, from, 5 * 60_000)).toBeNull();
  });
});
