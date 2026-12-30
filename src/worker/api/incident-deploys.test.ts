import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { topology } from "../topology";
import { incidentDeploys } from "./incident-deploys";
import { providerWindow } from "./incident-providers";

const db = env.DB;
const NOW = Date.parse("2026-11-29T12:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const SHA = (seed: string) => seed.padEnd(40, "0");
const VERSION = (seed: string) => `${seed}-0000-4000-8000-000000000000`;

const monitor = topology.monitors.find((candidate) => candidate.id === "atlas-site");
if (monitor === undefined) throw new Error("expected the atlas-site monitor");

function run(
  id: string,
  state: string,
  sha: string,
  version: string | null,
  start: number,
  end: number | null,
) {
  return db
    .prepare(
      `INSERT INTO runs (connector, id, node, kind, name, state, branch, sha, started_at, ended_at,
         version, source_updated_at, updated_at)
       VALUES ('github', ?, 'atlas-site-build', 'deploy', 'Workers Builds', ?, 'main', ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, state, sha, at(start), end === null ? null : at(end), version, at(start), at(start));
}

function deployment(id: string, created: number, version: string, source: string, trigger: string) {
  return db
    .prepare(
      `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, updated_at)
       VALUES ('cloudflare', ?, 'atlas-site-worker', ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      at(created),
      source,
      trigger,
      JSON.stringify([{ version, percent: 100 }]),
      at(created),
    );
}

beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM runs"), db.prepare("DELETE FROM deployments")]);
});

describe("incidentDeploys", () => {
  it("lists the path's deploys in the window, the ones no pipeline made, and what served when it opened", async () => {
    // A deploy a week ago, then one finishing 2 minutes before the incident opened 60 minutes
    // ago, each landing as a Cloudflare deployment; then a dashboard rollback after it opened.
    await db.batch([
      run("old", "passed", SHA("ac39280"), VERSION("aaaaaaaa"), 7 * 1_440 + 5, 7 * 1_440),
      deployment("dep-old", 7 * 1_440, VERSION("aaaaaaaa"), "wrangler", "deployment"),
      run("new", "passed", SHA("4d7e2b9"), VERSION("bbbbbbbb"), 65, 62),
      deployment("dep-new", 62, VERSION("bbbbbbbb"), "wrangler", "deployment"),
      deployment("dep-back", 40, VERSION("aaaaaaaa"), "dashboard", "rollback"),
    ]);
    const incident = { openedAt: at(60), recoveredAt: at(20) };
    const window = providerWindow(incident.openedAt, incident.recoveredAt, NOW);
    const view = await incidentDeploys(db, topology, monitor, incident, window, new Map(), NOW);

    expect(view?.project).toBe("atlas");
    expect(view?.deploys.map((deploy) => deploy.kind)).toEqual(["run", "deployment"]);
    expect(view?.deploys[0]).toMatchObject({
      kind: "run",
      label: "Deploy main",
      platform: "Workers Builds",
      runtime: "atlas",
      run: { sha: SHA("4d7e2b9"), state: "passed" },
      previous: { sha: SHA("ac39280"), at: at(7 * 1_440) },
    });
    // The rollback re-serves the old build, which GitHub recorded: still not a pipeline deploy.
    expect(view?.deploys[1]).toMatchObject({
      kind: "deployment",
      node: "atlas-site-worker",
      deployment: { triggeredBy: "rollback", source: "dashboard" },
      previous: { sha: SHA("4d7e2b9"), version: VERSION("bbbbbbbb") },
    });
    expect(view?.serving).toEqual([
      {
        node: "atlas-site-worker",
        label: "atlas",
        sha: SHA("4d7e2b9"),
        version: VERSION("bbbbbbbb"),
        at: at(62),
      },
    ]);
    expect(view?.expired).toBe(false);
  });

  it("says nothing happened in the window, and when the window is older than the records", async () => {
    await db.batch([run("old", "passed", SHA("ac39280"), null, 3 * 1_440 + 5, 3 * 1_440)]);
    const recent = { openedAt: at(60), recoveredAt: at(20) };
    const view = await incidentDeploys(
      db,
      topology,
      monitor,
      recent,
      providerWindow(recent.openedAt, recent.recoveredAt, NOW),
      new Map(),
      NOW,
    );
    expect(view?.deploys).toEqual([]);
    // Cloudflare hasn't read here, so what served comes from the delivery's last passed deploy.
    expect(view?.serving).toMatchObject([{ sha: SHA("ac39280"), at: at(3 * 1_440) }]);

    const ancient = { openedAt: at(100 * 1_440), recoveredAt: at(100 * 1_440 - 30) };
    const old = await incidentDeploys(
      db,
      topology,
      monitor,
      ancient,
      providerWindow(ancient.openedAt, ancient.recoveredAt, NOW),
      new Map(),
      NOW,
    );
    expect(old?.expired).toBe(true);
  });
});
