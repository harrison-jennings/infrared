import { RETENTION } from "../../shared/budget";
import { type LastCleanup, readLastCleanup, recordLastCleanup } from "../db/system-state";
import { deleteExpiredDelivery } from "../db/delivery";
import { deleteExpiredDomainEvents } from "../db/domains";
import { deleteExpiredHeartbeatRuns } from "../db/heartbeats";
import { deleteExpiredReportDays } from "../db/reports";
import { toRunId } from "../monitor/cycle";

/** The most rows deleted per table (and per monitor, for check results) in one cleanup pass. */
export const RETENTION_BATCH_SIZE = 2_000;

const DAY_MS = 86_400_000;

export interface RetentionCutoffs {
  /** Check results with a run ID before this are deleted. */
  checkResultsBeforeRunId: string;
  /** Rollups for windows starting before this are deleted. */
  rollupsBeforeBucket: string;
  /** Notification records created before this are deleted. */
  notificationsBefore: string;
  /** Cycle records with a run ID before this are deleted. */
  cyclesBeforeRunId: string;
  /** Usage counters for days before this are deleted. */
  usageBeforeDay: string;
  /** Changes, runs and previews last written before this are deleted. */
  deliveryBefore: string;
  /** Webhook delivery IDs received before this are deleted. */
  webhookDeliveriesBefore: string;
  /** Heartbeat runs due before this run ID are deleted. */
  heartbeatRunsBeforeRunId: string;
}

export function retentionCutoffs(now: number): RetentionCutoffs {
  return {
    checkResultsBeforeRunId: toRunId(now - RETENTION.checkResultDays * DAY_MS),
    rollupsBeforeBucket: toRunId(now - RETENTION.checkRollupDays * DAY_MS),
    notificationsBefore: new Date(now - RETENTION.notificationDays * DAY_MS).toISOString(),
    cyclesBeforeRunId: toRunId(now - RETENTION.cycleRecordDays * DAY_MS),
    usageBeforeDay: new Date(now - RETENTION.usageDays * DAY_MS).toISOString().slice(0, 10),
    deliveryBefore: new Date(now - RETENTION.deliveryDays * DAY_MS).toISOString(),
    webhookDeliveriesBefore: new Date(now - RETENTION.webhookDeliveryDays * DAY_MS).toISOString(),
    heartbeatRunsBeforeRunId: toRunId(now - RETENTION.deliveryDays * DAY_MS),
  };
}

export type RetentionOutcome =
  | { status: "not_due" }
  | ({ status: "completed" } & LastCleanup)
  /** A batch hit its limit; cleanup continues on the next cycle. */
  | {
      status: "partial";
      checkResultsDeleted: number;
      rollupsDeleted: number;
      notificationsDeleted: number;
    };

/**
 * Deletes expired check results, their 15-minute rollups, notification records, cycle records,
 * usage counters, delivery records, webhook delivery IDs, heartbeat runs and domains' name-server
 * changes, at most once per UTC day. Runs inside
 * the existing monitoring step rather than on a schedule of its own. Incidents and incident events
 * are never deleted, and no incident is ever closed because its history was removed.
 */
export async function runRetentionIfDue(
  db: D1Database,
  now: number,
  batchSize = RETENTION_BATCH_SIZE,
): Promise<RetentionOutcome> {
  const today = new Date(now).toISOString().slice(0, 10);
  const last = await readLastCleanup(db);
  if (last !== null && last.date >= today) return { status: "not_due" };

  const cutoffs = retentionCutoffs(now);
  // monitor_state has a row for every monitor ever checked, including removed ones.
  const { results: monitors } = await db
    .prepare("SELECT monitor_id FROM monitor_state")
    .all<{ monitor_id: string }>();

  const checkDeletes = monitors.map(({ monitor_id: monitorId }) =>
    db
      .prepare(
        `DELETE FROM check_results WHERE monitor_id = ? AND run_id IN (
           SELECT run_id FROM check_results WHERE monitor_id = ? AND run_id < ? ORDER BY run_id LIMIT ?)`,
      )
      .bind(monitorId, monitorId, cutoffs.checkResultsBeforeRunId, batchSize),
  );
  const rollupDeletes = monitors.map(({ monitor_id: monitorId }) =>
    db
      .prepare(
        `DELETE FROM check_rollups WHERE monitor_id = ? AND bucket IN (
           SELECT bucket FROM check_rollups WHERE monitor_id = ? AND bucket < ? ORDER BY bucket LIMIT ?)`,
      )
      .bind(monitorId, monitorId, cutoffs.rollupsBeforeBucket, batchSize),
  );
  const notificationDelete = db
    .prepare(
      `DELETE FROM notification_log WHERE id IN (
         SELECT id FROM notification_log WHERE created_at < ? AND status != 'pending'
         ORDER BY created_at LIMIT ?)`,
    )
    .bind(cutoffs.notificationsBefore, batchSize);

  const noticeDelete = db
    .prepare(
      `DELETE FROM notice_log WHERE id IN (
         SELECT id FROM notice_log WHERE created_at < ? AND status != 'pending'
         ORDER BY created_at LIMIT ?)`,
    )
    .bind(cutoffs.notificationsBefore, batchSize);

  const cycleDelete = db
    .prepare(
      `DELETE FROM cycles WHERE run_id IN (
         SELECT run_id FROM cycles WHERE run_id < ? ORDER BY run_id LIMIT ?)`,
    )
    .bind(cutoffs.cyclesBeforeRunId, batchSize);
  // One row a day, so a single unbounded delete is always small.
  const usageDelete = db
    .prepare("DELETE FROM usage_days WHERE day < ?")
    .bind(cutoffs.usageBeforeDay);

  const results = await db.batch([
    ...checkDeletes,
    ...rollupDeletes,
    notificationDelete,
    cycleDelete,
    usageDelete,
  ]);
  // Connectors' and reporters' records are cleaned in a batch of their own, best effort: a problem
  // there must never fail the monitoring step that runs this.
  let deliveryChanges: number[] = [];
  try {
    // Reporters' daily counts are kept as long as usage counters, heartbeats' runs and domains'
    // name-server changes as long as reported runs.
    const deleted = await db.batch([
      ...deleteExpiredDelivery(
        db,
        cutoffs.deliveryBefore,
        cutoffs.webhookDeliveriesBefore,
        batchSize,
      ),
      deleteExpiredReportDays(db, cutoffs.usageBeforeDay, batchSize),
      deleteExpiredHeartbeatRuns(db, cutoffs.heartbeatRunsBeforeRunId, batchSize),
      deleteExpiredDomainEvents(db, cutoffs.deliveryBefore, batchSize),
      // Notices are kept as long as alert emails.
      noticeDelete,
    ]);
    deliveryChanges = deleted.map((result) => result.meta.changes);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "delivery_retention_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  const changes = results.map((result) => result.meta.changes);
  const checkChanges = changes.slice(0, checkDeletes.length);
  const rollupChanges = changes.slice(
    checkDeletes.length,
    checkDeletes.length + rollupDeletes.length,
  );
  const [notificationChanges = 0, cycleChanges = 0] = changes.slice(
    checkDeletes.length + rollupDeletes.length,
  );
  const total = (counts: number[]) => counts.reduce((sum, count) => sum + count, 0);
  const checkResultsDeleted = total(checkChanges);
  const rollupsDeleted = total(rollupChanges);

  const complete = [
    ...checkChanges,
    ...rollupChanges,
    notificationChanges,
    cycleChanges,
    ...deliveryChanges,
  ].every((count) => count < batchSize);
  if (!complete) {
    return {
      status: "partial",
      checkResultsDeleted,
      rollupsDeleted,
      notificationsDeleted: notificationChanges,
    };
  }

  const cleanup: LastCleanup = {
    date: today,
    completedAt: new Date(now).toISOString(),
    checkResultsDeleted,
    rollupsDeleted,
    notificationsDeleted: notificationChanges,
  };
  await recordLastCleanup(db, cleanup).run();
  return { status: "completed", ...cleanup };
}
