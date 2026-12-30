import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ABSOLUTE_MAX_ENABLED_MONITORS,
  CYCLES_PER_DAY,
  dailyShare,
  CLOUDFLARE_READS_PER_DAY,
  GITHUB_RECONCILES_PER_DAY,
  INCLUDED_SHARE_TARGET,
  PAID_INCLUDED,
  projectDailyUsage,
  RESEND_FREE,
  SAFEGUARDS,
  worstCaseCheckSeconds,
  CHECK_TIME_BUDGET_SECONDS,
} from "./budget.ts";
import { PROVIDER_READS_PER_DAY } from "./providers.ts";

describe("safeguards", () => {
  it("runs one cycle per minute", () => {
    expect(CYCLES_PER_DAY).toBe(1_440);
  });

  it("compares a day with a day's share of the monthly included amounts", () => {
    expect(dailyShare(PAID_INCLUDED.workflowStepsPerMonth)).toBe(16_667);
    expect(dailyShare(PAID_INCLUDED.d1RowsWrittenPerMonth)).toBe(1_666_667);
  });

  it("keeps worst-case Workflow steps under infrared's share, even if every step retries", () => {
    const { workflowStepsPerDay } = projectDailyUsage(
      ABSOLUTE_MAX_ENABLED_MONITORS,
      100,
      true,
      true,
    );
    // 1,440 cycles, 288 provider reads, 288 listing reads and 96 GitHub reconciles a day, each
    // retried once: about 25% of a day's share, under the 30% target.
    expect(workflowStepsPerDay.worstCase).toBe(4_224);
    expect(workflowStepsPerDay.worstCase).toBeLessThan(
      workflowStepsPerDay.limit * INCLUDED_SHARE_TARGET,
    );
  });

  it("derives the monitor limit from how long a cycle's checks can take", () => {
    expect(ABSOLUTE_MAX_ENABLED_MONITORS).toBe(24);
    // Six at a time, up to 10 s each: 24 monitors take at most 40 s if every check times out.
    expect(worstCaseCheckSeconds(ABSOLUTE_MAX_ENABLED_MONITORS)).toBe(CHECK_TIME_BUDGET_SECONDS);
    expect(worstCaseCheckSeconds(ABSOLUTE_MAX_ENABLED_MONITORS + 1)).toBeGreaterThan(
      CHECK_TIME_BUDGET_SECONDS,
    );
    expect(worstCaseCheckSeconds(6)).toBe(10);
    expect(worstCaseCheckSeconds(7)).toBe(20);
  });

  it("bounds the alert emails sent in one cycle", () => {
    expect(SAFEGUARDS.maxEmailsPerCycle).toBe(20);
  });

  it("matches the schema maximum for an explicit monitor override", () => {
    const schema = JSON.parse(readFileSync("config/topology.schema.json", "utf8")) as {
      properties: { safety: { properties: { maxEnabledMonitors: { maximum: number } } } };
    };
    expect(schema.properties.safety.properties.maxEnabledMonitors.maximum).toBe(
      ABSOLUTE_MAX_ENABLED_MONITORS,
    );
  });

  it("keeps a default install under infrared's share of every included amount", () => {
    const projection = projectDailyUsage(ABSOLUTE_MAX_ENABLED_MONITORS, 100, true);
    for (const line of [
      projection.workflowInstancesPerDay,
      projection.workflowStepsPerDay,
      projection.d1RowsWrittenPerDay,
    ]) {
      expect(line.projected).toBeLessThan(line.limit * INCLUDED_SHARE_TARGET);
    }
  });

  it("caps alert email at Resend's Free daily limit by default", () => {
    expect(SAFEGUARDS.defaultDailyAlertEmailCap).toBe(RESEND_FREE.emailsPerDay);
    expect(projectDailyUsage(6).alertEmailsPerDay).toEqual({ projected: 100, limit: 100 });
    expect(projectDailyUsage(6, 40).alertEmailsPerDay).toEqual({ projected: 40, limit: 100 });
  });

  it("matches the schema maximum for the alert cap", () => {
    const schema = JSON.parse(readFileSync("config/topology.schema.json", "utf8")) as {
      properties: { safety: { properties: { dailyAlertEmailCap: { maximum: number } } } };
    };
    expect(schema.properties.safety.properties.dailyAlertEmailCap.maximum).toBe(
      SAFEGUARDS.maxDailyAlertEmailCap,
    );
  });
});

describe("projectDailyUsage", () => {
  it("projects the six production monitors", () => {
    const projection = projectDailyUsage(6);
    expect(projection.checksPerDay).toBe(8_640);
    expect(projection.worstCaseCheckSeconds).toEqual({ projected: 10, limit: 40 });
    expect(projection.d1RowsWrittenPerDay).toEqual({
      checkResults: 8_640,
      rollupUpdates: 8_640,
      cycleRecords: 3 * 1_440,
      providerRecords: 2 * 288,
      connectorRecords: 0,
      retentionDeletes: 8_640 + 576 + 1_440,
      projected: 32_832,
      limit: 1_666_667,
    });
  });

  it("adds the GitHub reconcile's steps and bookkeeping rows once the topology reads GitHub", () => {
    const without = projectDailyUsage(6);
    const withGitHub = projectDailyUsage(6, 100, true);
    expect(withGitHub.workflowStepsPerDay.projected - without.workflowStepsPerDay.projected).toBe(
      96,
    );
    expect(withGitHub.d1RowsWrittenPerDay.connectorRecords).toBe(2 * 96);
    expect(withGitHub.d1RowsWrittenPerDay.projected).toBe(32_832 + 192);
    // Scheduled either way, so its instances always count.
    expect(withGitHub.workflowInstancesPerDay).toEqual(without.workflowInstancesPerDay);
  });

  it("adds a listings step and its bookkeeping rows to each provider read once there are listings", () => {
    const without = projectDailyUsage(6, 100, true);
    const withListings = projectDailyUsage(6, 100, true, true);
    expect(withListings.workflowStepsPerDay.projected - without.workflowStepsPerDay.projected).toBe(
      288,
    );
    expect(withListings.d1RowsWrittenPerDay.connectorRecords).toBe(2 * 96 + 2 * 288);
    expect(withListings.workflowInstancesPerDay).toEqual(without.workflowInstancesPerDay);
  });

  it("adds a domains step and its bookkeeping rows to each provider read once domains are listed", () => {
    const without = projectDailyUsage(6, 100, true, true);
    const withDomains = projectDailyUsage(6, 100, true, true, true);
    expect(withDomains.workflowStepsPerDay.projected - without.workflowStepsPerDay.projected).toBe(
      288,
    );
    expect(withDomains.d1RowsWrittenPerDay.connectorRecords).toBe(2 * 96 + 2 * 288 + 2 * 288);
    expect(withDomains.workflowInstancesPerDay).toEqual(without.workflowInstancesPerDay);
  });

  it("projects one Workflow instance and step per cycle and per provider read, and an instance per connector run, whatever the monitor count", () => {
    for (const monitors of [0, 1, 6, ABSOLUTE_MAX_ENABLED_MONITORS]) {
      const projection = projectDailyUsage(monitors);
      expect(projection.workflowInstancesPerDay.projected).toBe(
        CYCLES_PER_DAY +
          PROVIDER_READS_PER_DAY +
          GITHUB_RECONCILES_PER_DAY +
          CLOUDFLARE_READS_PER_DAY,
      );
      expect(projection.workflowStepsPerDay.projected).toBe(
        CYCLES_PER_DAY + PROVIDER_READS_PER_DAY,
      );
    }
  });

  it("adds a step and two rows per Cloudflare read once the topology names an account", () => {
    const without = projectDailyUsage(6);
    const withCloudflare = projectDailyUsage(6, 100, false, false, false, true);
    expect(withCloudflare.workflowInstancesPerDay).toEqual(without.workflowInstancesPerDay);
    expect(withCloudflare.workflowStepsPerDay.projected).toBe(
      without.workflowStepsPerDay.projected + CLOUDFLARE_READS_PER_DAY,
    );
    expect(withCloudflare.d1RowsWrittenPerDay.connectorRecords).toBe(CLOUDFLARE_READS_PER_DAY * 2);
  });

  it.each([-1, 1.5, Number.NaN])("rejects an invalid monitor count (%s)", (count) => {
    expect(() => projectDailyUsage(count)).toThrow(RangeError);
  });
});
