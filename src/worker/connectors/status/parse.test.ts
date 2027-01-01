import { describe, expect, it } from "vitest";
import {
  type BuiltInProviderId,
  builtInProvider,
  DEFAULT_PROVIDER_MAPPINGS,
  type ProviderMapping,
} from "../../../shared/providers";
import {
  CLOUDFLARE_SUMMARY,
  GITHUB_SUMMARY,
  GOOGLE_CLOUD_INCIDENTS,
  NETLIFY_SUMMARY,
  NPM_SUMMARY,
  RESEND_SUMMARY,
  VERCEL_SUMMARY,
} from "./fixtures";
import { cleanText, parseGoogleCloud, parseStatuspage } from "./parse";

const feed = (provider: BuiltInProviderId) => builtInProvider(provider);
const NOW = Date.parse("2026-11-28T06:00:00Z");

describe("parseStatuspage", () => {
  it("keeps Cloudflare's services and leaves out its data centres", () => {
    const parsed = parseStatuspage(
      CLOUDFLARE_SUMMARY,
      feed("cloudflare"),
      "www.cloudflarestatus.com",
    );
    const names = parsed?.components.map((component) => component.name) ?? [];
    expect(names).toEqual(
      expect.arrayContaining(["Workers", "Workflows", "D1", "Workers KV", "Access"]),
    );
    expect(names.some((name) => name.includes("(SYD)"))).toBe(false);
    expect(parsed?.components.find((component) => component.name === "Workers")).toMatchObject({
      state: "degraded",
      group: "Cloudflare Sites and Services",
    });
  });

  it("reads an open incident as the provider wrote it", () => {
    const parsed = parseStatuspage(
      CLOUDFLARE_SUMMARY,
      feed("cloudflare"),
      "www.cloudflarestatus.com",
    );
    expect(parsed?.events).toHaveLength(1);
    expect(parsed?.events[0]).toMatchObject({
      kind: "incident",
      title: "Changes to Cloudflare Workers are not producing Event Subscription events",
      impact: "minor",
      status: "identified",
      url: "https://www.cloudflarestatus.com/incidents/0ocqieaifg7h",
      endedAt: null,
      latestUpdate: "The issue has been identified and a fix is being implemented.",
      latestUpdateAt: "2026-11-11T05:05:06.331Z",
    });
    expect(parsed?.events[0]?.components).toContain("Workers");
  });

  it("leaves out maintenance that only touches data centres", () => {
    const parsed = parseStatuspage(
      CLOUDFLARE_SUMMARY,
      feed("cloudflare"),
      "www.cloudflarestatus.com",
    );
    expect(parsed?.events.some((event) => event.kind === "maintenance")).toBe(false);
  });

  it("keeps the data centres the topology names, and maintenance on them", () => {
    const parsed = parseStatuspage(
      CLOUDFLARE_SUMMARY,
      feed("cloudflare"),
      "www.cloudflarestatus.com",
      ["SYD", "MEL"],
    );
    expect(
      parsed?.components
        .filter((component) => component.name.includes("("))
        .map((c) => [c.name, c.state]),
    ).toEqual([
      ["Melbourne, Australia - (MEL)", "operational"],
      ["Sydney, Australia - (SYD)", "maintenance"],
    ]);
    expect(
      parsed?.events.filter((event) => event.kind === "maintenance").map((event) => event.title),
    ).toEqual(["SYD (Sydney) on 2026-12-03"]);
  });

  it("keeps maintenance on a service, with its planned end", () => {
    const parsed = parseStatuspage(
      {
        components: [{ id: "a1", name: "Actions", status: "under_maintenance" }],
        scheduled_maintenances: [
          {
            id: "m1",
            name: "Actions infrastructure upgrade",
            status: "in_progress",
            impact: "maintenance",
            scheduled_for: "2026-11-28T03:00:00Z",
            scheduled_until: "2026-11-28T05:00:00Z",
            shortlink: "https://stspg.io/abc",
            components: [{ name: "Actions" }],
            incident_updates: [],
          },
        ],
      },
      feed("github"),
      "www.githubstatus.com",
    );
    expect(parsed?.components[0]?.state).toBe("maintenance");
    expect(parsed?.events[0]).toMatchObject({
      kind: "maintenance",
      impact: "maintenance",
      status: "in_progress",
      startedAt: "2026-11-28T03:00:00.000Z",
      scheduledUntil: "2026-11-28T05:00:00.000Z",
      url: "https://stspg.io/abc",
    });
  });

  it("reads every component for providers without service groups", () => {
    const github = parseStatuspage(GITHUB_SUMMARY, feed("github"), "www.githubstatus.com");
    const resend = parseStatuspage(RESEND_SUMMARY, feed("resend"), "resend-status.com");
    expect(github?.components.map((component) => component.name)).toEqual(
      expect.arrayContaining(["Git Operations", "Webhooks", "Actions", "Pull Requests"]),
    );
    expect(resend?.components.map((component) => component.name)).toEqual(
      expect.arrayContaining(["Single Email", "Email Events"]),
    );
    expect(github?.events).toEqual([]);
  });

  it("keeps Vercel's and Netlify's ungrouped services, and leaves out their ignored groups", () => {
    const vercel = parseStatuspage(VERCEL_SUMMARY, feed("vercel"), "www.vercel-status.com");
    const netlify = parseStatuspage(NETLIFY_SUMMARY, feed("netlify"), "www.netlifystatus.com");
    const groups = (parsed: typeof vercel) =>
      new Set(parsed?.components.map((component) => component.group));
    expect(groups(vercel)).toEqual(
      new Set([null, "Build & Deploy", "CI/CD", "Dashboard", "Observability", "Storage"]),
    );
    expect(groups(netlify)).toEqual(new Set([null]));
    expect(vercel?.components.find((component) => component.name === "Functions")).toMatchObject({
      group: null,
      state: "operational",
    });
    expect(vercel?.components.some((component) => component.name.startsWith("SYD1"))).toBe(false);
  });

  it("keeps each of npm's services, which are ungrouped", () => {
    const npm = parseStatuspage(NPM_SUMMARY, feed("npm"), "status.npmjs.org");
    expect(
      npm?.components.map((component) => [component.name, component.group, component.state]),
    ).toEqual([
      ["www.npmjs.com website", null, "operational"],
      ["Package installation", null, "operational"],
      ["Package publishing", null, "operational"],
      ["Package search", null, "operational"],
      ["Security Audit", null, "operational"],
      ["Replication Feed", null, "operational"],
    ]);
  });

  it("keeps the Vercel data centres the topology names", () => {
    const parsed = parseStatuspage(VERCEL_SUMMARY, feed("vercel"), "www.vercel-status.com", [
      "SYD1",
    ]);
    expect(
      parsed?.components
        .filter((component) => component.group === "CDN")
        .map((component) => component.name),
    ).toEqual(["SYD1 - Sydney, Australia"]);
  });

  it("finds each default component in its provider's feed, once", () => {
    const feeds: Partial<Record<BuiltInProviderId, unknown>> = {
      cloudflare: CLOUDFLARE_SUMMARY,
      github: GITHUB_SUMMARY,
      vercel: VERCEL_SUMMARY,
      netlify: NETLIFY_SUMMARY,
    };
    const defaults: readonly (readonly ProviderMapping[])[] = [
      DEFAULT_PROVIDER_MAPPINGS.repository,
      ...Object.values(DEFAULT_PROVIDER_MAPPINGS.pipelines),
      ...Object.values(DEFAULT_PROVIDER_MAPPINGS.platforms),
    ];
    for (const mapping of defaults.flat()) {
      const body = feeds[mapping.provider as BuiltInProviderId];
      // Google Cloud names products in its incidents, and has no components to check.
      if (body === undefined) continue;
      const parsed = parseStatuspage(body, feed(mapping.provider as BuiltInProviderId), "host");
      for (const name of mapping.components) {
        const found = parsed?.components.filter((component) => component.name === name) ?? [];
        expect(found, `${mapping.provider}: ${name}`).toHaveLength(1);
      }
    }
  });

  it("keeps no two services of Vercel's or Netlify's with the same name", () => {
    for (const [provider, body] of [
      ["vercel", VERCEL_SUMMARY],
      ["netlify", NETLIFY_SUMMARY],
    ] as const) {
      const names = parseStatuspage(body, feed(provider), "host")?.components.map((c) => c.name);
      expect(new Set(names).size, provider).toBe(names?.length);
    }
  });

  it("refuses something that isn't a summary", () => {
    expect(parseStatuspage(null, feed("github"), "www.githubstatus.com")).toBeNull();
    expect(parseStatuspage([], feed("github"), "www.githubstatus.com")).toBeNull();
    expect(parseStatuspage({ components: "x" }, feed("github"), "www.githubstatus.com")).toBeNull();
  });

  it("skips malformed entries and links that aren't the provider's", () => {
    const parsed = parseStatuspage(
      {
        components: [
          { id: "ok", name: "Webhooks", status: "partial_outage" },
          { id: "odd", name: "Pages", status: "on_fire" },
          { id: 7, name: "Packages", status: "operational" },
          { id: "blank", name: "  ", status: "operational" },
          "not a component",
        ],
        incidents: [
          {
            id: "i1",
            name: "Disruption\u0007 with some GitHub services",
            status: "investigating",
            impact: "unheard-of",
            started_at: "2026-11-28T04:00:00Z",
            shortlink: "https://example.com/phish",
            incident_updates: [{ body: 42, created_at: "nope" }],
          },
          { id: "i2", name: "No start", status: "investigating" },
        ],
      },
      feed("github"),
      "www.githubstatus.com",
    );
    expect(parsed?.components).toEqual([
      { id: "ok", name: "Webhooks", group: null, state: "partial_outage" },
    ]);
    expect(parsed?.events).toHaveLength(1);
    expect(parsed?.events[0]).toMatchObject({
      title: "Disruption with some GitHub services",
      impact: "none",
      url: null,
      latestUpdate: null,
      components: [],
    });
  });
});

describe("parseGoogleCloud", () => {
  it("reads incidents with their products and locations", () => {
    const parsed = parseGoogleCloud(GOOGLE_CLOUD_INCIDENTS, "status.cloud.google.com", NOW);
    expect(parsed?.components).toEqual([]);
    expect(parsed?.events).toHaveLength(3);
    const first = parsed?.events[0];
    expect(first).toMatchObject({
      id: "Xs2XTHzAVC9YnafnPyzj",
      kind: "incident",
      impact: "major",
      status: "resolved",
      startedAt: "2026-10-20T06:00:00.000Z",
      endedAt: "2026-10-20T12:08:00.000Z",
      url: "https://status.cloud.google.com/incidents/Xs2XTHzAVC9YnafnPyzj",
    });
    expect(first?.components).toContain("Cloud Run");
    expect(first?.locations).toContain("europe-west2");
  });

  it("leaves out resolved incidents older than 90 days, but keeps open ones", () => {
    const later = Date.parse("2027-01-10T00:00:00Z");
    const ids = parseGoogleCloud(
      GOOGLE_CLOUD_INCIDENTS,
      "status.cloud.google.com",
      later,
    )?.events.map((event) => event.id);
    expect(ids).toEqual(["Xs2XTHzAVC9YnafnPyzj"]);
    const open = parseGoogleCloud(
      [{ id: "old", external_desc: "Still going", begin: "2026-01-01T00:00:00Z", end: null }],
      "status.cloud.google.com",
      later,
    );
    expect(open?.events[0]).toMatchObject({ id: "old", status: "ongoing", endedAt: null });
  });

  it("refuses something that isn't a list, and drops odd links", () => {
    expect(parseGoogleCloud({}, "status.cloud.google.com", NOW)).toBeNull();
    const parsed = parseGoogleCloud(
      [{ id: "x", external_desc: "Odd", begin: "2026-11-27T00:00:00Z", uri: "../../evil" }],
      "status.cloud.google.com",
      NOW,
    );
    expect(parsed?.events[0]?.url).toBeNull();
  });
});

describe("cleanText", () => {
  it("removes control characters, keeps newlines, and caps the length", () => {
    expect(cleanText(" a\u0000b\nc ", 10)).toBe("ab\nc");
    expect(cleanText("abcdefghij", 5)).toBe("abcd…");
    expect(cleanText(5, 10)).toBeNull();
    expect(cleanText("   ", 10)).toBeNull();
  });
});
