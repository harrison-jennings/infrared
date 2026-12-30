import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { countingD1 } from "../../db/counting";
import { recordConnectorUsage } from "../../db/usage";
import { topology } from "../../topology";
import { githubAppConfig } from "./app";
import { reconcileGitHub, type ReconcileSummary } from "./reconcile";

/**
 * Reconciles the GitHub connector every 15 minutes, in one durable step. Until the
 * App is set up it does nothing and counts nothing. It runs whether or not monitoring is enabled:
 * it only reads, and never changes a project's state.
 */
export class GitHubReconcile extends WorkflowEntrypoint<Env> {
  override async run(
    _event: Readonly<WorkflowEvent<unknown>>,
    step: WorkflowStep,
  ): Promise<ReconcileSummary | { skipped: "not set up" }> {
    const config = githubAppConfig(this.env);
    if (config === null) return { skipped: "not set up" };
    const result = await step.do(
      "reconcile github",
      {
        retries: { limit: 1, delay: "1 minute", backoff: "constant" },
        timeout: "3 minutes",
      },
      async (context) => {
        const counted = countingD1(this.env.DB);
        const summary = await reconcileGitHub(
          counted.db,
          (input, init) => fetch(input, init),
          topology,
          config,
          Date.now(),
        );
        // Counting is best effort: the records are already stored.
        try {
          await recordConnectorUsage(
            this.env.DB,
            Date.now(),
            context.attempt,
            counted.totals,
          ).run();
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "usage_record_failed",
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
        return summary;
      },
    );
    // A copy, not the step's result itself: that holds an RPC stub, and handing it back from
    // run() leaves it undisposed, so the runtime cancels the invocation as hung.
    return { ...result };
  }
}
