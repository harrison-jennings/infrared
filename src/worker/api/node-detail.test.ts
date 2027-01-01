import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { ChangeDetailResponse, NodeDetailResponse, TopologyResponse } from "../../shared/api";

const origin = "http://localhost";
const REPOSITORY = "example-org/atlas-web";
const NOW = Date.now();
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const HEAD = "4d7e2b9".padEnd(40, "0");
const PREVIOUS = "ac39280".padEnd(40, "0");
const BRANCH_SHA = "b81c4e0".padEnd(40, "0");

async function detail(id: string): Promise<{ status: number; body: NodeDetailResponse }> {
  const response = await exports.default.fetch(`${origin}/api/nodes/${id}`);
  return { status: response.status, body: await response.json<NodeDetailResponse>() };
}

function run(
  id: string,
  node: string,
  kind: string,
  name: string,
  state: string,
  sha: string | null,
  branch: string | null,
  startedAgo: number,
  endedAgo: number | null,
  extra: {
    number?: number;
    steps?: string;
    failedStep?: string;
    errors?: string;
    url?: string;
    byHand?: boolean;
  } = {},
) {
  return env.DB.prepare(
    `INSERT INTO runs (connector, id, node, kind, name, number, state, branch, sha, started_at,
       ended_at, steps, failed_step, errors, url, by_hand, source_updated_at, updated_at)
     VALUES ('github', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    node,
    kind,
    name,
    extra.number ?? null,
    state,
    branch,
    sha,
    at(startedAgo),
    endedAgo === null ? null : at(endedAgo),
    extra.steps ?? "[]",
    extra.failedStep ?? null,
    extra.errors ?? "[]",
    extra.url ?? null,
    extra.byHand === true ? 1 : 0,
    at(endedAgo ?? startedAgo),
    at(endedAgo ?? startedAgo),
  );
}

beforeAll(async () => {
  const change = env.DB.prepare(
    `INSERT INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at)
     VALUES (?, ?, ?, 'A', ?, ?, ?)`,
  );
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES ('github_connector', ?, ?)`,
    ).bind(
      JSON.stringify({ attemptedAt: at(1), lastReadAt: at(1), problem: null, repositories: [] }),
      at(1),
    ),
    env.DB.prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES ('github_webhook', '{}', ?)`,
    ).bind(at(2)),
    env.DB.prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES ('github_default_branches', ?, ?)`,
    ).bind(JSON.stringify({ [REPOSITORY]: "main" }), at(1)),
    change.bind(REPOSITORY, PREVIOUS, "A stepped rail", at(600), "main", at(600)),
    change.bind(REPOSITORY, HEAD, "Bump the actions group", at(10), "main", at(10)),
    change.bind(REPOSITORY, BRANCH_SHA, "Reading time on posts", at(120), "feat/reading", at(120)),
    // Deploys: the newest failed; the one before it passed.
    run(
      "workers-builds:0d23d85b-1",
      "atlas-site-build",
      "deploy",
      "Workers Builds",
      "passed",
      PREVIOUS,
      "main",
      600,
      599,
      {
        url: "https://dash.cloudflare.com/builds/a",
      },
    ),
    run(
      "workers-builds:9f1e2a3b-2",
      "atlas-site-build",
      "deploy",
      "Workers Builds",
      "failed",
      HEAD,
      "main",
      9,
      8,
      {
        url: "https://dash.cloudflare.com/builds/b",
      },
    ),
    run(
      "workers-builds:1a2b3c4d-3",
      "atlas-site-build",
      "deploy",
      "Workers Builds",
      "skipped",
      HEAD,
      "main",
      7,
      7,
    ),
    // CI on the head: one workflow re-run (its latest passed), another still running.
    run("actions:1:1", "atlas-repo", "ci", "CI", "failed", HEAD, "main", 10, 9, {
      number: 40,
    }),
    run("actions:1:2", "atlas-repo", "ci", "CI", "passed", HEAD, "main", 8, 6, {
      number: 40,
    }),
    run("actions:2:1", "atlas-repo", "ci", "Docs", "running", HEAD, "main", 5, null, {
      number: 12,
    }),
    run("actions:3:1", "atlas-repo", "ci", "CI", "passed", PREVIOUS, "main", 600, 590, {
      number: 39,
    }),
    run(
      "actions:4:1",
      "atlas-repo",
      "check",
      "Deployed version",
      "passed",
      PREVIOUS,
      "main",
      598,
      597,
    ),
    run(
      "actions:5:1",
      "atlas-repo",
      "check",
      "Deployed version",
      "failed",
      BRANCH_SHA,
      "feat/reading",
      100,
      99,
    ),
    // A scheduled workflow, with no commit of its own.
    run(
      "actions:7:1",
      "atlas-repo",
      "scheduled",
      "Refresh graph",
      "passed",
      null,
      "main",
      200,
      198,
      { number: 7, url: `https://github.com/${REPOSITORY}/actions/runs/7` },
    ),
    // Run by hand since: its latest result, but not its schedule.
    run("actions:8:1", "atlas-repo", "scheduled", "Refresh graph", "failed", null, "main", 50, 49, {
      number: 8,
      byHand: true,
    }),
    // A pull request, its CI and its preview.
    run("actions:6:1", "atlas-repo", "ci", "CI", "passed", BRANCH_SHA, "feat/reading", 119, 115, {
      number: 41,
    }),
    env.DB.prepare(
      `INSERT INTO pull_requests (repository, number, title, author, draft, branch, sha, opened_at,
         source_updated_at)
       VALUES (?, 125, 'feat: reading time on posts', 'example-org', 1, 'feat/reading', ?, ?, ?)`,
    ).bind(REPOSITORY, BRANCH_SHA, at(120), at(120)),
    env.DB.prepare(
      `INSERT INTO previews (repository, branch, node, url, sha, origin, at)
       VALUES (?, 'feat/reading', 'atlas-site-worker', 'https://feat-reading-site.example.workers.dev/', ?, 'build', ?)`,
    ).bind(REPOSITORY, BRANCH_SHA, at(115)),
    // GitHub's webhooks were degraded while the deploy ran; Actions was later, and isn't on its path.
    env.DB.prepare(
      `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, started_at,
         ended_at, components, first_seen_at, updated_at)
       VALUES ('github', 'e1', 'incident', 'Delayed webhook deliveries', 'minor', 'investigating', ?,
               NULL, '["Webhooks"]', ?, ?),
              ('github', 'e2', 'incident', 'Delayed Actions runs', 'minor', 'investigating', ?, NULL,
               '["Actions"]', ?, ?)`,
    ).bind(at(20), at(20), at(20), at(15), at(15), at(15)),
  ]);
});

describe("GET /api/nodes/:id", () => {
  it("gives a delivery its recent deploys, what its runtime still serves, and overlapping events", async () => {
    const { status, body } = await detail("atlas-site-build");
    expect(status).toBe(200);
    expect(body.connector).toMatchObject({
      name: "GitHub",
      lastWebhookAt: at(2),
      fresh: true,
      reported: false,
    });
    const delivery = body.delivery;
    // Skipped runs are left out.
    expect(delivery?.runs.map((entry) => entry.state)).toEqual(["failed", "passed"]);
    expect(delivery?.runs[0]).toMatchObject({
      reference: { kind: "build", id: "9f1e2a3b" },
      message: "Bump the actions group",
      commitUrl: `https://github.com/${REPOSITORY}/commit/${HEAD}`,
    });
    expect(delivery?.runtime).toEqual({ id: "atlas-site-worker", label: "atlas" });
    expect(delivery?.serving).toEqual({ sha: PREVIOUS, at: at(599) });
    expect(delivery?.events.map((event) => event.title)).toEqual(["Delayed webhook deliveries"]);
    expect(delivery?.events[0]?.pathComponents).toEqual(["Webhooks"]);
    expect(body.repository).toBeNull();
  });

  it("gives a repository CI on its head, its checks, the last finished CI and pull requests", async () => {
    const repository = (await detail("atlas-repo")).body.repository;
    expect(repository?.branch).toBe("main");
    expect(repository?.head).toMatchObject({ sha: HEAD, message: "Bump the actions group" });
    // Each workflow's latest run on the head.
    expect(repository?.ci.map((entry) => [entry.name, entry.state])).toEqual([
      ["CI", "passed"],
      ["Docs", "running"],
    ]);
    expect(repository?.ci[0]?.reference).toEqual({ kind: "run", id: "#40" });
    // Only checks on the default branch; one for a preview branch isn't here.
    expect(repository?.checks.map((entry) => [entry.name, entry.state, entry.sha])).toEqual([
      ["Deployed version", "passed", PREVIOUS],
    ]);
    expect(repository?.checks[0]?.message).toBe("A stepped rail");
    // While Docs runs on the head, the newest finished run on another commit.
    expect(repository?.lastFinished).toMatchObject({ sha: PREVIOUS, state: "passed" });
    expect(repository?.pullRequests).toEqual([
      {
        number: 125,
        title: "feat: reading time on posts",
        author: "example-org",
        draft: true,
        branch: "feat/reading",
        sha: BRANCH_SHA,
        openedAt: at(120),
        url: `https://github.com/${REPOSITORY}/pull/125`,
        ci: "passing",
        previews: [
          {
            node: "atlas-site-worker",
            label: "atlas",
            url: "https://feat-reading-site.example.workers.dev/",
            at: at(115),
          },
        ],
      },
    ]);
    // One scheduled run says nothing yet about how often it runs, so it can't be missed.
    expect(repository?.scheduled).toMatchObject([
      {
        name: "Refresh graph",
        latest: { state: "failed", endedAt: at(49), byHand: true },
        recent: [{ state: "passed", startedAt: at(200) }],
        everyMs: null,
        missedDue: null,
      },
    ]);
  });

  it("has nothing read for a runtime before its connector reads, and no endpoints or unknown nodes", async () => {
    // A runtime that names a Worker is the Cloudflare connector's, which hasn't read yet here.
    expect((await detail("atlas-site-worker")).body).toEqual({
      node: "atlas-site-worker",
      connector: {
        name: "Cloudflare",
        lastReadAt: null,
        lastWebhookAt: null,
        fresh: false,
        reported: false,
      },
      delivery: null,
      repository: null,
      runtime: null,
      listing: null,
    });
    expect((await detail("atlas-site-endpoint")).status).toBe(404);
    expect((await detail("nope")).status).toBe(404);
  });
});

describe("GET /api/changes/:project/:sha", () => {
  it("joins a commit's runs by node, with its stages", async () => {
    const response = await exports.default.fetch(`${origin}/api/changes/atlas/${HEAD}`);
    expect(response.status).toBe(200);
    const body = await response.json<ChangeDetailResponse>();
    expect(body).toMatchObject({
      project: { id: "atlas", label: "Atlas" },
      sha: HEAD,
      message: "Bump the actions group",
      branch: "main",
      url: `https://github.com/${REPOSITORY}/commit/${HEAD}`,
      // CI's Docs workflow still runs; one deploy failed and the other hasn't started.
      stages: {
        ci: "running",
        deploy: "failed",
        version: "skipped",
        check: "skipped",
        release: null,
      },
      live: { serving: 0, of: 2 },
    });
    const repository = body.nodes.find((node) => node.kind === "repository");
    expect(repository?.kind === "repository" ? repository.runs.map((run) => run.name) : []).toEqual(
      ["CI", "Docs"],
    );
    expect(body.nodes.find((node) => node.node === "atlas-site-build")).toMatchObject({
      kind: "delivery",
      run: { state: "failed" },
    });
    expect(body.nodes.find((node) => node.node === "design-system-build")).toMatchObject({
      kind: "delivery",
      run: null,
    });
  });

  it("refuses an unknown project or a malformed commit", async () => {
    expect((await exports.default.fetch(`${origin}/api/changes/nope/${HEAD}`)).status).toBe(404);
    expect((await exports.default.fetch(`${origin}/api/changes/atlas/abc`)).status).toBe(404);
  });

  it("gives the topology each project's latest change and header items", async () => {
    const body = await (
      await exports.default.fetch(`${origin}/api/topology`)
    ).json<TopologyResponse>();
    const project = body.projects.find((candidate) => candidate.id === "atlas");
    expect(project?.latestChange).toEqual({
      sha: HEAD,
      committedAt: at(10),
      stages: {
        ci: "running",
        deploy: "failed",
        version: "skipped",
        check: "skipped",
        release: null,
      },
    });
    // The scheduled workflow's run by hand failed after its scheduled run passed.
    expect(project?.items).toEqual([
      { kind: "deploy-failed", node: "atlas-site-build", label: "Deploy main", at: at(8) },
      { kind: "scheduled-failed", node: "atlas-repo", label: "Refresh graph", at: at(49) },
    ]);
    // A failed deploy never changes the project's own state.
    expect(project?.runtimeState).not.toBe("outage");
  });
});

describe("runtimes from Cloudflare", () => {
  it("shows what a Worker serves, a declared rebuild as its commit, and liveness from it", async () => {
    const version = "90c180ed-1111-4000-8000-000000000000";
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO system_state (key, value, updated_at) VALUES ('cloudflare_connector', ?, ?)`,
      ).bind(
        JSON.stringify({
          attemptedAt: at(2),
          lastReadAt: at(2),
          problem: null,
          guardCheckedAt: at(2),
          workers: [],
        }),
        at(2),
      ),
      // A deploy-hook rebuild: no GitHub record, and "Deploy main" declares rebuilds.
      env.DB.prepare(
        `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions,
           updated_at)
         VALUES ('cloudflare', 'dep-rebuild', 'atlas-site-worker', ?, 'wrangler', 'deployment',
                 ?, ?)`,
      ).bind(at(5), JSON.stringify([{ version, percent: 100 }]), at(2)),
      env.DB.prepare(
        `INSERT INTO resources (node, type, name, first_seen_at)
         VALUES ('atlas-site-worker', 'd1', 'SESSIONS_DB', ?)`,
      ).bind(at(2)),
    ]);

    const topology = await (
      await exports.default.fetch(`${origin}/api/topology`)
    ).json<TopologyResponse>();
    const worker = topology.projects
      .flatMap((project) => project.nodes)
      .find((node) => node.id === "atlas-site-worker");
    expect(worker?.delivery).toEqual({ line: "version", sha: HEAD, version, at: at(5) });

    const panel = (await detail("atlas-site-worker")).body;
    expect(panel.connector).toMatchObject({ name: "Cloudflare", fresh: true });
    expect(panel.runtime?.deployments[0]).toMatchObject({
      source: "wrangler",
      versions: [
        {
          version,
          origin: "rebuild",
          sha: HEAD,
          message: "Bump the actions group",
          delivery: { id: "atlas-site-build", label: "Deploy main" },
        },
      ],
    });
    expect(panel.runtime?.resources).toEqual([{ type: "d1", name: "SESSIONS_DB" }]);

    // The rebuilt runtime serves the head; the design system's Worker has no deployment read.
    const change = await (
      await exports.default.fetch(`${origin}/api/changes/atlas/${HEAD}`)
    ).json<ChangeDetailResponse>();
    expect(change.nodes.find((node) => node.node === "atlas-site-worker")).toMatchObject({
      live: false,
    });
  });
});
