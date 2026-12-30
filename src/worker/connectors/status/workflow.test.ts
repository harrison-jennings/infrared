import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { readFeedStatuses } from "../../db/providers";

describe("ProviderStatus", () => {
  it("reads every feed in one step, listings, and domains and certificates, in others, recording failures and counting usage", async () => {
    await using instance = await introspectWorkflowInstance(env.PROVIDER_STATUS, "provider-run");
    await env.PROVIDER_STATUS.create({ id: "provider-run" });
    await instance.waitForStatus("complete");

    // Outbound requests are blocked in tests, so every feed answers with an error status.
    expect(await instance.waitForStepResult({ name: "read provider feeds" })).toEqual({
      feeds: {
        cloudflare: "http_status",
        github: "http_status",
        resend: "http_status",
        "google-cloud": "http_status",
        fly: "http_status",
        netlify: "http_status",
        vercel: "http_status",
      },
      changes: 0,
    });
    const statuses = await readFeedStatuses(env.DB);
    expect(statuses.cloudflare).toMatchObject({
      lastReadAt: null,
      failures: 1,
      problem: "http_status",
      httpStatus: 599,
    });
    // The topology has listings, so a second step reads them; outbound requests fail here too.
    expect(await instance.waitForStepResult({ name: "read listings" })).toEqual({
      listings: 2,
      read: 0,
    });
    // It lists a domain and monitors HTTPS hosts, so a last step reads the domain and the hosts'
    // certificates; nothing answers here either.
    expect(await instance.waitForStepResult({ name: "read domains and certificates" })).toEqual({
      domains: { domains: 1, dnsAsked: 1, dnsRead: 0, rdapAsked: 1, rdapRead: 0 },
      certificates: { hosts: 7, asked: 7, read: 0, requests: 7, pausedUntil: null },
      notices: 0,
    });
    const usage = await env.DB.prepare(
      "SELECT provider_reads, connector_reads, step_attempts, cycles FROM usage_days",
    ).first();
    // One Workflow instance with three steps: its listings and domains steps aren't connector runs.
    expect(usage).toEqual({ provider_reads: 1, connector_reads: 0, step_attempts: 3, cycles: 0 });
  });
});
