import type { AlertDelivery, NotificationRecord } from "../../shared/api";

export type NotificationEvent = "opened" | "recovered";
export type NotificationStatus = "pending" | "sent" | "failed" | "suppressed";

/** The notification's ID, which is also its Resend idempotency key. */
export function notificationId(event: NotificationEvent, incidentId: string, slot: number): string {
  return `incident-${event}/${incidentId}/${String(slot)}`;
}

/**
 * Queues one pending notification per recipient, recording each recipient's label as it is now so
 * a later change to the list doesn't relabel past emails. Re-queuing an existing one has no effect.
 */
export function queueNotifications(
  db: D1Database,
  event: NotificationEvent,
  incidentId: string,
  labels: readonly (string | null)[],
  createdAt: string,
): D1PreparedStatement[] {
  return labels.map((label, slot) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO notification_log
           (id, incident_id, event_type, recipient_slot, recipient_label, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(notificationId(event, incidentId, slot), incidentId, event, slot, label, createdAt),
  );
}

/** Records that notifications could not be queued because alert configuration is invalid. */
export function recordUnqueuedNotification(
  db: D1Database,
  event: NotificationEvent,
  incidentId: string,
  createdAt: string,
  failureCode: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO notification_log (id, incident_id, event_type, recipient_slot, status, created_at, failure_code)
       VALUES (?, ?, ?, 0, 'failed', ?, ?)`,
    )
    .bind(notificationId(event, incidentId, 0), incidentId, event, createdAt, failureCode);
}

export interface PendingNotification {
  id: string;
  incidentId: string;
  event: NotificationEvent;
  slot: number;
  attempts: number;
}

export async function pendingNotifications(
  db: D1Database,
  limit: number,
): Promise<PendingNotification[]> {
  const { results } = await db
    .prepare(
      `SELECT id, incident_id, event_type, recipient_slot, attempts FROM notification_log
       WHERE status = 'pending' ORDER BY created_at, id LIMIT ?`,
    )
    .bind(limit)
    .all<{
      id: string;
      incident_id: string;
      event_type: NotificationEvent;
      recipient_slot: number;
      attempts: number;
    }>();
  return results.map((row) => ({
    id: row.id,
    incidentId: row.incident_id,
    event: row.event_type,
    slot: row.recipient_slot,
    attempts: row.attempts,
  }));
}

/** Emails sent since a time: alerts and notices, which share the daily cap. */
export async function countSentSince(db: D1Database, since: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM notification_log WHERE status = 'sent' AND sent_at >= ?1)
            + (SELECT COUNT(*) FROM notice_log WHERE status = 'sent' AND sent_at >= ?1) AS count`,
    )
    .bind(since)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export interface NotificationUpdate {
  id: string;
  status: NotificationStatus;
  /** True when a delivery attempt was made (not for suppression or configuration failures). */
  attempted: boolean;
  at: string;
  providerMessageId: string | null;
  failureCode: string | null;
}

export function updateNotification(
  db: D1Database,
  update: NotificationUpdate,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE notification_log SET
         status = ?,
         attempts = attempts + ?,
         attempted_at = CASE WHEN ? THEN ? ELSE attempted_at END,
         sent_at = CASE WHEN ? = 'sent' THEN ? ELSE NULL END,
         provider_message_id = ?,
         failure_code = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(
      update.status,
      update.attempted ? 1 : 0,
      update.attempted ? 1 : 0,
      update.at,
      update.status,
      update.at,
      update.providerMessageId,
      update.failureCode,
      update.id,
    );
}

/** Best outcome first: one recipient opening, receiving or being sent an email is enough. */
const DELIVERY_ORDER: readonly Exclude<AlertDelivery, "none">[] = [
  "opened",
  "delivered",
  "sent",
  "pending",
  "bounced",
  "failed",
  "suppressed",
];

interface DeliveryColumns {
  status: NotificationStatus;
  delivered_at: string | null;
  opened_at: string | null;
  bounced_at: string | null;
}

/** One email's best state: a bounce outranks delivery, and an open outranks plain delivery. */
export function deliveryOf(row: DeliveryColumns): Exclude<AlertDelivery, "none"> {
  if (row.status !== "sent") return row.status;
  if (row.bounced_at !== null) return "bounced";
  if (row.opened_at !== null) return "opened";
  if (row.delivered_at !== null) return "delivered";
  return "sent";
}

/** D1 accepts at most 100 bound parameters per query. */
const IDS_PER_QUERY = 100;

function combined(statuses: Set<Exclude<AlertDelivery, "none">> | undefined): AlertDelivery {
  if (statuses === undefined) return "none";
  return DELIVERY_ORDER.find((status) => statuses.has(status)) ?? "none";
}

export interface EmailDelivery {
  alert: AlertDelivery;
  recovery: AlertDelivery;
}

/**
 * How each incident's opening alert and recovery email went, combined across recipients. Missing
 * emails read as `none`.
 */
export async function emailDeliveries(
  db: D1Database,
  incidentIds: readonly string[],
): Promise<Map<string, EmailDelivery>> {
  const deliveries = new Map<string, EmailDelivery>();
  if (incidentIds.length === 0) return deliveries;
  const chunks: string[][] = [];
  for (let start = 0; start < incidentIds.length; start += IDS_PER_QUERY) {
    chunks.push(incidentIds.slice(start, start + IDS_PER_QUERY));
  }
  const results = await db.batch<
    { incident_id: string; event_type: NotificationEvent } & DeliveryColumns
  >(
    chunks.map((chunk) =>
      db
        .prepare(
          `SELECT incident_id, event_type, status, delivered_at, opened_at, bounced_at FROM notification_log
           WHERE incident_id IN (${chunk.map(() => "?").join(", ")})`,
        )
        .bind(...chunk),
    ),
  );
  const statuses = new Map<string, Set<Exclude<AlertDelivery, "none">>>();
  for (const row of results.flatMap((result) => result.results)) {
    const key = `${row.incident_id}\n${row.event_type}`;
    const set = statuses.get(key) ?? new Set<Exclude<AlertDelivery, "none">>();
    set.add(deliveryOf(row));
    statuses.set(key, set);
  }
  for (const id of incidentIds) {
    deliveries.set(id, {
      alert: combined(statuses.get(`${id}\nopened`)),
      recovery: combined(statuses.get(`${id}\nrecovered`)),
    });
  }
  return deliveries;
}

/** Delivery metadata for an incident's notifications. Never includes addresses or provider IDs. */
export async function notificationsForIncident(
  db: D1Database,
  incidentId: string,
): Promise<NotificationRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT event_type, recipient_slot, recipient_label, status, attempts, created_at, attempted_at,
         sent_at, failure_code, delivered_at, opened_at, bounced_at
       FROM notification_log WHERE incident_id = ? ORDER BY created_at, recipient_slot`,
    )
    .bind(incidentId)
    .all<
      {
        event_type: NotificationEvent;
        recipient_slot: number;
        recipient_label: string | null;
        attempts: number;
        created_at: string;
        attempted_at: string | null;
        sent_at: string | null;
        failure_code: string | null;
      } & DeliveryColumns
    >();
  return results.map((row) => ({
    event: row.event_type,
    recipientSlot: row.recipient_slot,
    recipientLabel: row.recipient_label,
    status: row.status,
    delivery: deliveryOf(row),
    deliveredAt: row.delivered_at,
    openedAt: row.opened_at,
    bouncedAt: row.bounced_at,
    attempts: row.attempts,
    createdAt: row.created_at,
    attemptedAt: row.attempted_at,
    sentAt: row.sent_at,
    failureCode: row.failure_code,
  }));
}

export interface LastEmail {
  event: NotificationEvent | "notice";
  status: Exclude<AlertDelivery, "none" | "pending">;
  at: string;
}

/**
 * The most recent email, alert or notice, that was sent, failed or was held back, with its latest
 * delivery state.
 */
export async function lastSettledEmail(db: D1Database): Promise<LastEmail | null> {
  const row = await db
    .prepare(
      `SELECT event_type, status, delivered_at, opened_at, bounced_at, at FROM (
         SELECT event_type, status, delivered_at, opened_at, bounced_at, created_at,
           coalesce(bounced_at, opened_at, delivered_at, sent_at, attempted_at, created_at) AS at
         FROM notification_log WHERE status != 'pending'
         UNION ALL
         SELECT 'notice', status, delivered_at, opened_at, bounced_at, created_at,
           coalesce(bounced_at, opened_at, delivered_at, sent_at, attempted_at, created_at)
         FROM notice_log WHERE status != 'pending'
       ) ORDER BY created_at DESC LIMIT 1`,
    )
    .first<{ event_type: NotificationEvent | "notice"; at: string } & DeliveryColumns>();
  if (row === null) return null;
  const status = deliveryOf(row);
  return status === "pending" ? null : { event: row.event_type, status, at: row.at };
}

export type DeliveryEvent = "delivered" | "opened" | "bounced";

/**
 * Records a delivery event Resend reported for the email it identifies by `messageId`, an alert's
 * or a notice's. Each time is set once, so repeated or out-of-order webhooks change nothing; an
 * open also implies delivery.
 */
export function recordDeliveryEvent(
  db: D1Database,
  messageId: string,
  event: DeliveryEvent,
  at: string,
): D1PreparedStatement[] {
  const assignments = {
    delivered: "delivered_at = coalesce(delivered_at, ?1)",
    opened: "opened_at = coalesce(opened_at, ?1), delivered_at = coalesce(delivered_at, ?1)",
    bounced: "bounced_at = coalesce(bounced_at, ?1)",
  }[event];
  return ["notification_log", "notice_log"].map((table) =>
    db
      .prepare(`UPDATE ${table} SET ${assignments} WHERE provider_message_id = ?2`)
      .bind(at, messageId),
  );
}
