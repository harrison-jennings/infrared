import type { FailureReason } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type { MonitorState } from "../monitor/state-machine";

interface MonitorStateRow {
  monitor_id: string;
  runtime_state: RuntimeState;
  consecutive_failures: number;
  consecutive_successes: number;
  state_changed_at: string;
  failing_since_run_id: string | null;
  last_failure_reason: FailureReason | null;
  open_incident_id: string | null;
}

/** Every stored monitor state, keyed by monitor ID. Reads one row per monitor ever checked. */
export async function readMonitorStates(db: D1Database): Promise<Map<string, MonitorState>> {
  const { results } = await db.prepare("SELECT * FROM monitor_state").all<MonitorStateRow>();
  return new Map(
    results.map((row) => [
      row.monitor_id,
      {
        runtimeState: row.runtime_state,
        consecutiveFailures: row.consecutive_failures,
        consecutiveSuccesses: row.consecutive_successes,
        stateChangedAt: row.state_changed_at,
        failingSinceRunId: row.failing_since_run_id,
        lastFailureReason: row.last_failure_reason,
        openIncidentId: row.open_incident_id,
      },
    ]),
  );
}

export function writeMonitorState(
  db: D1Database,
  monitorId: string,
  state: MonitorState,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures, consecutive_successes,
         state_changed_at, failing_since_run_id, last_failure_reason, open_incident_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (monitor_id) DO UPDATE SET
         runtime_state = excluded.runtime_state,
         consecutive_failures = excluded.consecutive_failures,
         consecutive_successes = excluded.consecutive_successes,
         state_changed_at = excluded.state_changed_at,
         failing_since_run_id = excluded.failing_since_run_id,
         last_failure_reason = excluded.last_failure_reason,
         open_incident_id = excluded.open_incident_id`,
    )
    .bind(
      monitorId,
      state.runtimeState,
      state.consecutiveFailures,
      state.consecutiveSuccesses,
      state.stateChangedAt,
      state.failingSinceRunId,
      state.lastFailureReason,
      state.openIncidentId,
    );
}
