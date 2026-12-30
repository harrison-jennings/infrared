import { describe, expect, it } from "vitest";
import type { MonitorStats, MonitorSummary } from "../../shared/api";
import { heartbeatsCsv, statsCsv } from "./export.ts";

function monitor(id: string, label: string, enabled = true): MonitorSummary {
  return {
    id,
    label,
    project: "site",
    projectLabel: "Example, Inc",
    icon: null,
    url: `https://${id}.example.com/`,
    enabled,
    state: {
      runtimeState: "operational",
      consecutiveFailures: 0,
      consecutiveSuccesses: 3,
      since: null,
      recovering: false,
      lastFailureReason: null,
      openIncidentId: null,
      maintenance: null,
    },
    latestCheck: null,
  };
}

const entry: MonitorStats = {
  monitorId: "www",
  checks: 1440,
  failures: 12,
  uptime: 1428 / 1440,
  availability: 1 - 20 / 1440,
  downMinutes: 20,
  maintenanceMinutes: 0,
  incidents: 1,
  medianMs: 120,
  p95Ms: 340,
  buckets: [
    {
      start: "2026-11-20T13:00Z",
      minutes: 1440,
      checks: 1440,
      failures: 12,
      medianMs: 120,
      p95Ms: 340,
      lastFailure: null,
      downMinutes: 20,
      maintenanceMinutes: 0,
    },
  ],
};

describe("statsCsv", () => {
  const csv = statsCsv([monitor("www", "=Website"), monitor("old", "Old site", false)], {
    window: "24h",
    end: "2026-11-21T12:07Z",
    monitors: [entry],
  });
  const [heading, row, ...rest] = csv.trimEnd().split("\r\n");

  it("writes one row per monitor with stats, under a heading row", () => {
    expect(heading).toMatch(/^Monitor,Host,Project,From \(UTC\),To \(UTC\),Availability %/);
    expect(rest).toEqual([]);
  });

  it("gives the window, shares to three decimals and the raw counts", () => {
    expect(row).toBe(
      [
        "'=Website",
        "www.example.com",
        '"Example, Inc"',
        "2026-11-20T13:00:00.000Z",
        "2026-11-21T12:08:00.000Z",
        "98.611",
        "99.167",
        "1440",
        "12",
        "1",
        "20",
        "120",
        "340",
      ].join(","),
    );
  });
});

describe("heartbeatsCsv", () => {
  const csv = heartbeatsCsv({
    window: "7d",
    from: "2026-11-24T13:00Z",
    end: "2026-11-30T12:07Z",
    heartbeats: [
      {
        id: "session-cleanup",
        label: "Session cleanup",
        projectLabel: "example.com",
        nodeLabel: "atlas",
        cron: "17 3 * * *",
        timezone: null,
        everyMinutes: null,
        counts: { settled: 7, reported: 6, onTime: 4, failed: 1 },
        incidents: 2,
      },
      {
        id: "backup",
        label: "Backup",
        projectLabel: "Example, Inc",
        nodeLabel: "db",
        cron: null,
        timezone: null,
        everyMinutes: 360,
        counts: { settled: 0, reported: 0, onTime: 0, failed: 0 },
        incidents: 0,
      },
    ],
  });
  const [heading, consent, backup, ...rest] = csv.trimEnd().split("\r\n");

  it("writes one row per heartbeat under its own heading row", () => {
    expect(heading).toBe(
      "Heartbeat,Project,Runs on,Schedule,From (UTC),To (UTC),On time %,Times due,On time,Late,Missed,Failed,Incidents",
    );
    expect(rest).toEqual([]);
  });

  it("splits its times due by how each went, with the on-time share to three decimals", () => {
    expect(consent).toBe(
      [
        "Session cleanup",
        "example.com",
        "atlas",
        "17 3 * * * (Daily 03:17 · UTC)",
        "2026-11-24T13:00:00.000Z",
        "2026-11-30T12:08:00.000Z",
        "57.143",
        "7",
        "4",
        "1",
        "1",
        "1",
        "2",
      ].join(","),
    );
    // Nothing due: no share.
    expect(backup).toBe(
      [
        "Backup",
        '"Example, Inc"',
        "db",
        "Every 6 h after its last pass",
        "2026-11-24T13:00:00.000Z",
        "2026-11-30T12:08:00.000Z",
        "",
        "0",
        "0",
        "0",
        "0",
        "0",
        "0",
      ].join(","),
    );
  });
});
