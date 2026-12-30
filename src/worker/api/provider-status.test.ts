import { describe, expect, it } from "vitest";
import type { NodeProviderView } from "../../shared/api";
import {
  BUILT_IN_PROVIDER_IDS,
  builtInProvider,
  type ProviderMapping,
  providerDirectory,
} from "../../shared/providers";
import type { FeedStatus, StoredComponent, StoredEvent } from "../db/providers";
import {
  dataCentreViews,
  nodeProviderView,
  type ProviderData,
  providersInUse,
  providerTiles,
} from "./provider-status";

const NOW = Date.parse("2026-11-28T11:00:00Z");
const fresh: FeedStatus = {
  lastReadAt: "2026-11-28T10:58:00Z",
  lastAttemptAt: "2026-11-28T10:58:00Z",
  failures: 0,
  problem: null,
  httpStatus: null,
};
const stale: FeedStatus = { ...fresh, lastReadAt: "2026-11-28T10:40:00Z" };

const component = (
  provider: StoredComponent["provider"],
  name: string,
  state: StoredComponent["state"] = "operational",
): StoredComponent => ({ provider, name, state, changedAt: "2026-11-28T10:40:00Z" });

const event = (overrides: Partial<StoredEvent>): StoredEvent => ({
  provider: "cloudflare",
  id: "e",
  kind: "incident",
  title: "Increased error rates for Workers in some locations",
  impact: "minor",
  status: "identified",
  url: null,
  startedAt: "2026-11-28T10:40:00Z",
  scheduledUntil: null,
  latestUpdate: null,
  latestUpdateAt: null,
  components: ["Workers"],
  locations: [],
  ...overrides,
});

const workers: ProviderMapping = {
  provider: "cloudflare",
  components: ["Workers", "D1"],
  regions: [],
};

const DIRECTORY = providerDirectory(BUILT_IN_PROVIDER_IDS.map((id) => builtInProvider(id)));

function data(overrides: Partial<ProviderData> = {}): ProviderData {
  return {
    directory: DIRECTORY,
    statuses: { cloudflare: fresh, "google-cloud": fresh },
    components: [component("cloudflare", "Workers", "degraded"), component("cloudflare", "D1")],
    events: [event({})],
    now: NOW,
    ...overrides,
  };
}

describe("nodeProviderView", () => {
  it("gives the worst of the node's components, with the events on them", () => {
    const view = nodeProviderView(workers, data());
    expect(view).toMatchObject({
      provider: "cloudflare",
      name: "Cloudflare",
      host: "www.cloudflarestatus.com",
      state: "degraded",
      readAt: "2026-11-28T10:58:00Z",
    });
    expect(view.components).toEqual([
      { name: "Workers", state: "degraded", since: "2026-11-28T10:40:00Z" },
      { name: "D1", state: "operational", since: "2026-11-28T10:40:00Z" },
    ]);
    expect(view.events.map((item) => item.title)).toEqual([
      "Increased error rates for Workers in some locations",
    ]);
  });

  it("leaves out events on other components", () => {
    const view = nodeProviderView(workers, data({ events: [event({ components: ["Pages"] })] }));
    expect(view.events).toEqual([]);
  });

  it("reads Unknown, with no events, when the feed hasn't been read for 15 minutes", () => {
    const view = nodeProviderView(workers, data({ statuses: { cloudflare: stale } }));
    expect(view.state).toBe("unknown");
    expect(view.components.every((item) => item.state === "unknown")).toBe(true);
    expect(view.events).toEqual([]);
  });

  it("judges a Preview's sample feeds as seeded, since nothing reads them there", () => {
    // Seeded an hour ago: last read 2 minutes before the last attempt.
    const seeded: FeedStatus = {
      ...fresh,
      lastReadAt: "2026-11-28T09:58:00Z",
      lastAttemptAt: "2026-11-28T10:00:00Z",
    };
    const unreadable: FeedStatus = { ...seeded, lastReadAt: "2026-11-28T09:42:00Z" };
    expect(nodeProviderView(workers, data({ statuses: { cloudflare: seeded } })).state).toBe(
      "unknown",
    );
    expect(
      nodeProviderView(workers, data({ statuses: { cloudflare: seeded }, preview: true })).state,
    ).toBe("degraded");
    // A feed seeded as failing stays Unknown.
    expect(
      nodeProviderView(workers, data({ statuses: { cloudflare: unreadable }, preview: true }))
        .state,
    ).toBe("unknown");
  });

  it("reads Unknown for a component the feed doesn't list", () => {
    const view = nodeProviderView(
      { provider: "cloudflare", components: ["Workers Typo"], regions: [] },
      data(),
    );
    expect(view.components[0]?.state).toBe("unknown");
  });

  describe("Google Cloud, from incidents", () => {
    const cloudRun: ProviderMapping = {
      provider: "google-cloud",
      components: ["Cloud Run"],
      regions: ["australia-southeast2"],
    };
    const incident = (locations: string[], impact: StoredEvent["impact"] = "major") =>
      event({
        provider: "google-cloud",
        title: "Cloud Run requests failing",
        impact,
        components: ["Cloud Run"],
        locations,
      });

    it("applies incidents in the node's region, or global ones, with the provider's impact", () => {
      expect(
        nodeProviderView(cloudRun, data({ events: [incident(["australia-southeast2"])] })).state,
      ).toBe("partial_outage");
      expect(
        nodeProviderView(cloudRun, data({ events: [incident(["global"], "critical")] })).state,
      ).toBe("major_outage");
    });

    it("leaves out incidents in other regions", () => {
      const view = nodeProviderView(cloudRun, data({ events: [incident(["us-central1"])] }));
      expect(view.state).toBe("operational");
      expect(view.events).toEqual([]);
    });

    it("applies an incident anywhere when the node names no region", () => {
      const anywhere = { ...cloudRun, regions: [] };
      expect(
        nodeProviderView(anywhere, data({ events: [incident(["us-central1"], "minor")] })).state,
      ).toBe("degraded");
    });
  });
});

describe("providerTiles", () => {
  it("gives each provider one tile, across every node that runs on it", () => {
    const degraded = nodeProviderView(workers, data());
    const tiles = providerTiles([
      { id: "a-worker", providerStatus: [degraded] },
      { id: "b-worker", providerStatus: [degraded] },
      { id: "repo", providerStatus: [] },
    ]);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({
      provider: "cloudflare",
      state: "degraded",
      nodes: ["a-worker", "b-worker"],
      affected: ["a-worker", "b-worker"],
      since: "2026-11-28T10:40:00Z",
    });
    expect(tiles[0]?.components.map((entry) => [entry.name, entry.state])).toEqual([
      ["Workers", "degraded"],
      ["D1", "operational"],
    ]);
    // The same event on two nodes is listed once.
    expect(tiles[0]?.events.map((entry) => entry.title)).toEqual([
      "Increased error rates for Workers in some locations",
    ]);
  });

  it("counts only the nodes whose components are affected", () => {
    const degraded = nodeProviderView(workers, data());
    const d1Only = nodeProviderView({ ...workers, components: ["D1"] }, data());
    const tile = providerTiles([
      { id: "a-worker", providerStatus: [degraded] },
      { id: "b-worker", providerStatus: [d1Only] },
    ])[0];
    expect(tile?.nodes).toEqual(["a-worker", "b-worker"]);
    expect(tile?.affected).toEqual(["a-worker"]);
  });

  it("keeps operational providers, with no time and nothing affected", () => {
    const fine = nodeProviderView(
      workers,
      data({
        components: [component("cloudflare", "Workers"), component("cloudflare", "D1")],
        events: [],
      }),
    );
    expect(providerTiles([{ id: "a", providerStatus: [fine] }])[0]).toMatchObject({
      state: "operational",
      affected: [],
      since: null,
      events: [],
    });
  });

  it("puts providers with something to report first, then the rest, each by name", () => {
    const tile = (
      provider: "cloudflare" | "github" | "resend",
      state: "operational" | "degraded",
    ): NodeProviderView => ({
      provider,
      name: { cloudflare: "Cloudflare", github: "GitHub", resend: "Resend" }[provider],
      host: `${provider}.example`,
      mark: null,
      state,
      components: [],
      events: [],
      readAt: null,
    });
    const order = (
      states: Record<"cloudflare" | "github" | "resend", "operational" | "degraded">,
    ) =>
      providerTiles([
        { id: "a", providerStatus: [tile("resend", states.resend)] },
        { id: "b", providerStatus: [tile("github", states.github)] },
        { id: "c", providerStatus: [tile("cloudflare", states.cloudflare)] },
        { id: "d", providerStatus: [tile("github", states.github)] },
      ]).map((entry) => entry.provider);
    expect(
      order({ cloudflare: "operational", github: "operational", resend: "operational" }),
    ).toEqual(["cloudflare", "github", "resend"]);
    expect(order({ cloudflare: "operational", github: "degraded", resend: "degraded" })).toEqual([
      "github",
      "resend",
      "cloudflare",
    ]);
  });

  it("marks a feed that can't be read as unknown on every node, with no events", () => {
    const unknown = nodeProviderView(workers, data({ statuses: {} }));
    expect(providerTiles([{ id: "a", providerStatus: [unknown] }])[0]).toMatchObject({
      state: "unknown",
      affected: ["a"],
      events: [],
    });
  });
});

describe("dataCentreViews", () => {
  it("finds each named data centre by its code, with any event on it", () => {
    const sydney = "Sydney, Australia - (SYD)";
    const views = dataCentreViews(
      [builtInProvider("cloudflare", ["SYD", "PER"])],
      data({
        components: [component("cloudflare", sydney, "maintenance")],
        events: [
          event({ kind: "maintenance", title: "SYD (Sydney) on 2026-11-28", components: [sydney] }),
        ],
      }),
    );
    expect(views[0]).toMatchObject({ code: "SYD", name: sydney, state: "maintenance" });
    expect(views[0]?.events.map((item) => item.title)).toEqual(["SYD (Sydney) on 2026-11-28"]);
    // One the feed doesn't list reads Unknown, under its code.
    expect(views[1]).toMatchObject({ code: "PER", name: "PER", state: "unknown", events: [] });
  });
});

describe("providersInUse", () => {
  it("lists each provider the topology's nodes depend on once", () => {
    expect(
      providersInUse({
        projects: [
          {
            id: "p",
            label: "P",
            repository: "",
            icon: null,
            edges: [],
            nodes: [
              {
                id: "r",
                kind: "repository",
                reportedBy: null,
                tool: null,
                source: null,
                label: "r",
                providers: [{ provider: "github", components: ["Git Operations"], regions: [] }],
              },
              {
                id: "w",
                kind: "runtime",
                reportedBy: null,
                tool: null,
                label: "w",
                platform: "cloudflare-workers",
                source: null,
                providers: [workers],
              },
              {
                id: "x",
                kind: "runtime",
                reportedBy: null,
                tool: null,
                label: "x",
                platform: "cloudflare-workers",
                source: null,
                providers: [workers],
              },
              { id: "e", kind: "endpoint", label: "e" },
            ],
          },
        ],
      }),
    ).toEqual(["github", "cloudflare"]);
  });
});
