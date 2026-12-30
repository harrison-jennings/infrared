import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Heartbeat, Project, Reporter } from "../../shared/topology";
import { readReportedLines } from "../db/reports";
import { deliveryLines } from "../api/delivery-status";
import { reportedDetail } from "../api/node-detail";
import { reporterViews } from "../api/system";
import { topology as liveTopology } from "../topology";
import { handleReport, reporterInPath, type ReportDependencies } from "./events";

const KEY = "a".repeat(64);
const PREVIOUS = "b".repeat(64);
const NOW = Date.parse("2026-12-06T02:00:00.000Z");

const reporter: Reporter = {
  id: "ci-box",
  label: "CI box",
  dailyCap: 5,
  secret: "REPORT_KEY_CI_BOX",
};

const project: Project = {
  id: "stock-api",
  label: "Stock API",
  repository: "shop/stock-api",
  icon: null,
  nodes: [
    {
      id: "stock-repo",
      kind: "repository",
      label: "stock-api",
      providers: [],
      source: null,
      reportedBy: "ci-box",
      tool: null,
    },
    {
      id: "stock-deploy",
      kind: "delivery",
      label: "Deploy",
      pipeline: "github-actions",
      providers: [],
      source: null,
      schedules: [],
      reportedBy: "ci-box",
      tool: null,
    },
    {
      id: "stock-runtime",
      kind: "runtime",
      label: "stock-api",
      platform: "google-cloud-run",
      providers: [],
      source: null,
      reportedBy: "ci-box",
      tool: null,
    },
    {
      id: "other-deploy",
      kind: "delivery",
      label: "Other",
      pipeline: "github-actions",
      providers: [],
      source: null,
      schedules: [],
      reportedBy: null,
      tool: null,
    },
  ],
  edges: [
    { from: "stock-repo", to: "stock-deploy", relationship: "deploys-through" },
    { from: "stock-deploy", to: "stock-runtime", relationship: "deploys" },
  ],
};

const nightly: Heartbeat = {
  id: "nightly-export",
  label: "Nightly export",
  project: "stock-api",
  on: "stock-runtime",
  reporter: "ci-box",
  cron: "0 3 * * *",
  timezone: null,
  everyMinutes: null,
  graceMinutes: 15,
  incidentPolicy: { failuresToOpen: 1, successesToRecover: 1 },
};

function deps(overrides: Partial<ReportDependencies> = {}): ReportDependencies {
  const secrets: Record<string, string> = { REPORT_KEY_CI_BOX: KEY };
  return {
    db: env.DB,
    topology: {
      reporters: [reporter],
      projects: [project],
      privacy: "full",
      heartbeats: [nightly],
    },
    secret: (name) => secrets[name] ?? "",
    limiter: null,
    now: NOW,
    ...overrides,
  };
}

async function hmac(key: string, message: string): Promise<string> {
  const imported = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", imported, new TextEncoder().encode(message)),
  );
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function signed(body: unknown, options: { key?: string; at?: number } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const t = Math.floor((options.at ?? NOW) / 1000);
  const v1 = await hmac(options.key ?? KEY, `${String(t)}.${text}`);
  return new Request("https://infrared.example/hooks/events/ci-box", {
    method: "POST",
    headers: {
      "Infrared-Signature": `t=${String(t)},v1=${v1}`,
      "content-type": "application/json",
    },
    body: text,
  });
}

const run = (fields: Record<string, unknown> = {}) => ({
  type: "run",
  id: "pipeline-42",
  node: "stock-deploy",
  kind: "deploy",
  name: "Deploy production",
  state: "running",
  startedAt: "2026-12-06T01:58:00Z",
  commit: "3F9A1C7D2E8B4A6F0C5D1E9B7A3F2C8D6E4B0A1F",
  branch: "main",
  url: "https://gitlab.example/shop/stock-api/-/pipelines/42",
  ...fields,
});

async function counts(): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare(
    "SELECT outcome, count FROM report_days WHERE reporter = 'ci-box'",
  ).all<{ outcome: string; count: number }>();
  return Object.fromEntries(results.map((row) => [row.outcome, row.count]));
}

async function state(): Promise<Record<string, unknown> | null> {
  const row = await env.DB.prepare(
    "SELECT value FROM system_state WHERE key = 'reporter:ci-box'",
  ).first<{ value: string }>();
  return row === null ? null : (JSON.parse(row.value) as Record<string, unknown>);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM runs"),
    env.DB.prepare("DELETE FROM deployments"),
    env.DB.prepare("DELETE FROM report_days"),
    env.DB.prepare("DELETE FROM webhook_deliveries"),
    env.DB.prepare("DELETE FROM system_state WHERE key LIKE 'reporter:%'"),
    env.DB.prepare("DELETE FROM heartbeat_runs"),
  ]);
});

describe("reporterInPath", () => {
  it("takes the reporter from /hooks/events/{id} and nothing else", () => {
    expect(reporterInPath("/hooks/events/ci-box")).toBe("ci-box");
    expect(reporterInPath("/hooks/events/ci-box/extra")).toBeNull();
    expect(reporterInPath("/hooks/events/CI")).toBeNull();
    expect(reporterInPath("/hooks/github")).toBeNull();
  });
});

describe("handleReport", () => {
  it("records a signed run, then its finish under the same ID", async () => {
    const started = await handleReport(await signed(run()), "ci-box", deps());
    expect(started.status).toBe(202);
    const finished = await handleReport(
      await signed(run({ state: "passed", endedAt: "2026-12-06T01:59:30Z" }), { at: NOW + 1000 }),
      "ci-box",
      deps({ now: NOW + 1000 }),
    );
    expect(finished.status).toBe(202);
    const stored = await env.DB.prepare(
      "SELECT connector, id, node, kind, state, sha, branch, url, ended_at FROM runs",
    ).all();
    expect(stored.results).toEqual([
      {
        connector: "report",
        id: "ci-box:pipeline-42",
        node: "stock-deploy",
        kind: "deploy",
        state: "passed",
        sha: "3f9a1c7d2e8b4a6f0c5d1e9b7a3f2c8d6e4b0a1f",
        branch: "main",
        url: "https://gitlab.example/shop/stock-api/-/pipelines/42",
        ended_at: "2026-12-06T01:59:30.000Z",
      },
    ]);
    expect(await counts()).toEqual({ accepted: 2 });
    expect(await state()).toEqual({ lastAcceptedAt: new Date(NOW + 1000).toISOString() });
  });

  it("changes nothing for the same report again", async () => {
    await handleReport(await signed(run()), "ci-box", deps());
    const again = await handleReport(await signed(run()), "ci-box", deps());
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ status: "duplicate" });
    expect(await counts()).toEqual({ accepted: 1, duplicate: 1 });
  });

  it("takes a report sent again after its write failed", async () => {
    // Reads and single writes reach the database; the batch that stores the report fails.
    const failing = {
      prepare: (query: string) => env.DB.prepare(query),
      batch: () => Promise.reject(new Error("D1 is unavailable")),
    } as unknown as D1Database;
    await expect(
      handleReport(await signed(run()), "ci-box", deps({ db: failing })),
    ).rejects.toThrow("D1 is unavailable");
    const retry = await handleReport(await signed(run()), "ci-box", deps());
    expect(retry.status).toBe(202);
    expect(await counts()).toEqual({ accepted: 1 });
  });

  it("refuses a bad signature without touching the database", async () => {
    const forged = await signed(run(), { key: "c".repeat(64) });
    expect((await handleReport(forged, "ci-box", deps())).status).toBe(401);
    const unsigned = new Request("https://infrared.example/hooks/events/ci-box", {
      method: "POST",
      body: JSON.stringify(run()),
    });
    expect((await handleReport(unsigned, "ci-box", deps())).status).toBe(401);
    expect(await counts()).toEqual({});
    expect(await state()).toBeNull();
  });

  it("refuses a report signed outside the window, and counts it", async () => {
    const old = await signed(run(), { at: NOW - 6 * 60_000 });
    expect((await handleReport(old, "ci-box", deps())).status).toBe(401);
    expect(await counts()).toEqual({ stale: 1 });
    expect(await state()).toEqual({
      lastRefusal: { reason: "stale", at: new Date(NOW).toISOString() },
    });
  });

  it("accepts the previous key while it's set, and says when it was used", async () => {
    const both: Record<string, string> = {
      REPORT_KEY_CI_BOX: KEY,
      REPORT_KEY_CI_BOX_PREVIOUS: PREVIOUS,
    };
    const response = await handleReport(
      await signed(run(), { key: PREVIOUS }),
      "ci-box",
      deps({ secret: (name) => both[name] ?? "" }),
    );
    expect(response.status).toBe(202);
    expect((await state())?.previousKeyUsedAt).toBe(new Date(NOW).toISOString());
    // Once the previous key is removed, it's refused.
    const later = await handleReport(
      await signed(run({ id: "pipeline-43" }), { key: PREVIOUS }),
      "ci-box",
      deps(),
    );
    expect(later.status).toBe(401);
  });

  it("answers 404 for a reporter the topology doesn't name or whose key isn't set", async () => {
    expect((await handleReport(await signed(run()), "nobody", deps())).status).toBe(404);
    const unset = await handleReport(await signed(run()), "ci-box", deps({ secret: () => "" }));
    expect(unset.status).toBe(404);
  });

  it("refuses unknown or malformed fields with a fixed code", async () => {
    const cases: [unknown, string][] = [
      [run({ extra: true }), "unknown_field"],
      [run({ state: "done" }), "invalid_field"],
      [run({ url: "http://gitlab.example/pipelines/42" }), "invalid_field"],
      [run({ commit: "not-a-sha" }), "invalid_field"],
      [run({ errors: ["a", "b", "c", "d"] }), "invalid_field"],
      [run({ name: undefined }), "missing_field"],
      [{ type: "incident", id: "x" }, "unknown_type"],
      ["not json", "not_json"],
    ];
    for (const [body, error] of cases) {
      const response = await handleReport(await signed(body), "ci-box", deps());
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error });
    }
    expect(await counts()).toEqual({ invalid: cases.length });
  });

  it("writes only the nodes whose source names the reporter, and only what their kind takes", async () => {
    for (const body of [
      run({ node: "other-deploy" }),
      run({ node: "missing" }),
      { type: "version", id: "v1", node: "stock-deploy", version: "v1" },
      run({ node: "stock-runtime" }),
    ]) {
      const response = await handleReport(await signed(body), "ci-box", deps());
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "out_of_scope" });
    }
    expect(await counts()).toEqual({ out_of_scope: 4 });
  });

  it("refuses reports past the daily cap, and when the limiter says so", async () => {
    for (let index = 0; index < reporter.dailyCap; index++) {
      const response = await handleReport(
        await signed(run({ id: `pipeline-${String(index)}` })),
        "ci-box",
        deps(),
      );
      expect(response.status).toBe(202);
    }
    const over = await handleReport(await signed(run({ id: "pipeline-99" })), "ci-box", deps());
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "daily_cap" });

    const limited = await handleReport(
      await signed(run({ id: "pipeline-100" })),
      "ci-box",
      deps({ limiter: { limit: () => Promise.resolve({ success: false }) } }),
    );
    expect(limited.status).toBe(429);
    expect(await counts()).toEqual({ accepted: 5, cap: 1, rate: 1 });
  });

  it("caps the body and takes only POST", async () => {
    const large = await signed(run({ name: "x".repeat(9000) }));
    expect((await handleReport(large, "ci-box", deps())).status).toBe(413);
    const get = new Request("https://infrared.example/hooks/events/ci-box");
    expect((await handleReport(get, "ci-box", deps())).status).toBe(405);
  });

  it("keeps no error lines under privacy: minimal, and caps what it keeps", async () => {
    const failed = run({ state: "failed", errors: ["Exit code 1\nmore", " ", "y".repeat(400)] });
    await handleReport(await signed(failed), "ci-box", deps());
    const full = await env.DB.prepare("SELECT errors FROM runs").first<{ errors: string }>();
    expect(JSON.parse(full?.errors ?? "[]")).toEqual(["Exit code 1", "y".repeat(300)]);

    await env.DB.prepare("DELETE FROM runs").run();
    await handleReport(
      await signed({ ...failed, id: "pipeline-7" }),
      "ci-box",
      deps({
        topology: {
          reporters: [reporter],
          projects: [project],
          privacy: "minimal",
          heartbeats: [nightly],
        },
      }),
    );
    const minimal = await env.DB.prepare("SELECT errors FROM runs").first<{ errors: string }>();
    expect(minimal?.errors).toBe("[]");
  });

  it("records a version, and the map's lines show what reporters said", async () => {
    const version = {
      type: "version",
      id: "release-128",
      node: "stock-runtime",
      version: "v128",
      commit: "3f9a1c7",
      deployedAt: "2026-12-06T01:59:45+00:00",
    };
    expect((await handleReport(await signed(version), "ci-box", deps())).status).toBe(202);
    await handleReport(
      await signed(
        run({ id: "ci-9", node: "stock-repo", kind: "ci", name: "Test", state: "failed" }),
      ),
      "ci-box",
      deps(),
    );
    await handleReport(
      await signed(run({ state: "passed", endedAt: "2026-12-06T01:59:30Z" })),
      "ci-box",
      deps(),
    );

    const reported = await readReportedLines(env.DB, ["stock-repo"], ["stock-runtime"]);
    const lines = deliveryLines(
      [project],
      {
        heads: new Map(),
        failedChecks: new Map(),
        latest: new Map([
          [
            "stock-deploy",
            {
              node: "stock-deploy",
              state: "passed",
              sha: "3f9a1c7d",
              startedAt: null,
              endedAt: "2026-12-06T01:59:30.000Z",
            },
          ],
        ]),
        passed: new Map(),
      },
      // The GitHub connector being stale changes nothing for reported nodes.
      { name: "GitHub", readAt: null, fresh: false },
      new Map(),
      null,
      reported,
    );
    expect(lines.get("stock-repo")).toEqual({
      line: "ci",
      state: "failed",
      branch: "main",
      sha: "3f9a1c7d2e8b4a6f0c5d1e9b7a3f2c8d6e4b0a1f",
    });
    expect(lines.get("stock-deploy")).toMatchObject({ line: "deploy", state: "passed" });
    expect(lines.get("stock-runtime")).toEqual({
      line: "version",
      version: "v128",
      sha: "3f9a1c7",
      at: "2026-12-06T01:59:45.000Z",
    });
    expect(lines.has("other-deploy")).toBe(false);
  });
});

describe("what reporters said, in panels and on the System page", () => {
  async function report(body: unknown): Promise<void> {
    expect((await handleReport(await signed(body), "ci-box", deps())).status).toBe(202);
  }
  const version = {
    type: "version",
    id: "release-128",
    node: "stock-runtime",
    version: "v128",
    commit: "3f9a1c7",
    deployedAt: "2026-12-06T01:59:45Z",
  };

  it("gives each node a reporter writes a panel of its reports, from the reporter", async () => {
    await report(
      run({ id: "ci-1", node: "stock-repo", kind: "ci", name: "Test", state: "passed" }),
    );
    await report(
      run({ id: "ci-2", node: "stock-repo", kind: "ci", name: "Lint", state: "passed" }),
    );
    await report(run({ state: "passed", endedAt: "2026-12-06T01:59:30Z", version: "v128" }));
    await report(version);
    const repo = project.nodes[0];
    const deploy = project.nodes[1];
    const runtime = project.nodes[2];
    if (repo === undefined || deploy === undefined || runtime === undefined) {
      throw new Error("the fixture has three reported nodes");
    }
    const topology = { reporters: [reporter], providers: liveTopology.providers };

    const repository = await reportedDetail(env.DB, topology, project, repo, "ci-box", NOW);
    expect(repository.connector).toEqual({
      name: "CI box",
      lastReadAt: new Date(NOW).toISOString(),
      lastWebhookAt: null,
      fresh: true,
      reported: true,
    });
    expect(repository.repository).toMatchObject({
      branch: "main",
      head: {
        sha: "3f9a1c7d2e8b4a6f0c5d1e9b7a3f2c8d6e4b0a1f",
        url: "https://github.com/shop/stock-api/commit/3f9a1c7d2e8b4a6f0c5d1e9b7a3f2c8d6e4b0a1f",
      },
      pullRequests: [],
    });
    expect(repository.repository?.ci.map((ci) => ci.name).sort()).toEqual(["Lint", "Test"]);

    const delivery = await reportedDetail(env.DB, topology, project, deploy, "ci-box", NOW);
    expect(delivery.delivery?.runs.map((one) => one.state)).toEqual(["passed"]);
    expect(delivery.delivery?.runtime).toEqual({ id: "stock-runtime", label: "stock-api" });

    const served = await reportedDetail(env.DB, topology, project, runtime, "ci-box", NOW);
    expect(served.runtime?.deployments[0]?.versions).toEqual([
      {
        version: "v128",
        percent: 100,
        origin: "reported",
        sha: "3f9a1c7",
        message: null,
        commitUrl: "https://github.com/shop/stock-api/commit/3f9a1c7",
        reference: null,
        delivery: { id: "stock-deploy", label: "Deploy" },
      },
    ]);

    // A repository hosted somewhere other than GitHub has no commit links.
    const elsewhere = {
      ...project,
      nodes: project.nodes.map((node) =>
        node.kind === "repository"
          ? { ...node, tool: { name: "GitLab", mark: "gitlab" as const } }
          : node,
      ),
    };
    const unlinked = await reportedDetail(env.DB, topology, elsewhere, runtime, "ci-box", NOW);
    expect(unlinked.runtime?.deployments[0]?.versions[0]?.commitUrl).toBeNull();
  });

  it("tells the System page each reporter's key, nodes and day, never a key", async () => {
    await report(run());
    // The same report again, a duplicate.
    await handleReport(await signed(run()), "ci-box", deps());
    await handleReport(
      await signed(run({ id: "late" }), { at: NOW - 10 * 60_000 }),
      "ci-box",
      deps(),
    );
    const keys: Record<string, string> = {
      REPORT_KEY_CI_BOX: KEY,
      REPORT_KEY_CI_BOX_PREVIOUS: PREVIOUS,
    };
    const views = await reporterViews(
      env.DB,
      { reporters: [reporter], projects: [project], heartbeats: [nightly] },
      "https://infrared.example",
      (name) => keys[name] ?? "",
      NOW,
    );
    expect(views).toEqual([
      {
        id: "ci-box",
        label: "CI box",
        endpoint: "https://infrared.example/hooks/events/ci-box",
        secret: "REPORT_KEY_CI_BOX",
        keySet: true,
        previousKey: { usedAt: null },
        dailyCap: 5,
        writes: [
          { node: "stock-repo", label: "stock-api", kind: "repository" },
          { node: "stock-deploy", label: "Deploy", kind: "delivery" },
          { node: "stock-runtime", label: "stock-api", kind: "runtime" },
        ],
        heartbeats: [{ id: "nightly-export", label: "Nightly export" }],
        lastAcceptedAt: new Date(NOW).toISOString(),
        lastRefusal: { reason: "stale", at: new Date(NOW).toISOString() },
        today: { accepted: 1, duplicate: 1, refused: 1 },
      },
    ]);
    expect(JSON.stringify(views)).not.toContain(KEY);

    const unset = await reporterViews(
      env.DB,
      { reporters: [reporter], projects: [project], heartbeats: [nightly] },
      "https://infrared.example",
      () => "",
      NOW,
    );
    expect(unset[0]).toMatchObject({ keySet: false, previousKey: null });
  });
});

describe("the Worker's /hooks/events route", () => {
  it("answers 404 for reporters this install doesn't have", async () => {
    const response = await exports.default.fetch("http://localhost/hooks/events/nobody", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(404);
  });
});

describe("heartbeat reports", () => {
  // The nightly export is due at 03:00 UTC with 15 minutes' grace.
  const due = Date.parse("2026-12-06T03:00:00Z");
  const beat = (state: string, fields: Record<string, unknown> = {}) => ({
    type: "heartbeat",
    id: "export-2026-12-06",
    heartbeat: "nightly-export",
    state,
    ...fields,
  });
  const send = async (body: unknown, now: number, options: Partial<ReportDependencies> = {}) =>
    handleReport(await signed(body, { at: now }), "ci-box", deps({ now, ...options }));
  const runs = async () =>
    (
      await env.DB.prepare(
        `SELECT due_run_id, state, started_at, ended_at, report_id, errors FROM heartbeat_runs
         ORDER BY due_run_id`,
      ).all()
    ).results;

  it("records a run starting, then passing on time, as the run that was due", async () => {
    expect((await send(beat("started"), due + 2_000)).status).toBe(202);
    expect((await send(beat("passed"), due + 3_400)).status).toBe(202);
    expect(await runs()).toEqual([
      {
        due_run_id: "2026-12-06T03:00Z",
        state: "passed",
        started_at: "2026-12-06T03:00:02.000Z",
        ended_at: "2026-12-06T03:00:03.400Z",
        report_id: "export-2026-12-06",
        errors: null,
      },
    ]);
    expect(await counts()).toEqual({ accepted: 2 });
  });

  it("calls a pass after the grace late, and keeps a failure's error lines", async () => {
    await send(beat("passed"), due + 20 * 60_000);
    await send(
      beat("failed", { id: "export-2026-12-07", errors: ["Timed out", "after 30 s"] }),
      due + 86_400_000 + 60_000,
    );
    expect(await runs()).toMatchObject([
      { due_run_id: "2026-12-06T03:00Z", state: "late" },
      { due_run_id: "2026-12-07T03:00Z", state: "failed", errors: '["Timed out","after 30 s"]' },
    ]);
  });

  it("lets a run marked missed while it was going report late", async () => {
    await send(beat("started"), due + 1_000);
    await env.DB.prepare("UPDATE heartbeat_runs SET state = 'missed'").run();
    await send(beat("passed"), due + 40 * 60_000);
    expect(await runs()).toMatchObject([{ state: "late", started_at: "2026-12-06T03:00:01.000Z" }]);
  });

  it("counts a rerun of a failed run, but not another run once one passed", async () => {
    await send(beat("failed"), due + 60_000);
    await send(beat("passed", { id: "export-rerun" }), due + 5 * 60_000);
    expect(await runs()).toMatchObject([{ state: "passed", report_id: "export-rerun" }]);
    const extra = await send(beat("passed", { id: "manual-run" }), due + 6 * 3_600_000);
    expect(extra.status).toBe(202);
    expect(await runs()).toMatchObject([{ state: "passed", report_id: "export-rerun" }]);
    expect(await counts()).toEqual({ accepted: 3 });
  });

  it("treats the same run and state again as a duplicate", async () => {
    await send(beat("passed"), due + 1_000);
    const again = await send(beat("passed"), due + 2_000);
    expect(again.status).toBe(200);
    expect(await counts()).toEqual({ accepted: 1, duplicate: 1 });
  });

  it("refuses a heartbeat another reporter or nobody declares, and bad fields", async () => {
    const elsewhere = { ...nightly, id: "someone-else", reporter: "other-box" };
    const scoped = deps({
      now: due,
      topology: {
        reporters: [reporter],
        projects: [project],
        privacy: "full",
        heartbeats: [nightly, elsewhere],
      },
    });
    for (const body of [
      beat("passed", { heartbeat: "someone-else" }),
      beat("passed", { heartbeat: "unknown" }),
    ]) {
      const response = await handleReport(await signed(body, { at: due }), "ci-box", scoped);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "out_of_scope" });
    }
    for (const [body, error] of [
      [beat("running"), "invalid_field"],
      [beat("passed", { node: "stock-runtime" }), "unknown_field"],
      [{ type: "heartbeat", id: "x", state: "passed" }, "missing_field"],
    ] as const) {
      const response = await send(body, due);
      expect(await response.json()).toEqual({ error });
    }
    expect(await runs()).toEqual([]);
  });

  it("keeps no error lines under privacy: minimal", async () => {
    await send(beat("failed", { errors: ["secret detail"] }), due + 60_000, {
      topology: {
        reporters: [reporter],
        projects: [project],
        privacy: "minimal",
        heartbeats: [nightly],
      },
    });
    expect(await runs()).toMatchObject([{ state: "failed", errors: null }]);
  });
});
