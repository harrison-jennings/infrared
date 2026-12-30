import { describe, expect, it } from "vitest";
import type { IncidentRecord } from "../../shared/api";
import type { CompiledTopology, Heartbeat, Monitor, Project } from "../../shared/topology";
import {
  heartbeatLinks,
  incidentLinks,
  incidentScope,
  registrableDomain,
} from "./incident-context";

function project(
  id: string,
  repository: string,
  pipeline: "workers-builds" | "github-actions",
): Project {
  return {
    id,
    label: id,
    repository,
    icon: null,
    nodes: [
      {
        id: `${id}-repo`,
        kind: "repository",
        reportedBy: null,
        tool: null,
        providers: [],
        label: id,
        source: null,
      },
      {
        id: `${id}-build`,
        kind: "delivery",
        reportedBy: null,
        tool: null,
        providers: [],
        label: "Build",
        pipeline,
        schedules: [],
        source: null,
      },
      {
        id: `${id}-worker`,
        kind: "runtime",
        reportedBy: null,
        tool: null,
        providers: [],
        label: `${id}-worker`,
        platform: "cloudflare-workers",
        source: null,
      },
      { id: `${id}-site`, kind: "endpoint", label: `${id}.example.com`, monitor: id },
    ],
    edges: [
      { from: `${id}-repo`, to: `${id}-build`, relationship: "deploys-through" },
      { from: `${id}-build`, to: `${id}-worker`, relationship: "deploys" },
      { from: `${id}-worker`, to: `${id}-site`, relationship: "serves" },
    ],
  };
}

function monitor(id: string, url: string, projectId = id): Monitor {
  return {
    id,
    label: id,
    project: projectId,
    url,
    public: null,
    enabled: true,
    method: "GET",
    intervalSeconds: 60,
    timeoutMs: 10_000,
    assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
    incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
  };
}

const topology: CompiledTopology = {
  version: 1,
  hash: "sha256-test",
  maxEnabledMonitors: 12,
  dailyAlertEmailCap: 100,
  alertEmail: { timeZone: "UTC" },
  statusPage: null,
  providers: [],
  privacy: "full",
  cloudflare: { workersDev: null, accountId: null },
  reporters: [],
  heartbeats: [],
  domains: [],
  projects: [
    project("shop", "acme/shop", "workers-builds"),
    project("blog", "acme/blog", "github-actions"),
    project("docs", "acme/shop", "workers-builds"),
  ],
  monitors: [
    monitor("shop", "https://shop.example.com.au/"),
    monitor("blog", "https://blog.example.com.au/"),
    monitor("docs", "https://docs.other.com/"),
  ],
};
const [shop, blog, docs] = topology.monitors as [Monitor, Monitor, Monitor];

function incident(monitorId: string): IncidentRecord {
  return {
    id: `${monitorId}-incident`,
    monitorId,
    status: "open",
    openedAt: "2026-11-22T08:00:00.000Z",
    openingRunId: "2026-11-22T08:00Z",
    firstFailureRunId: "2026-11-22T07:59Z",
    openingReason: "timeout",
    recoveredAt: null,
    recoveryRunId: null,
  };
}

describe("registrableDomain", () => {
  it.each([
    ["www.example.com.au", "example.com.au"],
    ["shop.example.com.au", "example.com.au"],
    ["api.example.com", "example.com"],
  ])("%s → %s", (host, domain) => {
    expect(registrableDomain(host)).toBe(domain);
  });
});

describe("incidentLinks", () => {
  it("links to the Worker's logs and builds, the commits and the site", () => {
    expect(incidentLinks(topology, shop)).toEqual([
      expect.objectContaining({
        kind: "logs",
        url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/shop-worker/production/observability",
      }),
      expect.objectContaining({
        kind: "deploys",
        url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/shop-worker/production/builds",
      }),
      expect.objectContaining({ kind: "commits", url: "https://github.com/acme/shop/commits" }),
      expect.objectContaining({ kind: "site", url: "https://shop.example.com.au/" }),
    ]);
  });

  it("points a GitHub Actions pipeline at the repository's workflow runs", () => {
    expect(incidentLinks(topology, blog).find((link) => link.kind === "deploys")).toMatchObject({
      mark: "actions",
      url: "https://github.com/acme/blog/actions",
    });
  });
});

describe("heartbeatLinks", () => {
  const nightly: Heartbeat = {
    id: "nightly",
    label: "Nightly",
    project: "shop",
    on: "shop-worker",
    reporter: "ci",
    cron: "0 3 * * *",
    timezone: null,
    everyMinutes: null,
    graceMinutes: 15,
    incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 },
  };

  it("links to its Worker's logs and cron triggers, its builds and the commits", () => {
    expect(heartbeatLinks(topology, nightly)).toEqual([
      expect.objectContaining({ kind: "logs" }),
      expect.objectContaining({
        kind: "crons",
        url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/shop-worker/production/settings",
      }),
      expect.objectContaining({ kind: "deploys" }),
      expect.objectContaining({ kind: "commits", url: "https://github.com/acme/shop/commits" }),
    ]);
  });

  it("leaves out cron triggers for one due every so often, and has no site to open", () => {
    const kinds = heartbeatLinks(topology, { ...nightly, cron: null, everyMinutes: 360 }).map(
      (link) => link.kind,
    );
    expect(kinds).toEqual(["logs", "deploys", "commits"]);
  });

  it("points a heartbeat in a GitHub Actions pipeline at its workflow runs", () => {
    expect(heartbeatLinks(topology, { ...nightly, project: "blog", on: "blog-build" })).toEqual([
      expect.objectContaining({ kind: "deploys", url: "https://github.com/acme/blog/actions" }),
      expect.objectContaining({ kind: "commits", url: "https://github.com/acme/blog/commits" }),
    ]);
  });

  it("has nothing for a heartbeat whose project is gone", () => {
    expect(heartbeatLinks(topology, { ...nightly, project: "gone" })).toEqual([]);
  });
});

describe("incidentScope", () => {
  it("is alone when no other monitor had an incident", () => {
    expect(incidentScope(topology, shop, [])).toEqual({
      kind: "alone",
      others: [],
      passing: 2,
      shared: { repository: null, platform: null, domain: null },
    });
  });

  it("names what the affected monitors share", () => {
    const together = incidentScope(topology, shop, [incident("blog")]);
    expect(together).toMatchObject({
      kind: "together",
      passing: 1,
      shared: { repository: null, platform: "Cloudflare Workers", domain: "example.com.au" },
    });
    expect(together.others.map((other) => other.host)).toEqual(["blog.example.com.au"]);
    expect(incidentScope(topology, shop, [incident("docs")]).shared).toEqual({
      repository: "acme/shop",
      platform: "Cloudflare Workers",
      domain: null,
    });
  });

  it("calls it everything when every other enabled monitor failed too", () => {
    expect(incidentScope(topology, shop, [incident("blog"), incident("docs")])).toMatchObject({
      kind: "everything",
      passing: 0,
    });
  });

  it("needs at least three monitors before calling it everything", () => {
    const pair: CompiledTopology = { ...topology, monitors: [shop, blog] };
    expect(incidentScope(pair, shop, [incident("blog")]).kind).toBe("together");
  });

  it("counts a monitor once even with several overlapping incidents", () => {
    expect(incidentScope(topology, docs, [incident("shop"), incident("shop")]).others).toHaveLength(
      1,
    );
  });
});
