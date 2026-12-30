import { describe, expect, it } from "vitest";
import type { IncidentDetail, NotificationRecord } from "../../shared/api";
import { incidentPollMs, LIVE_POLL_MS, QUIET_POLL_MS } from "./refresh";

const NOW = Date.parse("2026-12-12T13:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function email(delivery: NotificationRecord["delivery"], queuedMinutesAgo: number) {
  return { delivery, createdAt: minutesAgo(queuedMinutesAgo) } as NotificationRecord;
}

function incident(
  recoveredAt: string | null,
  notifications: NotificationRecord[] = [],
): IncidentDetail {
  return { recoveredAt, notifications } as IncidentDetail;
}

describe("incidentPollMs", () => {
  it("reads an open incident every 10 seconds", () => {
    expect(incidentPollMs(incident(null), NOW)).toBe(LIVE_POLL_MS);
  });

  it("keeps watching a recent email that may still be delivered or opened", () => {
    for (const delivery of ["pending", "sent", "delivered"] as const) {
      expect(incidentPollMs(incident(minutesAgo(1), [email(delivery, 2)]), NOW)).toBe(LIVE_POLL_MS);
    }
  });

  it("slows down once every email has settled", () => {
    for (const delivery of ["opened", "bounced", "failed", "suppressed"] as const) {
      expect(incidentPollMs(incident(minutesAgo(1), [email(delivery, 2)]), NOW)).toBe(
        QUIET_POLL_MS,
      );
    }
  });

  it("slows down 15 minutes after the last email was queued", () => {
    expect(incidentPollMs(incident(minutesAgo(20), [email("delivered", 16)]), NOW)).toBe(
      QUIET_POLL_MS,
    );
    expect(incidentPollMs(incident(minutesAgo(20), [email("delivered", 14)]), NOW)).toBe(
      LIVE_POLL_MS,
    );
  });

  it("starts at the quiet pace before the first read", () => {
    expect(incidentPollMs(undefined, NOW)).toBe(QUIET_POLL_MS);
  });
});
