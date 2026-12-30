import { describe, expect, it } from "vitest";
import {
  type AlertContext,
  buildAlertMessage,
  buildHeartbeatMessage,
  formatClock,
  formatDuration,
  formatTime,
  type HeartbeatAlertContext,
  zoneName,
} from "./message";

const MELBOURNE = "Australia/Melbourne";

const opened: AlertContext = {
  event: "opened",
  incidentId: "atlas-site-20261121T0815Z",
  monitorLabel: "Atlas website",
  projectLabel: "example.com",
  url: "https://www.example.com/?utm=x#top",
  failuresToOpen: 2,
  successesToRecover: 2,
  openedAt: "2026-11-21T08:15:04.000Z",
  recoveredAt: null,
  openingReason: "unexpected_status",
  openingStatus: 503,
  dashboardOrigin: "https://infrared.example.com",
  timeZone: MELBOURNE,
};

describe("buildAlertMessage", () => {
  it("builds the opening email", () => {
    const message = buildAlertMessage(opened);
    expect(message.subject).toBe("Down: Atlas website (Unexpected status (503))");
    expect(message.text).toBe(
      [
        "Atlas website is down.",
        "",
        "It failed 2 checks in a row, so infrared opened an incident.",
        "",
        "Project:          example.com",
        "Address:          https://www.example.com/",
        "Reason:           Unexpected status (503)",
        "Opened:           21 Nov 2026, 7:15 pm AEDT · 08:15 UTC",
        "",
        "Open the incident: https://infrared.example.com/incidents/atlas-site-20261121T0815Z",
        "",
        "You'll get one more email when it recovers, and nothing in between.",
        "",
        "infrared · ground control for your stack",
        "",
      ].join("\n"),
    );
  });

  it("builds the recovery email with how long it was down", () => {
    const message = buildAlertMessage({
      ...opened,
      event: "recovered",
      recoveredAt: "2026-11-21T09:27:10.000Z",
    });
    expect(message.subject).toBe("Recovered: Atlas website, after 1 h 12 min");
    expect(message.text).toContain("Atlas website is back up.");
    expect(message.text).toContain(
      "It passed 2 checks in a row, 1 h 12 min after the incident opened.",
    );
    expect(message.text).toContain("Was failing with: Unexpected status (503)");
    expect(message.text).toContain("Recovered:        21 Nov 2026, 8:27 pm AEDT · 09:27 UTC");
    expect(message.text).toContain("Down for:         1 h 12 min");
    expect(message.text).toContain("This incident is closed.");
    expect(message.html).toContain("&#9679; Recovered");
    expect(message.html).toContain("Passed 2 checks in a row. Down for 1 h 12 min.");
  });

  it("designs the HTML with the same content, a link to the incident and a dark palette", () => {
    const { html } = buildAlertMessage(opened);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain("Atlas website is down");
    expect(html).toContain("Failed 2 checks in a row. Opened 7:15 pm AEDT.");
    expect(html).toContain(
      'href="https://infrared.example.com/incidents/atlas-site-20261121T0815Z"',
    );
    expect(html).toContain("Open the incident");
    expect(html).toContain("@media (prefers-color-scheme:dark)");
    expect(html).not.toContain("<svg");
    expect(html).not.toMatch(/<img|<link|https:\/\/fonts/);
  });

  it("escapes everything it interpolates into the HTML", () => {
    const { html } = buildAlertMessage({
      ...opened,
      monitorLabel: 'Shop <script>alert("x")</script>',
      projectLabel: "R&D",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("R&amp;D");
  });

  it("never mentions another monitoring service", () => {
    const { text, html } = buildAlertMessage(opened);
    expect(`${text}${html}`).not.toMatch(/better stack/i);
  });

  it("never includes query strings or fragments from the monitored URL", () => {
    const { text, html } = buildAlertMessage(opened);
    for (const body of [text, html]) {
      expect(body).not.toContain("utm");
      expect(body).not.toContain("#top");
    }
  });

  it("omits the status when no response was received", () => {
    const { subject, text } = buildAlertMessage({
      ...opened,
      openingReason: "timeout",
      openingStatus: null,
    });
    expect(subject).toBe("Down: Atlas website (Timed out)");
    expect(text).toContain("Reason:           Timed out\n");
  });

  it("still describes an incident whose monitor was removed from the topology", () => {
    const { subject, text } = buildAlertMessage({
      ...opened,
      monitorLabel: "old-monitor",
      projectLabel: null,
      url: null,
      failuresToOpen: null,
    });
    expect(subject).toBe("Down: old-monitor (Unexpected status (503))");
    expect(text).not.toContain("Address:");
    expect(text).not.toContain("Project:");
    expect(text).toContain("It failed its checks, so infrared opened an incident.");
  });

  it("does not repeat the project label when it matches the monitor label", () => {
    const { text } = buildAlertMessage({ ...opened, projectLabel: "Atlas website" });
    expect(text).not.toContain("Project:");
  });

  it("labels a failure drill's emails as a drill, in the subject, preheader and body", () => {
    const { subject, text, html } = buildAlertMessage({
      ...opened,
      drill: true,
      monitorLabel: "Failure drill",
    });
    expect(subject).toBe("Drill: Down: Failure drill (Unexpected status (503))");
    expect(text.startsWith("This is a failure drill, started from infrared's System page.")).toBe(
      true,
    );
    expect(html).toContain("A failure drill, not a real outage.");
    expect(html).toContain('class="drill-note"');
    expect(text).toContain("None of your monitors are affected.");
    expect(buildAlertMessage(opened).subject.startsWith("Drill")).toBe(false);
  });

  it("is identical for identical input, so retried sends match their idempotency key", () => {
    expect(buildAlertMessage(opened)).toEqual(buildAlertMessage({ ...opened }));
    const utc = { ...opened, timeZone: "UTC" };
    expect(buildAlertMessage(utc)).toEqual(buildAlertMessage({ ...utc }));
  });

  it("gives times in UTC alone when that's the time zone", () => {
    const { text, html } = buildAlertMessage({ ...opened, timeZone: "UTC" });
    expect(text).toContain("Opened:           21 Nov 2026, 8:15 am UTC\n");
    expect(html).toContain("Failed 2 checks in a row. Opened 8:15 am UTC.");
    expect(`${text}${html}`).not.toMatch(/Melbourne|AEDT/);
  });

  it("gives times in the install's time zone, with UTC beside them", () => {
    const { text, html } = buildAlertMessage({ ...opened, timeZone: "America/New_York" });
    expect(text).toContain("Opened:           21 Nov 2026, 3:15 am EST · 08:15 UTC\n");
    expect(html).toContain("Opened 3:15 am EST.");
  });
});

describe("formatTime", () => {
  it("shows the time zone's time and UTC", () => {
    expect(formatTime("2026-11-21T08:15:04.000Z", MELBOURNE)).toBe(
      "21 Nov 2026, 7:15 pm AEDT · 08:15 UTC",
    );
  });

  it("uses standard time outside daylight saving", () => {
    expect(formatTime("2026-06-01T02:00:00.000Z", MELBOURNE)).toBe(
      "1 June 2026, 12:00 pm AEST · 02:00 UTC",
    );
  });

  it("doesn't repeat UTC", () => {
    expect(formatTime("2026-11-21T08:15:04.000Z", "UTC")).toBe("21 Nov 2026, 8:15 am UTC");
    expect(formatTime("2026-11-21T08:15:04.000Z", "Etc/UTC")).toBe("21 Nov 2026, 8:15 am UTC");
  });

  it("gives UTC for a zone this runtime doesn't know, rather than failing", () => {
    expect(formatTime("2026-11-21T08:15:04.000Z", "Mars/Olympus_Mons")).toBe(
      "21 Nov 2026, 8:15 am UTC",
    );
  });

  it("keeps UTC beside GMT", () => {
    expect(formatTime("2026-11-21T08:15:04.000Z", "Europe/London")).toBe(
      "21 Nov 2026, 8:15 am GMT · 08:15 UTC",
    );
  });
});

describe("zoneName", () => {
  const summer = new Date("2026-07-01T08:15:00.000Z");
  const winter = new Date("2026-11-21T08:15:00.000Z");

  it.each([
    ["Australia/Melbourne", winter, "AEDT"],
    ["Australia/Perth", winter, "AWST"],
    ["Pacific/Auckland", winter, "NZDT"],
    ["America/New_York", winter, "EST"],
    ["America/Los_Angeles", summer, "PDT"],
    ["Europe/London", summer, "BST"],
    ["Europe/Berlin", winter, "CET"],
    ["Europe/Dublin", summer, "IST"],
    ["Asia/Kolkata", winter, "IST"],
    ["Asia/Singapore", winter, "SGT"],
    ["Europe/London", winter, "GMT"],
    ["Atlantic/Reykjavik", summer, "GMT"],
    ["UTC", winter, "UTC"],
  ])("names %s's time as its abbreviation", (zone, date, expected) => {
    expect(zoneName(date, zone)).toBe(expected);
  });

  it("gives the offset where English has no abbreviation", () => {
    expect(zoneName(winter, "Asia/Tokyo")).toBe("GMT+9");
    expect(zoneName(winter, "America/Sao_Paulo")).toBe("GMT-3");
  });

  it("formats a time of day with it", () => {
    expect(formatClock(winter, MELBOURNE)).toBe("7:15 pm AEDT");
    expect(formatClock(winter, "UTC")).toBe("8:15 am UTC");
  });
});

describe("formatDuration", () => {
  it.each([
    ["2026-11-21T08:00:00Z", "2026-11-21T08:00:45Z", "45 sec"],
    ["2026-11-21T08:00:00Z", "2026-11-21T08:12:30Z", "12 min"],
    ["2026-11-21T08:00:00Z", "2026-11-21T11:05:00Z", "3 h 5 min"],
    ["2026-11-21T08:00:00Z", "2026-11-23T12:00:00Z", "2 d 4 h"],
    ["2026-11-21T08:00:00Z", "2026-11-21T07:00:00Z", "0 sec"],
  ])("from %s to %s is %s", (from, to, expected) => {
    expect(formatDuration(from, to)).toBe(expected);
  });
});

describe("buildHeartbeatMessage", () => {
  const missed: HeartbeatAlertContext = {
    event: "opened",
    incidentId: "session-cleanup-20261205T0317Z",
    heartbeatLabel: "Session cleanup",
    projectLabel: "example.com",
    runsOn: "atlas · Cloudflare Worker",
    schedule: "17 3 * * * UTC",
    graceMinutes: 15,
    dueRunId: "2026-12-05T03:17Z",
    reason: "missed",
    errors: [],
    lastPass: { at: "2026-12-04T03:17:03.000Z", durationMs: 1_400 },
    lastDeploy: { label: "c41e7b2", at: "2026-12-05T02:51:00.000Z" },
    openedAt: "2026-12-05T03:32:00.000Z",
    recoveredAt: null,
    recoveryDueRunId: null,
    dashboardOrigin: "https://infrared.example.com",
    timeZone: MELBOURNE,
  };

  it("says a run was missed, with what it runs on and what happened before", () => {
    const message = buildHeartbeatMessage(missed);
    expect(message.subject).toBe("Missed: Session cleanup (due 2:17 pm AEDT)");
    expect(message.text).toBe(
      [
        "Session cleanup didn't report.",
        "",
        "It was due at 2:17 pm AEDT and still hadn't reported 15 minutes later, so infrared opened an incident.",
        "",
        "Project:          example.com",
        "Runs on:          atlas · Cloudflare Worker",
        "Schedule:         17 3 * * * UTC",
        "Due:              5 Dec 2026, 2:17 pm AEDT · 03:17 UTC",
        "Last report:      4 Dec 2026, 2:17 pm AEDT · 03:17 UTC · took 1.4 s",
        "Last deploy:      c41e7b2, 26 min before it was due",
        "",
        "Open the incident: https://infrared.example.com/incidents/session-cleanup-20261205T0317Z",
        "",
        "You'll get one more email when it next reports a pass, and nothing in between.",
        "",
        "infrared · ground control for your stack",
        "",
      ].join("\n"),
    );
    expect(message.html).toContain("&#9679; Missed");
    expect(message.html).toContain("No report 15 minutes after it was due. Opened 2:32 pm AEDT.");
  });

  it("says a run reported a failure, with its error lines", () => {
    const message = buildHeartbeatMessage({
      ...missed,
      reason: "reported_failure",
      errors: ["D1_ERROR: timed out", "at retention"],
      lastPass: null,
      lastDeploy: null,
    });
    expect(message.subject).toBe("Failed: Session cleanup (due 2:17 pm AEDT)");
    expect(message.text).toContain("Session cleanup reported a failure.");
    expect(message.text).toContain(
      "It was due at 2:17 pm AEDT and reported a failure, so infrared opened an incident.",
    );
    expect(message.text).toContain("Error:            D1_ERROR: timed out · at retention");
    expect(message.text).not.toContain("Last report");
    expect(message.html).toContain("&#9679; Failed");
  });

  it("says when it's reporting again", () => {
    const message = buildHeartbeatMessage({
      ...missed,
      event: "recovered",
      recoveredAt: "2026-12-06T03:17:02.000Z",
      recoveryDueRunId: "2026-12-06T03:17Z",
    });
    expect(message.subject).toBe("Recovered: Session cleanup, after 23 h 45 min");
    expect(message.text).toContain("Session cleanup is reporting again.");
    expect(message.text).toContain(
      "It passed when due at 2:17 pm AEDT, 23 h 45 min after the incident opened.",
    );
    expect(message.html).toContain("It passed when due at 2:17 pm AEDT. Open for 23 h 45 min.");
    expect(message.text).toContain("Was failing with: Didn't report");
    expect(message.html).toContain("&#9679; Recovered");
  });

  it("names the time zone in the subject, wherever it is", () => {
    expect(buildHeartbeatMessage({ ...missed, timeZone: "UTC" }).subject).toBe(
      "Missed: Session cleanup (due 3:17 am UTC)",
    );
  });
});
