import type { AlertDelivery, IncidentDetail } from "../../shared/api";

/** How often an incident's page re-reads it while something on it may still change soon. */
export const LIVE_POLL_MS = 10_000;
/** How often it re-reads otherwise: a late email open still shows within a minute. */
export const QUIET_POLL_MS = 60_000;
/** How long after an email is queued its delivery and open are watched closely. */
export const MAIL_WATCH_MS = 15 * 60_000;

/** Delivery states that can still move on: sending to sent, sent to delivered, delivered to opened. */
const MOVING = new Set<AlertDelivery>(["pending", "sent", "delivered"]);

/**
 * How often to re-read an incident: every 10 seconds while it's open, so its recovery shows within
 * moments, and while one of its emails was queued in the last 15 minutes and may still be
 * delivered or opened; once a minute otherwise. Before the first read, the quiet pace.
 */
export function incidentPollMs(incident: IncidentDetail | undefined, now: number): number {
  if (incident === undefined) return QUIET_POLL_MS;
  if (incident.recoveredAt === null) return LIVE_POLL_MS;
  const watching = incident.notifications.some(
    (record) => MOVING.has(record.delivery) && now - Date.parse(record.createdAt) < MAIL_WATCH_MS,
  );
  return watching ? LIVE_POLL_MS : QUIET_POLL_MS;
}
