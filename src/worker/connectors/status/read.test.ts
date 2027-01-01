import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { readFeedStatuses } from "../../db/providers";
import {
  BUILT_IN_PROVIDER_IDS,
  builtInProvider,
  type ProviderInfo,
} from "../../../shared/providers";
import type { FetchLike } from "./feeds";
import {
  CLOUDFLARE_SUMMARY,
  GITHUB_SUMMARY,
  GOOGLE_CLOUD_INCIDENTS,
  NETLIFY_SUMMARY,
  NPM_SUMMARY,
  RESEND_SUMMARY,
  VERCEL_SUMMARY,
} from "./fixtures";
import { readProviders } from "./read";

const NOW = Date.parse("2026-11-28T06:00:00Z");
const RECORDED: Record<string, unknown> = {
  "www.cloudflarestatus.com": CLOUDFLARE_SUMMARY,
  "www.githubstatus.com": GITHUB_SUMMARY,
  "resend-status.com": RESEND_SUMMARY,
  "www.vercel-status.com": VERCEL_SUMMARY,
  "www.netlifystatus.com": NETLIFY_SUMMARY,
  "status.cloud.google.com": GOOGLE_CLOUD_INCIDENTS,
  "status.npmjs.org": NPM_SUMMARY,
};

/** Answers each feed with its recorded body, or with an override for that host. */
function feeds(overrides: Record<string, unknown> = {}): FetchLike {
  return (input) => {
    const body = overrides[input.hostname] ?? RECORDED[input.hostname];
    if (body instanceof Response) return Promise.resolve(body);
    return Promise.resolve(Response.json(body));
  };
}

const FEEDS = BUILT_IN_PROVIDER_IDS.map((id) => builtInProvider(id));
const github = [builtInProvider("github")];

function githubSummary(actions: string, incidents: unknown[] = [], maintenance: unknown[] = []) {
  return {
    components: [
      { id: "git", name: "Git Operations", status: "operational" },
      { id: "act", name: "Actions", status: actions },
    ],
    incidents,
    scheduled_maintenances: maintenance,
  };
}

const incident = {
  id: "inc1",
  name: "Incident with Actions",
  status: "investigating",
  impact: "minor",
  started_at: "2026-11-28T05:52:00Z",
  shortlink: "https://stspg.io/inc1",
  components: [{ name: "Actions" }],
  incident_updates: [],
};

async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

async function read(fetcher: FetchLike, at = NOW, only: readonly ProviderInfo[] = FEEDS) {
  return readProviders(env.DB, fetcher, at, only);
}

describe("readProviders", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM provider_components"),
      env.DB.prepare("DELETE FROM provider_events"),
      env.DB.prepare("DELETE FROM provider_feed_gaps"),
      env.DB.prepare("DELETE FROM system_state WHERE key = ?").bind("provider_feeds"),
    ]);
  });

  it("stores every feed's services and events on the first read", async () => {
    const summary = await read(feeds());
    expect(summary.feeds).toEqual({
      cloudflare: "changed",
      github: "changed",
      resend: "changed",
      vercel: "changed",
      netlify: "changed",
      "google-cloud": "changed",
      npm: "changed",
    });
    const workers = await env.DB.prepare(
      "SELECT state, changed_at FROM provider_components WHERE provider = 'cloudflare' AND name = 'Workers'",
    ).first();
    expect(workers).toEqual({ state: "degraded", changed_at: "2026-11-28T06:00:00.000Z" });
    expect(await count("provider_events")).toBe(4);
    const statuses = await readFeedStatuses(env.DB);
    expect(statuses.github).toEqual({
      lastReadAt: "2026-11-28T06:00:00.000Z",
      lastAttemptAt: "2026-11-28T06:00:00.000Z",
      failures: 0,
      problem: null,
      httpStatus: null,
      firstReadAt: "2026-11-28T06:00:00.000Z",
      gapSince: null,
    });
  });

  it("reads a declared Statuspage provider from its own address, and only that address", async () => {
    const render: ProviderInfo = {
      id: "render",
      name: "Render",
      host: "status.render.com",
      feedUrl: "https://status.render.com/api/v2/summary.json",
      format: "statuspage",
      maxBytes: 2_000_000,
      serviceGroups: null,
      ignoredGroups: [],
      mark: null,
      locations: [],
    };
    const asked: string[] = [];
    const summary = await read(
      (input) => {
        asked.push(input.href);
        return Promise.resolve(Response.json(githubSummary("degraded_performance")));
      },
      NOW,
      [render],
    );
    expect(asked).toEqual(["https://status.render.com/api/v2/summary.json"]);
    expect(summary.feeds).toEqual({ render: "changed" });
    const actions = await env.DB.prepare(
      "SELECT state FROM provider_components WHERE provider = 'render' AND name = 'Actions'",
    ).first();
    expect(actions).toEqual({ state: "degraded" });
    expect((await readFeedStatuses(env.DB)).render?.lastReadAt).toBe("2026-11-28T06:00:00.000Z");
  });

  it("writes nothing but freshness when nothing changed", async () => {
    await read(feeds());
    const again = await read(feeds(), NOW + 5 * 60_000);
    expect(again.changes).toBe(0);
    expect(Object.values(again.feeds)).toEqual(Array(7).fill("unchanged"));
    expect((await readFeedStatuses(env.DB)).cloudflare?.lastReadAt).toBe(
      "2026-11-28T06:05:00.000Z",
    );
  });

  it("writes only the component whose state changed, and keeps when it changed", async () => {
    await read(feeds({ "www.githubstatus.com": githubSummary("operational") }), NOW, github);
    const changed = await read(
      feeds({ "www.githubstatus.com": githubSummary("degraded_performance") }),
      NOW + 5 * 60_000,
      github,
    );
    expect(changed.changes).toBe(1);
    const rows = await env.DB.prepare(
      "SELECT name, state, changed_at FROM provider_components WHERE provider = 'github' ORDER BY name",
    ).all();
    expect(rows.results).toEqual([
      { name: "Actions", state: "degraded", changed_at: "2026-11-28T06:05:00.000Z" },
      { name: "Git Operations", state: "operational", changed_at: "2026-11-28T06:00:00.000Z" },
    ]);
  });

  it("ends an incident the feed no longer lists", async () => {
    await read(
      feeds({ "www.githubstatus.com": githubSummary("degraded_performance", [incident]) }),
      NOW,
      github,
    );
    await read(
      feeds({ "www.githubstatus.com": githubSummary("operational") }),
      NOW + 10 * 60_000,
      github,
    );
    const row = await env.DB.prepare(
      "SELECT status, ended_at FROM provider_events WHERE event_id = 'inc1'",
    ).first();
    expect(row).toEqual({ status: "resolved", ended_at: "2026-11-28T06:10:00.000Z" });
  });

  it("removes a maintenance that disappears before it starts", async () => {
    const planned = {
      id: "m1",
      name: "Actions upgrade",
      status: "scheduled",
      scheduled_for: "2026-11-29T03:00:00Z",
      scheduled_until: "2026-11-29T05:00:00Z",
      components: [{ name: "Actions" }],
      incident_updates: [],
    };
    await read(
      feeds({ "www.githubstatus.com": githubSummary("operational", [], [planned]) }),
      NOW,
      github,
    );
    expect(await count("provider_events")).toBe(1);
    await read(
      feeds({ "www.githubstatus.com": githubSummary("operational") }),
      NOW + 5 * 60_000,
      github,
    );
    expect(await count("provider_events")).toBe(0);
  });

  it("records a failing feed and leaves the others and its stored state alone", async () => {
    await read(feeds());
    const failed = await read(
      feeds({ "www.cloudflarestatus.com": new Response("busy", { status: 503 }) }),
      NOW + 5 * 60_000,
    );
    expect(failed.feeds.cloudflare).toBe("http_status");
    expect(failed.feeds.github).toBe("unchanged");
    await read(
      feeds({ "www.cloudflarestatus.com": new Response("<html>", { status: 200 }) }),
      NOW + 10 * 60_000,
    );
    const statuses = await readFeedStatuses(env.DB);
    expect(statuses.cloudflare).toEqual({
      lastReadAt: "2026-11-28T06:00:00.000Z",
      lastAttemptAt: "2026-11-28T06:10:00.000Z",
      failures: 2,
      problem: "invalid",
      httpStatus: null,
      firstReadAt: "2026-11-28T06:00:00.000Z",
      gapSince: "2026-11-28T06:00:00.000Z",
    });
    expect(await count("provider_components WHERE provider = 'cloudflare'")).toBeGreaterThan(0);
  });

  it("records a gap in reading once it lasted long enough for the feed to read Unknown", async () => {
    const down = feeds({ "www.githubstatus.com": new Response("busy", { status: 503 }) });
    const up = feeds({ "www.githubstatus.com": githubSummary("operational") });
    await read(up, NOW, github);
    // Ten minutes of failures, then a good read: too short to record.
    await read(down, NOW + 5 * 60_000, github);
    await read(up, NOW + 10 * 60_000, github);
    expect(await count("provider_feed_gaps")).toBe(0);
    // Twenty minutes without a good read: recorded, from the last good read to the next.
    for (const minutes of [15, 20, 25]) await read(down, NOW + minutes * 60_000, github);
    await read(up, NOW + 30 * 60_000, github);
    const gaps = await env.DB.prepare(
      "SELECT provider, started_at, ended_at FROM provider_feed_gaps",
    ).all();
    expect(gaps.results).toEqual([
      {
        provider: "github",
        started_at: "2026-11-28T06:10:00.000Z",
        ended_at: "2026-11-28T06:30:00.000Z",
      },
    ]);
    expect((await readFeedStatuses(env.DB)).github?.gapSince).toBeNull();
  });

  it("deletes events that ended more than 90 days ago", async () => {
    await env.DB.prepare(
      `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, started_at,
         ended_at, first_seen_at, updated_at)
       VALUES ('github', 'old', 'incident', 'Old', 'minor', 'resolved', '2026-08-01T00:00:00Z',
         '2026-08-01T02:00:00Z', '2026-08-01T00:00:00Z', '2026-08-01T02:00:00Z')`,
    ).run();
    await read(feeds({ "www.githubstatus.com": githubSummary("operational") }), NOW, github);
    expect(await count("provider_events")).toBe(0);
  });
});
