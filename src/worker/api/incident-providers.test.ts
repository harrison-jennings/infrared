import { describe, expect, it } from "vitest";
import type { FeedStatus, StoredEvent } from "../db/providers";
import { BUILT_IN_PROVIDER_IDS, builtInProvider } from "../../shared/providers";
import type { CompiledTopology, Monitor, Project } from "../../shared/topology";
import { incidentProviders, pathMappings, pathNodes, providerWindow } from "./incident-providers";

const project: Project = {
  id: "relay",
  label: "Relay",
  repository: "example-org/relay",
  icon: null,
  nodes: [
    {
      id: "repo",
      kind: "repository",
      reportedBy: null,
      tool: null,
      source: null,
      label: "relay",
      providers: [{ provider: "github", components: ["Git Operations"], regions: [] }],
    },
    {
      id: "deploy",
      kind: "delivery",
      reportedBy: null,
      tool: null,
      source: null,
      label: "Deploy",
      pipeline: "github-actions",
      schedules: [],
      providers: [{ provider: "github", components: ["Actions"], regions: [] }],
    },
    {
      id: "proxy",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "proxy",
      platform: "cloudflare-workers",
      source: null,
      providers: [{ provider: "cloudflare", components: ["Workers"], regions: [] }],
    },
    {
      id: "run",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "Cloud Run",
      platform: "google-cloud-run",
      source: null,
      providers: [
        { provider: "google-cloud", components: ["Cloud Run"], regions: ["australia-southeast2"] },
      ],
    },
    { id: "site", kind: "endpoint", label: "measure.example.com", monitor: "measure" },
    {
      id: "other",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "other",
      platform: "cloudflare-workers",
      source: null,
      providers: [{ provider: "cloudflare", components: ["Pages"], regions: [] }],
    },
  ],
  edges: [
    { from: "repo", to: "deploy", relationship: "deploys-through" },
    { from: "deploy", to: "proxy", relationship: "deploys" },
    { from: "proxy", to: "run", relationship: "proxies-to" },
    { from: "proxy", to: "site", relationship: "serves" },
  ],
};

const monitor = { id: "measure", project: "relay" } as Monitor;
const topology = {
  projects: [project],
  providers: BUILT_IN_PROVIDER_IDS.map((id) => builtInProvider(id)),
} as unknown as CompiledTopology;

const OPENED = "2026-11-28T10:43:00.000Z";
const RECOVERED = "2026-11-28T11:14:00.000Z";
const NOW = Date.parse("2026-11-28T12:00:00Z");
const window = providerWindow(OPENED, RECOVERED, NOW);

const read: FeedStatus = {
  lastReadAt: "2026-11-28T11:58:00.000Z",
  lastAttemptAt: "2026-11-28T11:58:00.000Z",
  failures: 0,
  problem: null,
  httpStatus: null,
  firstReadAt: "2026-11-01T00:00:00.000Z",
  gapSince: null,
};
const statuses = { cloudflare: read, github: read, "google-cloud": read };

const event = (overrides: Partial<StoredEvent & { endedAt: string | null }>) => ({
  provider: "cloudflare" as const,
  id: "e",
  kind: "incident" as const,
  title: "Increased error rates for Workers in some locations",
  impact: "minor" as const,
  status: "resolved",
  url: "https://www.cloudflarestatus.com/incidents/e",
  startedAt: "2026-11-28T10:40:00.000Z",
  scheduledUntil: null,
  latestUpdate: null,
  latestUpdateAt: null,
  components: ["Workers"],
  locations: [],
  endedAt: "2026-11-28T11:31:00.000Z",
  ...overrides,
});

describe("pathNodes", () => {
  it("follows the endpoint upstream, and into what its runtime proxies to", () => {
    expect(
      pathNodes(project, "site")
        .map((node) => node.id)
        .sort(),
    ).toEqual(["deploy", "proxy", "repo", "run"].sort());
  });
});

describe("pathMappings", () => {
  it("merges each provider's components across the path", () => {
    const merged = pathMappings(pathNodes(project, "site"));
    expect(merged.find((mapping) => mapping.provider === "github")?.components.sort()).toEqual([
      "Actions",
      "Git Operations",
    ]);
    expect(merged.find((mapping) => mapping.provider === "google-cloud")?.regions).toEqual([
      "australia-southeast2",
    ]);
  });
});

describe("providerWindow", () => {
  it("starts 30 minutes before the incident opened and ends when it recovered, or now", () => {
    expect(window).toEqual({ from: "2026-11-28T10:13:00.000Z", to: RECOVERED });
    expect(providerWindow(OPENED, null, NOW).to).toBe("2026-11-28T12:00:00.000Z");
  });
});

describe("incidentProviders", () => {
  const view = (data: Partial<Parameters<typeof incidentProviders>[3]> = {}) =>
    incidentProviders(topology, monitor, window, {
      statuses,
      events: [],
      gaps: [],
      now: NOW,
      ...data,
    });

  it("lists events on the path, with the components they affected there", () => {
    const result = view({
      events: [
        event({}),
        event({ id: "pages", components: ["Pages"], title: "Pages builds delayed" }),
        event({
          provider: "google-cloud",
          id: "gcp-us",
          components: ["Cloud Run"],
          locations: ["us-central1"],
          title: "Cloud Run in Iowa",
        }),
        event({
          provider: "google-cloud",
          id: "gcp-global",
          components: ["Cloud Run"],
          locations: ["global"],
          title: "Cloud Run everywhere",
        }),
      ],
    });
    expect(result?.events.map((item) => [item.title, item.pathComponents])).toEqual([
      ["Increased error rates for Workers in some locations", ["Workers"]],
      ["Cloud Run everywhere", ["Cloud Run"]],
    ]);
    expect(result?.events[0]).toMatchObject({
      name: "Cloudflare",
      endedAt: "2026-11-28T11:31:00.000Z",
    });
  });

  it("says what it checked, and nothing more when every feed was read throughout", () => {
    const result = view();
    expect(result?.checked.map((item) => item.name)).toEqual([
      "Cloudflare",
      "GitHub",
      "Google Cloud",
    ]);
    expect(result).toMatchObject({ events: [], unread: [], readingSince: null, expired: false });
  });

  it("names feeds that went unread during the incident, from when they read Unknown", () => {
    const result = view({
      gaps: [
        {
          provider: "github",
          startedAt: "2026-11-28T10:30:00.000Z",
          endedAt: "2026-11-28T11:00:00.000Z",
        },
      ],
      statuses: { ...statuses, "google-cloud": { ...read, gapSince: "2026-11-28T10:50:00.000Z" } },
    });
    expect(result?.unread).toEqual([
      {
        provider: "github",
        name: "GitHub",
        from: "2026-11-28T10:45:00.000Z",
        to: "2026-11-28T11:00:00.000Z",
      },
      {
        provider: "google-cloud",
        name: "Google Cloud",
        from: "2026-11-28T11:05:00.000Z",
        to: null,
      },
    ]);
  });

  it("says when reading began after the incident, or never began", () => {
    const late = { ...read, firstReadAt: "2026-11-28T11:00:00.000Z" };
    expect(view({ statuses: { ...statuses, github: late } })?.readingSince).toBe(
      "2026-11-28T11:00:00.000Z",
    );
    expect(view({ statuses: {} })?.readingSince).toBe("2026-11-28T12:00:00.000Z");
  });

  it("says when events from then are no longer kept", () => {
    expect(view({ now: Date.parse("2027-03-01T00:00:00Z") })?.expired).toBe(true);
  });

  it("has nothing to say for a monitor without an endpoint", () => {
    expect(
      incidentProviders(topology, { id: "gone", project: "relay" } as Monitor, window, {
        statuses,
        events: [],
        gaps: [],
        now: NOW,
      }),
    ).toBeNull();
  });
});
