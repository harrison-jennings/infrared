import { describe, expect, it } from "vitest";
import type { TopologyNodeView, TopologyProjectView } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type { NodeProviderView } from "../../shared/api";
import { filterEcosystem, isFiltering, NO_FILTER, projectsByStatus, withTrace } from "./filter";

function state(runtimeState: RuntimeState): TopologyNodeView["state"] {
  return {
    runtimeState,
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    since: null,
    recovering: false,
    lastFailureReason: null,
    openIncidentId: null,
    maintenance: null,
  };
}

function project(id: string, label: string, endpointState: RuntimeState): TopologyProjectView {
  return {
    id,
    label,
    repository: `example-org/${id}`,
    icon: null,
    runtimeState: endpointState,
    nodes: [
      {
        id: `${id}-repo`,
        kind: "repository",
        reportedBy: null,
        tool: null,
        source: null,
        providers: [],
        label: id,
        state: null,
        providerStatus: [],
        delivery: null,
        attached: [],
        checks: null,
      },
      {
        id: `${id}-build`,
        kind: "delivery",
        reportedBy: null,
        tool: null,
        source: null,
        providers: [],
        label: "Workers Builds",
        pipeline: "workers-builds",
        schedules: [],
        state: null,
        providerStatus: [],
        delivery: null,
        attached: [],
        checks: null,
      },
      {
        id: `${id}-worker`,
        kind: "runtime",
        reportedBy: null,
        tool: null,
        providers: [],
        label: id,
        platform: "cloudflare-workers",
        source: null,
        state: null,
        providerStatus: [],
        delivery: null,
        attached: [],
        checks: null,
      },
      {
        id: `${id}-site`,
        kind: "endpoint",
        label: `${id}.example.com`,
        monitor: id,
        state: state(endpointState),
        providerStatus: [],
        delivery: null,
        attached: [],
        checks: null,
      },
    ],
    edges: [],
    latestChange: null,
    items: [],
  };
}

const projects = [project("shop", "Shop", "outage"), project("blog", "Blog", "operational")];

describe("filterEcosystem", () => {
  it("keeps everything, undimmed, with no filter", () => {
    const result = filterEcosystem(projects, NO_FILTER);
    expect(result.projects).toHaveLength(2);
    expect(result.dimmed.size).toBe(0);
    expect(isFiltering(NO_FILTER)).toBe(false);
  });

  it("keeps projects with an endpoint in the chosen state and dims the rest of their nodes", () => {
    const result = filterEcosystem(projects, { query: "", status: "outage", provider: null });
    expect(result.projects.map((p) => p.id)).toEqual(["shop"]);
    expect([...result.highlighted]).toEqual(["shop-site"]);
    expect([...result.dimmed].sort()).toEqual(["shop-build", "shop-repo", "shop-worker"]);
  });

  it("matches a project by its name or repository without dimming any of it", () => {
    for (const query of ["blog", "EXAMPLE-ORG/BLOG"]) {
      const result = filterEcosystem(projects, { query, status: "any", provider: null });
      expect(result.projects.map((p) => p.id)).toEqual(["blog"]);
      expect(result.dimmed.size).toBe(0);
      expect(result.highlighted.size).toBe(0);
    }
  });

  it("matches nodes by label, kind or platform, highlighting just those", () => {
    const byHost = filterEcosystem(projects, {
      query: "shop.example",
      status: "any",
      provider: null,
    });
    expect(byHost.projects.map((p) => p.id)).toEqual(["shop"]);
    const byPlatform = filterEcosystem(projects, {
      query: "cloudflare workers",
      status: "any",
      provider: null,
    });
    expect([...byPlatform.highlighted].sort()).toEqual(["blog-worker", "shop-worker"]);
    const byKind = filterEcosystem(projects, { query: "delivery", status: "any", provider: null });
    expect(byKind.highlighted.has("blog-build")).toBe(true);
  });

  it("shows the nodes a provider reports something on, or every node that uses it", () => {
    const github = (state: NodeProviderView["state"]): NodeProviderView => ({
      provider: "github",
      name: "GitHub",
      host: "www.githubstatus.com",
      mark: "github",
      state,
      components: [],
      events: [],
      readAt: null,
    });
    const withGitHub = (states: Record<string, NodeProviderView["state"]>) =>
      projects.map((item) => ({
        ...item,
        nodes: item.nodes.map((node) =>
          states[node.id] === undefined
            ? node
            : { ...node, providerStatus: [github(states[node.id] ?? "operational")] },
        ),
      }));
    const filter = { query: "", status: "any" as const, provider: "github" as const };

    const degraded = filterEcosystem(
      withGitHub({
        "shop-repo": "operational",
        "shop-build": "degraded",
        "blog-repo": "operational",
      }),
      filter,
    );
    expect(degraded.projects.map((p) => p.id)).toEqual(["shop"]);
    expect([...degraded.highlighted]).toEqual(["shop-build"]);

    const fine = filterEcosystem(
      withGitHub({ "shop-repo": "operational", "blog-repo": "operational" }),
      filter,
    );
    expect(fine.projects.map((p) => p.id)).toEqual(["shop", "blog"]);
    expect([...fine.highlighted].sort()).toEqual(["blog-repo", "shop-repo"]);
    expect(isFiltering(filter)).toBe(true);
  });

  it("combines search and status", () => {
    expect(
      filterEcosystem(projects, { query: "blog", status: "outage", provider: null }).projects,
    ).toEqual([]);
  });
});

describe("projectsByStatus", () => {
  it("counts projects with at least one endpoint in each state", () => {
    expect(projectsByStatus(projects)).toEqual({
      outage: 1,
      suspect: 0,
      operational: 1,
      maintenance: 0,
      unknown: 0,
    });
  });
});

describe("withTrace", () => {
  it("lights a change's nodes and fades the rest of its project, leaving other projects alone", () => {
    const traced = withTrace(filterEcosystem(projects, NO_FILTER), {
      project: "shop",
      nodes: new Set(["shop-repo", "shop-build"]),
    });
    expect([...traced.highlighted].sort()).toEqual(["shop-build", "shop-repo"]);
    expect([...traced.dimmed].sort()).toEqual(["shop-site", "shop-worker"]);
    expect(traced.projects).toHaveLength(2);
    expect(withTrace(filterEcosystem(projects, NO_FILTER), null).dimmed.size).toBe(0);
  });
});
