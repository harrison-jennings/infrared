import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BRANCH_SHA,
  BUILD_ID,
  checkRun,
  deployment,
  deploymentStatus,
  githubTopology,
  jobs,
  pullRequest,
  SITE_SHA,
  testPrivateKey,
  workflowRun,
} from "../../test/github";
import { readRun } from "../../db/delivery";
import {
  DEPLOY_ID,
  FAILING_SHA,
  PREVIEW_SHA,
  SHOP_SHA,
  vercelDeployment,
  vercelDeploymentStatus,
  vercelStatus,
  vercelTopology,
} from "../../test/vercel";
import { readReleases } from "../../db/listings";
import type { Fetcher, GitHubAppConfig } from "./app";
import { reconcileGitHub } from "./reconcile";
import { readConnectorState, readDefaultBranches } from "./state";

const db = env.DB;
const NOW = Date.parse("2026-11-22T21:20:00.000Z");
const TOKEN = "test-reconcile-token-that-must-never-be-logged";
const READ = {
  metadata: "read",
  actions: "read",
  checks: "read",
  statuses: "read",
  deployments: "read",
  pull_requests: "read",
};

let config: GitHubAppConfig;
beforeAll(async () => {
  config = { appId: "123", privateKey: await testPrivateKey() };
});

type Routes = Record<string, unknown>;

/** GitHub's API for the fixture repositories; `overrides` replaces any route by its path. */
function fakeGitHub(overrides: Routes = {}): { fetcher: Fetcher; seen: string[] } {
  const seen: string[] = [];
  const routes: Routes = {
    "/repos/example-org/site/installation": { id: 77, permissions: READ },
    "/repos/example-org/api/installation": { id: 77, permissions: READ },
    "/app/installations/77/access_tokens": { token: TOKEN, permissions: READ },
    "/repos/example-org/site": { default_branch: "main" },
    "/repos/example-org/api": { default_branch: "main" },
    "/repos/example-org/site/actions/runs": { workflow_runs: [workflowRun()] },
    "/repos/example-org/api/actions/runs": {
      workflow_runs: [workflowRun({ id: 5, path: ".github/workflows/deploy.yml", name: "Deploy" })],
    },
    "/repos/example-org/api/actions/runs/5/jobs": jobs(),
    "/repos/example-org/site/commits/main/check-runs": {
      check_runs: [checkRun({ id: 2 }), checkRun({ id: 1, status: "in_progress" })],
    },
    "/repos/example-org/site/pulls": [pullRequest()],
    "/repos/example-org/api/pulls": [],
    [`/repos/example-org/site/commits/${BRANCH_SHA}/check-runs`]: {
      check_runs: [
        checkRun({
          alias: "dependabot-bun-engine-0-19-3",
          headSha: BRANCH_SHA,
          buildId: "2b616834-b771-413b-89e7-afb2cb6c1656",
        }),
      ],
    },
    "/repos/example-org/site/deployments": [deployment()],
    "/repos/example-org/api/deployments": [],
    "/repos/example-org/site/deployments/7985022281/statuses": [deploymentStatus()],
    ...overrides,
  };
  const fetcher: Fetcher = (url) => {
    const { pathname, searchParams } = new URL(url);
    seen.push(`${pathname}${searchParams.size > 0 ? `?${searchParams.toString()}` : ""}`);
    // Pull request CI is read by head commit.
    if (pathname === "/repos/example-org/site/actions/runs" && searchParams.has("head_sha")) {
      return Promise.resolve(
        Response.json({
          workflow_runs: [
            workflowRun({
              id: 9,
              event: "pull_request",
              headBranch: "dependabot/bun/engine-0.19.3",
              headSha: BRANCH_SHA,
              conclusion: "failure",
            }),
          ],
        }),
      );
    }
    const body = routes[pathname];
    if (body === undefined) return Promise.resolve(new Response(null, { status: 404 }));
    if (body instanceof Response) return Promise.resolve(body);
    return Promise.resolve(Response.json(body));
  };
  return { fetcher, seen };
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM runs"),
    db.prepare("DELETE FROM changes"),
    db.prepare("DELETE FROM pull_requests"),
    db.prepare("DELETE FROM previews"),
    db.prepare("DELETE FROM releases"),
    db.prepare("DELETE FROM system_state WHERE key LIKE 'github_%'"),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("reconcileGitHub", () => {
  it("reads every repository's runs, builds, pull requests and previews", async () => {
    const { fetcher } = fakeGitHub();
    const summary = await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    expect(summary).toEqual({ repositories: 2, read: 2, problem: null });

    expect(await readRun(db, "github", "actions:43842923081:1")).toMatchObject({
      node: "site-repo",
      kind: "ci",
      state: "passed",
    });
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).toMatchObject({
      node: "site-build",
      kind: "deploy",
      state: "passed",
      branch: "main",
      startedAt: "2026-11-16T09:38:53.000Z",
    });
    expect(await readRun(db, "github", "actions:5:1")).toMatchObject({
      node: "api-deploy",
      steps: [
        { name: "Run tests", state: "passed" },
        { name: "Deploy Worker", state: "passed" },
        { name: "Smoke test", state: "passed" },
      ],
    });
    expect(await readRun(db, "github", "actions:9:1")).toMatchObject({
      kind: "ci",
      state: "failed",
      sha: BRANCH_SHA,
    });
    expect(await db.prepare("SELECT number, branch FROM pull_requests").all()).toMatchObject({
      results: [{ number: 36, branch: "dependabot/bun/engine-0.19.3" }],
    });
    // The recorded address wins over the one worked out from the build.
    expect(await db.prepare("SELECT url, origin FROM previews").all()).toMatchObject({
      results: [
        {
          url: "https://dependabot-bun-engine-0-19-3-site.example.workers.dev/",
          origin: "deployment",
        },
      ],
    });
    expect(
      await db
        .prepare("SELECT repository, sha, branch FROM changes ORDER BY repository, sha")
        .all(),
    ).toMatchObject({
      results: [
        { repository: "example-org/api", sha: SITE_SHA, branch: "main" },
        { repository: "example-org/site", sha: SITE_SHA, branch: "main" },
        { repository: "example-org/site", sha: BRANCH_SHA, branch: "dependabot/bun/engine-0.19.3" },
      ],
    });

    expect(await readDefaultBranches(db)).toEqual(
      new Map([
        ["example-org/site", "main"],
        ["example-org/api", "main"],
      ]),
    );
    const state = await readConnectorState(db);
    expect(state.read).toEqual({
      attemptedAt: "2026-11-22T21:20:00.000Z",
      lastReadAt: "2026-11-22T21:20:00.000Z",
      problem: null,
      repositories: [
        { repository: "example-org/site", problem: null },
        { repository: "example-org/api", problem: null },
      ],
    });
  });

  it("writes nothing the second time when nothing changed", async () => {
    const { fetcher } = fakeGitHub();
    await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    const before = await db
      .prepare("SELECT (SELECT group_concat(updated_at) FROM runs) AS runs")
      .first<{ runs: string }>();
    await reconcileGitHub(db, fetcher, githubTopology(), config, NOW + 15 * 60_000);
    const after = await db
      .prepare("SELECT (SELECT group_concat(updated_at) FROM runs) AS runs")
      .first<{ runs: string }>();
    expect(after).toEqual(before);
  });

  it("removes pull requests that closed since the last read", async () => {
    await reconcileGitHub(db, fakeGitHub().fetcher, githubTopology(), config, NOW);
    await reconcileGitHub(
      db,
      fakeGitHub({ "/repos/example-org/site/pulls": [] }).fetcher,
      githubTopology(),
      config,
      NOW,
    );
    expect(await db.prepare("SELECT count(*) AS pulls FROM pull_requests").first()).toEqual({
      pulls: 0,
    });
  });

  it("stops before reading anything when an installation has more than the manifest", async () => {
    const { fetcher, seen } = fakeGitHub({
      "/repos/example-org/site/installation": {
        id: 77,
        permissions: { ...READ, contents: "read", checks: "write" },
      },
    });
    const summary = await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    expect(summary.problem).toBe(
      "Has checks: write, beyond its manifest · Has contents: read, beyond its manifest",
    );
    expect(seen.some((path) => path.includes("access_tokens"))).toBe(false);
    expect(await db.prepare("SELECT count(*) AS runs FROM runs").first()).toEqual({ runs: 0 });
    expect((await readConnectorState(db)).read?.problem).toBe(summary.problem);
  });

  it("stops when a token comes back wider than the manifest", async () => {
    const { fetcher } = fakeGitHub({
      "/app/installations/77/access_tokens": {
        token: TOKEN,
        permissions: { ...READ, administration: "write" },
      },
    });
    const summary = await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    expect(summary.problem).toBe("Has administration: write, beyond its manifest");
  });

  it("reads the rest when the App isn't installed on one repository, and says which", async () => {
    const { fetcher } = fakeGitHub({
      "/repos/example-org/api/installation": new Response(null, { status: 404 }),
    });
    const summary = await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    expect(summary).toEqual({ repositories: 2, read: 1, problem: null });
    const state = await readConnectorState(db);
    expect(state.read?.repositories).toEqual([
      { repository: "example-org/site", problem: null },
      { repository: "example-org/api", problem: "Not installed on example-org/api" },
    ]);
    // Not every repository read, so the last full read stays as it was.
    expect(state.read?.lastReadAt).toBeNull();
  });

  it("says when a repository's read fails, by its HTTP status", async () => {
    const { fetcher } = fakeGitHub({
      "/repos/example-org/site/pulls": new Response(null, { status: 502 }),
    });
    await reconcileGitHub(db, fetcher, githubTopology(), config, NOW);
    expect((await readConnectorState(db)).read?.repositories[0]).toEqual({
      repository: "example-org/site",
      problem: "Read failed · HTTP 502",
    });
  });

  it("says when signing in fails, and when the key isn't PKCS #8", async () => {
    const { fetcher } = fakeGitHub({
      "/repos/example-org/site/installation": new Response(null, { status: 401 }),
    });
    expect((await reconcileGitHub(db, fetcher, githubTopology(), config, NOW)).problem).toBe(
      "Sign-in failed · HTTP 401",
    );
    const pkcs1 = {
      appId: "123",
      privateKey: "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----",
    };
    expect((await reconcileGitHub(db, fetcher, githubTopology(), pkcs1, NOW)).problem).toBe(
      "Sign-in failed · the private key isn't PKCS #8",
    );
  });

  it("asks only api.github.com, and logs neither the token nor the key", async () => {
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const urls: string[] = [];
    const { fetcher } = fakeGitHub();
    await reconcileGitHub(
      db,
      (url, init) => {
        urls.push(url);
        return fetcher(url, init);
      },
      githubTopology(),
      config,
      NOW,
    );
    expect(urls.every((url) => url.startsWith("https://api.github.com/"))).toBe(true);
    const output = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain("PRIVATE KEY");
    const stored = await db.prepare("SELECT value FROM system_state").all<{ value: string }>();
    expect(JSON.stringify(stored.results)).not.toContain(TOKEN);
  });

  it("reads releases only for a project with listings, and reads on when they can't be seen", async () => {
    const base = githubTopology();
    const withListing = {
      ...base,
      projects: base.projects.map((project, index) =>
        index === 0
          ? {
              ...project,
              nodes: [
                ...project.nodes,
                {
                  id: "site-openvsx",
                  kind: "listing" as const,
                  label: "acme/site",
                  marketplace: "open-vsx" as const,
                  extension: "acme.site",
                },
              ],
            }
          : project,
      ),
    };
    const release = {
      tag_name: "v1.1.8",
      name: "1.1.8",
      draft: false,
      prerelease: false,
      published_at: "2026-11-22T20:00:00Z",
      html_url: "https://github.com/example-org/site/releases/tag/v1.1.8",
    };
    const { fetcher, seen } = fakeGitHub({
      "/repos/example-org/site/releases": [release, { ...release, tag_name: "v2", draft: true }],
    });
    await reconcileGitHub(db, fetcher, withListing, config, NOW);
    expect(seen.filter((path) => path.includes("/releases"))).toEqual([
      "/repos/example-org/site/releases?per_page=10",
    ]);
    expect(await readReleases(db, ["example-org/site"], 10)).toEqual(
      new Map([
        [
          "example-org/site",
          [
            {
              repository: "example-org/site",
              tag: "v1.1.8",
              name: "1.1.8",
              publishedAt: "2026-11-22T20:00:00.000Z",
              url: "https://github.com/example-org/site/releases/tag/v1.1.8",
            },
          ],
        ],
      ]),
    );
    // A private repository's releases need Contents, which the App doesn't have.
    const hidden = fakeGitHub({
      "/repos/example-org/site/releases": new Response(null, { status: 404 }),
    });
    expect(await reconcileGitHub(db, hidden.fetcher, withListing, config, NOW)).toEqual({
      repositories: 2,
      read: 2,
      problem: null,
    });
  });

  it("does nothing but record the read when the topology reads no repository", async () => {
    const { fetcher, seen } = fakeGitHub();
    const summary = await reconcileGitHub(
      db,
      fetcher,
      githubTopology({ projects: [] }),
      config,
      NOW,
    );
    expect(summary).toEqual({ repositories: 0, read: 0, problem: null });
    expect(seen).toEqual([]);
  });

  it("reads Vercel's statuses on the default branch and pull requests, and preview addresses", async () => {
    const shop = (path: string) => `/repos/example-org/shop${path}`;
    const { fetcher, seen } = fakeGitHub({
      [shop("/installation")]: { id: 77, permissions: READ },
      [shop("")]: { default_branch: "main" },
      [shop("/actions/runs")]: { workflow_runs: [] },
      [shop("/commits/main/status")]: { sha: SHOP_SHA, state: "success", statuses: [] },
      // Newest first, as GitHub lists them.
      [shop(`/commits/${SHOP_SHA}/statuses`)]: [vercelStatus(), vercelStatus({ state: "pending" })],
      [shop(`/commits/${SHOP_SHA}/check-suites`)]: {
        check_suites: [
          {
            head_commit: {
              id: SHOP_SHA,
              message: "Tidy the cart page",
              timestamp: "2026-12-29T06:28:15Z",
              author: { name: "Sam Example" },
            },
          },
        ],
      },
      [shop("/pulls")]: [pullRequest({ branch: "content/preview-change", sha: PREVIEW_SHA })],
      [shop(`/commits/${PREVIEW_SHA}/statuses`)]: [
        vercelStatus({ deploy: "Dn9ho72c8UCh9hdwpHZHhxixwPSN" }),
      ],
      [shop("/deployments")]: [
        vercelDeployment({ createdAt: "2026-11-22T21:10:00Z" }),
        vercelDeployment({
          id: 8923653935,
          sha: FAILING_SHA,
          createdAt: "2026-11-22T21:10:00Z",
        }),
      ],
      [shop("/deployments/8923652869/statuses")]: [vercelDeploymentStatus()],
      [shop("/deployments/8923653935/statuses")]: [vercelDeploymentStatus({ state: "failure" })],
    });
    const summary = await reconcileGitHub(db, fetcher, vercelTopology(), config, NOW);
    expect(summary).toEqual({ repositories: 1, read: 1, problem: null });
    expect(await readRun(db, "github", `vercel:${DEPLOY_ID}`)).toMatchObject({
      kind: "deploy",
      state: "passed",
      branch: "main",
      sha: SHOP_SHA,
      startedAt: "2026-12-29T06:28:19.000Z",
    });
    expect(await readRun(db, "github", "vercel:Dn9ho72c8UCh9hdwpHZHhxixwPSN")).toMatchObject({
      kind: "build",
      branch: "content/preview-change",
      sha: PREVIEW_SHA,
    });
    expect(await db.prepare("SELECT sha FROM changes").all()).toMatchObject({
      results: [{ sha: SHOP_SHA }],
    });
    expect(await db.prepare("SELECT branch, url FROM previews").all()).toMatchObject({
      results: [
        {
          branch: "content/preview-change",
          url: "https://shop-34y76wac0-example-team.vercel.app/",
        },
      ],
    });
    expect(seen.filter((path) => path.includes("check-runs"))).toEqual([]);
  });
});
