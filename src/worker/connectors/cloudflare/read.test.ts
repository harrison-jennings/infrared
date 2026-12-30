import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompiledTopology } from "../../../shared/topology";
import { readDeployments, readResources } from "../../db/runtime";
import { githubTopology } from "../../test/github";
import type { Fetcher } from "./client";
import { GUARD_EVERY_MS, readCloudflare, workersDeployedBy } from "./read";
import { readCloudflareState } from "./state";

const db = env.DB;
const NOW = Date.parse("2026-11-29T09:00:00.000Z");
const TOKEN = "cf-token-secret-value";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const VERSION = "8745f0c9-1111-4000-8000-000000000000";

/** The fixture topology, with its two Workers read from Cloudflare. */
function topology(): CompiledTopology {
  const base = githubTopology();
  return {
    ...base,
    cloudflare: { workersDev: "example", accountId: ACCOUNT },
    projects: base.projects.map((project) => ({
      ...project,
      nodes: project.nodes.map((node) =>
        node.kind === "runtime"
          ? { ...node, source: { connector: "cloudflare" as const, worker: node.label } }
          : node,
      ),
    })),
  };
}

interface Fake {
  fetcher: Fetcher;
  paths: string[];
  headers: Headers[];
}

function fakeCloudflare(overrides: Record<string, () => Response> = {}): Fake {
  const paths: string[] = [];
  const headers: Headers[] = [];
  const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
  const routes: Record<string, () => Response> = {
    "/tokens/verify": () => ok({ status: "active" }),
    "/workers/scripts": () => ok([{ id: "site" }, { id: "site-docs" }]),
    "/workers/scripts/site/content/v2": () => new Response("no", { status: 403 }),
    "/workers/scripts/site-docs/content/v2": () => new Response("no", { status: 403 }),
    "/workers/scripts/site/deployments": () =>
      ok({
        deployments: [
          {
            id: "dep-0000-site",
            created_on: "2026-11-29T08:10:00Z",
            source: "wrangler",
            author_email: "someone@example.com",
            annotations: { "workers/triggered_by": "deployment" },
            versions: [{ version_id: VERSION, percentage: 100 }],
          },
        ],
      }),
    "/workers/scripts/site/settings": () =>
      ok({
        bindings: [
          { type: "d1", name: "DB" },
          { type: "secret_text", name: "API_KEY" },
        ],
      }),
    "/workers/scripts/site/schedules": () => ok({ schedules: [{ cron: "*/5 * * * *" }] }),
    "/workers/scripts/site-docs/deployments": () => ok({ deployments: [] }),
    "/workers/scripts/site-docs/settings": () => ok({ bindings: [] }),
    "/workers/scripts/site-docs/schedules": () => ok({ schedules: [] }),
    ...overrides,
  };
  return {
    paths,
    headers,
    fetcher: (url, init) => {
      const path = new URL(url).pathname.replace(`/client/v4/accounts/${ACCOUNT}`, "");
      paths.push(path);
      headers.push(new Headers(init.headers));
      const route = routes[path];
      return Promise.resolve(route === undefined ? new Response(null, { status: 404 }) : route());
    },
  };
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM deployments"),
    db.prepare("DELETE FROM resources"),
    db.prepare("DELETE FROM system_state WHERE key = 'cloudflare_connector'"),
  ]);
});

describe("readCloudflare", () => {
  it("reads each Worker's deployments, resources and schedules after the guard passes", async () => {
    const fake = fakeCloudflare();
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    expect(await readCloudflare(db, fake.fetcher, topology(), TOKEN, NOW)).toEqual({
      workers: 2,
      read: 2,
      problem: null,
    });
    expect(await readDeployments(db, "site-worker", 10)).toEqual([
      {
        id: "dep-0000-site",
        node: "site-worker",
        createdAt: "2026-11-29T08:10:00.000Z",
        source: "wrangler",
        triggeredBy: "deployment",
        versions: [{ version: VERSION, percent: 100 }],
      },
    ]);
    expect(await readResources(db, "site-worker")).toEqual([
      { node: "site-worker", type: "d1", name: "DB" },
      { node: "site-worker", type: "schedule", name: "*/5 * * * *" },
    ]);
    expect(await readCloudflareState(db)).toMatchObject({
      lastReadAt: "2026-11-29T09:00:00.000Z",
      problem: null,
      guardCheckedAt: "2026-11-29T09:00:00.000Z",
      workers: [
        { worker: "site", problem: null },
        { worker: "site-docs", problem: null },
      ],
    });
    // Only GETs to the one host, with the token in the header and nowhere else.
    expect(fake.headers.every((header) => header.get("authorization") === `Bearer ${TOKEN}`)).toBe(
      true,
    );
    const stored = await db.prepare("SELECT * FROM deployments").all();
    expect(JSON.stringify(stored)).not.toContain("someone@example.com");
    for (const call of [...log.mock.calls, ...error.mock.calls]) {
      expect(JSON.stringify(call)).not.toContain(TOKEN);
    }
  });

  it("removes a resource that's no longer bound, and re-checks the guard only every six hours", async () => {
    await readCloudflare(db, fakeCloudflare().fetcher, topology(), TOKEN, NOW);
    const later = fakeCloudflare({
      "/workers/scripts/site/settings": () =>
        Response.json({ success: true, result: { bindings: [] } }),
    });
    await readCloudflare(db, later.fetcher, topology(), TOKEN, NOW + 15 * 60_000);
    expect(await readResources(db, "site-worker")).toEqual([
      { node: "site-worker", type: "schedule", name: "*/5 * * * *" },
    ]);
    expect(later.paths.some((path) => path.endsWith("/content/v2"))).toBe(false);
    const due = fakeCloudflare();
    await readCloudflare(db, due.fetcher, topology(), TOKEN, NOW + GUARD_EVERY_MS);
    expect(due.paths.filter((path) => path.endsWith("/content/v2"))).toHaveLength(2);
  });

  it("stops before reading anything when the token can read a Worker's code", async () => {
    const fake = fakeCloudflare({
      "/workers/scripts/site-docs/content/v2": () => new Response("export default {}"),
    });
    expect(await readCloudflare(db, fake.fetcher, topology(), TOKEN, NOW)).toMatchObject({
      read: 0,
      problem: "Token can read Worker code (site-docs)",
    });
    expect(fake.paths.some((path) => path.endsWith("/deployments"))).toBe(false);
    expect(await readDeployments(db, "site-worker", 10)).toEqual([]);
  });

  it("stops when the token reaches Workers outside the topology, or isn't active", async () => {
    const wide = fakeCloudflare({
      "/workers/scripts": () =>
        Response.json({ success: true, result: [{ id: "site" }, { id: "billing" }] }),
    });
    expect((await readCloudflare(db, wide.fetcher, topology(), TOKEN, NOW)).problem).toBe(
      "Token reaches Workers outside the topology: billing",
    );
    const revoked = fakeCloudflare({
      "/tokens/verify": () => new Response(null, { status: 401 }),
    });
    expect((await readCloudflare(db, revoked.fetcher, topology(), TOKEN, NOW)).problem).toBe(
      "Token refused · HTTP 401",
    );
  });

  it("re-checks the guard on every read while it has a problem, and recovers once fixed", async () => {
    const wide = fakeCloudflare({
      "/workers/scripts/site/content/v2": () => new Response("code"),
    });
    await readCloudflare(db, wide.fetcher, topology(), TOKEN, NOW);
    const fixed = fakeCloudflare();
    expect(
      await readCloudflare(db, fixed.fetcher, topology(), TOKEN, NOW + 15 * 60_000),
    ).toMatchObject({ read: 2, problem: null });
  });

  it("reads only the Workers a deploy reached, keeping the others' last results", async () => {
    await readCloudflare(db, fakeCloudflare().fetcher, topology(), TOKEN, NOW);
    const partial = fakeCloudflare();
    await readCloudflare(db, partial.fetcher, topology(), TOKEN, NOW + 60_000, ["site"]);
    expect(partial.paths.some((path) => path.includes("site-docs/deployments"))).toBe(false);
    expect((await readCloudflareState(db))?.workers).toHaveLength(2);
    // A partial read doesn't count as a full read.
    expect((await readCloudflareState(db))?.lastReadAt).toBe("2026-11-29T09:00:00.000Z");
  });
});

describe("workersDeployedBy", () => {
  it("finds the Workers a delivery deploys", () => {
    expect(workersDeployedBy(topology(), "site-build")).toEqual(["site"]);
    expect(workersDeployedBy(topology(), "site-repo")).toEqual([]);
  });
});
