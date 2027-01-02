import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { ABSOLUTE_MAX_ENABLED_MONITORS, SAFEGUARDS } from "../../src/shared/budget.ts";
import { TOOL_MARKS } from "../../src/shared/topology.ts";
import {
  canonicalJson,
  compileTopology,
  MAX_ICON_BYTES,
  TopologyValidationError,
} from "./compile.ts";

type Source = Record<string, unknown> & {
  safety?: { maxEnabledMonitors?: number; dailyAlertEmailCap?: number };
  projects: (Record<string, unknown> & {
    id: string;
    nodes: Record<string, unknown>[];
    edges: Record<string, unknown>[];
  })[];
  monitors: (Record<string, unknown> & { assertion: Record<string, unknown> })[];
};

/** A minimal valid topology: one project, one monitored endpoint. */
function baseTopology(): Source {
  return {
    version: 1,
    projects: [
      {
        id: "site",
        label: "Site",
        repository: "example-org/site",
        nodes: [
          { id: "site-repo", kind: "repository", label: "site" },
          {
            id: "site-build",
            kind: "delivery",
            label: "Workers Builds",
            pipeline: "workers-builds",
          },
          {
            id: "site-worker",
            kind: "runtime",
            label: "site",
            platform: "cloudflare-workers",
          },
          { id: "site-endpoint", kind: "endpoint", label: "www.example.com", monitor: "site-home" },
        ],
        edges: [
          { from: "site-repo", to: "site-build", relationship: "deploys-through" },
          { from: "site-build", to: "site-worker", relationship: "deploys" },
          { from: "site-worker", to: "site-endpoint", relationship: "serves" },
        ],
      },
    ],
    monitors: [
      {
        id: "site-home",
        label: "Site home",
        project: "site",
        url: "https://www.example.com/",
        assertion: { type: "html", selector: "title", equals: "Site home", maxBytes: 4096 },
      },
    ],
  };
}

/** Adds `count` extra monitors, each attached to its own endpoint node. */
function withExtraMonitors(source: Source, count: number): Source {
  const project = source.projects[0];
  if (project === undefined) throw new Error("base topology has no project");
  for (let index = 0; index < count; index++) {
    const id = `extra-${String(index)}`;
    project.nodes.push({ id: `${id}-endpoint`, kind: "endpoint", label: id, monitor: id });
    source.monitors.push({
      id,
      label: id,
      project: "site",
      url: `https://${id}.example.com/`,
      assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
    });
  }
  return source;
}

function compile(source: Source, options = {}) {
  return compileTopology(stringify(source), options);
}

function issuesFor(source: Source | string, options = {}): readonly string[] {
  try {
    compileTopology(typeof source === "string" ? source : stringify(source), options);
  } catch (error) {
    if (error instanceof TopologyValidationError) return error.issues;
    throw error;
  }
  throw new Error("expected the topology to be rejected");
}

function firstMonitor(source: Source) {
  const monitor = source.monitors[0];
  if (monitor === undefined) throw new Error("base topology has no monitor");
  return monitor;
}

function firstProject(source: Source) {
  const project = source.projects[0];
  if (project === undefined) throw new Error("base topology has no project");
  return project;
}

/** Reads icons from the repository's public/icons, as the build does. */
function readRepositoryIcon(fileName: string): Buffer | null {
  const path = `public/icons/${fileName}`;
  return existsSync(path) ? readFileSync(path) : null;
}

/** An icon reader backed by an in-memory set of files. */
function iconFiles(files: Record<string, string | Buffer>) {
  return {
    readIcon: (fileName: string) => {
      const file = files[fileName];
      if (file === undefined) return null;
      return typeof file === "string" ? Buffer.from(file) : file;
    },
  };
}

const PLAIN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#123"/></svg>';

describe("compileTopology", () => {
  it("compiles the demo topology, with every icon present and safe", () => {
    const topology = compileTopology(readFileSync("config/topology.demo.yml", "utf8"), {
      readIcon: readRepositoryIcon,
    });
    expect(topology.monitors.map((monitor) => monitor.id)).toEqual([
      "atlas-site",
      "design-system",
      "inkwell",
      "compass-docs",
      "sandbox",
      "relay",
      "pantry-api",
    ]);
    expect(topology.monitors.every((monitor) => monitor.enabled)).toBe(true);
  });

  it("compiles the example topology", () => {
    expect(() =>
      compileTopology(readFileSync("config/topology.example.yml", "utf8")),
    ).not.toThrow();
  });

  function nodes(source: Source) {
    return firstProject(source).nodes;
  }
  function node(compiled: ReturnType<typeof compile>, id: string) {
    return compiled.projects[0]?.nodes.find((candidate) => candidate.id === id);
  }

  describe("provider status", () => {
    it("resolves each node's providers from its platform's defaults", () => {
      const compiled = compile(baseTopology());
      expect(node(compiled, "site-repo")).toMatchObject({
        providers: [
          { provider: "github", components: ["Git Operations", "Pull Requests"], regions: [] },
        ],
      });
      expect(node(compiled, "site-build")).toMatchObject({
        providers: [
          { provider: "cloudflare", components: ["Workers Builds"], regions: [] },
          { provider: "github", components: ["Webhooks", "Git Operations"], regions: [] },
        ],
      });
      expect(node(compiled, "site-worker")).toMatchObject({
        providers: [
          {
            provider: "cloudflare",
            components: ["Workers", "Workers Assets", "D1", "Workers KV"],
            regions: [],
          },
        ],
      });
      expect(node(compiled, "site-endpoint")).not.toHaveProperty("providers");
    });

    it("lets a node replace its defaults, or show none", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[2] ?? {}, {
        providers: [{ provider: "cloudflare", components: ["Workers", "Queues"] }],
      });
      Object.assign(nodes(source)[0] ?? {}, { providers: [] });
      const compiled = compile(source);
      expect(node(compiled, "site-worker")).toMatchObject({
        providers: [{ provider: "cloudflare", components: ["Workers", "Queues"], regions: [] }],
      });
      expect(node(compiled, "site-repo")).toMatchObject({ providers: [] });
    });

    it("narrows Google Cloud to regions, and refuses regions anywhere else", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[2] ?? {}, {
        platform: "google-cloud-run",
        providers: [
          {
            provider: "google-cloud",
            components: ["Cloud Run"],
            regions: ["australia-southeast2"],
          },
        ],
      });
      expect(node(compile(source), "site-worker")).toMatchObject({
        providers: [
          {
            provider: "google-cloud",
            components: ["Cloud Run"],
            regions: ["australia-southeast2"],
          },
        ],
      });

      Object.assign(nodes(source)[2] ?? {}, {
        providers: [
          { provider: "cloudflare", components: ["Workers"], regions: ["australia-southeast2"] },
          { provider: "cloudflare", components: ["D1"] },
        ],
      });
      expect(issuesFor(source)).toEqual([
        'Node "site-worker" gives regions for "cloudflare"; only Google Cloud has regions',
        'Node "site-worker" lists provider "cloudflare" more than once',
      ]);
    });

    it("refuses unknown providers and providers on endpoints", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[2] ?? {}, {
        providers: [{ provider: "aws", components: ["EC2"] }],
      });
      Object.assign(nodes(source)[3] ?? {}, { providers: [] });
      expect(issuesFor(source).length).toBeGreaterThan(0);
    });

    it("compiles the data centres to show, by code", () => {
      const source = baseTopology();
      source.providers = { cloudflare: { locations: ["SYD", "MEL"] } };
      const cloudflare = compile(source).providers.find((provider) => provider.id === "cloudflare");
      expect(cloudflare?.locations).toEqual(["SYD", "MEL"]);
      source.providers = { cloudflare: { locations: ["Sydney"] } };
      expect(issuesFor(source).length).toBeGreaterThan(0);
    });
  });

  describe("sources", () => {
    function withSources(source: Source, repo: unknown, build: unknown): Source {
      const project = firstProject(source);
      const [repoNode, buildNode] = project.nodes;
      if (repoNode === undefined || buildNode === undefined) throw new Error("no nodes");
      if (repo !== undefined) repoNode.source = repo;
      if (build !== undefined) buildNode.source = build;
      return source;
    }

    it("leaves nodes without a source unread, with full privacy and no workers.dev subdomain", () => {
      const compiled = compile(baseTopology());
      expect(node(compiled, "site-repo")).toMatchObject({ source: null });
      expect(node(compiled, "site-build")).toMatchObject({ source: null });
      expect(compiled.privacy).toBe("full");
      expect(compiled.cloudflare).toEqual({ workersDev: null, accountId: null });
    });

    it("resolves a GitHub source against its project's repository", () => {
      const source = withSources(
        baseTopology(),
        { connector: "github" },
        { connector: "github", worker: "site" },
      );
      source.cloudflare = { workersDev: "example" };
      source.privacy = "minimal";
      const compiled = compile(source);
      expect(node(compiled, "site-repo")).toMatchObject({
        source: {
          connector: "github",
          repository: "example-org/site",
          worker: null,
          workflow: null,
        },
      });
      expect(node(compiled, "site-build")).toMatchObject({
        source: {
          connector: "github",
          repository: "example-org/site",
          worker: "site",
          workflow: null,
        },
      });
      expect(compiled.privacy).toBe("minimal");
      expect(compiled.cloudflare).toEqual({ workersDev: "example", accountId: null });
    });

    it("refuses a source that doesn't match its node", () => {
      expect(
        issuesFor(withSources(baseTopology(), { connector: "github", worker: "site" }, undefined)),
      ).toContain(
        `Node "site-repo" is a repository; its source can't name a worker, workflow or project`,
      );
      expect(issuesFor(withSources(baseTopology(), undefined, { connector: "github" }))).toContain(
        'Node "site-build" reads Workers Builds; name its worker',
      );
      expect(
        issuesFor(
          withSources(baseTopology(), undefined, { connector: "github", workflow: "deploy.yml" }),
        ),
      ).toEqual([
        'Node "site-build" reads Workers Builds; name its worker',
        'Node "site-build" reads Workers Builds; a workflow is for GitHub Actions deliveries',
      ]);
    });

    it("reads a repository's named checks and ignored workflows, empty by default", () => {
      const compiled = compile(
        withSources(
          baseTopology(),
          { connector: "github", checks: ["deployed.yml"], ignore: ["labeler.yml"] },
          { connector: "github", worker: "site" },
        ),
      );
      expect(node(compiled, "site-repo")).toMatchObject({
        source: { checks: ["deployed.yml"], ignore: ["labeler.yml"] },
      });
      expect(node(compiled, "site-build")).toMatchObject({ source: { checks: [], ignore: [] } });
    });

    it("refuses a workflow that's both a check and ignored, or a delivery's too, and lists on a delivery", () => {
      expect(
        issuesFor(
          withSources(
            baseTopology(),
            {
              connector: "github",
              checks: ["deployed.yml"],
              ignore: ["deployed.yml"],
            },
            undefined,
          ),
        ),
      ).toEqual(['Node "site-repo" both checks and ignores "deployed.yml"; choose one']);
      const delivery = withSources(
        baseTopology(),
        { connector: "github", checks: ["deploy.yml"] },
        { connector: "github", workflow: "deploy.yml" },
      );
      const build = firstProject(delivery).nodes[1];
      if (build !== undefined) build.pipeline = "github-actions";
      expect(issuesFor(delivery)).toEqual([
        'Workflow "deploy.yml" is a delivery\'s in "site"; it can\'t also be a check or ignored',
      ]);
      expect(
        issuesFor(
          withSources(baseTopology(), undefined, {
            connector: "github",
            worker: "site",
            ignore: ["ci.yml"],
          }),
        ),
      ).toEqual(['Node "site-build" is a delivery; checks and ignore belong on its repository']);
    });

    it("reads a Worker for a Cloudflare runtime, within the topology's account", () => {
      const source = baseTopology();
      const runtime = firstProject(source).nodes.find((candidate) => candidate.kind === "runtime");
      if (runtime?.kind !== "runtime") throw new Error("no runtime");
      runtime.source = { connector: "cloudflare", worker: "site" };
      expect(issuesFor(source)).toEqual([
        "Runtimes name Cloudflare Workers; give the account as cloudflare.accountId",
      ]);
      source.cloudflare = { accountId: "0123456789abcdef0123456789abcdef" };
      const compiled = compile(source);
      expect(node(compiled, "site-worker")).toMatchObject({
        source: { connector: "cloudflare", worker: "site" },
      });
      expect(compiled.cloudflare).toEqual({
        workersDev: null,
        accountId: "0123456789abcdef0123456789abcdef",
      });
      runtime.platform = "google-cloud-run";
      expect(issuesFor(source)).toContain(
        'Node "site-worker" runs on google-cloud-run; a Cloudflare source is for Workers',
      );
    });

    it("refuses a GitHub Actions delivery without its workflow file", () => {
      const source = withSources(baseTopology(), undefined, { connector: "github", worker: "x" });
      const build = firstProject(source).nodes[1];
      if (build !== undefined) build.pipeline = "github-actions";
      expect(issuesFor(source)).toEqual([
        'Node "site-build" reads GitHub Actions; name its workflow file',
        'Node "site-build" reads GitHub Actions; a worker is for Workers Builds deliveries',
      ]);
    });

    it("refuses one Worker read by two deliveries, and a repository read twice", () => {
      const source = withSources(
        baseTopology(),
        { connector: "github" },
        { connector: "github", worker: "site" },
      );
      const project = firstProject(source);
      project.nodes.push(
        { id: "site-repo-2", kind: "repository", label: "again", source: { connector: "github" } },
        {
          id: "site-build-2",
          kind: "delivery",
          label: "Again",
          pipeline: "workers-builds",
          source: { connector: "github", worker: "site" },
        },
      );
      expect(issuesFor(source)).toEqual([
        'Worker "site" is read by more than one delivery in "site"',
        'Project "site" reads its repository from 2 nodes (site-repo, site-repo-2); one is enough',
      ]);
    });

    it("refuses another connector, a workflow outside .github/workflows and a bad subdomain", () => {
      const other = withSources(baseTopology(), { connector: "gitlab" }, undefined);
      expect(issuesFor(other).length).toBeGreaterThan(0);
      const path = withSources(baseTopology(), undefined, {
        connector: "github",
        workflow: "../deploy.yml",
      });
      expect(issuesFor(path).length).toBeGreaterThan(0);
      const subdomain = baseTopology();
      subdomain.cloudflare = { workersDev: "Example.workers.dev" };
      expect(issuesFor(subdomain).length).toBeGreaterThan(0);
    });
  });

  describe("status pages to read", () => {
    const ids = (source: Source) => compile(source).providers.map((provider) => provider.id);

    it("reads the built-in providers the nodes or infrared itself depend on", () => {
      const compiled = compile(baseTopology());
      expect(compiled.providers.map((provider) => provider.id)).toEqual([
        "cloudflare",
        "github",
        "resend",
      ]);
      expect(compiled.providers[0]).toMatchObject({
        feedUrl: "https://www.cloudflarestatus.com/api/v2/summary.json",
        format: "statuspage",
        mark: "cloudflare",
        locations: [],
      });
    });

    it("reads npm only when a node depends on it, with its mark", () => {
      const source = baseTopology();
      expect(ids(source)).not.toContain("npm");
      Object.assign(nodes(source)[1] ?? {}, {
        providers: [{ provider: "npm", components: ["Package publishing"] }],
      });
      expect(compile(source).providers.find((provider) => provider.id === "npm")).toMatchObject({
        name: "npm",
        host: "status.npmjs.org",
        feedUrl: "https://status.npmjs.org/api/v2/summary.json",
        format: "statuspage",
        mark: "npm",
      });
    });

    it("builds a provider declared with its built-in status page as the built-in one, and warns", () => {
      const source = baseTopology();
      source.providers = {
        npm: {
          name: "npm registry",
          statuspage: "https://status.npmjs.org/",
          groups: ["Registry"],
        },
      };
      Object.assign(nodes(source)[1] ?? {}, {
        providers: [{ provider: "npm", components: ["Package publishing"] }],
      });
      const warnings: string[] = [];
      const compiled = compile(source, { warn: (message: string) => warnings.push(message) });
      expect(warnings).toEqual([
        'Provider "npm" is built in, so its entry under providers is ignored and can be removed',
      ]);
      const npm = compiled.providers.filter((provider) => provider.id === "npm");
      expect(npm).toEqual([
        expect.objectContaining({ name: "npm", mark: "npm", serviceGroups: null }),
      ]);
      // Without a node depending on it, the entry reads nothing.
      const unused = baseTopology();
      unused.providers = source.providers;
      expect(ids(unused)).not.toContain("npm");
    });

    it("reads Google Cloud only when a node depends on it", () => {
      const source = baseTopology();
      expect(ids(source)).not.toContain("google-cloud");
      Object.assign(nodes(source)[2] ?? {}, { platform: "google-cloud-run" });
      expect(ids(source)).toContain("google-cloud");
    });

    it("names Vercel and Netlify platforms and pipelines, with their default components", () => {
      const source = baseTopology();
      expect(ids(source)).not.toContain("vercel");
      expect(ids(source)).not.toContain("netlify");
      Object.assign(nodes(source)[1] ?? {}, { label: "Vercel", pipeline: "vercel" });
      Object.assign(nodes(source)[2] ?? {}, { platform: "netlify" });
      const compiled = compile(source);
      expect(compiled.providers.map((provider) => provider.id)).toEqual([
        "cloudflare",
        "github",
        "resend",
        "vercel",
        "netlify",
      ]);
      expect(compiled.providers[3]).toMatchObject({
        feedUrl: "https://www.vercel-status.com/api/v2/summary.json",
        mark: "vercel",
        ignoredGroups: ["CDN", "Secure Compute", "v0"],
        locations: [],
      });
      expect(node(compiled, "site-build")).toMatchObject({
        pipeline: "vercel",
        tool: null,
        providers: [
          {
            provider: "vercel",
            components: ["Builds", "Git Integrations", "Deploy Hooks"],
            regions: [],
          },
          { provider: "github", components: ["Webhooks"], regions: [] },
        ],
      });
      expect(node(compiled, "site-worker")).toMatchObject({
        platform: "netlify",
        providers: [
          {
            provider: "netlify",
            components: [
              "Standard Edge Network",
              "Origin Servers",
              "Netlify Functions",
              "Edge Functions",
            ],
            regions: [],
          },
        ],
      });
    });

    it("reads Vercel's data centres the topology names, even with no node on Vercel", () => {
      const source = baseTopology();
      source.providers = { vercel: { locations: ["SYD1"] } };
      expect(compile(source).providers.at(-1)).toMatchObject({
        id: "vercel",
        locations: ["SYD1"],
      });
      source.providers = { vercel: { locations: ["SYD"] } };
      expect(issuesFor(source).length).toBeGreaterThan(0);
    });

    it("refuses declaring Vercel or Netlify with another status page, since they're built in", () => {
      const source = baseTopology();
      source.providers = {
        netlify: { name: "Netlify", statuspage: "https://status.example.com" },
      };
      expect(issuesFor(source)).toEqual([
        'Provider "netlify" is built in and can\'t be declared with another status page',
      ]);
      // Vercel's entry holds its data centres, so the schema refuses a status page there.
      source.providers = {
        vercel: { name: "Vercel", statuspage: "https://www.vercel-status.com" },
      };
      expect(issuesFor(source).length).toBeGreaterThan(0);
    });

    it("refuses a GitHub source on a Netlify delivery, which no connector reads yet", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[1] ?? {}, {
        pipeline: "netlify",
        source: { connector: "github" },
      });
      expect(issuesFor(source)).toEqual([
        'Node "site-build" runs on Netlify, which no connector reads yet; report it or leave out its source',
      ]);
    });

    it("reads a Vercel delivery through GitHub, by Vercel project when it names one", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[1] ?? {}, {
        pipeline: "vercel",
        source: { connector: "github" },
      });
      expect(compile(source).projects[0]?.nodes[1]).toMatchObject({
        pipeline: "vercel",
        source: { connector: "github", worker: null, workflow: null, project: null },
      });
      Object.assign(nodes(source)[1] ?? {}, {
        source: { connector: "github", project: "site-web" },
      });
      expect(compile(source).projects[0]?.nodes[1]).toMatchObject({
        source: { project: "site-web" },
      });
    });

    it("refuses a Vercel source naming a worker or workflow, and a project on any other delivery", () => {
      const vercel = baseTopology();
      Object.assign(nodes(vercel)[1] ?? {}, {
        pipeline: "vercel",
        source: { connector: "github", workflow: "deploy.yml" },
      });
      expect(issuesFor(vercel)).toEqual([
        `Node "site-build" reads Vercel; its source can't name a worker or workflow`,
      ]);
      const builds = baseTopology();
      Object.assign(nodes(builds)[1] ?? {}, {
        source: { connector: "github", worker: "site", project: "site-web" },
      });
      expect(issuesFor(builds)).toEqual([
        `Node "site-build" doesn't run on Vercel; a project is for Vercel deliveries`,
      ]);
    });

    it("needs each of a project's Vercel deliveries to name its own Vercel project", () => {
      const source = baseTopology();
      const build = nodes(source)[1];
      Object.assign(build ?? {}, { pipeline: "vercel", source: { connector: "github" } });
      nodes(source).push({ ...build, id: "site-docs-build", label: "Docs" });
      expect(issuesFor(source)).toContain(
        'Project "site" reads 2 Vercel deliveries; name each one\'s Vercel project',
      );
      Object.assign(build ?? {}, { source: { connector: "github", project: "site-web" } });
      Object.assign(nodes(source).at(-1) ?? {}, {
        source: { connector: "github", project: "site-web" },
      });
      expect(issuesFor(source)).toContain(
        'Vercel project "site-web" is read by more than one delivery in "site"',
      );
    });

    it("reads a declared Statuspage provider, which nodes can depend on", () => {
      const source = baseTopology();
      source.providers = {
        render: { name: "Render", statuspage: "https://status.render.com/" },
      };
      Object.assign(nodes(source)[2] ?? {}, {
        providers: [{ provider: "render", components: ["Static Sites"] }],
      });
      const compiled = compile(source);
      expect(compiled.providers.at(-1)).toEqual({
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
      });
      expect(node(compiled, "site-worker")).toMatchObject({
        providers: [{ provider: "render", components: ["Static Sites"], regions: [] }],
      });
    });

    it("refuses a node depending on a provider that isn't built in or declared", () => {
      const source = baseTopology();
      Object.assign(nodes(source)[2] ?? {}, {
        providers: [{ provider: "render", components: ["Static Sites"] }],
      });
      expect(issuesFor(source)).toEqual([
        'Node "site-worker" references unknown provider "render"',
      ]);
    });

    it("refuses redeclaring a built-in provider, and status pages that aren't public hosts", () => {
      const declare = (providers: Record<string, unknown>) => {
        const source = baseTopology();
        source.providers = providers;
        return issuesFor(source);
      };
      expect(
        declare({ github: { name: "GitHub", statuspage: "https://status.example.com" } }),
      ).toEqual(['Provider "github" is built in and can\'t be declared with another status page']);
      expect(declare({ local: { name: "Local", statuspage: "https://localhost" } })).toEqual([
        'Provider "local" statuspage must be a public host name',
      ]);
      expect(declare({ ip: { name: "IP", statuspage: "https://10.0.0.1" } })).toEqual([
        'Provider "ip" statuspage must be a host name, not an IP address',
      ]);
      // The schema refuses plain HTTP, paths, ports and credentials.
      for (const statuspage of [
        "http://status.example.com",
        "https://status.example.com/api/v2/summary.json",
        "https://status.example.com:8443",
        "https://user@status.example.com",
      ]) {
        expect(declare({ example: { name: "Example", statuspage } }).length).toBeGreaterThan(0);
      }
      expect(
        declare({
          one: { name: "One", statuspage: "https://status.example.com" },
          two: { name: "Two", statuspage: "https://status.example.com/" },
        }),
      ).toEqual(['Providers "one" and "two" use the same status page']);
    });
  });

  describe("the public status page", () => {
    function withPage(
      source: Source,
      page: Record<string, unknown> = { title: "example.com" },
    ): Source {
      source.statusPage = page;
      return source;
    }

    it("keeps monitors off the page unless they have a public block", () => {
      const compiled = compile(baseTopology());
      expect(compiled.statusPage).toBeNull();
      expect(compiled.monitors[0]?.public).toBeNull();
    });

    it("compiles the page's settings and a monitor's listing, with defaults", () => {
      const source = withPage(baseTopology());
      firstMonitor(source).public = { name: "Website" };
      const compiled = compile(source);
      expect(compiled.statusPage).toEqual({
        title: "example.com",
        link: null,
        icon: null,
        timeZone: "UTC",
        profiles: [],
      });
      expect(compiled.monitors[0]?.public).toEqual({ name: "Website", group: null, link: null });
    });

    it("keeps links, groups, profiles and the time zone", () => {
      const source = withPage(baseTopology(), {
        title: "example.com",
        link: "https://www.example.com/",
        timeZone: "Australia/Sydney",
        profiles: [{ platform: "github", url: "https://github.com/example" }],
      });
      firstMonitor(source).public = {
        name: "Website",
        group: "Sites",
        link: "https://www.example.com/",
      };
      const compiled = compile(source);
      expect(compiled.statusPage?.profiles).toEqual([
        { platform: "github", url: "https://github.com/example" },
      ]);
      expect(compiled.statusPage?.timeZone).toBe("Australia/Sydney");
      expect(compiled.monitors[0]?.public).toEqual({
        name: "Website",
        group: "Sites",
        link: "https://www.example.com/",
      });
    });

    it.each([
      [
        "a public monitor without a page",
        (source: Source) => {
          firstMonitor(source).public = { name: "Website" };
        },
        "no statusPage",
      ],
      [
        "an unknown time zone",
        (source: Source) => {
          withPage(source, { title: "x", timeZone: "Mars/Olympus" });
        },
        "isn't a known IANA time zone",
      ],
      [
        "a plain HTTP link",
        (source: Source) => {
          withPage(source);
          firstMonitor(source).public = { name: "Website", link: "http://www.example.com/" };
        },
        "public link must use HTTPS",
      ],
      [
        "a profile that isn't HTTPS",
        (source: Source) => {
          withPage(source, {
            title: "x",
            profiles: [{ platform: "linkedin", url: "http://example.com/" }],
          });
        },
        "statusPage profile 1 URL must use HTTPS",
      ],
      [
        "an unknown profile platform",
        (source: Source) => {
          withPage(source, {
            title: "x",
            profiles: [{ platform: "myspace", url: "https://example.com/" }],
          });
        },
        "/statusPage/profiles/0/platform",
      ],
      [
        "a disabled public monitor",
        (source: Source) => {
          withPage(source);
          firstMonitor(source).enabled = false;
          firstMonitor(source).public = { name: "Website" };
        },
        "only enabled monitors can be public",
      ],
      [
        "the same name twice in a group",
        (source: Source) => {
          withExtraMonitors(withPage(source), 1);
          firstMonitor(source).public = { name: "Website", group: "Sites" };
          const extra = source.monitors[1];
          if (extra !== undefined) extra.public = { name: "Website", group: "Sites" };
        },
        'Public name "Website" is used twice in group "Sites"',
      ],
    ])("refuses %s", (_name, change, expected) => {
      const source = baseTopology();
      change(source);
      expect(issuesFor(source).join("\n")).toContain(expected);
    });

    it("allows the same name in different groups", () => {
      const source = withExtraMonitors(withPage(baseTopology()), 1);
      firstMonitor(source).public = { name: "Website", group: "Sites" };
      const extra = source.monitors[1];
      if (extra !== undefined) extra.public = { name: "Website", group: "Shop" };
      expect(() => compile(source)).not.toThrow();
    });
  });

  it("applies defaults for optional monitor settings", () => {
    const monitor = compile(baseTopology()).monitors[0];
    expect(monitor).toMatchObject({
      enabled: true,
      method: "GET",
      intervalSeconds: 60,
      timeoutMs: 10_000,
      incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
    });
  });

  describe("project icons", () => {
    it("resolves a missing icon to null", () => {
      expect(compile(baseTopology()).projects[0]?.icon).toBeNull();
    });

    it("keeps the path of an icon in public/icons", () => {
      const source = baseTopology();
      firstProject(source).icon = "/icons/site.svg";
      expect(compile(source, iconFiles({ "site.svg": PLAIN_SVG })).projects[0]?.icon).toBe(
        "/icons/site.svg",
      );
    });

    it.each([
      ["an external URL", "https://www.example.com/favicon.svg"],
      ["a path outside /icons", "/favicon.svg"],
      ["a nested path", "/icons/brand/site.svg"],
      ["parent directory segments", "/icons/../secret.svg"],
      ["an unsupported file type", "/icons/site.gif"],
    ])("rejects %s", (_name, icon) => {
      const source = baseTopology();
      firstProject(source).icon = icon;
      expect(issuesFor(source).join("\n")).toContain("/projects/0/icon");
    });

    it("rejects an icon that doesn't exist", () => {
      const source = baseTopology();
      firstProject(source).icon = "/icons/missing.svg";
      expect(issuesFor(source, iconFiles({})).join("\n")).toContain(
        `Project "site" icon /icons/missing.svg isn't in the icons folder`,
      );
    });

    it("rejects an icon that is too large", () => {
      const source = baseTopology();
      firstProject(source).icon = "/icons/site.png";
      const files = iconFiles({ "site.png": Buffer.alloc(MAX_ICON_BYTES + 1) });
      expect(issuesFor(source, files).join("\n")).toContain("is larger than 32 KB");
    });

    it.each([
      ["a script", "<svg><script>alert(1)</script></svg>", "contains a script"],
      ["foreignObject", "<svg><foreignObject></foreignObject></svg>", "contains foreignObject"],
      ["an event handler", '<svg onload="alert(1)"></svg>', "contains an event handler attribute"],
      [
        "an external link",
        '<svg><image href="https://example.com/a.png"/></svg>',
        "links to another resource",
      ],
      [
        "an external url()",
        '<svg style="fill:url(https://example.com/a)"></svg>',
        "loads another resource",
      ],
      ["a stylesheet import", "<svg><style>@import 'x.css';</style></svg>", "imports a stylesheet"],
    ])("rejects an SVG with %s", (_name, svg, expected) => {
      const source = baseTopology();
      firstProject(source).icon = "/icons/site.svg";
      expect(issuesFor(source, iconFiles({ "site.svg": svg })).join("\n")).toContain(expected);
    });

    it("allows references within the SVG itself", () => {
      const source = baseTopology();
      firstProject(source).icon = "/icons/site.svg";
      const svg =
        '<svg><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>';
      expect(() => compile(source, iconFiles({ "site.svg": svg }))).not.toThrow();
    });
  });

  it("uses the timing-based monitor limit unless lowered", () => {
    expect(compile(baseTopology()).maxEnabledMonitors).toBe(ABSOLUTE_MAX_ENABLED_MONITORS);
    expect(
      compile({ ...baseTopology(), safety: { maxEnabledMonitors: 3 } }).maxEnabledMonitors,
    ).toBe(3);
  });

  it("caps alert email at Resend's Free daily limit unless overridden", () => {
    expect(compile(baseTopology()).dailyAlertEmailCap).toBe(SAFEGUARDS.defaultDailyAlertEmailCap);
    expect(
      compile({ ...baseTopology(), safety: { dailyAlertEmailCap: 40 } }).dailyAlertEmailCap,
    ).toBe(40);
  });

  it("gives alert email times in UTC unless a time zone is set", () => {
    expect(compile(baseTopology()).alertEmail).toEqual({ timeZone: "UTC" });
    expect(compile({ ...baseTopology(), alertEmail: {} }).alertEmail).toEqual({ timeZone: "UTC" });
    expect(
      compile({ ...baseTopology(), alertEmail: { timeZone: "Australia/Melbourne" } }).alertEmail,
    ).toEqual({ timeZone: "Australia/Melbourne" });
  });

  it("never takes the alert email time zone from the status page", () => {
    const source = { ...baseTopology(), statusPage: { title: "x", timeZone: "Australia/Sydney" } };
    expect(compile(source).alertEmail.timeZone).toBe("UTC");
  });

  it("checks status only when a monitor sets no assertion", () => {
    const source = baseTopology();
    delete (firstMonitor(source) as { assertion?: unknown }).assertion;
    expect(compile(source).monitors[0]?.assertion).toEqual({ type: "status" });

    const explicit = baseTopology();
    (firstMonitor(explicit) as { assertion: unknown }).assertion = { type: "status" };
    expect(compile(explicit).monitors[0]?.assertion).toEqual({ type: "status" });
  });

  describe("html assertion normalisation", () => {
    it("resolves equals into a comparison and value with no attribute", () => {
      expect(compile(baseTopology()).monitors[0]?.assertion).toEqual({
        type: "html",
        selector: "title",
        attribute: null,
        comparison: "equals",
        value: "Site home",
        maxBytes: 4096,
      });
    });

    it("resolves endsWith and keeps the attribute", () => {
      const source = baseTopology();
      firstMonitor(source).assertion = {
        type: "html",
        selector: 'link[rel="canonical"]',
        attribute: "href",
        endsWith: "/",
        maxBytes: 4096,
      };
      expect(compile(source).monitors[0]?.assertion).toEqual({
        type: "html",
        selector: 'link[rel="canonical"]',
        attribute: "href",
        comparison: "endsWith",
        value: "/",
        maxBytes: 4096,
      });
    });
  });

  describe("hash", () => {
    it("is stable regardless of source key order and formatting", () => {
      const source = baseTopology();
      const reordered = Object.fromEntries(Object.entries(source).reverse()) as Source;
      expect(compileTopology(stringify(reordered, { indent: 4 })).hash).toBe(compile(source).hash);
    });

    it("changes when the topology changes", () => {
      const changed = baseTopology();
      firstMonitor(changed).label = "Renamed";
      expect(compile(changed).hash).not.toBe(compile(baseTopology()).hash);
    });

    it("has the sha256- prefix and a 64-character digest", () => {
      expect(compile(baseTopology()).hash).toMatch(/^sha256-[0-9a-f]{64}$/);
    });
  });

  describe("rejects", () => {
    const cases: [name: string, mutate: (source: Source) => Source | string, expected: string][] = [
      ["invalid YAML", () => "version: 1\nprojects: [\n", "YAML:"],
      [
        "duplicate YAML keys",
        () => "version: 1\nversion: 1\nprojects: []\nmonitors: []\n",
        "YAML:",
      ],
      [
        "an unsupported version",
        (s) => ({ ...s, version: 2 }),
        "/version: must be equal to constant",
      ],
      [
        "unknown top-level properties",
        (s) => ({ ...s, apiToken: "x" }),
        'unknown property "apiToken"',
      ],
      [
        "unknown monitor properties such as credentials",
        (s) => {
          firstMonitor(s).headers = { Authorization: "x" };
          return s;
        },
        'unknown property "headers"',
      ],
      [
        "unsupported HTTP methods",
        (s) => {
          firstMonitor(s).method = "POST";
          return s;
        },
        "/monitors/0/method",
      ],
      [
        "the failure drill's reserved monitor ID",
        (s) => {
          firstMonitor(s).id = "failure-drill";
          return s;
        },
        'Monitor ID "failure-drill" is reserved',
      ],
      [
        "the failure drill's reserved project ID",
        (s) => {
          firstProject(s).id = "failure-drill";
          return s;
        },
        'Project ID "failure-drill" is reserved',
      ],
      [
        "a status-only check with content settings",
        (s) => {
          (firstMonitor(s) as { assertion: unknown }).assertion = {
            type: "status",
            maxBytes: 64,
          };
          return s;
        },
        "/monitors/0/assertion",
      ],
      [
        "unsupported assertion types",
        (s) => {
          firstMonitor(s).assertion.type = "regex";
          return s;
        },
        "/monitors/0/assertion",
      ],
      [
        "unsupported node kinds",
        (s) => {
          firstProject(s).nodes.push({ id: "x", kind: "database", label: "x" });
          return s;
        },
        "/projects/0/nodes/4",
      ],
      [
        "check intervals other than one minute",
        (s) => {
          firstMonitor(s).intervalSeconds = 30;
          return s;
        },
        "/monitors/0/intervalSeconds",
      ],
      [
        "timeouts above 10 seconds",
        (s) => {
          firstMonitor(s).timeoutMs = 30_000;
          return s;
        },
        "/monitors/0/timeoutMs",
      ],
      [
        "zero failure thresholds",
        (s) => {
          firstMonitor(s).incidentPolicy = { failuresToOpen: 0, successesToRecover: 2 };
          return s;
        },
        "/monitors/0/incidentPolicy/failuresToOpen",
      ],
      [
        "fractional recovery thresholds",
        (s) => {
          firstMonitor(s).incidentPolicy = { failuresToOpen: 2, successesToRecover: 1.5 };
          return s;
        },
        "/monitors/0/incidentPolicy/successesToRecover",
      ],
      [
        "response inspection limits above the safe maximum",
        (s) => {
          firstMonitor(s).assertion.maxBytes = 1_048_576;
          return s;
        },
        "/monitors/0/assertion/maxBytes",
      ],
      [
        "exact assertions without an expected status",
        (s) => {
          firstMonitor(s).assertion = { type: "exact", value: "ok", maxBytes: 64 };
          return s;
        },
        "/monitors/0/assertion",
      ],
      [
        "html assertions with both equals and endsWith",
        (s) => {
          firstMonitor(s).assertion.endsWith = "home";
          return s;
        },
        'must set exactly one of "equals" or "endsWith"',
      ],
      [
        "html assertions with neither equals nor endsWith",
        (s) => {
          delete firstMonitor(s).assertion.equals;
          return s;
        },
        'must set exactly one of "equals" or "endsWith"',
      ],
      [
        "invalid attribute names",
        (s) => {
          firstMonitor(s).assertion.attribute = "href onload";
          return s;
        },
        "/monitors/0/assertion/attribute",
      ],
      [
        "html assertions without a selector",
        (s) => {
          delete firstMonitor(s).assertion.selector;
          return s;
        },
        "/monitors/0/assertion",
      ],
      [
        "assertion values larger than maxBytes",
        (s) => {
          firstMonitor(s).assertion.maxBytes = 4;
          return s;
        },
        "larger than maxBytes",
      ],
      [
        "overrides above the absolute monitor limit",
        (s) => ({ ...s, safety: { maxEnabledMonitors: ABSOLUTE_MAX_ENABLED_MONITORS + 1 } }),
        "/safety/maxEnabledMonitors",
      ],
      [
        "an unknown alert email time zone",
        (s) => ({ ...s, alertEmail: { timeZone: "Mars/Olympus" } }),
        'alertEmail timeZone "Mars/Olympus" isn\'t a known IANA time zone',
      ],
      [
        "alert email settings infrared doesn't know",
        (s) => ({ ...s, alertEmail: { timeZone: "UTC", locale: "en-US" } }),
        "/alertEmail",
      ],
      [
        "alert caps above the maximum",
        (s) => ({ ...s, safety: { dailyAlertEmailCap: SAFEGUARDS.maxDailyAlertEmailCap + 1 } }),
        "/safety/dailyAlertEmailCap",
      ],
      [
        "projects without nodes",
        (s) => {
          s.projects.push({
            ...structuredClone(firstProject(s)),
            id: "empty",
            nodes: [],
            edges: [],
          });
          return s;
        },
        "/projects/1/nodes: must NOT have fewer than 1 items",
      ],
      [
        "duplicate node IDs",
        (s) => {
          firstProject(s).nodes.push({ id: "site-repo", kind: "repository", label: "again" });
          return s;
        },
        'Duplicate node ID "site-repo"',
      ],
      [
        "duplicate monitor IDs",
        (s) => {
          s.monitors.push(structuredClone(firstMonitor(s)));
          return s;
        },
        'Duplicate monitor ID "site-home"',
      ],
      [
        "edges to missing nodes",
        (s) => {
          firstProject(s).edges.push({
            from: "site-worker",
            to: "nowhere",
            relationship: "serves",
          });
          return s;
        },
        'ends at unknown node "nowhere"',
      ],
      [
        "edges from missing nodes",
        (s) => {
          firstProject(s).edges.push({
            from: "nowhere",
            to: "site-build",
            relationship: "deploys-through",
          });
          return s;
        },
        'starts at unknown node "nowhere"',
      ],
      [
        "self-referencing edges",
        (s) => {
          firstProject(s).edges.push({
            from: "site-worker",
            to: "site-worker",
            relationship: "proxies-to",
          });
          return s;
        },
        "connects a node to itself",
      ],
      [
        "duplicate edges",
        (s) => {
          firstProject(s).edges.push({
            from: "site-repo",
            to: "site-build",
            relationship: "deploys-through",
          });
          return s;
        },
        "is duplicated",
      ],
      [
        "relationships between incompatible node kinds",
        (s) => {
          firstProject(s).edges.push({
            from: "site-repo",
            to: "site-endpoint",
            relationship: "serves",
          });
          return s;
        },
        '"serves" must connect a runtime node to a endpoint node, not repository to endpoint',
      ],
      [
        "monitors referencing missing projects",
        (s) => {
          firstMonitor(s).project = "elsewhere";
          return s;
        },
        'references unknown project "elsewhere"',
      ],
      [
        "nodes referencing missing monitors",
        (s) => {
          firstProject(s).nodes.push({
            id: "orphan",
            kind: "endpoint",
            label: "x",
            monitor: "missing",
          });
          return s;
        },
        'references unknown monitor "missing"',
      ],
      [
        "monitors attached to no endpoint",
        (s) => {
          const endpoint = firstProject(s).nodes[3];
          if (endpoint !== undefined) delete endpoint.monitor;
          return s;
        },
        "must be attached to exactly one endpoint node (found 0)",
      ],
      [
        "monitors attached to more than one endpoint",
        (s) => {
          firstProject(s).nodes.push({
            id: "second",
            kind: "endpoint",
            label: "x",
            monitor: "site-home",
          });
          return s;
        },
        "must be attached to exactly one endpoint node (found 2)",
      ],
      [
        "monitors attached to an endpoint in another project",
        (s) => {
          s.projects.push({
            id: "other",
            label: "Other",
            repository: "example-org/other",
            nodes: [{ id: "other-endpoint", kind: "endpoint", label: "x", monitor: "site-home" }],
            edges: [],
          });
          return s;
        },
        'references monitor "site-home" from project "site"',
      ],
      [
        "plain HTTP URLs",
        (s) => {
          firstMonitor(s).url = "http://www.example.com/";
          return s;
        },
        "URL must use HTTPS",
      ],
      [
        "non-HTTP protocols",
        (s) => {
          firstMonitor(s).url = "ftp://www.example.com/";
          return s;
        },
        "URL must use HTTPS",
      ],
      [
        "URLs with credentials",
        (s) => {
          firstMonitor(s).url = "https://user:pass@www.example.com/";
          return s;
        },
        "URL must not contain credentials",
      ],
      [
        "URLs with query strings",
        (s) => {
          firstMonitor(s).url = "https://www.example.com/?token=abc";
          return s;
        },
        "URL must not contain a query string",
      ],
      [
        "URLs with fragments",
        (s) => {
          firstMonitor(s).url = "https://www.example.com/#top";
          return s;
        },
        "URL must not contain a fragment",
      ],
      [
        "URLs that are not in normalised form",
        (s) => {
          firstMonitor(s).url = "https://WWW.Example.com";
          return s;
        },
        'normalised form ("https://www.example.com/")',
      ],
      [
        "invalid URLs",
        (s) => {
          firstMonitor(s).url = "not a url";
          return s;
        },
        "URL is not a valid URL",
      ],
      [
        "token-like values",
        (s) => {
          firstMonitor(s).label = `ghp_${"a".repeat(36)}`;
          return s;
        },
        "Value at /monitors/0/label looks like a credential",
      ],
      [
        "private keys",
        (s) => {
          firstMonitor(s).assertion.equals = "-----BEGIN PRIVATE KEY-----";
          return s;
        },
        "looks like a credential",
      ],
      [
        "enabled monitors above the limit",
        (s) => withExtraMonitors(s, ABSOLUTE_MAX_ENABLED_MONITORS),
        "above the limit of 24. A cycle checks 6 monitors at a time",
      ],
      [
        "enabled monitors above an explicit override",
        (s) => ({ ...withExtraMonitors(s, 3), safety: { maxEnabledMonitors: 3 } }),
        "above safety.maxEnabledMonitors (3)",
      ],
    ];

    it.each(cases)("%s", (_name, mutate, expected) => {
      const issues = issuesFor(mutate(baseTopology()));
      expect(issues.join("\n")).toContain(expected);
    });

    it("reports duplicate project IDs that are otherwise valid", () => {
      const source = baseTopology();
      source.projects.push({
        id: "site",
        label: "Again",
        repository: "example-org/again",
        nodes: [{ id: "again-repo", kind: "repository", label: "again" }],
        edges: [],
      });
      expect(issuesFor(source)).toContain('Duplicate project ID "site"');
    });

    it("reports every independent problem at once", () => {
      const source = baseTopology();
      firstMonitor(source).url = "http://www.example.com/";
      firstProject(source).edges.push({
        from: "site-worker",
        to: "nowhere",
        relationship: "serves",
      });
      expect(issuesFor(source)).toHaveLength(2);
    });
  });

  describe("monitor limits", () => {
    it("accepts exactly the limit of enabled monitors", () => {
      const source = withExtraMonitors(baseTopology(), ABSOLUTE_MAX_ENABLED_MONITORS - 1);
      expect(() => compile(source)).not.toThrow();
    });

    it("does not count disabled monitors towards the limit", () => {
      const source = withExtraMonitors(baseTopology(), ABSOLUTE_MAX_ENABLED_MONITORS);
      firstMonitor(source).enabled = false;
      expect(() => compile(source)).not.toThrow();
    });

    it("accepts an explicit override up to the limit", () => {
      const source = withExtraMonitors(baseTopology(), ABSOLUTE_MAX_ENABLED_MONITORS - 1);
      source.safety = { maxEnabledMonitors: ABSOLUTE_MAX_ENABLED_MONITORS };
      expect(() => compile(source)).not.toThrow();
    });
  });

  describe("local development URLs", () => {
    it("permits plain HTTP for localhost only when explicitly allowed", () => {
      const source = baseTopology();
      firstMonitor(source).url = "http://localhost:8787/";
      expect(issuesFor(source).join("\n")).toContain("URL must use HTTPS");
      expect(() => compile(source, { allowHttpLocalhost: true })).not.toThrow();
    });

    it("still rejects plain HTTP for other hosts when localhost is allowed", () => {
      const source = baseTopology();
      firstMonitor(source).url = "http://www.example.com/";
      expect(issuesFor(source, { allowHttpLocalhost: true }).join("\n")).toContain(
        "URL must use HTTPS",
      );
    });
  });
});

describe("canonicalJson", () => {
  it("sorts object keys at every level and preserves array order", () => {
    expect(canonicalJson({ b: [2, 1], a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":[2,1]}');
  });
});

describe("listings", () => {
  /** The base topology with a Release delivery publishing one extension to both marketplaces. */
  function withListings(): Source {
    const source = baseTopology();
    const project = source.projects[0];
    if (project === undefined) throw new Error("base topology has no project");
    project.nodes.push(
      {
        id: "site-release",
        kind: "delivery",
        label: "Release",
        pipeline: "github-actions",
        source: { connector: "github", workflow: "release.yml" },
      },
      {
        id: "site-vscode",
        kind: "listing",
        label: "acme.notes",
        marketplace: "vscode-marketplace",
        extension: "acme.notes",
      },
      {
        id: "site-openvsx",
        kind: "listing",
        label: "acme/notes",
        marketplace: "open-vsx",
        extension: "acme.notes",
      },
    );
    project.edges.push(
      { from: "site-repo", to: "site-release", relationship: "deploys-through" },
      { from: "site-release", to: "site-vscode", relationship: "publishes" },
      { from: "site-release", to: "site-openvsx", relationship: "publishes" },
    );
    return source;
  }

  it("compiles listing nodes as written, with no providers, fed by a publishing delivery", () => {
    const compiled = compile(withListings());
    const nodes = compiled.projects[0]?.nodes ?? [];
    expect(nodes.find((node) => node.id === "site-openvsx")).toEqual({
      id: "site-openvsx",
      kind: "listing",
      label: "acme/notes",
      marketplace: "open-vsx",
      extension: "acme.notes",
    });
    expect(compiled.projects[0]?.edges).toContainEqual({
      from: "site-release",
      to: "site-vscode",
      relationship: "publishes",
    });
  });

  it("keeps the step that publishes a listing, and refuses an empty one", () => {
    const named = withListings();
    const node = named.projects[0]?.nodes.find((candidate) => candidate.id === "site-openvsx");
    if (node === undefined) throw new Error("expected the listing");
    node.step = "publish to Open VSX";
    expect(
      compile(named).projects[0]?.nodes.find((candidate) => candidate.id === "site-openvsx"),
    ).toMatchObject({ step: "publish to Open VSX" });
    node.step = "";
    expect(issuesFor(named).join("\n")).toMatch(/step/);
  });

  it("refuses a malformed extension, one listed twice, a listing nothing publishes, and publishing to the wrong kind", () => {
    const malformed = withListings();
    const node = malformed.projects[0]?.nodes.find((candidate) => candidate.id === "site-vscode");
    if (node !== undefined) node.extension = "notes";
    expect(issuesFor(malformed).join("\n")).toMatch(/extension/);

    const twice = withListings();
    twice.projects[0]?.nodes.push({
      id: "site-vscode-again",
      kind: "listing",
      label: "again",
      marketplace: "vscode-marketplace",
      extension: "Acme.Notes",
    });
    twice.projects[0]?.edges.push({
      from: "site-release",
      to: "site-vscode-again",
      relationship: "publishes",
    });
    expect(issuesFor(twice)).toContain(
      'Extension "Acme.Notes" is listed by both "site-vscode" and "site-vscode-again"',
    );

    const orphan = withListings();
    const project = orphan.projects[0];
    if (project !== undefined) {
      project.edges = project.edges.filter((edge) => edge.to !== "site-openvsx");
    }
    expect(issuesFor(orphan)).toContain(
      'Listing "site-openvsx" needs a delivery that publishes it',
    );

    const wrong = withListings();
    wrong.projects[0]?.edges.push({
      from: "site-release",
      to: "site-endpoint",
      relationship: "publishes",
    });
    expect(issuesFor(wrong).join("\n")).toContain(
      '"publishes" must connect a delivery node to a listing node',
    );
  });

  it("compiles an npm listing by its package name, and refuses one without it or listed twice", () => {
    const npm = withListings();
    npm.projects[0]?.nodes.push({
      id: "site-cli",
      kind: "listing",
      label: "@acme/notes-cli",
      marketplace: "npm",
      package: "@acme/notes-cli",
    });
    npm.projects[0]?.edges.push({
      from: "site-release",
      to: "site-cli",
      relationship: "publishes",
    });
    expect(compile(npm).projects[0]?.nodes.find((node) => node.id === "site-cli")).toEqual({
      id: "site-cli",
      kind: "listing",
      label: "@acme/notes-cli",
      marketplace: "npm",
      package: "@acme/notes-cli",
    });

    const twice = structuredClone(npm);
    twice.projects[0]?.nodes.push({
      id: "site-cli-again",
      kind: "listing",
      label: "again",
      marketplace: "npm",
      package: "@acme/notes-cli",
    });
    twice.projects[0]?.edges.push({
      from: "site-release",
      to: "site-cli-again",
      relationship: "publishes",
    });
    expect(issuesFor(twice)).toContain(
      'Package "@acme/notes-cli" is listed by both "site-cli" and "site-cli-again"',
    );

    for (const wrong of [
      { marketplace: "npm", extension: "acme.notes" },
      { marketplace: "npm", package: "Acme-CLI" },
      { marketplace: "npm", package: "@acme/notes-cli", extension: "acme.notes" },
      { marketplace: "open-vsx", package: "notes-cli" },
    ]) {
      const source = withListings();
      source.projects[0]?.nodes.push({ id: "site-bad", kind: "listing", label: "bad", ...wrong });
      source.projects[0]?.edges.push({
        from: "site-release",
        to: "site-bad",
        relationship: "publishes",
      });
      expect(issuesFor(source), JSON.stringify(wrong)).not.toEqual([]);
    }
  });
});

describe("the Dataform path", () => {
  function withDataform(): Source {
    const source = baseTopology();
    const project = source.projects[0];
    if (project === undefined) throw new Error("base topology has no project");
    project.nodes.push(
      {
        id: "site-dataform",
        kind: "delivery",
        label: "Production release",
        pipeline: "dataform",
        schedules: [
          { name: "Compile main", cron: "0 9 * * *", timezone: "Australia/Melbourne" },
          { name: "Run workflow", cron: "0 10 * * 1-5" },
        ],
      },
      { id: "site-bigquery", kind: "runtime", label: "Reporting tables", platform: "bigquery" },
    );
    project.edges.push(
      { from: "site-repo", to: "site-dataform", relationship: "deploys-through" },
      { from: "site-dataform", to: "site-bigquery", relationship: "writes-to" },
    );
    return source;
  }

  it("compiles Dataform and BigQuery with Google Cloud's components, and schedules in UTC by default", () => {
    const nodes = compile(withDataform()).projects[0]?.nodes ?? [];
    expect(nodes.find((node) => node.id === "site-dataform")).toMatchObject({
      pipeline: "dataform",
      source: null,
      providers: [{ provider: "google-cloud", components: ["Dataform"], regions: [] }],
      schedules: [
        { name: "Compile main", cron: "0 9 * * *", timezone: "Australia/Melbourne" },
        { name: "Run workflow", cron: "0 10 * * 1-5", timezone: null },
      ],
    });
    expect(nodes.find((node) => node.id === "site-bigquery")).toMatchObject({
      platform: "bigquery",
      providers: [{ provider: "google-cloud", components: ["Google BigQuery"], regions: [] }],
    });
    // Other deliveries declare no schedules.
    expect(nodes.find((node) => node.id === "site-build")).toMatchObject({ schedules: [] });
  });

  it("refuses a source on Dataform, a cron that isn't five plain fields, and an unknown time zone", () => {
    const source = withDataform();
    const dataform = source.projects[0]?.nodes.find((node) => node.id === "site-dataform");
    if (dataform === undefined) throw new Error("no Dataform node");
    dataform.source = { connector: "github" };
    dataform.schedules = [
      { name: "Odd", cron: "0 9 * * MON" },
      { name: "Elsewhere", cron: "0 9 * * *", timezone: "Mars/Olympus" },
    ];
    const issues = issuesFor(source);
    expect(issues).toContain(
      'Node "site-dataform" runs on Dataform, which no connector reads yet; leave out its source',
    );
    expect(issues).toContain(
      'Node "site-dataform" schedule "Odd" has a cron that isn\'t five plain fields',
    );
    expect(issues).toContain(
      'Node "site-dataform" schedule "Elsewhere" names an unknown time zone "Mars/Olympus"',
    );
  });
});

describe("writes-to", () => {
  it("joins a delivery or a runtime to the runtime it writes to, and nothing else", () => {
    const source = baseTopology();
    const project = source.projects[0];
    if (project === undefined) throw new Error("base topology has no project");
    project.nodes.push({
      id: "site-db",
      kind: "runtime",
      label: "Database",
      platform: "other",
      tool: { name: "Supabase", mark: "supabase" },
    });
    project.edges.push({ from: "site-worker", to: "site-db", relationship: "writes-to" });
    expect(() => compile(source)).not.toThrow();

    project.edges.push({ from: "site-endpoint", to: "site-db", relationship: "writes-to" });
    expect(issuesFor(source).join("\n")).toContain(
      '"writes-to" must connect a delivery or runtime node to a runtime node, not endpoint to runtime',
    );
  });
});

describe("reporters", () => {
  function withReporter(): Source {
    const source = baseTopology();
    source.reporters = [
      { id: "ci-box", label: "CI box" },
      { id: "nightly", label: "Nightly cron", dailyCap: 50 },
    ];
    const nodes = firstProject(source).nodes;
    for (const node of nodes) {
      if (node.kind !== "endpoint") node.source = { connector: "report", reporter: "ci-box" };
    }
    return source;
  }

  it("names each reporter's key secret, defaults its cap, and marks the nodes it writes", () => {
    const compiled = compile(withReporter());
    expect(compiled.reporters).toEqual([
      {
        id: "ci-box",
        label: "CI box",
        dailyCap: SAFEGUARDS.defaultReporterDailyCap,
        secret: "REPORT_KEY_CI_BOX",
      },
      { id: "nightly", label: "Nightly cron", dailyCap: 50, secret: "REPORT_KEY_NIGHTLY" },
    ]);
    const nodes = compiled.projects[0]?.nodes ?? [];
    for (const id of ["site-repo", "site-build", "site-worker"]) {
      // Nothing reads a reported node: its connector source stays empty.
      expect(nodes.find((node) => node.id === id)).toMatchObject({
        source: null,
        reportedBy: "ci-box",
        tool: null,
      });
    }
  });

  it("leaves nodes nobody reports for unreported, and an install without reporters empty", () => {
    const compiled = compile(baseTopology());
    expect(compiled.reporters).toEqual([]);
    expect(compiled.projects[0]?.nodes.find((node) => node.id === "site-build")).toMatchObject({
      reportedBy: null,
      tool: null,
    });
  });

  it("refuses an unknown or repeated reporter", () => {
    const source = withReporter();
    source.reporters = [
      { id: "nightly", label: "Nightly cron" },
      { id: "nightly", label: "Again" },
    ];
    const issues = issuesFor(source);
    expect(issues).toContain('Reporter "nightly" is declared more than once');
    expect(issues).toContain('Node "site-build" names unknown reporter "ci-box"');
  });

  it("refuses a report source on an endpoint, and a key in the topology", () => {
    const source = withReporter();
    const endpoint = firstProject(source).nodes.find((node) => node.kind === "endpoint");
    if (endpoint === undefined) throw new Error("base topology has no endpoint");
    endpoint.source = { connector: "report", reporter: "ci-box" };
    expect(issuesFor(source).length).toBeGreaterThan(0);

    const keyed = withReporter();
    keyed.reporters = [{ id: "ci-box", label: "CI box", key: "a".repeat(64) }];
    expect(issuesFor(keyed).length).toBeGreaterThan(0);
  });
});

describe("tools", () => {
  function withTools(): Source {
    const source = baseTopology();
    for (const node of firstProject(source).nodes) {
      if (node.kind === "repository") node.tool = { name: "GitLab", mark: "gitlab" };
      if (node.kind === "delivery") {
        node.pipeline = "other";
        node.tool = { name: "GitLab CI", mark: "gitlab" };
      }
      if (node.kind === "runtime") {
        node.platform = "other";
        node.tool = { name: "Fly.io" };
      }
    }
    return source;
  }

  it("names what infrared has no name for, with no providers by default and a plain mark", () => {
    const nodes = compile(withTools()).projects[0]?.nodes ?? [];
    expect(nodes.find((node) => node.id === "site-repo")).toMatchObject({
      tool: { name: "GitLab", mark: "gitlab" },
      providers: [],
    });
    expect(nodes.find((node) => node.id === "site-build")).toMatchObject({
      pipeline: "other",
      tool: { name: "GitLab CI", mark: "gitlab" },
      providers: [],
    });
    expect(nodes.find((node) => node.id === "site-worker")).toMatchObject({
      platform: "other",
      tool: { name: "Fly.io", mark: "server" },
      providers: [],
    });
  });

  it("asks an other pipeline or platform for its tool, and only those", () => {
    const missing = withTools();
    for (const node of firstProject(missing).nodes) {
      if (node.kind === "delivery" || node.kind === "runtime") delete node.tool;
    }
    expect(issuesFor(missing)).toEqual(
      expect.arrayContaining([
        'Node "site-build" has pipeline other; name it with tool',
        'Node "site-worker" has platform other; name it with tool',
      ]),
    );

    const extra = baseTopology();
    const build = firstProject(extra).nodes.find((node) => node.id === "site-build");
    if (build?.kind !== "delivery") throw new Error("base topology has no delivery");
    build.tool = { name: "Jenkins" };
    expect(issuesFor(extra)).toContain(
      'Node "site-build" names a tool, which is only for pipeline other',
    );
  });

  it("refuses GitHub reading a repository or pipeline hosted elsewhere", () => {
    const source = withTools();
    for (const node of firstProject(source).nodes) {
      if (node.kind === "repository") node.source = { connector: "github" };
      if (node.kind === "delivery") node.source = { connector: "github", workflow: "deploy.yml" };
    }
    expect(issuesFor(source)).toEqual(
      expect.arrayContaining([
        `Node "site-repo" is on GitLab, which GitHub can't read; report it instead`,
        `Node "site-build" runs on GitLab CI, which GitHub can't read; report it instead`,
      ]),
    );
  });

  it("offers the same marks in the schema as the map draws", () => {
    const schema = JSON.parse(readFileSync("config/topology.schema.json", "utf8")) as {
      $defs: { tool: { properties: { mark: { enum: string[] } } } };
    };
    expect(schema.$defs.tool.properties.mark.enum).toEqual([...TOOL_MARKS]);
  });
});

describe("heartbeats", () => {
  function withHeartbeats(heartbeats: Record<string, unknown>[]): Source {
    const source = baseTopology();
    source.reporters = [{ id: "site-worker", label: "Site Worker" }];
    source.heartbeats = heartbeats;
    return source;
  }

  const nightly = {
    id: "nightly-export",
    label: "Nightly export",
    project: "site",
    on: "site-worker",
    reporter: "site-worker",
    cron: "17 3 * * *",
  };

  it("compiles a cron or an every, with grace and incident policy defaults", () => {
    const compiled = compile(
      withHeartbeats([
        nightly,
        {
          id: "queue-drain",
          label: "Queue drain",
          project: "site",
          on: "site-build",
          reporter: "site-worker",
          every: "10m",
          incidentPolicy: { failuresToOpen: 2, successesToRecover: 1 },
        },
        {
          ...nightly,
          id: "weekly-report",
          cron: "0 9 * * 1",
          timezone: "Australia/Melbourne",
          grace: "2h",
        },
      ]),
    );
    expect(compiled.heartbeats).toEqual([
      {
        id: "nightly-export",
        label: "Nightly export",
        project: "site",
        on: "site-worker",
        reporter: "site-worker",
        cron: "17 3 * * *",
        timezone: null,
        everyMinutes: null,
        graceMinutes: 15,
        incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 },
      },
      {
        id: "queue-drain",
        label: "Queue drain",
        project: "site",
        on: "site-build",
        reporter: "site-worker",
        cron: null,
        timezone: null,
        everyMinutes: 10,
        // Half the period, since that's less than 15 minutes.
        graceMinutes: 5,
        incidentPolicy: { failuresToOpen: 2, successesToRecover: 1 },
      },
      expect.objectContaining({
        id: "weekly-report",
        timezone: "Australia/Melbourne",
        graceMinutes: 120,
      }),
    ]);
    expect(compile(baseTopology()).heartbeats).toEqual([]);
  });

  it("refuses repeated IDs, a monitor's ID, and unknown projects, nodes and reporters", () => {
    const issues = issuesFor(
      withHeartbeats([
        nightly,
        nightly,
        { ...nightly, id: "site-home" },
        { ...nightly, id: "a", project: "elsewhere" },
        { ...nightly, id: "b", on: "nowhere" },
        { ...nightly, id: "c", on: "site-endpoint" },
        { ...nightly, id: "d", reporter: "stranger" },
      ]),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        'Heartbeat "nightly-export" is declared more than once',
        'Heartbeat "site-home" has the same ID as a monitor',
        'Heartbeat "a" references unknown project "elsewhere"',
        'Heartbeat "b" hangs beneath "nowhere", which isn\'t a node of its project',
        'Heartbeat "c" hangs beneath endpoint "site-endpoint"; use a repository, delivery or runtime',
        'Heartbeat "d" names unknown reporter "stranger"',
      ]),
    );
  });

  it("refuses schedules it can't judge", () => {
    const issues = issuesFor(
      withHeartbeats([
        { ...nightly, id: "both", every: "1h" },
        { ...nightly, id: "neither", cron: undefined },
        { ...nightly, id: "bad-cron", cron: "0 0 * * MON" },
        { ...nightly, id: "zone", timezone: "Mars/Olympus" },
        { ...nightly, id: "every-zone", cron: undefined, every: "1h", timezone: "UTC" },
        { ...nightly, id: "too-often", cron: "*/2 * * * *" },
        { ...nightly, id: "too-rare", cron: "0 0 1 * *" },
        { ...nightly, id: "every-too-rare", cron: undefined, every: "8d" },
        { ...nightly, id: "long-grace", grace: "24h" },
      ]),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        'Heartbeat "both" needs a cron or an every, not both',
        'Heartbeat "neither" needs a cron or an every, not both',
        'Heartbeat "bad-cron" has a cron that isn\'t five valid plain fields',
        'Heartbeat "zone" names an unknown time zone "Mars/Olympus"',
        'Heartbeat "every-zone" has a timezone, which is only for a cron',
        'Heartbeat "too-often" is due more often than every 5 minutes',
        'Heartbeat "too-rare" is due less often than every 7 days',
        'Heartbeat "every-too-rare" is due less often than every 7 days',
        'Heartbeat "long-grace" has a grace of 24h, which must be shorter than the shortest gap between its runs (1440 min)',
      ]),
    );
  });
});

describe("domains", () => {
  function withDomains(domains: Record<string, unknown>[]): Source {
    const source = withExtraMonitors(baseTopology(), 2);
    const second = source.monitors[2];
    if (second === undefined) throw new Error("expected three monitors");
    second.enabled = false;
    source.monitors.push({
      id: "elsewhere",
      label: "Elsewhere",
      project: "site",
      url: "https://status.example.org/health",
      assertion: { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 },
    });
    firstProject(source).nodes.push({
      id: "elsewhere-endpoint",
      kind: "endpoint",
      label: "status.example.org",
      monitor: "elsewhere",
    });
    source.domains = domains;
    return source;
  }

  it("compiles each domain with its enabled monitors' hosts and a declared renewal", () => {
    const compiled = compile(
      withDomains([{ name: "example.com", renews: "2028-11-05" }, { name: "example.net" }]),
    );
    expect(compiled.domains).toEqual([
      {
        name: "example.com",
        renews: "2028-11-05",
        hosts: ["www.example.com", "extra-0.example.com"],
      },
      { name: "example.net", renews: null, hosts: [] },
    ]);
    expect(compile(baseTopology()).domains).toEqual([]);
  });

  it("refuses a repeated domain, one inside another, an impossible date and a bad name", () => {
    expect(
      issuesFor(
        withDomains([
          { name: "example.com" },
          { name: "example.com" },
          { name: "shop.example.com" },
          { name: "example.net", renews: "2027-02-30" },
        ]),
      ),
    ).toEqual(
      expect.arrayContaining([
        'Domain "example.com" is listed more than once',
        'Domain "shop.example.com" is inside listed domain "example.com"',
        'Domain "example.net" renews on 2027-02-30, which isn\'t a date',
      ]),
    );
    for (const name of ["Example.com", "localhost", "example.com.", "-bad.example.com"]) {
      expect(issuesFor(withDomains([{ name }])).length).toBeGreaterThan(0);
    }
  });
});
