/**
 * What infrared may use, and the safeguards that keep it there. These numbers drive compile-time
 * limits, runtime refusals and the System page's usage card, so the calculations live in code and
 * are covered by tests rather than existing only in documentation. See docs/costs.md.
 *
 * infrared runs on Workers Paid (see docs/costs.md). Its own target is to stay under 30%
 * of each amount the plan includes, so that it adds nothing to the plan's US$5 minimum on most
 * accounts.
 */

import { PROVIDER_READS_PER_DAY } from "./providers.ts";

/** What Workers Paid includes each month, shared by every Worker on the account (verified November 2026). */
export const PAID_INCLUDED = {
  /** Workflow instances count as requests. */
  workerRequestsPerMonth: 10_000_000,
  workflowStepsPerMonth: 500_000,
  d1RowsReadPerMonth: 25_000_000_000,
  d1RowsWrittenPerMonth: 50_000_000,
  cpuMillisecondsPerMonth: 30_000_000,
} as const;

/** The included amounts are monthly; a day's usage is compared with a day's share of them. */
export const DAYS_PER_MONTH = 30;

export function dailyShare(monthly: number): number {
  return Math.round(monthly / DAYS_PER_MONTH);
}

/** infrared's own target: at most this share of any included amount, so other Workers keep the rest. */
export const INCLUDED_SHARE_TARGET = 0.3;

/** Resend's Free plan. Sending stops at these limits rather than being billed. */
export const RESEND_FREE = {
  emailsPerDay: 100,
  emailsPerMonth: 3_000,
} as const;

/**
 * Outbound connections one Worker invocation can have waiting for response headers at once. Checks
 * beyond this queue for a free connection, so they run in waves.
 */
export const CONCURRENT_CONNECTIONS = 6;

/** The longest a check may take (the schema's maximum `timeoutMs`), redirects and body included. */
export const MAX_CHECK_TIMEOUT_SECONDS = 10;

/**
 * How long the checks may take in the worst case, when every one times out. The rest of the minute
 * is left for storing results, sending alerts and the daily cleanup, so a cycle finishes before the
 * next one starts.
 */
export const CHECK_TIME_BUDGET_SECONDS = 40;

/** Application safeguards. */
export const SAFEGUARDS = {
  checkIntervalSeconds: 60,
  /** Retries of the single durable step per cycle. Each attempt is assumed to count as a step. */
  stepRetryLimit: 1,
  /** Ordinary HTTPS redirects followed per check. Each hop is a subrequest. */
  maxRedirects: 2,
  /**
   * Alert emails sent per cycle; any more wait for the next one. Emails go one at a time after the
   * checks, so this bounds how long they take.
   */
  maxEmailsPerCycle: 20,
  /**
   * Alert emails per UTC day, across all recipients, unless `safety.dailyAlertEmailCap` sets
   * another. It matches Resend's Free daily limit, so infrared reports emails it held back clearly
   * instead of meeting Resend's refusals. Reached every day of a 31-day month it would pass Resend's
   * monthly 3,000, where Resend refuses the rest.
   */
  defaultDailyAlertEmailCap: RESEND_FREE.emailsPerDay,
  /** The highest cap the topology may set, for accounts on a paid Resend plan. */
  maxDailyAlertEmailCap: 1_000,
  /** Reports accepted per reporter per UTC day, unless `reporters[].dailyCap` sets another. */
  defaultReporterDailyCap: 1_000,
  /** Reports per reporter per minute, through the Rate Limiting binding; approximate. */
  reportsPerMinute: 60,
  /** The largest report body accepted. */
  maxReportBytes: 8 * 1024,
} as const;

/** How long operational data is kept. Incidents and their events are kept indefinitely. */
export const RETENTION = {
  checkResultDays: 30,
  /** Fifteen-minute summaries outlive raw results, for uptime over longer periods. */
  checkRollupDays: 90,
  notificationDays: 90,
  /** One record per cycle, for the cycle-duration chart. */
  cycleRecordDays: 1,
  /** One row of usage counters per day. */
  usageDays: 90,
  /** Changes, runs, pull requests and previews from connectors. */
  deliveryDays: 90,
  /** Webhook delivery IDs, kept to ignore redeliveries. */
  webhookDeliveryDays: 3,
  /** Workflow instance state after success and after an error (see scripts/configure/render.ts). */
  workflowInstanceSuccessDays: 1,
  workflowInstanceErrorDays: 3,
} as const;

/**
 * The scheduler is stale when no cycle has completed for two check intervals plus a grace period
 * for the cycle's own duration.
 */
export const SCHEDULER_STALE_AFTER_SECONDS = 2 * 60 + 30;

const SECONDS_PER_DAY = 86_400;

export const CYCLES_PER_DAY = SECONDS_PER_DAY / SAFEGUARDS.checkIntervalSeconds;

/** Rows each cycle writes about itself: the latest cycle, its own record and the usage counters. */
export const CYCLE_BOOKKEEPING_ROWS = 3;

/**
 * Rows each provider read writes about itself: the feeds' freshness and the usage counters.
 * Provider changes themselves are rare and excluded.
 */
export const PROVIDER_BOOKKEEPING_ROWS = 2;

/**
 * GitHub reconciles a day, one every 15 minutes. Each is a Workflow instance whether or not the
 * App is set up; it takes a step, and writes its state and the usage counters, only once the
 * topology reads GitHub and the App is set up. The records it writes vary and are excluded.
 */
export const GITHUB_RECONCILES_PER_DAY = (24 * 60) / 15;

/**
 * Cloudflare reads a day, one every 15 minutes. Like GitHub reconciles, each is a Workflow instance
 * whether or not the connector is set up; it takes a step, and writes its records and the usage
 * counters, only once the topology names a Cloudflare account and the token is set.
 */
export const CLOUDFLARE_READS_PER_DAY = (24 * 60) / 15;
export const CONNECTOR_BOOKKEEPING_ROWS = 2;

/** Fifteen-minute rollup windows in a day. */
export const ROLLUPS_PER_DAY = (24 * 60) / 15;

/**
 * The most monitors a cycle can check and still finish inside its minute if every check times out:
 * checks run in waves of `CONCURRENT_CONNECTIONS`, each wave taking up to the longest timeout. That
 * gives 6 × (40 s / 10 s) = 24. It is also the default; `safety.maxEnabledMonitors` can only lower it.
 */
export const ABSOLUTE_MAX_ENABLED_MONITORS =
  CONCURRENT_CONNECTIONS * Math.floor(CHECK_TIME_BUDGET_SECONDS / MAX_CHECK_TIMEOUT_SECONDS);

/** How long a cycle's checks take in the worst case, when every check times out. */
export function worstCaseCheckSeconds(enabledMonitors: number): number {
  return Math.ceil(enabledMonitors / CONCURRENT_CONNECTIONS) * MAX_CHECK_TIMEOUT_SECONDS;
}

export interface UsageLine {
  projected: number;
  limit: number;
}

export interface BudgetProjection {
  enabledMonitors: number;
  /** Monitoring cycles, provider reads, GitHub reconciles and Cloudflare reads. */
  workflowInstancesPerDay: UsageLine;
  /**
   * Expected steps (one per cycle, provider read and GitHub reconcile) and the worst case if every
   * one retries its step.
   */
  workflowStepsPerDay: UsageLine & { worstCase: number };
  checksPerDay: number;
  /** Seconds a cycle's checks take if every one times out, against the time budget. */
  worstCaseCheckSeconds: UsageLine;
  /**
   * Projected D1 rows written per day once retention is in steady state: one check result and one
   * 15-minute rollup update per monitor per cycle; three bookkeeping rows per cycle (the latest
   * cycle, the cycle's own record and the day's usage counters); two per provider read (the
   * feeds' freshness and the usage counters); two per GitHub reconcile; and the matching retention
   * deletes. Delivery records, incident,
   * notification and provider-change writes, the index on failed checks and the dashboard's usage
   * counting (one row per API request while a tab is open) vary and are excluded.
   */
  d1RowsWrittenPerDay: UsageLine & {
    checkResults: number;
    rollupUpdates: number;
    cycleRecords: number;
    providerRecords: number;
    connectorRecords: number;
    retentionDeletes: number;
  };
  alertEmailsPerDay: UsageLine;
}

/**
 * Projects a day's usage for a topology, against a day's share of what Workers Paid includes and
 * Resend's Free daily limit. `alertCap` is the topology's daily alert email cap; `readsGitHub`,
 * whether the topology reads any node through the GitHub connector; `readsListings`, whether it has
 * listing nodes; `readsDomains`, whether it lists domains or monitors HTTPS hosts, whose
 * certificates are read in the same step; `readsCloudflare`, whether it names a Cloudflare account.
 */
export function projectDailyUsage(
  enabledMonitors: number,
  alertCap: number = SAFEGUARDS.defaultDailyAlertEmailCap,
  readsGitHub = false,
  readsListings = false,
  readsDomains = false,
  readsCloudflare = false,
): BudgetProjection {
  if (!Number.isInteger(enabledMonitors) || enabledMonitors < 0) {
    throw new RangeError("enabledMonitors must be a non-negative integer");
  }

  const checkResults = enabledMonitors * CYCLES_PER_DAY;
  const rollupUpdates = checkResults;
  const cycleRecords = CYCLES_PER_DAY * CYCLE_BOOKKEEPING_ROWS;
  const providerRecords = PROVIDER_READS_PER_DAY * PROVIDER_BOOKKEEPING_ROWS;
  const reconciles = readsGitHub ? GITHUB_RECONCILES_PER_DAY : 0;
  // Listings are read in a second step of each provider read.
  const listingReads = readsListings ? PROVIDER_READS_PER_DAY : 0;
  // Domains and certificates are read in a step of their own in each provider read, which most
  // often finds nothing due; counted like a listings read, which overstates its rows.
  const domainReads = readsDomains ? PROVIDER_READS_PER_DAY : 0;
  const cloudflareReads = readsCloudflare ? CLOUDFLARE_READS_PER_DAY : 0;
  const connectorRecords =
    (reconciles + cloudflareReads + listingReads + domainReads) * CONNECTOR_BOOKKEEPING_ROWS;
  const instances =
    CYCLES_PER_DAY + PROVIDER_READS_PER_DAY + GITHUB_RECONCILES_PER_DAY + CLOUDFLARE_READS_PER_DAY;
  const steps =
    CYCLES_PER_DAY +
    PROVIDER_READS_PER_DAY +
    reconciles +
    cloudflareReads +
    listingReads +
    domainReads;
  // Each day's expired check results, 15-minute rollups and cycle records.
  const retentionDeletes = checkResults + enabledMonitors * ROLLUPS_PER_DAY + CYCLES_PER_DAY;

  return {
    enabledMonitors,
    workflowInstancesPerDay: {
      projected: instances,
      limit: dailyShare(PAID_INCLUDED.workerRequestsPerMonth),
    },
    workflowStepsPerDay: {
      projected: steps,
      worstCase: steps * (1 + SAFEGUARDS.stepRetryLimit),
      limit: dailyShare(PAID_INCLUDED.workflowStepsPerMonth),
    },
    checksPerDay: checkResults,
    worstCaseCheckSeconds: {
      projected: worstCaseCheckSeconds(enabledMonitors),
      limit: CHECK_TIME_BUDGET_SECONDS,
    },
    d1RowsWrittenPerDay: {
      checkResults,
      rollupUpdates,
      cycleRecords,
      providerRecords,
      connectorRecords,
      retentionDeletes,
      projected:
        checkResults +
        rollupUpdates +
        cycleRecords +
        providerRecords +
        connectorRecords +
        retentionDeletes,
      limit: dailyShare(PAID_INCLUDED.d1RowsWrittenPerMonth),
    },
    alertEmailsPerDay: {
      projected: alertCap,
      limit: RESEND_FREE.emailsPerDay,
    },
  };
}
