import { describe, expect, it } from "vitest";
import type { ManualCheckResponse } from "../../shared/api";
import { type CheckContext, describeManualCheck } from "./manual-check.ts";

const passed: ManualCheckResponse["check"] = {
  checkedAt: "2026-11-22T10:00:00.000Z",
  outcome: "success",
  failureReason: null,
  statusCode: 200,
  latencyMs: 13,
  assertionPassed: true,
  finalHost: "example.com",
};
const failed = {
  ...passed,
  outcome: "failure",
  failureReason: "unexpected_status",
  statusCode: 503,
} as const;
const wrongPage = { ...failed, failureReason: "assertion_failed", statusCode: 200 } as const;

const context = (incidentOpen: boolean, overrides: Partial<CheckContext> = {}): CheckContext => ({
  timeoutMs: 10_000,
  incidentOpen,
  failuresToOpen: 2,
  successesToRecover: 2,
  ...overrides,
});

describe("describeManualCheck", () => {
  it("says the incident stays open when the site answers during one", () => {
    expect(describeManualCheck(passed, context(true))).toEqual({
      tone: "operational",
      headline: "Responding now",
      note: "The incident stays open until two automated checks pass.",
    });
  });

  it("says still failing during an incident, with nothing to add", () => {
    expect(describeManualCheck(failed, context(true))).toEqual({
      tone: "outage",
      headline: "Still failing",
      note: null,
    });
  });

  it("says responding normally when all is well", () => {
    expect(describeManualCheck(passed, context(false))).toEqual({
      tone: "operational",
      headline: "Responding normally",
      note: null,
    });
  });

  it("says when an incident would open after a failure", () => {
    expect(describeManualCheck(failed, context(false))).toEqual({
      tone: "outage",
      headline: "Failing right now",
      note: "An incident opens if two automated checks fail.",
    });
  });

  it("calls out a page with the wrong content", () => {
    expect(describeManualCheck(wrongPage, context(false)).headline).toBe("Wrong content");
    expect(describeManualCheck(wrongPage, context(true))).toMatchObject({
      headline: "Wrong content",
      note: null,
    });
  });

  it("follows the monitor's policy, including a policy of one", () => {
    expect(describeManualCheck(passed, context(true, { successesToRecover: 3 })).note).toBe(
      "The incident stays open until three automated checks pass.",
    );
    expect(describeManualCheck(passed, context(true, { successesToRecover: 1 })).note).toBe(
      "The incident stays open until the next automated check passes.",
    );
    expect(describeManualCheck(failed, context(false, { failuresToOpen: 1 })).note).toBe(
      "An incident opens if the next automated check fails.",
    );
  });
});
