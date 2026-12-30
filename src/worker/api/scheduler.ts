import type { SchedulerStatus } from "../../shared/api";
import { SCHEDULER_STALE_AFTER_SECONDS } from "../../shared/budget";
import type { LastCycle } from "../db/system-state";

export function schedulerStatus(
  monitoringEnabled: boolean,
  lastCycle: LastCycle | null,
  now: number,
): SchedulerStatus {
  if (!monitoringEnabled) return "disabled";
  if (lastCycle === null) return "never_run";
  const age = now - Date.parse(lastCycle.completedAt);
  return age > SCHEDULER_STALE_AFTER_SECONDS * 1000 ? "stale" : "healthy";
}
