import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { PreviewRecord, RunRecord } from "../../shared/records";
import {
  deleteExpiredDelivery,
  deletePullRequest,
  insertChange,
  knownChanges,
  linkRuns,
  pullRequestCi,
  readRun,
  readRunsForSha,
  upsertPreview,
  upsertPullRequest,
  upsertRun,
} from "./delivery";

const db = env.DB;
const NOW = "2026-11-29T00:00:00.000Z";

function run(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "workers-builds:b1",
    node: "site-build",
    kind: "deploy",
    name: "Workers Builds: site",
    number: null,
    state: "running",
    branch: "main",
    startedAt: "2026-11-16T09:38:53.000Z",
    endedAt: null,
    sha: "a".repeat(40),
    steps: [],
    failedStep: null,
    errors: [],
    url: "https://dash.cloudflare.com/build",
    version: null,
    ...overrides,
  };
}

async function write(record: RunRecord, sourceUpdatedAt: string) {
  return upsertRun(db, { connector: "github", run: record, sourceUpdatedAt }, NOW).run();
}

const read = async (id = "workers-builds:b1") => readRun(db, "github", id);

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM runs"),
    db.prepare("DELETE FROM changes"),
    db.prepare("DELETE FROM pull_requests"),
    db.prepare("DELETE FROM previews"),
    db.prepare("DELETE FROM webhook_deliveries"),
  ]);
});

describe("upsertRun", () => {
  const started = run();
  const ended = run({
    state: "passed",
    startedAt: "2026-11-16T09:39:17.000Z",
    endedAt: "2026-11-16T09:39:17.000Z",
    version: "v1",
  });

  it("joins a build's two check runs in either order, from the earliest start", async () => {
    for (const order of [
      [started, ended],
      [ended, started],
    ] as const) {
      await db.prepare("DELETE FROM runs").run();
      for (const record of order) {
        await write(record, record.endedAt ?? record.startedAt ?? NOW);
      }
      expect(await read()).toMatchObject({
        state: "passed",
        startedAt: "2026-11-16T09:38:53.000Z",
        endedAt: "2026-11-16T09:39:17.000Z",
        version: "v1",
      });
    }
  });

  it("writes nothing when nothing changed", async () => {
    await write(ended, "2026-11-16T09:39:17.000Z");
    const again = await write(ended, "2026-11-16T09:39:17.000Z");
    expect(again.meta.changes).toBe(0);
    // An older read of the in-progress run, after the end, changes nothing either.
    const older = await write(
      run({ startedAt: "2026-11-16T09:39:17.000Z" }),
      "2026-11-16T09:38:53.000Z",
    );
    expect(older.meta.changes).toBe(0);
  });

  it("keeps a failed run's steps and errors when a later read carries none", async () => {
    const failed = run({ id: "actions:1:1", state: "failed", endedAt: "2026-11-16T09:40:00.000Z" });
    await write(failed, "2026-11-16T09:40:00.000Z");
    await write(
      {
        ...failed,
        steps: [{ name: "Deploy Worker", state: "failed" }],
        failedStep: "Deploy Worker",
        errors: ["Error: x"],
      },
      "2026-11-16T09:40:00.000Z",
    );
    await write(failed, "2026-11-16T09:40:00.000Z");
    expect(await read("actions:1:1")).toMatchObject({
      steps: [{ name: "Deploy Worker", state: "failed" }],
      failedStep: "Deploy Worker",
      errors: ["Error: x"],
    });
  });

  it("clears the failing step and errors once a newer read didn't fail", async () => {
    const failed = run({
      id: "actions:1:1",
      state: "failed",
      failedStep: "Deploy Worker",
      errors: ["Error: x"],
    });
    await write(failed, "2026-11-16T09:40:00.000Z");
    await write(
      { ...failed, state: "passed", failedStep: null, errors: [] },
      "2026-11-16T09:45:00.000Z",
    );
    expect(await read("actions:1:1")).toMatchObject({
      state: "passed",
      failedStep: null,
      errors: [],
    });
  });

  it("never gives an older failed read's errors to a run that passed", async () => {
    await write(run({ id: "actions:1:1", state: "passed" }), "2026-11-16T09:45:00.000Z");
    await write(
      run({ id: "actions:1:1", state: "failed", failedStep: "Deploy", errors: ["Error"] }),
      "2026-11-16T09:40:00.000Z",
    );
    expect(await read("actions:1:1")).toMatchObject({
      state: "passed",
      failedStep: null,
      errors: [],
    });
  });

  it("keeps the commit a deployment linked, through later reads without one", async () => {
    const check = run({ id: "actions:9:1", kind: "check", sha: null, branch: null });
    await write(check, "2026-11-16T09:40:00.000Z");
    await linkRuns(db, "github", "actions:9:*", "b".repeat(40), "feature", NOW).run();
    await write({ ...check, state: "passed" }, "2026-11-16T09:41:00.000Z");
    expect(await read("actions:9:1")).toMatchObject({
      state: "passed",
      sha: "b".repeat(40),
      branch: "feature",
    });
    expect((await readRunsForSha(db, "b".repeat(40))).map((record) => record.id)).toEqual([
      "actions:9:1",
    ]);
  });
});

describe("pullRequestCi", () => {
  it("takes each workflow's latest run, failing first, then running, passing or none", () => {
    expect(
      pullRequestCi([
        run({ kind: "ci", name: "CI", state: "failed" }),
        run({ kind: "ci", name: "Docs", state: "running" }),
      ]),
    ).toBe("failing");
    // A re-run that passed replaces the failure.
    expect(
      pullRequestCi([
        run({ kind: "ci", name: "CI", state: "failed" }),
        run({ kind: "ci", name: "CI", state: "passed" }),
      ]),
    ).toBe("passing");
    expect(pullRequestCi([run({ kind: "ci", state: "running" })])).toBe("running");
    expect(pullRequestCi([run({ kind: "build", state: "failed" })])).toBe("none");
  });
});

describe("changes", () => {
  it("keeps a commit as first seen", async () => {
    const change = {
      repository: "example-org/site",
      sha: "c".repeat(40),
      message: "First",
      author: "A",
      committedAt: "2026-11-16T09:38:48.000Z",
      branch: "main",
    };
    await insertChange(db, change, NOW).run();
    const again = await insertChange(db, { ...change, message: "Changed" }, NOW).run();
    expect(again.meta.changes).toBe(0);
    expect(await knownChanges(db, "example-org/site", ["c".repeat(40), "d".repeat(40)])).toEqual(
      new Set(["c".repeat(40)]),
    );
  });
});

describe("pull requests and previews", () => {
  const pull = {
    repository: "example-org/site",
    number: 36,
    title: "Bump",
    author: "dependabot[bot]",
    draft: false,
    branch: "feature",
    sha: "e".repeat(40),
    openedAt: "2026-11-22T21:04:00.000Z",
  };
  const preview: PreviewRecord = {
    repository: "example-org/site",
    branch: "feature",
    node: "site-worker",
    url: "https://feature-site.example.workers.dev/",
    sha: "e".repeat(40),
    origin: "deployment",
    at: "2026-11-22T21:05:47.000Z",
  };

  it("never lets an older read replace a newer pull request", async () => {
    await upsertPullRequest(db, { ...pull, title: "Newer" }, "2026-11-22T22:00:00.000Z").run();
    await upsertPullRequest(db, { ...pull, title: "Older" }, "2026-11-22T21:00:00.000Z").run();
    const row = await db.prepare("SELECT title FROM pull_requests").first<{ title: string }>();
    expect(row?.title).toBe("Newer");
  });

  it("keeps a recorded address over one worked out from the same build", async () => {
    await upsertPreview(db, preview).run();
    await upsertPreview(db, {
      ...preview,
      url: "https://dash.cloudflare.com/build",
      origin: "build",
      at: "2026-11-22T21:06:00.000Z",
    }).run();
    const row = await db.prepare("SELECT url, origin FROM previews").first();
    expect(row).toEqual({ url: preview.url, origin: "deployment" });
  });

  it("removes a closed pull request with its branch's previews", async () => {
    await upsertPullRequest(db, pull, NOW).run();
    await upsertPreview(db, preview).run();
    await db.batch(deletePullRequest(db, "example-org/site", 36));
    const counts = await db
      .prepare(
        "SELECT (SELECT count(*) FROM pull_requests) AS pulls, (SELECT count(*) FROM previews) AS previews",
      )
      .first();
    expect(counts).toEqual({ pulls: 0, previews: 0 });
  });

  it("keeps the previews while another open pull request shares the branch", async () => {
    await upsertPullRequest(db, pull, NOW).run();
    await upsertPullRequest(db, { ...pull, number: 37 }, NOW).run();
    await upsertPreview(db, preview).run();
    await db.batch(deletePullRequest(db, "example-org/site", 36));
    const row = await db.prepare("SELECT count(*) AS previews FROM previews").first();
    expect(row).toEqual({ previews: 1 });
  });
});

describe("deleteExpiredDelivery", () => {
  it("deletes records past their retention and keeps the rest", async () => {
    await upsertRun(
      db,
      { connector: "github", run: run({ id: "old" }), sourceUpdatedAt: NOW },
      "2026-08-01T00:00:00.000Z",
    ).run();
    await upsertRun(
      db,
      { connector: "github", run: run({ id: "new" }), sourceUpdatedAt: NOW },
      NOW,
    ).run();
    await db
      .prepare(
        "INSERT INTO webhook_deliveries (source, id, received_at) VALUES ('github', 'a', ?), ('github', 'b', ?)",
      )
      .bind("2026-11-20T00:00:00.000Z", NOW)
      .run();
    await db.batch(
      deleteExpiredDelivery(db, "2026-09-01T00:00:00.000Z", "2026-11-26T00:00:00.000Z", 100),
    );
    const runs = await db.prepare("SELECT id FROM runs").all<{ id: string }>();
    const deliveries = await db.prepare("SELECT id FROM webhook_deliveries").all<{ id: string }>();
    expect(runs.results.map((row) => row.id)).toEqual(["new"]);
    expect(deliveries.results.map((row) => row.id)).toEqual(["b"]);
  });
});
