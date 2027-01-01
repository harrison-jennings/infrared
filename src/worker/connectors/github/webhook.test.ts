import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BRANCH_SHA,
  BUILD_ID,
  checkRun,
  deployment,
  deploymentStatus,
  githubTopology,
  pullRequest,
  SITE_SHA,
  testPrivateKey,
  workflowRun,
  jobs,
} from "../../test/github";
import { readRun } from "../../db/delivery";
import {
  DEPLOY_ID,
  PREVIEW_SHA,
  SHOP_SHA,
  statusEvent,
  vercelDeployment,
  vercelDeploymentStatus,
  vercelTopology,
} from "../../test/vercel";
import type { Fetcher } from "./app";
import { readConnectorState } from "./state";
import { type GitHubWebhookDeps, handleGitHubWebhook } from "./webhook";

const db = env.DB;
const SECRET = "test-github-webhook-secret";
const NOW = Date.parse("2026-11-29T00:00:00.000Z");
const TOKEN = "test-installation-token-that-must-never-be-logged";

async function signature(body: string, secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  return `sha256=${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

let delivery = 0;
async function request(
  event: string,
  payload: unknown,
  options: { secret?: string; method?: string; id?: string } = {},
): Promise<Request> {
  const body = JSON.stringify(payload);
  delivery++;
  return new Request("https://infrared.example.com/hooks/github", {
    method: options.method ?? "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": options.id ?? `delivery-${String(delivery)}`,
      "x-hub-signature-256": await signature(body, options.secret),
    },
    ...(options.method === "GET" ? {} : { body }),
  });
}

const repository = { full_name: "example-org/site", default_branch: "main" };
const apiRepository = { full_name: "example-org/api", default_branch: "main" };

function deps(overrides: Partial<GitHubWebhookDeps> = {}): {
  deps: GitHubWebhookDeps;
  pending: Promise<unknown>[];
  reconciles: number[];
} {
  const pending: Promise<unknown>[] = [];
  const reconciles: number[] = [];
  return {
    pending,
    reconciles,
    deps: {
      db,
      secret: SECRET,
      app: null,
      topology: githubTopology(),
      fetcher: () => Promise.resolve(new Response("unexpected", { status: 599 })),
      now: NOW,
      waitUntil: (promise) => pending.push(promise),
      reconcileNow: () => {
        reconciles.push(1);
        return Promise.resolve();
      },
      ...overrides,
    },
  };
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM runs"),
    db.prepare("DELETE FROM changes"),
    db.prepare("DELETE FROM pull_requests"),
    db.prepare("DELETE FROM previews"),
    db.prepare("DELETE FROM webhook_deliveries"),
    db.prepare("DELETE FROM system_state WHERE key LIKE 'github_%'"),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handleGitHubWebhook's safeguards", () => {
  it("doesn't exist until its secret is set, or when the topology reads no repository", async () => {
    const payload = { check_run: checkRun(), repository };
    const unset = await handleGitHubWebhook(
      await request("check_run", payload),
      deps({ secret: "" }).deps,
    );
    expect(unset.status).toBe(404);
    const unread = await handleGitHubWebhook(
      await request("check_run", payload),
      deps({ topology: githubTopology({ projects: [] }) }).deps,
    );
    expect(unread.status).toBe(404);
  });

  it("accepts only POST, refuses a large body and a bad signature, before reading it", async () => {
    const get = await handleGitHubWebhook(
      await request("ping", {}, { method: "GET" }),
      deps().deps,
    );
    expect(get.status).toBe(405);
    const large = new Request("https://infrared.example.com/hooks/github", {
      method: "POST",
      headers: { "content-length": String(2 * 1024 * 1024) },
      body: "x",
    });
    expect((await handleGitHubWebhook(large, deps().deps)).status).toBe(413);
    const forged = await handleGitHubWebhook(
      await request("check_run", { check_run: checkRun(), repository }, { secret: "wrong" }),
      deps().deps,
    );
    expect(forged.status).toBe(401);
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).toBeNull();
  });

  it("handles each delivery once", async () => {
    const payload = { check_run: checkRun({ status: "in_progress" }), repository };
    const first = await handleGitHubWebhook(
      await request("check_run", payload, { id: "same" }),
      deps().deps,
    );
    expect(first.status).toBe(204);
    await db.prepare("DELETE FROM runs").run();
    await handleGitHubWebhook(await request("check_run", payload, { id: "same" }), deps().deps);
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).toBeNull();
  });

  it("refuses a body without a length once it passes the cap, without reading it whole", async () => {
    let sent = 0;
    const chunk = new Uint8Array(64 * 1024);
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const unsized = new Request("https://infrared.example.com/hooks/github", {
      method: "POST",
      body: endless,
    });
    expect(unsized.headers.get("content-length")).toBeNull();
    expect((await handleGitHubWebhook(unsized, deps().deps)).status).toBe(413);
    expect(sent).toBeLessThan(2 * 1024 * 1024);
  });

  it("forgets a delivery whose handling failed, so its redelivery is handled", async () => {
    const payload = { check_run: checkRun({ status: "in_progress" }), repository };
    const failing = new Proxy(db, {
      get(target, property) {
        if (property === "batch") return () => Promise.reject(new Error("D1 unavailable"));
        const value: unknown = Reflect.get(target, property);
        return typeof value === "function" ? (value as () => unknown).bind(target) : value;
      },
    });
    await expect(
      handleGitHubWebhook(
        await request("check_run", payload, { id: "retried" }),
        deps({ db: failing }).deps,
      ),
    ).rejects.toThrow("D1 unavailable");
    const again = await handleGitHubWebhook(
      await request("check_run", payload, { id: "retried" }),
      deps().deps,
    );
    expect(again.status).toBe(204);
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).not.toBeNull();
  });

  it("ignores repositories the topology doesn't read, and events it doesn't handle", async () => {
    await handleGitHubWebhook(
      await request("check_run", {
        check_run: checkRun(),
        repository: { full_name: "someone/else", default_branch: "main" },
      }),
      deps().deps,
    );
    const push = await handleGitHubWebhook(await request("push", { repository }), deps().deps);
    expect(push.status).toBe(204);
    const count = await db.prepare("SELECT count(*) AS runs FROM runs").first();
    expect(count).toEqual({ runs: 0 });
  });

  it("records when GitHub last delivered", async () => {
    await handleGitHubWebhook(
      await request("ping", { zen: "Keep it logically awesome." }),
      deps().deps,
    );
    expect((await readConnectorState(db)).lastWebhookAt).toBe("2026-11-29T00:00:00.000Z");
  });
});

describe("handleGitHubWebhook's events", () => {
  it("writes a Workers Builds build from its two check runs", async () => {
    const { deps: d } = deps();
    await handleGitHubWebhook(
      await request("check_run", {
        check_run: checkRun({ status: "in_progress", headBranch: "main" }),
        repository,
      }),
      d,
    );
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).toMatchObject({
      node: "site-build",
      state: "running",
      branch: "main",
    });
    await handleGitHubWebhook(
      await request("check_run", { check_run: checkRun({ headBranch: "main" }), repository }),
      d,
    );
    expect(await readRun(db, "github", `workers-builds:${BUILD_ID}`)).toMatchObject({
      state: "passed",
      startedAt: "2026-11-16T09:38:53.000Z",
      endedAt: "2026-11-16T09:39:17.000Z",
    });
  });

  it("reads the runtime's Worker from Cloudflare once its production deploy finishes", async () => {
    const reads: string[][] = [];
    const base = githubTopology();
    const withCloudflare = {
      ...base,
      projects: base.projects.map((project) => ({
        ...project,
        nodes: project.nodes.map((node) =>
          node.kind === "runtime"
            ? { ...node, source: { connector: "cloudflare" as const, worker: node.label } }
            : node,
        ),
      })),
    };
    const { deps: d, pending } = deps({
      topology: withCloudflare,
      readWorkersNow: (workers) => {
        reads.push(workers);
        return Promise.resolve();
      },
    });
    await handleGitHubWebhook(
      await request("check_run", {
        check_run: checkRun({ status: "in_progress", headBranch: "main" }),
        repository,
      }),
      d,
    );
    expect(reads).toEqual([]);
    await handleGitHubWebhook(
      await request("check_run", { check_run: checkRun({ headBranch: "main" }), repository }),
      d,
    );
    await Promise.all(pending);
    expect(reads).toEqual([["site"]]);
    // A preview build deploys nothing to the runtime.
    await handleGitHubWebhook(
      await request("check_run", {
        check_run: checkRun({ id: 2, alias: "feature-x", headBranch: "feature/x" }),
        repository,
      }),
      d,
    );
    expect(reads).toEqual([["site"]]);
  });

  it("writes a preview from a preview build", async () => {
    await handleGitHubWebhook(
      await request("check_run", {
        check_run: checkRun({ alias: "feature-x", headBranch: "feature/x", headSha: BRANCH_SHA }),
        repository,
      }),
      deps().deps,
    );
    const row = await db.prepare("SELECT branch, node, url, origin FROM previews").first();
    expect(row).toEqual({
      branch: "feature/x",
      node: "site-worker",
      url: "https://feature-x-site.example.workers.dev/",
      origin: "build",
    });
  });

  it("writes a workflow run and its commit", async () => {
    await handleGitHubWebhook(
      await request("workflow_run", { workflow_run: workflowRun(), repository }),
      deps().deps,
    );
    expect(await readRun(db, "github", "actions:43842923081:1")).toMatchObject({
      node: "site-repo",
      kind: "ci",
      state: "passed",
    });
    const change = await db.prepare("SELECT sha, message FROM changes").first();
    expect(change).toEqual({
      sha: SITE_SHA,
      message: "Merge pull request #35 from example-org/dependabot/bun",
    });
  });

  it("writes a scheduled workflow run by hand as scheduled work by hand, not CI", async () => {
    const audit = { name: "Audit", path: ".github/workflows/audit.yml" };
    const { deps: handler } = deps();
    // Run by hand before any schedule is known, it's CI.
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({ ...audit, id: 1, event: "workflow_dispatch" }),
        repository,
      }),
      handler,
    );
    expect(await readRun(db, "github", "actions:1:1")).toMatchObject({ kind: "ci" });
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({ ...audit, id: 2, event: "schedule", conclusion: "failure" }),
        repository,
      }),
      handler,
    );
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({ ...audit, id: 3, event: "workflow_dispatch" }),
        repository,
      }),
      handler,
    );
    expect(await readRun(db, "github", "actions:3:1")).toMatchObject({
      kind: "scheduled",
      byHand: true,
      state: "passed",
    });
  });

  it("writes a fork's run from a branch it calls main as the fork's CI, with no commit", async () => {
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({
          event: "pull_request",
          conclusion: "failure",
          headRepository: "someone/site",
          message: "Looks like main to me",
        }),
        repository,
      }),
      deps().deps,
    );
    expect(await readRun(db, "github", "actions:43842923081:1")).toMatchObject({
      kind: "ci",
      state: "failed",
      branch: "someone:main",
    });
    expect(await db.prepare("SELECT count(*) AS changes FROM changes").first()).toEqual({
      changes: 0,
    });
  });

  it("removes a workflow's stored runs once the topology ignores it", async () => {
    await handleGitHubWebhook(
      await request("workflow_run", { workflow_run: workflowRun(), repository }),
      deps().deps,
    );
    expect(await readRun(db, "github", "actions:43842923081:1")).not.toBeNull();
    const ignoring = githubTopology();
    const repo = ignoring.projects[0]?.nodes[0];
    if (repo?.kind !== "repository" || repo.source === null) throw new Error("fixture changed");
    repo.source.ignore = ["ci.yml"];
    await handleGitHubWebhook(
      await request("workflow_run", { workflow_run: workflowRun({ attempt: 2 }), repository }),
      deps({ topology: ignoring }).deps,
    );
    expect(await readRun(db, "github", "actions:43842923081:1")).toBeNull();
    expect(await readRun(db, "github", "actions:43842923081:2")).toBeNull();
  });

  it("links a post-deploy run to the commit its deployment names, and keeps the preview", async () => {
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({
          id: 45070127303,
          event: "check_run",
          path: ".github/workflows/deployed.yml",
          status: "in_progress",
        }),
        repository,
      }),
      deps().deps,
    );
    await handleGitHubWebhook(
      await request("deployment_status", {
        deployment: deployment(),
        deployment_status: deploymentStatus(),
        repository,
      }),
      deps().deps,
    );
    expect(await readRun(db, "github", "actions:45070127303:1")).toMatchObject({
      kind: "check",
      sha: BRANCH_SHA,
      branch: "dependabot/bun/engine-0.19.3",
    });
    const preview = await db.prepare("SELECT url, origin FROM previews").first();
    expect(preview).toEqual({
      url: "https://dependabot-bun-engine-0-19-3-site.example.workers.dev/",
      origin: "deployment",
    });
  });

  it("writes an open pull request and removes it once closed", async () => {
    await handleGitHubWebhook(
      await request("pull_request", { action: "opened", pull_request: pullRequest(), repository }),
      deps().deps,
    );
    expect(await db.prepare("SELECT number FROM pull_requests").first()).toEqual({ number: 36 });
    await handleGitHubWebhook(
      await request("pull_request", {
        action: "closed",
        pull_request: pullRequest({ state: "closed" }),
        repository,
      }),
      deps().deps,
    );
    expect(await db.prepare("SELECT count(*) AS pulls FROM pull_requests").first()).toEqual({
      pulls: 0,
    });
  });

  it("reconciles at once when the App's installation changes", async () => {
    const { deps: d, reconciles, pending } = deps();
    await handleGitHubWebhook(
      await request("installation", { action: "new_permissions_accepted" }),
      d,
    );
    await Promise.all(pending);
    expect(reconciles).toHaveLength(1);
  });

  it("reads where CI failed on the default branch, and nothing for passing CI or other branches", async () => {
    const privateKey = await testPrivateKey();
    const jobReads: string[] = [];
    const fetcher: Fetcher = (url) => {
      const path = new URL(url).pathname;
      if (path === "/app/installations/77/access_tokens") {
        return Promise.resolve(
          Response.json({
            token: TOKEN,
            permissions: {
              metadata: "read",
              actions: "read",
              checks: "read",
              statuses: "read",
              deployments: "read",
              pull_requests: "read",
            },
          }),
        );
      }
      if (path.endsWith("/jobs")) {
        jobReads.push(path);
        return Promise.resolve(Response.json(jobs("Run tests")));
      }
      if (path.endsWith("/annotations")) {
        return Promise.resolve(
          Response.json([
            { annotation_level: "failure", message: "1 test failed: header.test.ts" },
          ]),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    };
    const send = async (run: Record<string, unknown>) => {
      const { deps: d, pending } = deps({ app: { appId: "123", privateKey }, fetcher });
      await handleGitHubWebhook(
        await request("workflow_run", { workflow_run: run, repository, installation: { id: 77 } }),
        d,
      );
      await Promise.all(pending);
    };
    await send(workflowRun({ id: 1 }));
    await send(workflowRun({ id: 2, conclusion: "failure", headBranch: "feature/x" }));
    expect(jobReads).toEqual([]);
    await send(workflowRun({ id: 3, conclusion: "failure" }));
    expect(jobReads).toEqual(["/repos/example-org/site/actions/runs/3/jobs"]);
    expect(await readRun(db, "github", "actions:3:1")).toMatchObject({
      kind: "ci",
      state: "failed",
      failedStep: "Run tests",
      errors: ["1 test failed: header.test.ts"],
    });
  });

  it("reads a failed deploy's steps and error lines after answering, never logging its token", async () => {
    const privateKey = await testPrivateKey();
    const seen: { url: string; init: RequestInit }[] = [];
    const fetcher: Fetcher = (url, init) => {
      seen.push({ url, init });
      const path = new URL(url).pathname;
      if (path === "/app/installations/77/access_tokens") {
        return Promise.resolve(
          Response.json({
            token: TOKEN,
            permissions: {
              metadata: "read",
              actions: "read",
              checks: "read",
              statuses: "read",
              deployments: "read",
              pull_requests: "read",
            },
          }),
        );
      }
      if (path.endsWith("/jobs")) return Promise.resolve(Response.json(jobs("Deploy Worker")));
      if (path.endsWith("/annotations")) {
        return Promise.resolve(
          Response.json([{ annotation_level: "failure", message: "Error: deploy failed" }]),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    };
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const { deps: d, pending } = deps({ app: { appId: "123", privateKey }, fetcher });
    await handleGitHubWebhook(
      await request("workflow_run", {
        workflow_run: workflowRun({
          path: ".github/workflows/deploy.yml",
          name: "Deploy",
          conclusion: "failure",
        }),
        repository: apiRepository,
        installation: { id: 77 },
      }),
      d,
    );
    await Promise.all(pending);
    expect(await readRun(db, "github", "actions:43842923081:1")).toMatchObject({
      node: "api-deploy",
      state: "failed",
      failedStep: "Deploy Worker",
      errors: ["Error: deploy failed"],
    });
    const mint = seen.find((entry) => entry.url.endsWith("/access_tokens"));
    expect(JSON.parse(mint?.init.body as string)).toEqual({
      repositories: ["api"],
      permissions: {
        metadata: "read",
        actions: "read",
        checks: "read",
        statuses: "read",
        deployments: "read",
        pull_requests: "read",
      },
    });
    const reads = seen.filter((entry) => !entry.url.endsWith("/access_tokens"));
    expect(
      reads.every(
        (entry) => new Headers(entry.init.headers).get("authorization") === `Bearer ${TOKEN}`,
      ),
    ).toBe(true);
    expect(seen.every((entry) => entry.url.startsWith("https://api.github.com/"))).toBe(true);
    const output = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain("PRIVATE KEY");
  });
});

describe("handleGitHubWebhook's Vercel events", () => {
  const shop = { full_name: "example-org/shop", default_branch: "main" };

  it("writes a Vercel deploy from its commit statuses, and its commit", async () => {
    const topology = vercelTopology();
    for (const state of ["pending", "success"] as const) {
      const response = await handleGitHubWebhook(
        await request("status", statusEvent({ state })),
        deps({ topology }).deps,
      );
      expect(response.status).toBe(204);
    }
    expect(await readRun(db, "github", `vercel:${DEPLOY_ID}`)).toMatchObject({
      node: "shop-build",
      kind: "deploy",
      state: "passed",
      branch: "main",
      sha: SHOP_SHA,
      startedAt: "2026-12-29T06:28:19.000Z",
      endedAt: "2026-12-29T06:28:23.000Z",
    });
    expect(await db.prepare("SELECT sha, message, branch FROM changes").first()).toEqual({
      sha: SHOP_SHA,
      message: "Tidy the cart page",
      branch: "main",
    });
  });

  it("ignores statuses while the topology reads no Vercel delivery", async () => {
    await handleGitHubWebhook(
      await request("status", { ...statusEvent(), repository }),
      deps().deps,
    );
    expect(await db.prepare("SELECT count(*) AS runs FROM runs").first()).toEqual({ runs: 0 });
  });

  it("writes a Vercel preview's address on its pull request's branch", async () => {
    const topology = vercelTopology();
    await handleGitHubWebhook(
      await request("pull_request", {
        action: "opened",
        pull_request: pullRequest({ branch: "content/preview-change", sha: PREVIEW_SHA }),
        repository: shop,
      }),
      deps({ topology }).deps,
    );
    await handleGitHubWebhook(
      await request("deployment_status", {
        deployment: vercelDeployment(),
        deployment_status: vercelDeploymentStatus(),
        repository: shop,
      }),
      deps({ topology }).deps,
    );
    expect(await db.prepare("SELECT branch, node, url, sha FROM previews").first()).toEqual({
      branch: "content/preview-change",
      node: "shop-app",
      url: "https://shop-34y76wac0-example-team.vercel.app/",
      sha: PREVIEW_SHA,
    });
  });
});
