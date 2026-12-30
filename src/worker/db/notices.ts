/**
 * Notice emails (migration 0019): one row per notice and recipient, sent by the monitoring cycle.
 * A notice's key names its threshold, so each is queued once.
 */

import type { NotificationUpdate } from "./notifications";

export type NoticeKind = "certificate" | "domain_expiring" | "name_servers" | "dnssec";

/** What a notice's email says, as read when it was raised. `at` is that time. */
export type NoticePayload =
  | {
      kind: "certificate";
      /** Renewal overdue, then 3 days before expiry (or after it). */
      stage: "overdue" | "final";
      host: string;
      /** The first enabled monitor on the host, whose page the email links to. */
      monitor: string | null;
      notBefore: string;
      notAfter: string;
      issuer: string;
      at: string;
    }
  | {
      kind: "domain_expiring";
      /** Within 30 days, then within 7 (or after it). */
      stage: 30 | 7;
      domain: string;
      expiresAt: string;
      source: "registry" | "declared";
      registrar: string | null;
      at: string;
    }
  | {
      kind: "name_servers";
      domain: string;
      changedAt: string;
      before: string[];
      after: string[];
      at: string;
    }
  | { kind: "dnssec"; domain: string; since: string; nameServers: string[]; at: string };

export interface Notice {
  /** Its threshold, such as dnssec/example.com/2026-12-08T00:00:00.000Z. */
  key: string;
  payload: NoticePayload;
}

/** The row's ID, which is also its Resend idempotency key. */
export function noticeId(key: string, slot: number): string {
  return `notice/${key}/${String(slot)}`;
}

/** Which of these notice keys have been queued already. */
export async function queuedNoticeKeys(
  db: D1Database,
  keys: readonly string[],
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const { results } = await db
    .prepare(
      "SELECT DISTINCT notice_key FROM notice_log WHERE notice_key IN (SELECT value FROM json_each(?))",
    )
    .bind(JSON.stringify(keys))
    .all<{ notice_key: string }>();
  return new Set(results.map((row) => row.notice_key));
}

/** Queues one pending email per recipient for a notice. Queuing it again has no effect. */
export function queueNotice(
  db: D1Database,
  notice: Notice,
  labels: readonly (string | null)[],
  createdAt: string,
): D1PreparedStatement[] {
  return labels.map((label, slot) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO notice_log
           (id, notice_key, kind, payload, recipient_slot, recipient_label, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(
        noticeId(notice.key, slot),
        notice.key,
        notice.payload.kind,
        JSON.stringify(notice.payload),
        slot,
        label,
        createdAt,
      ),
  );
}

export interface PendingNotice {
  id: string;
  payload: NoticePayload | null;
  slot: number;
  attempts: number;
}

export async function pendingNotices(db: D1Database, limit: number): Promise<PendingNotice[]> {
  if (limit <= 0) return [];
  const { results } = await db
    .prepare(
      `SELECT id, payload, recipient_slot, attempts FROM notice_log
       WHERE status = 'pending' ORDER BY created_at, id LIMIT ?`,
    )
    .bind(limit)
    .all<{ id: string; payload: string; recipient_slot: number; attempts: number }>();
  return results.map((row) => {
    let payload: NoticePayload | null;
    try {
      payload = JSON.parse(row.payload) as NoticePayload;
    } catch {
      payload = null;
    }
    return { id: row.id, payload, slot: row.recipient_slot, attempts: row.attempts };
  });
}

export function updateNotice(db: D1Database, update: NotificationUpdate): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE notice_log SET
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
