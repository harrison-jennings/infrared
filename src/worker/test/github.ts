import type { CompiledTopology } from "../../shared/topology";

/**
 * GitHub payloads shaped like the real ones (checked 29 November 2026), and a topology that reads
 * two repositories: example-org/site, with two Workers Builds deliveries, and example-org/api,
 * with a GitHub Actions deploy.
 */

export const SITE_SHA = "2435df7e8a1f0c0e9b1d4f3a6c5b7a8d9e0f1a2b";
export const BRANCH_SHA = "88057a1c9d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a";
export const BUILD_ID = "1a616834-b771-413b-89e7-afb2cb6c1656";
export const VERSION_ID = "908e2256-ff80-4026-b5fa-aa2f3b3ed1e7";
const DASHBOARD =
  "https://dash.cloudflare.com/0123456789abcdef0123456789abcdef/workers/services/view";

export function githubTopology(overrides: Partial<CompiledTopology> = {}): CompiledTopology {
  const source = (
    repository: string,
    extra: {
      worker?: string;
      workflow?: string;
      project?: string;
      checks?: string[];
      ignore?: string[];
      rebuilds?: boolean;
    } = {},
  ) => ({
    connector: "github" as const,
    repository,
    worker: extra.worker ?? null,
    workflow: extra.workflow ?? null,
    project: extra.project ?? null,
    checks: extra.checks ?? [],
    ignore: extra.ignore ?? [],
    rebuilds: extra.rebuilds ?? false,
  });
  return {
    version: 1,
    hash: "sha256-test",
    maxEnabledMonitors: 24,
    dailyAlertEmailCap: 100,
    alertEmail: { timeZone: "UTC" },
    statusPage: null,
    providers: [],
    privacy: "full",
    cloudflare: { workersDev: "example", accountId: null },
    reporters: [],
    heartbeats: [],
    domains: [],
    projects: [
      {
        id: "site",
        label: "Site",
        repository: "example-org/site",
        icon: null,
        nodes: [
          {
            id: "site-repo",
            kind: "repository",
            reportedBy: null,
            tool: null,
            label: "site",
            providers: [],
            source: source("example-org/site"),
          },
          {
            id: "site-build",
            kind: "delivery",
            reportedBy: null,
            tool: null,
            label: "Deploy main",
            pipeline: "workers-builds",
            schedules: [],
            providers: [],
            source: source("example-org/site", { worker: "site" }),
          },
          {
            id: "site-worker",
            kind: "runtime",
            reportedBy: null,
            tool: null,
            label: "site",
            platform: "cloudflare-workers",
            source: null,
            providers: [],
          },
          {
            id: "docs-build",
            kind: "delivery",
            reportedBy: null,
            tool: null,
            label: "Deploy main",
            pipeline: "workers-builds",
            schedules: [],
            providers: [],
            source: source("example-org/site", { worker: "site-docs" }),
          },
          {
            id: "docs-worker",
            kind: "runtime",
            reportedBy: null,
            tool: null,
            label: "site-docs",
            platform: "cloudflare-workers",
            source: null,
            providers: [],
          },
        ],
        edges: [
          { from: "site-repo", to: "site-build", relationship: "deploys-through" },
          { from: "site-build", to: "site-worker", relationship: "deploys" },
          { from: "site-repo", to: "docs-build", relationship: "deploys-through" },
          { from: "docs-build", to: "docs-worker", relationship: "deploys" },
        ],
      },
      {
        id: "api",
        label: "API",
        repository: "example-org/api",
        icon: null,
        nodes: [
          {
            id: "api-deploy",
            kind: "delivery",
            reportedBy: null,
            tool: null,
            label: "Deploy",
            pipeline: "github-actions",
            schedules: [],
            providers: [],
            source: source("example-org/api", { workflow: "deploy.yml" }),
          },
        ],
        edges: [],
      },
    ],
    monitors: [],
    ...overrides,
  };
}

export interface CheckRunOptions {
  id?: number;
  worker?: string;
  status?: string;
  conclusion?: string | null;
  /** A preview build's branch alias; production when absent. */
  alias?: string;
  startedAt?: string;
  completedAt?: string | null;
  headSha?: string;
  headBranch?: string | null;
  buildId?: string;
  app?: string;
}

/** A Workers Builds check run: in progress, or completed with its version when it succeeded. */
export function checkRun(options: CheckRunOptions = {}): Record<string, unknown> {
  const worker = options.worker ?? "site";
  const status = options.status ?? "completed";
  const conclusion = options.conclusion === undefined ? "success" : options.conclusion;
  const buildId = options.buildId ?? BUILD_ID;
  const scope = options.alias === undefined ? "production" : `previews/${options.alias}`;
  const link = `${DASHBOARD}/${worker}/${scope}/builds/${buildId}`;
  const version =
    status === "completed" && conclusion === "success" && options.alias === undefined
      ? `Version ID: ${VERSION_ID}\n`
      : "";
  return {
    id: options.id ?? 1,
    name: `Workers Builds: ${worker}`,
    head_sha: options.headSha ?? SITE_SHA,
    status,
    conclusion: status === "completed" ? conclusion : null,
    started_at: options.startedAt ?? "2026-11-16T09:38:53Z",
    completed_at: status === "completed" ? (options.completedAt ?? "2026-11-16T09:39:17Z") : null,
    details_url: link,
    output: {
      title: `Workers Builds: ${worker}`,
      summary: `\nBuild ID: [${buildId}](${link})\nScript: [${worker}](${DASHBOARD}/${worker}/production)\n${version}`,
    },
    check_suite: {
      id: 118684357651,
      head_branch: options.headBranch === undefined ? null : options.headBranch,
    },
    app: { slug: options.app ?? "cloudflare-workers-and-pages" },
  };
}

export interface WorkflowRunOptions {
  id?: number;
  attempt?: number;
  path?: string;
  name?: string;
  event?: string;
  status?: string;
  conclusion?: string | null;
  headBranch?: string;
  headSha?: string;
  startedAt?: string;
  updatedAt?: string;
  message?: string;
  /** The repository the head commit is in, such as a fork's; null for a deleted fork. Unnamed when unset. */
  headRepository?: string | null;
}

/** A head repository as GitHub sends it, for the fixtures' `headRepository` option. */
function headRepository(name: string | null | undefined): Record<string, unknown> {
  if (name === undefined) return {};
  return name === null
    ? { repo: null }
    : { repo: { full_name: name, owner: { login: name.split("/")[0] } } };
}

export function workflowRun(options: WorkflowRunOptions = {}): Record<string, unknown> {
  const status = options.status ?? "completed";
  const id = options.id ?? 43842923081;
  return {
    id,
    name: options.name ?? "CI",
    path: options.path ?? ".github/workflows/ci.yml",
    event: options.event ?? "push",
    status,
    conclusion:
      status === "completed"
        ? options.conclusion === undefined
          ? "success"
          : options.conclusion
        : null,
    head_branch: options.headBranch ?? "main",
    head_sha: options.headSha ?? SITE_SHA,
    ...(options.headRepository === undefined
      ? {}
      : { head_repository: headRepository(options.headRepository).repo }),
    run_number: 28,
    run_attempt: options.attempt ?? 1,
    run_started_at: options.startedAt ?? "2026-11-16T09:38:54Z",
    created_at: options.startedAt ?? "2026-11-16T09:38:54Z",
    updated_at: options.updatedAt ?? "2026-11-16T09:39:43Z",
    html_url: `https://github.com/example-org/site/actions/runs/${String(id)}`,
    head_commit: {
      id: options.headSha ?? SITE_SHA,
      message: options.message ?? "Merge pull request #35 from example-org/dependabot/bun\n\nBump",
      timestamp: "2026-11-16T09:38:48Z",
      author: { name: "Example Author", email: "author@example.com" },
    },
  };
}

export function jobs(
  failedStep: string | null = null,
  jobId = 133215812496,
): Record<string, unknown> {
  const names = [
    "Set up job",
    "Run tests",
    "Deploy Worker",
    "Smoke test",
    "Post Set up Node.js",
    "Complete job",
  ];
  let failed = false;
  return {
    total_count: 1,
    jobs: [
      {
        id: jobId,
        name: "deploy",
        status: "completed",
        conclusion: failedStep === null ? "success" : "failure",
        steps: names.map((name, index) => {
          const conclusion = failed ? "skipped" : name === failedStep ? "failure" : "success";
          if (name === failedStep) failed = true;
          return { name, status: "completed", conclusion, number: index + 1 };
        }),
      },
    ],
  };
}

export function pullRequest(
  options: {
    number?: number;
    state?: string;
    draft?: boolean;
    branch?: string;
    sha?: string;
    title?: string;
    updatedAt?: string;
    headRepository?: string | null;
  } = {},
): Record<string, unknown> {
  return {
    number: options.number ?? 36,
    state: options.state ?? "open",
    title: options.title ?? "Bump the minor-and-patch group",
    user: { login: "dependabot[bot]" },
    draft: options.draft ?? false,
    head: {
      ref: options.branch ?? "dependabot/bun/engine-0.19.3",
      sha: options.sha ?? BRANCH_SHA,
      ...headRepository(options.headRepository),
    },
    created_at: "2026-11-22T21:04:00Z",
    updated_at: options.updatedAt ?? "2026-11-22T21:05:00Z",
  };
}

export function deployment(
  options: { ref?: string; sha?: string; createdAt?: string; id?: number } = {},
): Record<string, unknown> {
  return {
    id: options.id ?? 7985022281,
    sha: options.sha ?? BRANCH_SHA,
    ref: options.ref ?? "dependabot/bun/engine-0.19.3",
    environment: "Preview",
    created_at: options.createdAt ?? "2026-11-22T21:05:46Z",
  };
}

export function deploymentStatus(
  options: { state?: string; url?: string; runId?: number } = {},
): Record<string, unknown> {
  return {
    state: options.state ?? "success",
    environment_url:
      options.url ?? "https://dependabot-bun-engine-0-19-3-site.example.workers.dev/",
    log_url: `https://github.com/example-org/site/actions/runs/${String(options.runId ?? 45070127303)}`,
    created_at: "2026-11-22T21:05:47Z",
  };
}

/** A fresh RSA key as PKCS #8 PEM, as `openssl pkcs8 -topk8 -nocrypt` writes it. */
export async function testPrivateKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer,
  );
  const base64 = btoa(String.fromCharCode(...der));
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
}
