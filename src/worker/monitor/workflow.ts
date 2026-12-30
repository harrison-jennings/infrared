import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { SAFEGUARDS } from "../../shared/budget";
import { readAlertConfig } from "../notify/config";
import { topology } from "../topology";
import { MonitorLimitExceededError, monitorsToCheck, toRunId } from "./cycle";
import { type CycleOutcome, isMonitoringEnabled, runMonitoringCycle } from "./run";
import { watchdogTarget } from "./watchdog";

/**
 * One instance per minute, created by the Workflow binding's schedule. The whole cycle runs in a
 * single durable step so Workflow step usage scales with cycles, not monitors.
 */
export class MonitorCycle extends WorkflowEntrypoint<Env> {
  override async run(
    event: Readonly<WorkflowEvent<unknown>>,
    step: WorkflowStep,
  ): Promise<CycleOutcome> {
    if (!isMonitoringEnabled(this.env)) return { status: "disabled" };

    let monitors;
    try {
      monitors = monitorsToCheck(topology);
    } catch (error) {
      if (error instanceof MonitorLimitExceededError) throw new NonRetryableError(error.message);
      throw error;
    }

    const runId = toRunId(event.schedule?.scheduledTime ?? event.timestamp.getTime());
    const alerts = readAlertConfig(this.env);
    const watchdog = watchdogTarget(this.env);
    const summary = await step.do(
      "monitoring cycle",
      {
        retries: { limit: SAFEGUARDS.stepRetryLimit, delay: "15 seconds", backoff: "constant" },
        timeout: "2 minutes",
      },
      (context) =>
        runMonitoringCycle({
          db: this.env.DB,
          topology,
          monitors,
          runId,
          alerts,
          fetch: (input, init) => fetch(input, init),
          now: () => Date.now(),
          dashboardOrigin: this.env.DASHBOARD_ORIGIN,
          statusKv: this.env.STATUS_KV,
          watchdog: watchdog === null || "problem" in watchdog ? null : watchdog.url,
          attempt: context.attempt,
        }),
    );
    return { status: "completed", ...summary };
  }
}
