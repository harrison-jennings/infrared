import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { ChangeDetailResponse, SummaryResponse, TopologyResponse } from "../../shared/api";
import { environmentOf } from "../environment";
import { runCycle, toRunId } from "../monitor/cycle";
import { fakeDependencies } from "../test/fixtures";
import { topology } from "../topology";

const origin = "http://localhost";
const monitor = topology.monitors.find((candidate) => candidate.assertion.type === "exact");
if (monitor === undefined) throw new Error("Expected an exact-assertion monitor in the topology");

beforeAll(async () => {
  const { deps } = fakeDependencies({
    [monitor.url]: () => new Response("down", { status: 503 }),
  });
  for (const minute of [0, 1]) {
    await runCycle(env.DB, [monitor], toRunId(Date.UTC(2026, 10, 21, 11, minute)), deps);
  }
});

async function fetchTopology() {
  return (await exports.default.fetch(`${origin}/api/topology`)).json<TopologyResponse>();
}

describe("GET /api/topology", () => {
  it("returns every project with its nodes, edges and the topology hash", async () => {
    const body = await fetchTopology();
    expect(body.hash).toBe(topology.hash);
    expect(body.projects.map((project) => project.id)).toEqual(
      topology.projects.map((project) => project.id),
    );
    for (const project of body.projects) {
      const source = topology.projects.find((candidate) => candidate.id === project.id);
      expect(project.edges).toEqual(source?.edges);
      expect(project.nodes.map((node) => node.id)).toEqual(source?.nodes.map((node) => node.id));
    }
  });

  it("overlays runtime state on monitored endpoints only", async () => {
    const body = await fetchTopology();
    const nodes = body.projects.flatMap((project) => project.nodes);
    const endpoint = nodes.find((node) => node.kind === "endpoint" && node.monitor === monitor.id);

    expect(endpoint?.state).toMatchObject({ runtimeState: "outage" });
    expect(
      nodes.filter((node) => node.kind !== "endpoint").every((node) => node.state === null),
    ).toBe(true);
  });

  it("rolls each project up to its most severe endpoint, never falsely operational", async () => {
    const body = await fetchTopology();
    const failing = body.projects.find((project) => project.id === monitor.project);
    const others = body.projects.filter((project) => project.id !== monitor.project);

    expect(failing?.runtimeState).toBe("outage");
    expect(others.every((project) => project.runtimeState === "unknown")).toBe(true);
  });

  it("includes each monitored endpoint's recent checks, oldest first", async () => {
    const body = await fetchTopology();
    const nodes = body.projects.flatMap((project) => project.nodes);
    const endpoint = nodes.find((node) => node.kind === "endpoint" && node.monitor === monitor.id);

    expect(endpoint?.checks).toMatchObject({
      intervalSeconds: 60,
      failuresToOpen: monitor.incidentPolicy.failuresToOpen,
      successesToRecover: monitor.incidentPolicy.successesToRecover,
      latestCheck: { runId: "2026-11-21T11:01Z", outcome: "failure", statusCode: 503 },
    });
    expect(endpoint?.checks?.recent.map((check) => check.runId)).toEqual([
      "2026-11-21T11:00Z",
      "2026-11-21T11:01Z",
    ]);
    expect(endpoint?.checks?.recent[1]).toMatchObject({
      outcome: "failure",
      failureReason: "unexpected_status",
      statusCode: 503,
    });
    expect(
      nodes.filter((node) => node.kind !== "endpoint").every((node) => node.checks === null),
    ).toBe(true);
  });

  it("passes each project's icon through", async () => {
    const body = await fetchTopology();
    expect(body.projects.map((project) => project.icon)).toEqual(
      topology.projects.map((project) => project.icon),
    );
  });

  it("gives infrastructure nodes their providers' state, and lists provider tiles and data centres", async () => {
    const at = new Date().toISOString();
    const fresh = {
      lastReadAt: at,
      lastAttemptAt: at,
      failures: 0,
      problem: null,
      httpStatus: null,
    };
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO system_state (key, value, updated_at) VALUES ('provider_feeds', ?, ?)`,
      ).bind(JSON.stringify({ cloudflare: fresh, github: fresh, "google-cloud": fresh }), at),
      env.DB.prepare(
        `INSERT INTO provider_components (provider, component_id, name, group_name, state, changed_at)
         VALUES ('cloudflare', 'w', 'Workers', NULL, 'degraded', ?),
                ('cloudflare', 'syd', 'Sydney, Australia - (SYD)', 'Oceania', 'maintenance', ?)`,
      ).bind(at, at),
    ]);
    const body = await fetchTopology();
    const nodes = body.projects.flatMap((project) => project.nodes);
    const worker = nodes.find(
      (node) => node.kind === "runtime" && node.platform === "cloudflare-workers",
    );
    expect(worker?.providerStatus[0]).toMatchObject({ provider: "cloudflare", state: "degraded" });
    expect(
      nodes
        .filter((node) => node.kind === "endpoint")
        .every((node) => node.providerStatus.length === 0),
    ).toBe(true);
    const tile = body.providers.tiles.find((candidate) => candidate.provider === "cloudflare");
    expect(tile).toMatchObject({ state: "degraded" });
    expect(tile?.components).toContainEqual(
      expect.objectContaining({ name: "Workers", state: "degraded" }),
    );
    expect(tile?.affected).toContain(worker?.id);
    const sydney = body.providers.dataCentres.find((centre) => centre.code === "SYD");
    expect(sydney).toMatchObject({ name: "Sydney, Australia - (SYD)", state: "maintenance" });
  });

  it("says whether monitoring has checked recently", async () => {
    const body = await fetchTopology();
    // Tests run with monitoring switched off, so projects show when they were last checked.
    expect(body.monitoring.fresh).toBe(false);
  });

  it("says a connector hasn't read when it never has, rather than any state", async () => {
    const body = await fetchTopology();
    const nodes = body.projects.flatMap((project) => project.nodes);
    expect(nodes.find((node) => node.id === "atlas-repo")?.delivery).toEqual({
      line: "stale",
      connector: "GitHub",
      since: null,
    });
    // Nothing reads endpoints or Cloud Run, so they carry no line.
    expect(nodes.find((node) => node.kind === "endpoint")?.delivery).toBeNull();
  });

  it("gives repository, delivery and runtime nodes their own lines from the records", async () => {
    const now = Date.now();
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
    const head = "4d7e2b9".padEnd(40, "0");
    const previous = "ac39280".padEnd(40, "0");
    const run = env.DB.prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         source_updated_at, updated_at)
       VALUES ('github', ?, ?, ?, ?, ?, 'main', ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO system_state (key, value, updated_at) VALUES ('github_connector', ?, ?)`,
      ).bind(
        JSON.stringify({ attemptedAt: at(1), lastReadAt: at(1), problem: null, repositories: [] }),
        at(1),
      ),
      env.DB.prepare(
        `INSERT INTO system_state (key, value, updated_at) VALUES ('github_default_branches', ?, ?)`,
      ).bind(JSON.stringify({ "example-org/atlas-web": "main" }), at(1)),
      env.DB.prepare(
        `INSERT INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at)
         VALUES ('example-org/atlas-web', ?, 'Older', 'A', ?, 'main', ?),
                ('example-org/atlas-web', ?, 'Newer', 'A', ?, 'main', ?)`,
      ).bind(previous, at(600), at(600), head, at(3), at(3)),
      run.bind(
        "ci-old",
        "atlas-repo",
        "ci",
        "CI",
        "failed",
        previous,
        at(600),
        at(590),
        at(590),
        at(590),
      ),
      run.bind("ci-1", "atlas-repo", "ci", "CI", "passed", head, at(3), at(2), at(2), at(2)),
      run.bind("ci-2", "atlas-repo", "ci", "Docs", "running", head, at(3), null, at(3), at(3)),
      run.bind(
        "b-old",
        "atlas-site-build",
        "deploy",
        "Workers Builds",
        "passed",
        previous,
        at(600),
        at(599),
        at(599),
        at(599),
      ),
      run.bind(
        "b-new",
        "atlas-site-build",
        "deploy",
        "Workers Builds",
        "failed",
        head,
        at(3),
        at(2),
        at(2),
        at(2),
      ),
      run.bind(
        "b-run",
        "design-system-build",
        "deploy",
        "Workers Builds",
        "running",
        head,
        at(1),
        null,
        at(1),
        at(1),
      ),
    ]);
    const body = await fetchTopology();
    const line = (id: string) =>
      body.projects.flatMap((project) => project.nodes).find((node) => node.id === id)?.delivery;
    expect(line("atlas-repo")).toEqual({
      line: "ci",
      state: "running",
      branch: "main",
      sha: head,
    });
    expect(line("atlas-site-build")).toEqual({
      line: "deploy",
      state: "failed",
      sha: head,
      at: at(2),
    });
    // The runtime serves what last deployed successfully, not the failed deploy.
    expect(line("atlas-site-worker")).toEqual({
      line: "version",
      sha: previous,
      version: null,
      at: at(599),
    });
    expect(line("design-system-build")).toMatchObject({ line: "deploy", state: "running" });
    expect(line("design-system-worker")).toEqual({ line: "none", what: "deploys" });
    expect(line("compass-docs-repo")).toEqual({ line: "none", what: "runs" });

    const changed = await (
      await exports.default.fetch(`${origin}/api/topology/changed`)
    ).json<{ runsChangedAt: string | null }>();
    expect(changed.runsChangedAt).toBe(at(1));

    // A post-deploy check that failed on main turns the repository red while CI is still running;
    // one for a preview branch, or not yet linked to a commit, says nothing.
    const check = env.DB.prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         source_updated_at, updated_at)
       VALUES ('github', ?, 'atlas-repo', 'check', ?, 'failed', ?, ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch([
      check.bind("chk-preview", "Deployed version", "feature/x", head, at(1), at(1), at(1), at(1)),
      check.bind("chk-unlinked", "Smoke", null, null, at(1), at(1), at(1), at(1)),
    ]);
    expect((await fetchTopology()).projects[0]?.nodes[0]?.delivery).toMatchObject({ line: "ci" });
    await check
      .bind("chk-main", "Deployed version", "main", previous, at(1), at(1), at(1), at(1))
      .run();
    expect(
      (await fetchTopology()).projects
        .flatMap((project) => project.nodes)
        .find((node) => node.id === "atlas-repo")?.delivery,
    ).toEqual({ line: "check", state: "failed", branch: "main", sha: previous });
  });
});

describe("attached items", () => {
  it("hangs bindings and cron triggers under a runtime, and scheduled workflows under a repository", async () => {
    const now = Date.now();
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
    const scheduled = env.DB.prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         source_updated_at, updated_at)
       VALUES ('github', ?, 'atlas-repo', 'scheduled', ?, ?, 'main', NULL, ?, ?, ?, ?)`,
    );
    const connectors = (minutesAgo: number) => [
      env.DB.prepare(
        `INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES ('github_connector', ?, ?)`,
      ).bind(
        JSON.stringify({
          attemptedAt: at(minutesAgo),
          lastReadAt: at(minutesAgo),
          problem: null,
          repositories: [],
        }),
        at(minutesAgo),
      ),
      env.DB.prepare(
        `INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES ('cloudflare_connector', ?, ?)`,
      ).bind(
        JSON.stringify({
          attemptedAt: at(minutesAgo),
          lastReadAt: at(minutesAgo),
          problem: null,
          guardCheckedAt: at(minutesAgo),
          workers: [],
        }),
        at(minutesAgo),
      ),
    ];
    await env.DB.batch([
      ...connectors(1),
      env.DB.prepare(
        `INSERT INTO resources (node, type, name, first_seen_at)
         VALUES ('atlas-site-worker', 'schedule', '17 3 * * *', ?),
                ('atlas-site-worker', 'd1', 'SESSIONS_DB', ?)`,
      ).bind(at(600), at(600)),
      // An older failure, then a newer pass: only the newest run of each workflow counts.
      scheduled.bind("s-old", "Refresh graph", "failed", at(300), at(298), at(298), at(298)),
      scheduled.bind("s-new", "Refresh graph", "passed", at(60), at(58), at(58), at(58)),
      scheduled.bind("s-weekly", "Weekly check", "failed", at(30), at(28), at(28), at(28)),
    ]);
    const body = await fetchTopology();
    const node = (id: string) =>
      body.projects.flatMap((project) => project.nodes).find((candidate) => candidate.id === id);
    expect(node("atlas-site-worker")?.attached).toMatchObject([
      { kind: "binding", type: "d1", name: "SESSIONS_DB" },
      // The heartbeat on the same schedule joins its cron trigger; one with no cron trigger of its
      // own follows. Neither has reported yet.
      {
        kind: "cron",
        schedule: "17 3 * * *",
        heartbeat: { id: "session-cleanup", state: "waiting", due: null },
      },
      {
        kind: "heartbeat",
        id: "atlas-site-worker:heartbeat:sitemap-refresh",
        schedule: "17 1,14 * * *",
        heartbeat: { id: "sitemap-refresh", state: "waiting" },
      },
    ]);
    expect(node("atlas-repo")?.attached).toMatchObject([
      { kind: "workflow", name: "Refresh graph", state: "passed", at: at(58) },
      { kind: "workflow", name: "Weekly check", state: "failed", at: at(28) },
    ]);
    expect(node("atlas-site-build")?.attached).toEqual([]);
    // The failure is a header item, and the project's state still comes from its endpoints.
    const site = body.projects.find((project) =>
      project.nodes.some((candidate) => candidate.id === "atlas-repo"),
    );
    expect(site?.items).toContainEqual({
      kind: "scheduled-failed",
      node: "atlas-repo",
      label: "Weekly check",
      at: at(28),
    });
    expect(site?.items.filter((item) => item.kind === "scheduled-failed")).toHaveLength(1);

    // Stale connectors keep what they last read on the map, but the failure leaves the header.
    await env.DB.batch(connectors(120));
    const stale = await fetchTopology();
    const staleNode = (id: string) =>
      stale.projects.flatMap((project) => project.nodes).find((candidate) => candidate.id === id);
    expect(staleNode("atlas-site-worker")?.attached).toHaveLength(3);
    expect(staleNode("atlas-repo")?.attached).toHaveLength(2);
    expect(
      stale.projects
        .flatMap((project) => project.items)
        .some((item) => item.kind === "scheduled-failed"),
    ).toBe(false);
  });
});

describe("heartbeats", () => {
  it("shows each heartbeat's newest run, and puts a missed or failed one on its project", async () => {
    const run = env.DB.prepare(
      `INSERT OR REPLACE INTO heartbeat_runs
         (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, judged_run_id)
       VALUES (?, ?, ?, ?, ?, 'r', ?)`,
    );
    await env.DB.batch([
      run.bind(
        "session-cleanup",
        "2026-12-05T03:17Z",
        "passed",
        "2026-12-05T03:17:01.000Z",
        "2026-12-05T03:17:02.400Z",
        "2026-12-05T03:17Z",
      ),
      run.bind("session-cleanup", "2026-12-06T03:17Z", "missed", null, null, "2026-12-06T03:32Z"),
      run.bind(
        "sitemap-refresh",
        "2026-12-06T14:17Z",
        "passed",
        "2026-12-06T14:17:00.000Z",
        "2026-12-06T14:17:52.000Z",
        "2026-12-06T14:17Z",
      ),
    ]);
    const body = await fetchTopology();
    const worker = body.projects
      .flatMap((project) => project.nodes)
      .find((candidate) => candidate.id === "atlas-site-worker");
    const lines = worker?.attached.flatMap((item) =>
      item.kind === "cron" || item.kind === "heartbeat" ? [item.heartbeat] : [],
    );
    expect(lines).toEqual([
      {
        id: "session-cleanup",
        label: "Session cleanup",
        state: "missed",
        due: "2026-12-06T03:17:00.000Z",
        at: null,
        durationMs: null,
      },
      {
        id: "sitemap-refresh",
        label: "Sitemap refresh",
        state: "ran",
        due: "2026-12-06T14:17:00.000Z",
        at: "2026-12-06T14:17:52.000Z",
        durationMs: 52_000,
      },
    ]);
    const site = body.projects.find((project) => project.id === "atlas");
    expect(site?.items[0]).toEqual({
      kind: "heartbeat-missed",
      node: "atlas-site-worker",
      heartbeat: "session-cleanup",
      label: "Session cleanup",
      due: "2026-12-06T03:17:00.000Z",
    });
    await env.DB.prepare("DELETE FROM heartbeat_runs").run();
  });
});

describe("missed scheduled workflows", () => {
  it("marks a workflow missed from its own history, and only while GitHub is fresh", async () => {
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
    const github = (minutesAgo: number) =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES ('github_connector', ?, ?)`,
      ).bind(
        JSON.stringify({
          attemptedAt: new Date(now - minutesAgo * 60_000).toISOString(),
          lastReadAt: new Date(now - minutesAgo * 60_000).toISOString(),
          problem: null,
          repositories: [],
        }),
        new Date(now - minutesAgo * 60_000).toISOString(),
      );
    const weekly = env.DB.prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         source_updated_at, updated_at)
       VALUES ('github', ?, 'compass-docs-repo', 'scheduled', 'Spec check', 'passed', 'main', NULL, ?, ?, ?, ?)`,
    );
    // Weekly, the newest 13 days ago: the run due six days ago never came.
    await env.DB.batch([
      github(1),
      ...[13, 20, 27, 34].map((days) =>
        weekly.bind(
          `spec-${String(days)}`,
          daysAgo(days),
          daysAgo(days),
          daysAgo(days),
          daysAgo(days),
        ),
      ),
    ]);
    const body = await fetchTopology();
    const repo = body.projects
      .flatMap((project) => project.nodes)
      .find((node) => node.id === "compass-docs-repo");
    const due = repo?.attached.find((item) => item.kind === "workflow");
    expect(due?.kind === "workflow" ? due.missedDue : undefined).toBe(daysAgo(6));
    expect(body.projects.flatMap((project) => project.items)).toContainEqual({
      kind: "scheduled-missed",
      node: "compass-docs-repo",
      label: "Spec check",
      due: daysAgo(6),
    });

    // A stale connector can't tell a missed run from one it hasn't read.
    await github(120).run();
    const stale = await fetchTopology();
    const staleRepo = stale.projects
      .flatMap((project) => project.nodes)
      .find((node) => node.id === "compass-docs-repo");
    const quiet = staleRepo?.attached.find((item) => item.kind === "workflow");
    expect(quiet?.kind === "workflow" ? quiet.missedDue : undefined).toBeNull();
    expect(
      stale.projects
        .flatMap((project) => project.items)
        .some((item) => item.kind === "scheduled-missed"),
    ).toBe(false);
  });
});

describe("listings", () => {
  it("compares each listing with the newest release, names the release a run made, and says behind", async () => {
    const now = Date.now();
    const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    const state = (key: string, value: object) =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES (?, ?, ?)`,
      ).bind(key, JSON.stringify(value), at(1));
    const listing = env.DB.prepare(
      `INSERT OR REPLACE INTO listings (node, version, published_at, versions, url, changed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch([
      state("github_connector", {
        attemptedAt: at(1),
        lastReadAt: at(1),
        problem: null,
        repositories: [],
      }),
      state("listings_connector", { attemptedAt: at(2), lastReadAt: at(2), listings: [] }),
      env.DB.prepare(
        `INSERT INTO releases (repository, tag, name, published_at, url, first_seen_at)
         VALUES ('example-org/inkwell', 'v1.1.8', '1.1.8', ?, NULL, ?),
                ('example-org/inkwell', 'v1.1.7', '1.1.7', ?, NULL, ?)`,
      ).bind(at(600), at(600), at(20_000), at(20_000)),
      listing.bind(
        "inkwell-vscode",
        "1.1.8",
        at(590),
        '["1.1.8","1.1.7"]',
        "https://example",
        at(590),
      ),
      listing.bind(
        "inkwell-openvsx",
        "1.1.7",
        at(20_000),
        '["1.1.7"]',
        "https://example",
        at(20_000),
      ),
      env.DB.prepare(
        `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
           source_updated_at, updated_at)
         VALUES ('github', 'release-1', 'inkwell-release', 'deploy', 'Release', 'failed', 'main', NULL,
           ?, ?, ?, ?)`,
      ).bind(at(605), at(595), at(595), at(595)),
    ]);
    const body = await fetchTopology();
    const inkwell = body.projects.find((project) => project.id === "inkwell");
    const node = (id: string) => inkwell?.nodes.find((candidate) => candidate.id === id);
    expect(node("inkwell-vscode")?.delivery).toEqual({
      line: "listing",
      state: "matches",
      version: "1.1.8",
      release: "v1.1.8",
      at: at(590),
    });
    expect(node("inkwell-openvsx")?.delivery).toMatchObject({ state: "behind", version: "1.1.7" });
    expect(node("inkwell-openvsx")?.providerStatus).toEqual([]);
    expect(inkwell?.items).toContainEqual({
      kind: "listing-behind",
      node: "inkwell-openvsx",
      label: "Open VSX",
      release: "v1.1.8",
    });
    expect(inkwell?.runtimeState).not.toBe("outage");

    // Its panel: where the release stopped, which releases this listing has, and the other one.
    const panel = await (
      await exports.default.fetch(`${origin}/api/nodes/inkwell-openvsx`)
    ).json<{ listing: Record<string, unknown> | null }>();
    expect(panel.listing).toMatchObject({
      version: "1.1.7",
      release: { tag: "v1.1.8" },
      stopped: { name: "Release", state: "failed" },
      releases: [
        { tag: "v1.1.8", listed: false },
        { tag: "v1.1.7", listed: true },
      ],
      siblings: [{ node: "inkwell-vscode", marketplace: "VS Code Marketplace" }],
    });
    // The other has the release, so the run that failed after publishing it says nothing there.
    const other = await (
      await exports.default.fetch(`${origin}/api/nodes/inkwell-vscode`)
    ).json<{ listing: Record<string, unknown> | null }>();
    expect(other.listing).toMatchObject({ version: "1.1.8", stopped: null });

    // A later release's run is going: it isn't publishing this one.
    const later = env.DB.prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         source_updated_at, updated_at)
       VALUES ('github', 'release-2', 'inkwell-release', 'deploy', 'Release', 'running', 'main', NULL,
         ?, NULL, ?, ?)`,
    );
    await later.bind(at(1), at(1), at(1)).run();
    const during = (await fetchTopology()).projects
      .find((project) => project.id === "inkwell")
      ?.nodes.find((candidate) => candidate.id === "inkwell-openvsx");
    expect(during?.delivery).toMatchObject({ state: "behind", release: "v1.1.8" });
  });
});

describe("the release stage", () => {
  it("gives a project with listings a Release stage, and its change panel each listing's part", async () => {
    const now = Date.now();
    const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    const sha = "8aabf13".padEnd(40, "0");
    const state = (key: string, value: object) =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES (?, ?, ?)`,
      ).bind(key, JSON.stringify(value), at(1));
    await env.DB.batch([
      state("github_connector", {
        attemptedAt: at(1),
        lastReadAt: at(1),
        problem: null,
        repositories: [],
      }),
      state("github_default_branches", { "example-org/inkwell": "main" }),
      state("listings_connector", { attemptedAt: at(2), lastReadAt: at(2), listings: [] }),
      env.DB.prepare(
        `INSERT OR REPLACE INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at)
         VALUES ('example-org/inkwell', ?, 'Lint subject lines', 'A', ?, 'main', ?)`,
      ).bind(sha, at(70), at(70)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO runs (connector, id, node, kind, name, state, branch, sha, started_at,
           ended_at, source_updated_at, updated_at)
         VALUES ('github', 'release-stage', 'inkwell-release', 'deploy', 'Release', 'passed', 'main',
           ?, ?, ?, ?, ?)`,
      ).bind(sha, at(68), at(62), at(62), at(62)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO releases (repository, tag, name, published_at, url, first_seen_at)
         VALUES ('example-org/inkwell', 'v1.2.0', '1.2.0', ?, NULL, ?)`,
      ).bind(at(64), at(64)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO listings (node, version, published_at, versions, url, changed_at)
         VALUES ('inkwell-vscode', '1.2.0', ?, '["1.2.0","1.1.8"]', 'https://example', ?),
                ('inkwell-openvsx', '1.1.8', ?, '["1.1.8"]', 'https://example', ?)`,
      ).bind(at(60), at(60), at(9_000), at(9_000)),
    ]);
    const inkwell = (await fetchTopology()).projects.find((project) => project.id === "inkwell");
    expect(inkwell?.latestChange).toMatchObject({ sha, stages: { release: "failed" } });

    const change = await (
      await exports.default.fetch(`${origin}/api/changes/inkwell/${sha}`)
    ).json<ChangeDetailResponse>();
    expect(change.stages.release).toBe("failed");
    expect(change.published).toEqual({ listed: 1, of: 2 });
    expect(change.nodes.filter((node) => node.kind === "listing")).toEqual([
      expect.objectContaining({
        node: "inkwell-vscode",
        version: "1.2.0",
        listed: true,
        live: "1.2.0",
      }),
      expect.objectContaining({
        node: "inkwell-openvsx",
        version: "1.2.0",
        listed: false,
        live: "1.1.8",
      }),
    ]);
    expect(change.nodes).toContainEqual(
      expect.objectContaining({ kind: "delivery", node: "inkwell-release" }),
    );
  });
});

describe("environment", () => {
  it.each([
    ["production", "https://infrared.example.com/api/summary", "production"],
    ["preview", "https://preview.example.workers.dev/api/summary", "preview"],
    ["production", "http://localhost:5173/api/summary", "development"],
    ["preview", "http://127.0.0.1/api/summary", "development"],
    ["unexpected", "https://infrared.example.com/api/summary", "production"],
  ])("ENVIRONMENT=%s at %s is %s", (value, url, expected) => {
    expect(environmentOf({ ENVIRONMENT: value }, url)).toBe(expected);
  });

  it("is reported by the summary", async () => {
    const summary = await (
      await exports.default.fetch(`${origin}/api/summary`)
    ).json<SummaryResponse>();
    expect(summary.environment).toBe("development");
  });
});
