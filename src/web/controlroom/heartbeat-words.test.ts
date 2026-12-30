import { describe, expect, it } from "vitest";
import type { HeartbeatRunView } from "../../shared/api";
import { clockOrDay } from "../topology/provider-words";
import {
  lastReport,
  onTimeWords,
  rowState,
  runLabels,
  runsSummary,
  runWords,
  scheduleText,
  stripLabels,
} from "./heartbeat-words";

const NOW = Date.parse("2026-12-06T09:00:00.000Z");

function run(
  due: string,
  state: HeartbeatRunView["state"],
  startedAt: string | null = null,
  endedAt: string | null = null,
): HeartbeatRunView {
  return { due, state, startedAt, endedAt, errors: [] };
}

const runs = [
  run("2026-12-03T03:17Z", "passed", "2026-12-03T03:17:00.000Z", "2026-12-03T03:17:01.400Z"),
  run("2026-12-04T03:17Z", "late", "2026-12-04T03:40:00.000Z", "2026-12-04T03:40:02.000Z"),
  run("2026-12-05T03:17Z", "passed", "2026-12-05T03:17:00.000Z", "2026-12-05T03:17:01.300Z"),
  run("2026-12-06T03:17Z", "missed"),
];

describe("heartbeat panel wording", () => {
  it("counts the runs shown", () => {
    expect(runsSummary(runs)).toBe("3 of 4 reported · 2 on time · usually 1.4 s");
    // A run still going isn't counted yet.
    expect(runsSummary([...runs, run("2026-12-07T03:17Z", "running")])).toBe(
      "3 of 4 reported · 2 on time · usually 1.4 s",
    );
  });

  it("words each run", () => {
    expect(runWords(runs[0] ?? run("", "passed"), NOW)).toBe("On time · 1.4 s");
    expect(runWords(runs[1] ?? run("", "passed"), NOW)).toBe(
      `Late · reported ${clockOrDay("2026-12-04T03:40:02.000Z", NOW)} · 2.0 s`,
    );
    expect(runWords(run("x", "missed"), NOW)).toBe("Missed");
  });

  it("says when it last reported", () => {
    expect(lastReport(runs, NOW)).toBe(`Passed · ${clockOrDay("2026-12-05T03:17:01.300Z", NOW)}`);
    expect(lastReport([run("x", "missed")], NOW)).toBe("None yet");
  });

  it("labels runs by day, with the time where a day has several", () => {
    // Twice a day, in UTC; labels are in the viewer's time zone.
    const twice = [
      run("2026-12-05T01:17Z", "passed"),
      run("2026-12-05T14:17Z", "passed"),
      run("2026-12-06T01:17Z", "missed"),
    ];
    const days = twice.map((each) => new Date(Date.parse(each.due)).toDateString());
    const labels = stripLabels(twice);
    expect(labels[0]).toBe(String(new Date(Date.parse("2026-12-05T01:17Z")).getDate()));
    labels.forEach((label, index) => {
      expect(label === "").toBe(index > 0 && days[index] === days[index - 1]);
    });
    expect(runLabels(runs.slice(0, 2)).every((label) => !label.includes(":"))).toBe(true);
  });

  it("says its schedule in words", () => {
    expect(scheduleText({ cron: "17 3 * * *", timezone: null, everyMinutes: null })).toBe(
      "Daily 03:17 · UTC",
    );
    expect(scheduleText({ cron: "17 1,14 * * *", timezone: null, everyMinutes: null })).toBe(
      "Daily 01:17 and 14:17 · UTC",
    );
    // With no words for it, only its time zone, since the cron shows beside it.
    expect(scheduleText({ cron: "*/30 9-17 * * 1-5", timezone: null, everyMinutes: null })).toBe(
      "UTC",
    );
    expect(scheduleText({ cron: null, timezone: null, everyMinutes: 360 })).toBe(
      "Every 6 h after its last pass",
    );
  });
});

describe("rowState", () => {
  const line = {
    id: "nightly",
    label: "Nightly",
    due: "2026-12-06T03:17:00.000Z",
    at: "2026-12-06T03:17:01.400Z",
    durationMs: 1_400,
  };
  const due = clockOrDay(line.due, NOW);

  it("says the newest run's state, with its time beneath", () => {
    expect(rowState({ ...line, state: "ran" }, NOW)).toEqual({
      tone: "operational",
      word: "Reported",
      detail: `${due} · 1.4 s`,
    });
    expect(rowState({ ...line, state: "late" }, NOW)).toMatchObject({
      tone: "suspect",
      detail: `reported ${clockOrDay(line.at, NOW)}`,
    });
    expect(rowState({ ...line, state: "missed", at: null }, NOW)).toEqual({
      tone: "outage",
      word: "Missed",
      detail: `due ${due}`,
    });
    expect(rowState({ ...line, state: "failed" }, NOW)).toMatchObject({ word: "Failed" });
    expect(
      rowState({ ...line, state: "running", at: "2026-12-06T08:58:00.000Z" }, NOW),
    ).toMatchObject({ tone: "running", word: "Started", detail: "2 min ago" });
    expect(
      rowState({ ...line, state: "waiting", due: null, at: null, durationMs: null }, NOW),
    ).toEqual({ tone: "none", word: "Waiting", detail: "not reported yet" });
  });
});

describe("onTimeWords", () => {
  it("gives the share on time and how many reported, or that there are none yet", () => {
    expect(onTimeWords({ settled: 14, reported: 13, onTime: 12 })).toEqual({
      share: "85.71%",
      reported: "13 of 14 reported",
    });
    expect(onTimeWords({ settled: 28, reported: 28, onTime: 28 }).share).toBe("100%");
    expect(onTimeWords({ settled: 0, reported: 0, onTime: 0 })).toEqual({
      share: "—",
      reported: "None yet",
    });
  });
});
