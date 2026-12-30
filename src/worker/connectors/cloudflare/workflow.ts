import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { countingD1 } from "../../db/counting";
import { recordConnectorUsage } from "../../db/usage";
import { topology } from "../../topology";
import { type CloudflareSummary, readCloudflare } from "./read";
import { cloudflareToken } from "./token";

/** Started after a deploy, to read just its runtime's Worker. */
export interface CloudflareReadParams {
  workers?: string[];
}

/**
 * Reads the Cloudflare connector every 15 minutes, and for one Worker right after GitHub reports
 * its deploy finished, in one durable step. Until the token is set it does nothing and counts
 * nothing. It only reads, and never changes a project's state.
 */
export class CloudflareRead extends WorkflowEntrypoint<Env, CloudflareReadParams> {
  override async run(
    event: Readonly<WorkflowEvent<CloudflareReadParams>>,
    step: WorkflowStep,
  ): Promise<CloudflareSummary | { skipped: "not set up" }> {
    const token = cloudflareToken(this.env);
    if (token === "" || topology.cloudflare.accountId === null) return { skipped: "not set up" };
    const only = Array.isArray(event.payload.workers) ? event.payload.workers : undefined;
    const result = await step.do(
      "read cloudflare",
      { retries: { limit: 1, delay: "1 minute", backoff: "constant" }, timeout: "2 minutes" },
      async (context) => {
        const counted = countingD1(this.env.DB);
        const summary = await readCloudflare(
          counted.db,
          (input, init) => fetch(input, init),
          topology,
          token,
          Date.now(),
          only,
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
