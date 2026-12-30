import { describe, expect, it } from "vitest";
import type { CheckRecord } from "../shared/api";
import {
  checkStats,
  describeAssertion,
  describeCheck,
  formatDuration,
  formatRelative,
} from "./format.ts";
import { topologyPaths } from "./paths.ts";

const now = Date.parse("2026-11-21T12:00:00Z");

describe("formatRelative", () => {
  it.each([
    ["2026-11-21T12:00:00Z", "just now"],
    ["2026-11-21T11:59:15Z", "45 s ago"],
    ["2026-11-21T11:48:00Z", "12 min ago"],
    ["2026-11-21T09:00:00Z", "3 h ago"],
    ["2026-11-19T12:00:00Z", "2 d ago"],
  ])("%s → %s", (iso, expected) => {
    expect(formatRelative(iso, now)).toBe(expected);
  });
});

describe("formatDuration", () => {
  it.each([
    ["2026-11-21T12:00:00Z", "2026-11-21T12:00:45Z", "45 s"],
    ["2026-11-21T12:00:00Z", "2026-11-21T12:12:00Z", "12 min"],
    ["2026-11-21T12:00:00Z", "2026-11-21T15:05:00Z", "3 h 5 min"],
    ["2026-11-21T12:00:00Z", "2026-11-23T16:00:00Z", "2 d 4 h"],
  ])("%s to %s → %s", (from, to, expected) => {
    expect(formatDuration(from, to)).toBe(expected);
  });
});

function check(outcome: "success" | "failure", latencyMs: number | null = 100): CheckRecord {
  return {
    runId: "2026-11-21T12:00Z",
    checkedAt: "2026-11-21T12:00:01Z",
    outcome,
    failureReason: outcome === "success" ? null : "unexpected_status",
    statusCode: outcome === "success" ? 200 : 503,
    latencyMs,
    assertionPassed: outcome === "success" ? true : null,
    finalHost: "example.com",
  };
}

describe("checkStats", () => {
  it("summarises uptime, failures and median latency of successful checks", () => {
    expect(
      checkStats([
        check("success", 100),
        check("success", 300),
        check("failure", 900),
        check("success", 200),
      ]),
    ).toEqual({ total: 4, failures: 1, uptime: 75, medianLatency: 200 });
  });

  it("averages the two middle latencies for an even count", () => {
    expect(checkStats([check("success", 100), check("success", 201)]).medianLatency).toBe(151);
  });

  it("rounds uptime down so a failure never displays as 100%", () => {
    const checks = [...Array.from({ length: 1439 }, () => check("success")), check("failure")];
    expect(checkStats(checks).uptime).toBe(99.9);
  });

  it("reports no uptime or latency without checks", () => {
    expect(checkStats([])).toEqual({ total: 0, failures: 0, uptime: null, medianLatency: null });
  });
});

describe("describeCheck", () => {
  it("names the reason and status of a failure", () => {
    expect(describeCheck(check("failure"))).toBe("Unexpected status (503)");
    expect(describeCheck({ ...check("failure"), failureReason: "timeout", statusCode: null })).toBe(
      "Timed out",
    );
    expect(describeCheck(check("success"))).toBe("Passed");
  });
});

describe("describeAssertion", () => {
  it("describes a status-only check", () => {
    expect(describeAssertion({ type: "status" })).toBe(
      "Any 2xx status. The page's content isn't checked.",
    );
  });

  it("describes html and exact assertions", () => {
    expect(
      describeAssertion({
        type: "html",
        selector: 'link[rel="canonical"]',
        attribute: "href",
        comparison: "equals",
        value: "https://www.example.com/",
        maxBytes: 32768,
      }),
    ).toBe('2xx status and link[rel="canonical"] href equals "https://www.example.com/"');
    expect(
      describeAssertion({ type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 }),
    ).toBe('Status 200 and body "ok"');
  });
});

describe("topologyPaths", () => {
  it("follows each path from repository to endpoint, including branches", () => {
    const edges = [
      { from: "repo", to: "deploy", relationship: "deploys-through" as const },
      { from: "deploy", to: "worker", relationship: "deploys" as const },
      { from: "worker", to: "backend", relationship: "proxies-to" as const },
      { from: "worker", to: "endpoint", relationship: "serves" as const },
    ];
    expect(topologyPaths(["repo", "deploy", "worker", "backend", "endpoint"], edges)).toEqual([
      ["repo", "deploy", "worker", "backend"],
      ["repo", "deploy", "worker", "endpoint"],
    ]);
  });

  it("keeps unconnected nodes and ignores cycles", () => {
    const edges = [
      { from: "a", to: "b", relationship: "deploys" as const },
      { from: "b", to: "a", relationship: "deploys" as const },
    ];
    expect(topologyPaths(["solo"], [])).toEqual([["solo"]]);
    expect(topologyPaths(["a", "b"], edges)).toEqual([]);
  });
});
