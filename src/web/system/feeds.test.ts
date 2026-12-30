import { describe, expect, it } from "vitest";
import type { ProviderFeedView } from "../../shared/api";
import { feedProblemText } from "./feeds";

const NOW = Date.parse("2026-11-28T06:00:00Z");
const feed = (overrides: Partial<ProviderFeedView>): ProviderFeedView => ({
  provider: "google-cloud",
  name: "Google Cloud",
  host: "status.cloud.google.com",
  connector: "google-cloud-status",
  lastReadAt: new Date(NOW - 18 * 60_000).toISOString(),
  fresh: false,
  failures: 4,
  problem: "timeout",
  httpStatus: null,
  ...overrides,
});

describe("feedProblemText", () => {
  it("says how long a stale feed has gone unread, and why", () => {
    expect(feedProblemText(feed({}), NOW)).toBe("Not read for 18 min: the last 4 reads timed out.");
    expect(
      feedProblemText(feed({ problem: "http_status", httpStatus: 503, failures: 1 }), NOW),
    ).toBe("Not read for 18 min: the last read returned HTTP 503.");
    expect(feedProblemText(feed({ lastReadAt: null, problem: "too_large" }), NOW)).toBe(
      "Not read yet: the last 4 reads were larger than infrared accepts.",
    );
  });

  it("mentions a recent failure on a feed that is still fresh", () => {
    expect(
      feedProblemText(
        feed({
          fresh: true,
          failures: 1,
          problem: "invalid",
          lastReadAt: new Date(NOW - 6 * 60_000).toISOString(),
        }),
        NOW,
      ),
    ).toBe("The last read wasn’t a feed infrared could read.");
  });

  it("says nothing when reads are working", () => {
    expect(feedProblemText(feed({ fresh: true, failures: 0, problem: null }), NOW)).toBeNull();
  });
});
