import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { certificateHosts } from "../../../shared/certificates";
import { countingD1 } from "../../db/counting";
import { recordProviderUsage, recordStepUsage } from "../../db/usage";
import { topology } from "../../topology";
import { type CertificatesSummary, readCertificates } from "../certificates/read";
import { readDomains, type DomainsSummary } from "../domains/read";
import { optionalSetting } from "../github/app";
import { queueDueNotices } from "../../notify/notices";
import { listingTargets, type ListingsSummary, readListings } from "../listings/read";
import { type ProviderReadSummary, readProviders } from "./read";
import { INFRARED_VERSION } from "../../../shared/version";
import { checkForUpdateIfDue, updateCheckEnabled } from "../../maintenance/updates";

function logUsageFailure(error: unknown): void {
  console.error(
    JSON.stringify({
      event: "usage_record_failed",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

/**
 * Reads the providers' public status feeds every 5 minutes, in one durable step: the status
 * connectors (Statuspage and Google Cloud) for each provider the compiled topology resolved. It is
 * separate from the monitoring cycle, so a slow or broken feed can never delay or fail a check. It
 * runs whether or not monitoring is enabled, since it only reads public pages. When the topology
 * has listing nodes, a second step reads their live versions from the marketplaces' public APIs,
 * so a marketplace that's down never holds up provider status. A last step reads listed domains'
 * DNS and registration, and monitored hosts' certificates, as each falls due (DNS every 6 hours,
 * the others daily); in most runs nothing is due and it only reads its own state. Once a day, the
 * first step also looks up infrared's latest release on npm for the System page.
 */
export class ProviderStatus extends WorkflowEntrypoint<Env> {
  override async run(
    _event: Readonly<WorkflowEvent<unknown>>,
    step: WorkflowStep,
  ): Promise<
    ProviderReadSummary & {
      listings?: ListingsSummary;
      domains?: DomainsSummary;
      certificates?: CertificatesSummary;
      notices?: number;
    }
  > {
    const providers = await step.do(
      "read provider feeds",
      {
        retries: { limit: 1, delay: "30 seconds", backoff: "constant" },
        timeout: "1 minute",
      },
      async (context) => {
        const counted = countingD1(this.env.DB);
        const summary = await readProviders(
          counted.db,
          (input, init) => fetch(input, init),
          Date.now(),
          topology.providers,
        );
        // Once a day at most, and it never throws: a slow registry can't hold up provider status.
        await checkForUpdateIfDue(counted.db, (input, init) => fetch(input, init), Date.now(), {
          version: INFRARED_VERSION,
          enabled: updateCheckEnabled(this.env),
        });
        // Counting is best effort: the feeds are already stored.
        try {
          await recordProviderUsage(this.env.DB, Date.now(), context.attempt, counted.totals).run();
        } catch (error) {
          logUsageFailure(error);
        }
        return summary;
      },
    );
    // Each result is returned as a copy: returning a step's result itself leaves its RPC stub
    // undisposed, and the run is then cancelled as hung.
    const listings =
      listingTargets(topology).length === 0 ? undefined : await this.readListings(step);
    const hosts = certificateHosts(topology.monitors);
    const names =
      topology.domains.length === 0 && hosts.length === 0
        ? undefined
        : await this.readNames(step, hosts);
    return {
      ...providers,
      ...(listings === undefined ? {} : { listings: { ...listings } }),
      ...(names?.domains === undefined ? {} : { domains: { ...names.domains } }),
      ...(names?.certificates === undefined ? {} : { certificates: { ...names.certificates } }),
      ...(names === undefined ? {} : { notices: names.notices }),
    };
  }

  private readListings(step: WorkflowStep): Promise<ListingsSummary> {
    return step.do(
      "read listings",
      {
        retries: { limit: 1, delay: "30 seconds", backoff: "constant" },
        timeout: "1 minute",
      },
      async (context) => {
        const counted = countingD1(this.env.DB);
        const summary = await readListings(
          counted.db,
          (input, init) => fetch(input, init),
          topology,
          Date.now(),
        );
        try {
          await recordStepUsage(this.env.DB, Date.now(), context.attempt, counted.totals).run();
        } catch (error) {
          logUsageFailure(error);
        }
        return summary;
      },
    );
  }

  /**
   * Domains and certificates in one step, so most runs, which find nothing due, cost one step, then
   * the notices they're due. Each part runs whether or not the other failed; a failure in either
   * retries the step, which then finds the part that worked not due.
   */
  private readNames(
    step: WorkflowStep,
    hosts: readonly string[],
  ): Promise<{ domains?: DomainsSummary; certificates?: CertificatesSummary; notices: number }> {
    return step.do(
      "read domains and certificates",
      {
        retries: { limit: 1, delay: "30 seconds", backoff: "constant" },
        timeout: "3 minutes",
      },
      async (context) => {
        const started = Date.now();
        const counted = countingD1(this.env.DB);
        const fetcher = (input: URL, init: RequestInit) => fetch(input, init);
        const domains =
          topology.domains.length === 0
            ? undefined
            : await readDomains(counted.db, fetcher, topology.domains, Date.now()).catch(
                (error: unknown) => ({ error }),
              );
        const certificates =
          hosts.length === 0
            ? undefined
            : await readCertificates(counted.db, fetcher, hosts, Date.now(), {
                key: optionalSetting(this.env, "CERTSPOTTER_API_KEY"),
                // Leaves a minute of the step's three for the host in flight and the writes.
                until: started + 2 * 60_000,
              }).catch((error: unknown) => ({ error }));
        // What they read may have reached a notice's threshold: its emails are queued here and sent
        // by the monitoring cycle. Best effort: a problem here never fails the reads, and the next
        // run queues what's still due.
        let notices = 0;
        try {
          notices = await queueDueNotices(counted.db, this.env, topology, hosts, Date.now());
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "notice_queue_failed",
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
        try {
          await recordStepUsage(this.env.DB, Date.now(), context.attempt, counted.totals).run();
        } catch (error) {
          logUsageFailure(error);
        }
        for (const part of [domains, certificates]) {
          if (part !== undefined && "error" in part) throw part.error;
        }
        return {
          ...(domains === undefined || "error" in domains ? {} : { domains }),
          ...(certificates === undefined || "error" in certificates ? {} : { certificates }),
          notices,
        };
      },
    );
  }
}
