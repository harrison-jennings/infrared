import type { FailureReason } from "../../shared/api";
import { SAFEGUARDS } from "../../shared/budget";
import {
  countSentSince,
  type NotificationUpdate,
  pendingNotifications,
  updateNotification,
} from "../db/notifications";
import { DRILL_ID } from "../../shared/drill";
import type { CompiledTopology } from "../../shared/topology";
import { namingTopology } from "../drill";
import type { AlertConfigResult } from "./config";
import { heartbeatAlertContext } from "./heartbeat-alert";
import {
  type AlertMessage,
  buildAlertMessage,
  buildHeartbeatMessage,
  buildNoticeMessage,
} from "./message";
import { sendEmail } from "./resend";
import { pendingNotices, updateNotice } from "../db/notices";

/** Delivery attempts for a notification before it is marked failed. */
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface DeliverySummary {
  sent: number;
  failed: number;
  suppressed: number;
  /** Still pending after a transient failure; retried next cycle. */
  retrying: number;
}

/** The topology's email settings. */
export interface EmailSettings {
  /** Emails sent per UTC day across all recipients before later ones are held back. */
  dailyCap: number;
  /** The IANA time zone emails give times in. */
  timeZone: string;
}

/** The email settings in a compiled topology. */
export function emailSettings(
  topology: Pick<CompiledTopology, "dailyAlertEmailCap" | "alertEmail">,
): EmailSettings {
  return { dailyCap: topology.dailyAlertEmailCap, timeZone: topology.alertEmail.timeZone };
}

export interface DeliveryDependencies {
  fetch: (input: URL, init: RequestInit) => Promise<Response>;
  now: () => number;
}

interface IncidentRow {
  id: string;
  monitor_id: string;
  opened_at: string;
  opening_run_id: string;
  opening_reason: FailureReason;
  recovered_at: string | null;
  recovery_run_id: string | null;
}

function startOfUtcDay(time: number): string {
  return `${new Date(time).toISOString().slice(0, 10)}T00:00:00.000Z`;
}

/**
 * Delivers pending alert notifications. At most `maxEmailsPerCycle` are processed; the rest wait
 * for the next cycle. The daily cap (the topology's `dailyAlertEmailCap`) is enforced
 * across all recipients, and transient provider failures are retried with the same idempotency key
 * on later cycles.
 */
export async function deliverPendingNotifications(
  db: D1Database,
  alerts: AlertConfigResult,
  deps: DeliveryDependencies,
  settings: EmailSettings,
): Promise<DeliverySummary> {
  const { dailyCap, timeZone } = settings;
  const summary: DeliverySummary = { sent: 0, failed: 0, suppressed: 0, retrying: 0 };
  const pending = await pendingNotifications(db, SAFEGUARDS.maxEmailsPerCycle);
  if (pending.length === 0) return summary;

  const updates: NotificationUpdate[] = [];
  const at = () => new Date(deps.now()).toISOString();

  if (!alerts.ok) {
    for (const notification of pending) {
      updates.push({
        id: notification.id,
        status: "failed",
        attempted: false,
        at: at(),
        providerMessageId: null,
        failureCode: alerts.problem,
      });
      summary.failed++;
    }
    await db.batch(updates.map((update) => updateNotification(db, update)));
    return summary;
  }

  const incidentIds = [...new Set(pending.map((notification) => notification.incidentId))];
  const incidentRows = await db.batch<IncidentRow>(
    incidentIds.map((id) =>
      db
        .prepare(
          "SELECT id, monitor_id, opened_at, opening_run_id, opening_reason, recovered_at, recovery_run_id FROM incidents WHERE id = ?",
        )
        .bind(id),
    ),
  );
  const incidentList = incidentRows.flatMap((result) => result.results);
  const incidents = new Map(incidentList.map((row) => [row.id, row]));
  const statusResults =
    incidentList.length === 0
      ? []
      : await db.batch<{ status_code: number | null }>(
          incidentList.map((incident) =>
            db
              .prepare("SELECT status_code FROM check_results WHERE monitor_id = ? AND run_id = ?")
              .bind(incident.monitor_id, incident.opening_run_id),
          ),
        );
  const openingStatuses = new Map(
    incidentList.map((incident, index) => [
      incident.id,
      statusResults[index]?.results[0]?.status_code ?? null,
    ]),
  );

  let sentToday = await countSentSince(db, startOfUtcDay(deps.now()));

  for (const notification of pending) {
    const base = { id: notification.id, providerMessageId: null };
    const incident = incidents.get(notification.incidentId);
    const recipient = alerts.config.recipients[notification.slot];

    if (incident === undefined || recipient === undefined) {
      updates.push({
        ...base,
        status: "failed",
        attempted: false,
        at: at(),
        failureCode: incident === undefined ? "incident_missing" : "recipient_removed",
      });
      summary.failed++;
      continue;
    }

    if (sentToday >= dailyCap) {
      updates.push({
        ...base,
        status: "suppressed",
        attempted: false,
        at: at(),
        failureCode: "daily_cap",
      });
      summary.suppressed++;
      continue;
    }

    // The drill's monitor is included, so a drill's emails name it and are marked as a drill.
    const names = namingTopology(alerts.config.dashboardOrigin);
    const heartbeat = names.heartbeats.find((candidate) => candidate.id === incident.monitor_id);
    const monitor = names.monitors.find((candidate) => candidate.id === incident.monitor_id);
    const project = names.projects.find((candidate) => candidate.id === monitor?.project);
    const message: AlertMessage =
      heartbeat !== undefined
        ? buildHeartbeatMessage({
            ...(await heartbeatAlertContext(db, names, heartbeat, incident)),
            event: notification.event,
            dashboardOrigin: alerts.config.dashboardOrigin,
            timeZone,
          })
        : buildAlertMessage({
            event: notification.event,
            drill: incident.monitor_id === DRILL_ID,
            incidentId: incident.id,
            monitorLabel: monitor?.label ?? incident.monitor_id,
            projectLabel: project?.label ?? null,
            url: monitor?.url ?? null,
            failuresToOpen: monitor?.incidentPolicy.failuresToOpen ?? null,
            successesToRecover: monitor?.incidentPolicy.successesToRecover ?? null,
            openedAt: incident.opened_at,
            recoveredAt: incident.recovered_at,
            openingReason: incident.opening_reason,
            openingStatus: openingStatuses.get(incident.id) ?? null,
            dashboardOrigin: alerts.config.dashboardOrigin,
            timeZone,
          });

    const outcome = await sendEmail(deps.fetch, {
      apiKey: alerts.config.apiKey,
      from: alerts.config.from,
      to: recipient.address,
      message,
      idempotencyKey: notification.id,
    });

    if (outcome.status === "sent") {
      sentToday++;
      summary.sent++;
      updates.push({
        id: notification.id,
        status: "sent",
        attempted: true,
        at: at(),
        providerMessageId: outcome.messageId,
        failureCode: null,
      });
    } else {
      const exhausted =
        outcome.status === "failed" || notification.attempts + 1 >= MAX_DELIVERY_ATTEMPTS;
      if (exhausted) summary.failed++;
      else summary.retrying++;
      updates.push({
        ...base,
        status: exhausted ? "failed" : "pending",
        attempted: true,
        at: at(),
        failureCode: outcome.code,
      });
    }
  }

  await db.batch(updates.map((update) => updateNotification(db, update)));
  return summary;
}

/**
 * Delivers pending notice emails after the cycle's alerts, with what's left of the cycle's email
 * budget (`limit`) and under the same daily cap, which counts alerts and notices together. A notice
 * whose recipient was removed fails; a transient provider failure is retried on later cycles with
 * the same idempotency key.
 */
export async function deliverPendingNotices(
  db: D1Database,
  alerts: AlertConfigResult,
  deps: DeliveryDependencies,
  settings: EmailSettings,
  limit: number,
): Promise<DeliverySummary> {
  const { dailyCap, timeZone } = settings;
  const summary: DeliverySummary = { sent: 0, failed: 0, suppressed: 0, retrying: 0 };
  const pending = await pendingNotices(db, limit);
  if (pending.length === 0) return summary;
  const at = () => new Date(deps.now()).toISOString();
  const updates: NotificationUpdate[] = [];
  let sentToday = await countSentSince(db, startOfUtcDay(deps.now()));

  for (const notice of pending) {
    const base = { id: notice.id, providerMessageId: null };
    const recipient = alerts.ok ? alerts.config.recipients[notice.slot] : undefined;
    if (!alerts.ok || recipient === undefined || notice.payload === null) {
      updates.push({
        ...base,
        status: "failed",
        attempted: false,
        at: at(),
        failureCode: !alerts.ok
          ? alerts.problem
          : recipient === undefined
            ? "recipient_removed"
            : "payload_unreadable",
      });
      summary.failed++;
      continue;
    }
    if (sentToday >= dailyCap) {
      updates.push({
        ...base,
        status: "suppressed",
        attempted: false,
        at: at(),
        failureCode: "daily_cap",
      });
      summary.suppressed++;
      continue;
    }
    const outcome = await sendEmail(deps.fetch, {
      apiKey: alerts.config.apiKey,
      from: alerts.config.from,
      to: recipient.address,
      message: buildNoticeMessage(notice.payload, alerts.config.dashboardOrigin, timeZone),
      idempotencyKey: notice.id,
    });
    if (outcome.status === "sent") {
      sentToday++;
      summary.sent++;
      updates.push({
        id: notice.id,
        status: "sent",
        attempted: true,
        at: at(),
        providerMessageId: outcome.messageId,
        failureCode: null,
      });
    } else {
      const exhausted = outcome.status === "failed" || notice.attempts + 1 >= MAX_DELIVERY_ATTEMPTS;
      if (exhausted) summary.failed++;
      else summary.retrying++;
      updates.push({
        ...base,
        status: exhausted ? "failed" : "pending",
        attempted: true,
        at: at(),
        failureCode: outcome.code,
      });
    }
  }
  await db.batch(updates.map((update) => updateNotice(db, update)));
  return summary;
}
