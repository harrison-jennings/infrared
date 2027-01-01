import { describe, expect, it } from "vitest";
import { BUILT_IN_PROVIDER_IDS, builtInProvider } from "../../shared/providers";
import type { FeedStatus, StoredComponent, StoredEvent } from "../db/providers";
import { connectorViews, providerViews } from "./providers";

const PROVIDERS = BUILT_IN_PROVIDER_IDS.map((id) => builtInProvider(id));

const NOW = Date.parse("2026-11-28T06:00:00Z");
const readAgo = (minutes: number): FeedStatus => ({
  lastReadAt: new Date(NOW - minutes * 60_000).toISOString(),
  lastAttemptAt: new Date(NOW - minutes * 60_000).toISOString(),
  failures: 0,
  problem: null,
  httpStatus: null,
});

const component = (name: string, state: StoredComponent["state"]): StoredComponent => ({
  provider: "cloudflare",
  name,
  state,
  changedAt: "2026-11-28T05:40:00.000Z",
});

const event = (overrides: Partial<StoredEvent>): StoredEvent => ({
  provider: "cloudflare",
  id: "e1",
  kind: "incident",
  title: "Increased error rates for Workers in some locations",
  impact: "minor",
  status: "identified",
  url: "https://www.cloudflarestatus.com/incidents/e1",
  startedAt: "2026-11-28T05:40:00.000Z",
  scheduledUntil: null,
  latestUpdate: null,
  latestUpdateAt: null,
  components: ["Workers"],
  locations: [],
  ...overrides,
});

const components = [
  component("Workers", "degraded"),
  component("Workflows", "operational"),
  component("D1", "operational"),
  component("Workers KV", "operational"),
  component("Access", "operational"),
];

describe("providerViews", () => {
  it("gives each dependency the worst state of its components, with its open events", () => {
    const views = providerViews(
      PROVIDERS,
      { cloudflare: readAgo(2) },
      components,
      [event({}), event({ id: "e2", components: ["Pages"] }), event({ id: "e3", components: [] })],
      NOW,
    );
    const cloudflare = views.dependencies.find((view) => view.provider === "cloudflare");
    expect(cloudflare?.state).toBe("degraded");
    expect(cloudflare?.components[0]).toEqual({ name: "Workers", state: "degraded" });
    // Events on other components are left out; events naming no component are kept.
    expect(cloudflare?.events.map((view) => view.components)).toEqual([["Workers"], []]);
  });

  it("reads Unknown, with no events, when a feed hasn't been read for 15 minutes", () => {
    const views = providerViews(
      PROVIDERS,
      { cloudflare: readAgo(16) },
      components,
      [event({})],
      NOW,
    );
    const cloudflare = views.dependencies.find((view) => view.provider === "cloudflare");
    expect(cloudflare?.state).toBe("unknown");
    expect(cloudflare?.events).toEqual([]);
    expect(views.feeds.find((feed) => feed.provider === "cloudflare")?.fresh).toBe(false);
  });

  it("reads Unknown for a component the feed doesn't list, and for feeds never read", () => {
    const views = providerViews(
      PROVIDERS,
      { cloudflare: readAgo(1) },
      components.slice(1),
      [],
      NOW,
    );
    expect(views.dependencies[0]?.components[0]).toEqual({ name: "Workers", state: "unknown" });
    expect(views.dependencies.find((view) => view.provider === "resend")?.state).toBe("unknown");
    expect(views.feeds.find((feed) => feed.provider === "resend")).toMatchObject({
      lastReadAt: null,
      fresh: false,
      failures: 0,
    });
  });
});

describe("connectorViews", () => {
  it("lists each connector in use once, with the hosts it reads", () => {
    const views = connectorViews(
      [
        ...PROVIDERS,
        {
          ...builtInProvider("github"),
          id: "render",
          name: "Render",
          host: "status.render.com",
        },
      ],
      null,
    );
    expect(views.map((view) => [view.id, view.hosts])).toEqual([
      [
        "statuspage",
        [
          "www.cloudflarestatus.com",
          "www.githubstatus.com",
          "resend-status.com",
          "www.vercel-status.com",
          "www.netlifystatus.com",
          "status.npmjs.org",
          "status.render.com",
        ],
      ],
      ["google-cloud-status", ["status.cloud.google.com"]],
    ]);
    expect(views.every((view) => view.credential === null && view.permissions.length === 0)).toBe(
      true,
    );
  });

  it("lists GitHub, with its status, when the topology reads it", () => {
    const status = {
      app: "on" as const,
      webhook: "off" as const,
      problem: null,
      attemptedAt: null,
      lastReadAt: null,
      lastWebhookAt: null,
      repositories: [{ repository: "example-org/site", problem: null }],
    };
    const views = connectorViews([builtInProvider("github")], status);
    expect(views.map((view) => [view.id, view.hosts, view.status])).toEqual([
      ["statuspage", ["www.githubstatus.com"], null],
      ["github", ["api.github.com"], status],
    ]);
    const github = views[1];
    expect(github?.permissions.map((permission) => permission.name)).toEqual([
      "Metadata",
      "Actions",
      "Checks",
      "Commit statuses",
      "Deployments",
      "Pull requests",
    ]);
    expect(github?.credential?.secrets).toEqual([
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_WEBHOOK_SECRET",
    ]);
  });

  it("leaves out a connector nothing uses", () => {
    expect(connectorViews([builtInProvider("github")], null).map((view) => view.id)).toEqual([
      "statuspage",
    ]);
  });
});
