import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ProjectHistoryResponse } from "../../shared/api";
import { topology } from "../topology";
import { projectHistory } from "./project-history";

const db = env.DB;
const NOW = Date.parse("2026-11-30T09:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const DAY = 1_440;
const SHA = (seed: string) => seed.padEnd(40, "0");
const VERSION = (seed: string) => `${seed}-0000-4000-8000-000000000000`;
const REPOSITORY = "example-org/inkwell";

const project = topology.projects.find((candidate) => candidate.id === "inkwell");
if (project === undefined) throw new Error("expected the inkwell project");

function commit(sha: string, message: string, ago: number) {
  return db
    .prepare(
      `INSERT INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at)
       VALUES (?, ?, ?, 'Sample author', ?, 'main', ?)`,
    )
    .bind(REPOSITORY, sha, message, at(ago), at(ago));
}

function run(options: {
  id: string;
  node: string;
  kind: string;
  state: string;
  sha: string;
  start: number;
  end: number | null;
  version?: string;
  name?: string;
  byHand?: boolean;
}) {
  return db
    .prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         version, by_hand, source_updated_at, updated_at)
       VALUES ('github', ?, ?, ?, ?, ?, 'main', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      options.id,
      options.node,
      options.kind,
      options.name ?? "Workers Builds",
      options.state,
      options.sha,
      at(options.start),
      options.end === null ? null : at(options.end),
      options.version ?? null,
      options.byHand === true ? 1 : 0,
      at(options.start),
      at(options.start),
    );
}

function deployment(id: string, ago: number, version: string, source: string, trigger: string) {
  return db
    .prepare(
      `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, updated_at)
       VALUES ('cloudflare', ?, 'inkwell-worker', ?, ?, ?, ?, ?)`,
    )
    .bind(id, at(ago), source, trigger, JSON.stringify([{ version, percent: 100 }]), at(ago));
}

const window = (range: "7d" | "30d", days: number) => ({
  range,
  from: at(days * DAY),
  end: at(0),
  utcOffset: 0,
  now: NOW,
  preview: false,
});

beforeEach(async () => {
  await db.batch([
    ...[
      "runs",
      "changes",
      "deployments",
      "incidents",
      "incident_updates",
      "releases",
      "listings",
      "heartbeat_runs",
      "maintenance_window_monitors",
      "maintenance_windows",
    ].map((table) => db.prepare(`DELETE FROM ${table}`)),
    db
      .prepare(
        "INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES ('github_default_branches', ?, ?)",
      )
      .bind(JSON.stringify({ [REPOSITORY]: "main" }), at(0)),
  ]);
  await db.batch([
    // Ten days ago a commit went live; two days ago one failed to deploy; an hour ago one went
    // live and was released. A commit from 40 days ago is outside the range.
    commit(SHA("c0"), "Earlier change", 10 * DAY),
    run({
      id: "b0",
      node: "inkwell-build",
      kind: "deploy",
      state: "passed",
      sha: SHA("c0"),
      start: 10 * DAY - 1,
      end: 10 * DAY - 3,
      version: VERSION("aaaaaaaa"),
    }),
    commit(SHA("c2"), "Cache lookups", 2 * DAY),
    run({
      id: "b2",
      node: "inkwell-build",
      kind: "deploy",
      state: "failed",
      sha: SHA("c2"),
      start: 2 * DAY - 1,
      end: 2 * DAY - 2,
    }),
    commit(SHA("c1"), "Lint subject lines", 60),
    run({
      id: "ci1",
      node: "inkwell-repo",
      kind: "ci",
      state: "passed",
      sha: SHA("c1"),
      start: 59,
      end: 57,
      name: "CI",
    }),
    run({
      id: "b1",
      node: "inkwell-build",
      kind: "deploy",
      state: "passed",
      sha: SHA("c1"),
      start: 58,
      end: 55,
      version: VERSION("bbbbbbbb"),
    }),
    run({
      id: "r1",
      node: "inkwell-release",
      kind: "deploy",
      state: "passed",
      sha: SHA("c1"),
      start: 58,
      end: 53,
      name: "Release",
    }),
    commit(SHA("old"), "Long ago", 40 * DAY),
    // The pipeline's own deployment of c1 is its run; a dashboard rollback during an incident isn't.
    deployment("dep-c1", 55, VERSION("bbbbbbbb"), "wrangler", "deployment"),
    deployment("dep-back", 5 * DAY, VERSION("aaaaaaaa"), "dashboard", "rollback"),
    db
      .prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id,
           opening_reason, recovered_at, recovery_run_id)
         VALUES ('inkwell-x', 'inkwell', 'recovered', ?, 'r-open', 'r-first', 'unexpected_status', ?, 'r-rec')`,
      )
      .bind(at(5 * DAY + 10), at(5 * DAY - 28)),
    run({
      id: "audit",
      node: "inkwell-repo",
      kind: "scheduled",
      state: "failed",
      sha: SHA("c0"),
      start: 3 * DAY,
      end: 3 * DAY - 2,
      name: "Audit",
    }),
    run({
      id: "audit-by-hand",
      node: "inkwell-repo",
      kind: "scheduled",
      state: "failed",
      sha: SHA("c0"),
      start: 2 * DAY,
      end: 2 * DAY - 2,
      name: "Audit",
      byHand: true,
    }),
    db
      .prepare(
        `INSERT INTO releases (repository, tag, name, published_at, url, first_seen_at)
         VALUES (?, 'v1.1.8', '1.1.8', ?, NULL, ?), (?, 'v1.1.7', '1.1.7', ?, NULL, ?)`,
      )
      .bind(REPOSITORY, at(54), at(54), REPOSITORY, at(40 * DAY), at(40 * DAY)),
    db
      .prepare(
        `INSERT INTO listings (node, version, published_at, versions, url, changed_at)
         VALUES ('inkwell-vscode', '1.1.8', ?, '["1.1.8","1.1.7"]', 'https://example.com/a', ?),
                ('inkwell-openvsx', '1.1.7', ?, '["1.1.7"]', 'https://example.com/b', ?)`,
      )
      .bind(at(50), at(50), at(40 * DAY), at(40 * DAY)),
  ]);
});

describe("projectHistory", () => {
  it("gathers a project's commits, deploys, incidents, releases and scheduled failures in range", async () => {
    const view = await projectHistory(db, topology, project, window("30d", 30));

    expect(view.commits.map((entry) => entry.message)).toEqual([
      "Lint subject lines",
      "Cache lookups",
      "Earlier change",
    ]);
    const [latest, failed, earlier] = view.commits;
    expect(latest).toMatchObject({ liveAt: at(55), failed: null });
    expect(latest?.stages).toMatchObject({ ci: "passed", deploy: "passed", version: "passed" });
    // The failed deploy left the runtime on the commit before it.
    expect(failed?.liveAt).toBeNull();
    expect(failed?.failed).toMatchObject({ label: "Deploy main", keptServing: SHA("c0") });
    expect(earlier?.liveAt).toBe(at(10 * DAY - 3));

    // Three pipeline deploys and the rollback; the Release run publishes, so it isn't a deploy.
    expect(view.deploys.map((deploy) => [deploy.kind, deploy.state])).toEqual([
      ["run", "passed"],
      ["outside", "passed"],
      ["run", "failed"],
      ["run", "passed"],
    ]);
    expect(view.outside).toHaveLength(1);
    expect(view.outside[0]?.deployment).toMatchObject({ triggeredBy: "rollback" });
    // Nothing older was read, so it has nothing to say it replaced.
    expect(view.outside[0]?.previous).toBeNull();

    expect(view.incidents).toEqual([
      expect.objectContaining({ id: "inkwell-x", deploysOnPath: 1, latestUpdate: null }),
    ]);
    expect(view.releases).toHaveLength(1);
    expect(view.releases[0]).toMatchObject({ tag: "v1.1.8", run: { id: "r1" } });
    expect(view.releases[0]?.listings).toEqual([
      expect.objectContaining({ node: "inkwell-vscode", listed: true, at: at(50) }),
      expect.objectContaining({ node: "inkwell-openvsx", listed: false, at: null }),
    ]);
    // A failed run by hand is listed too, newest first.
    expect(view.scheduled.map((entry) => [entry.run.id, entry.run.byHand ?? false])).toEqual([
      ["audit-by-hand", true],
      ["audit", false],
    ]);

    expect(view.figures.deploys).toEqual({ total: 4, failed: 1, outside: 1 });
    expect(view.figures.incidents).toEqual({ count: 1, longestMinutes: 38, downMinutes: 38 });
    // From commit to live: 5 minutes for the latest, 3 for the earlier.
    expect(view.figures.commitToLive).toEqual({ medianSeconds: 240, of: 2 });
    expect(view.figures.releases).toEqual({
      count: 1,
      latest: { tag: "v1.1.8", listed: 1, of: 2 },
    });
    expect(view.figures.availability?.monitors.map((monitor) => monitor.id)).toEqual(["inkwell"]);
    // No heartbeats on this project.
    expect(view.figures.heartbeats).toBeNull();
    expect(view.heartbeats).toEqual([]);
    expect(view.truncated).toBe(false);
  });

  it("leaves out what happened before the range, and says when nothing has read recently", async () => {
    const view = await projectHistory(db, topology, project, window("7d", 7));

    expect(view.commits.map((entry) => entry.sha)).toEqual([SHA("c1"), SHA("c2")]);
    // The incident and rollback five days ago are in range; the deploy ten days ago isn't.
    expect(view.incidents.map((incident) => incident.id)).toEqual(["inkwell-x"]);
    expect(view.deploys.map((deploy) => deploy.kind)).toEqual(["outside", "run", "run"]);
    // What served before the range still explains a failed deploy inside it.
    expect(view.commits[1]?.failed?.keptServing).toBe(SHA("c0"));
    expect(view.connectors).toEqual([
      { name: "GitHub", readAt: null, fresh: false },
      { name: "Cloudflare", readAt: null, fresh: false },
    ]);
  });
});

describe("a project's heartbeats in its history", () => {
  const site = topology.projects.find((candidate) => candidate.id === "atlas");
  if (site === undefined) throw new Error("expected the atlas project");

  beforeEach(async () => {
    const run = db.prepare(
      `INSERT INTO heartbeat_runs
         (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, errors)
       VALUES (?, ?, ?, ?, ?, 'r', ?)`,
    );
    await db.batch([
      run.bind(
        "session-cleanup",
        "2026-11-26T03:17Z",
        "passed",
        null,
        "2026-11-26T03:17:01Z",
        null,
      ),
      // Opened its incident, which recovered when it passed two days later.
      run.bind("session-cleanup", "2026-11-27T03:17Z", "missed", null, null, null),
      run.bind("session-cleanup", "2026-11-28T03:17Z", "missed", null, null, null),
      run.bind(
        "session-cleanup",
        "2026-11-29T03:17Z",
        "passed",
        null,
        "2026-11-29T03:17:01Z",
        null,
      ),
      // A failure inside a maintenance window.
      run.bind(
        "session-cleanup",
        "2026-11-30T03:17Z",
        "failed",
        null,
        "2026-11-30T03:17:09.000Z",
        JSON.stringify(["D1_ERROR: no such table", "at retention"]),
      ),
      // One that opened nothing, and one before the range.
      run.bind("sitemap-refresh", "2026-11-25T14:17Z", "missed", null, null, null),
      run.bind("sitemap-refresh", "2026-10-20T14:17Z", "missed", null, null, null),
      db.prepare(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, recovered_at, opening_run_id,
           first_failure_run_id, recovery_run_id, opening_reason)
         VALUES ('consent-1', 'session-cleanup', 'recovered', '2026-11-27T03:32:00.000Z',
           '2026-11-29T03:18:00.000Z', '2026-11-27T03:17Z', '2026-11-27T03:17Z',
           '2026-11-29T03:17Z', 'missed')`,
      ),
      db
        .prepare(
          `INSERT INTO maintenance_windows (id, title, starts_at, ends_at, planned_ends_at,
           created_at, updated_at)
         VALUES ('w1', 'Moving the database', '2026-11-30T03:00:00.000Z',
           '2026-11-30T04:00:00.000Z', '2026-11-30T04:00:00.000Z', ?, ?)`,
        )
        .bind(at(0), at(0)),
      db.prepare(
        "INSERT INTO maintenance_window_monitors (window_id, monitor_id) VALUES ('w1', 'session-cleanup')",
      ),
    ]);
  });

  it("gives its incidents, the times it missed or failed without opening one, and how often it was on time", async () => {
    const view = await projectHistory(db, topology, site, window("30d", 30));

    expect(view.incidents).toEqual([
      expect.objectContaining({
        id: "consent-1",
        kind: "heartbeat",
        monitorId: "session-cleanup",
        monitorLabel: "Session cleanup",
        host: null,
        openingReason: "missed",
        openingRunId: "2026-11-27T03:17Z",
      }),
    ]);
    // The time that opened the incident is its row; the rest each say why they opened nothing.
    expect(view.heartbeats).toEqual([
      {
        heartbeat: "session-cleanup",
        label: "Session cleanup",
        due: "2026-11-30T03:17:00.000Z",
        state: "failed",
        reportedAt: "2026-11-30T03:17:09.000Z",
        error: "D1_ERROR: no such table",
        incidentId: null,
        context: "maintenance",
      },
      {
        heartbeat: "session-cleanup",
        label: "Session cleanup",
        due: "2026-11-28T03:17:00.000Z",
        state: "missed",
        reportedAt: null,
        error: null,
        incidentId: "consent-1",
        context: "incident",
      },
      {
        heartbeat: "sitemap-refresh",
        label: "Sitemap refresh",
        due: "2026-11-25T14:17:00.000Z",
        state: "missed",
        reportedAt: null,
        error: null,
        incidentId: null,
        context: "streak",
      },
    ]);
    // Counted as an incident, but a heartbeat that didn't report isn't time down.
    expect(view.figures.incidents).toEqual({ count: 1, longestMinutes: 2_866, downMinutes: 0 });
    expect(view.figures.heartbeats).toEqual({ onTime: 2, due: 6 });
    // A window on a heartbeat alone is the project's too.
    expect(view.maintenance).toEqual([
      expect.objectContaining({ id: "w1", monitors: ["session-cleanup"] }),
    ]);
  });
});

describe("GET /api/projects/:id/history", () => {
  it("answers for a project and refuses an unknown range or project", async () => {
    const ok = await exports.default.fetch(
      "http://localhost/api/projects/inkwell/history?range=7d&utcOffset=660",
    );
    expect(ok.status).toBe(200);
    const body = await ok.json<ProjectHistoryResponse>();
    expect(body).toMatchObject({ project: "inkwell", range: "7d" });

    const range = await exports.default.fetch(
      "http://localhost/api/projects/inkwell/history?range=1y",
    );
    expect(range.status).toBe(400);
    const missing = await exports.default.fetch("http://localhost/api/projects/nope/history");
    expect(missing.status).toBe(404);
  });
});
