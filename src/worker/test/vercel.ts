import type { CompiledTopology, TopologyNode } from "../../shared/topology";
import { githubTopology } from "./github";

/*
 * What Vercel reports to GitHub, as read from a test repository on 29 December 2026 with
 * `deployment_status` events on, with its names and IDs replaced. A deploy posts a pending commit
 * status, then success or failure, each linking the deploy in Vercel's dashboard; once it ends,
 * a GitHub deployment in Production or Preview whose `ref` is the commit. The status webhook's
 * shape is GitHub's documented `status` event.
 */

export const SHOP_SHA = "813726fbf6ee910064a43d726e2762689c1b83b9";
export const PREVIEW_SHA = "ba9369350adef0d64c11cdb39ac3fe31646f97bd";
export const FAILING_SHA = "cac0176285c8c1044290d67d8f300bdd649b60c3";
export const DEPLOY_ID = "3zkFRkmLuB7YpUEhfHeGcrmFw3t5";

/** The shop project: a Vercel delivery read through GitHub, deploying a Vercel runtime. */
export function vercelTopology(
  sources: { project?: string }[] = [{}],
  overrides: Partial<CompiledTopology> = {},
): CompiledTopology {
  const deliveries: TopologyNode[] = sources.map((source, index) => ({
    id: index === 0 ? "shop-build" : `shop-build-${String(index)}`,
    kind: "delivery",
    reportedBy: null,
    tool: null,
    label: "Vercel",
    pipeline: "vercel",
    schedules: [],
    providers: [],
    source: {
      connector: "github",
      repository: "example-org/shop",
      worker: null,
      workflow: null,
      project: source.project ?? null,
      checks: [],
      ignore: [],
      rebuilds: false,
    },
  }));
  return githubTopology({
    projects: [
      {
        id: "shop",
        label: "Shop",
        repository: "example-org/shop",
        icon: null,
        nodes: [
          ...deliveries,
          ...deliveries.map((delivery): TopologyNode => ({
            id: delivery.id.replace("build", "app"),
            kind: "runtime",
            reportedBy: null,
            tool: null,
            label: "shop",
            platform: "vercel",
            source: null,
            providers: [],
          })),
        ],
        edges: deliveries.map((delivery) => ({
          from: delivery.id,
          to: delivery.id.replace("build", "app"),
          relationship: "deploys" as const,
        })),
      },
    ],
    ...overrides,
  });
}

export interface VercelStatusOptions {
  state?: "pending" | "success" | "failure" | "error";
  description?: string;
  project?: string;
  deploy?: string;
  context?: string;
  createdAt?: string;
  /** Who posted it: Vercel's App unless set. */
  poster?: string;
}

const DESCRIPTIONS = {
  pending: "Vercel is deploying your app",
  success: "Deployment has completed",
  failure:
    "Deployment has failed — run this Vercel CLI command: npx vercel inspect dpl_GcKQviJN8pUowHEktbbdQFr4igF4 --logs",
  error: "Deployment has been canceled",
};

/** A commit status as the API lists it: no commit or branch of its own. */
export function vercelStatus(options: VercelStatusOptions = {}): Record<string, unknown> {
  const state = options.state ?? "success";
  const createdAt =
    options.createdAt ?? (state === "pending" ? "2026-12-29T06:28:19Z" : "2026-12-29T06:28:23Z");
  return {
    id: 62762046758,
    state,
    description: options.description ?? DESCRIPTIONS[state],
    target_url: `https://vercel.com/example-team/${options.project ?? "shop"}/${options.deploy ?? DEPLOY_ID}`,
    context: options.context ?? "Vercel",
    created_at: createdAt,
    updated_at: createdAt,
    url: `https://api.github.com/repos/example-org/shop/statuses/${SHOP_SHA}`,
    creator: { login: options.poster ?? "vercel[bot]", type: "Bot" },
  };
}

/** A `status` webhook: the status, its commit, and the branches that commit heads. */
export function statusEvent(
  options: VercelStatusOptions & { sha?: string; branches?: string[] } = {},
): Record<string, unknown> {
  const sha = options.sha ?? SHOP_SHA;
  // The webhook names who posted it as its sender; it has no creator.
  const { creator, ...status } = vercelStatus(options);
  return {
    ...status,
    sender: creator,
    sha,
    name: "example-org/shop",
    commit: {
      sha,
      commit: {
        author: { name: "Sam Example", date: "2026-12-29T06:28:15Z" },
        committer: { name: "Sam Example", date: "2026-12-29T06:28:15Z" },
        message: "Tidy the cart page\n\nLonger description.",
      },
    },
    branches: (options.branches ?? ["main"]).map((name) => ({ name, commit: { sha } })),
    repository: { full_name: "example-org/shop", default_branch: "main" },
    installation: { id: 77 },
  };
}

/** A GitHub deployment Vercel records once a deploy ends. */
export function vercelDeployment(
  options: {
    environment?: string;
    sha?: string;
    id?: number;
    createdAt?: string;
    creator?: string;
  } = {},
): Record<string, unknown> {
  const sha = options.sha ?? PREVIEW_SHA;
  return {
    id: options.id ?? 8923652869,
    sha,
    ref: sha,
    task: "deploy",
    payload: {},
    environment: options.environment ?? "Preview",
    original_environment: options.environment ?? "Preview",
    creator: { login: options.creator ?? "vercel[bot]", type: "Bot" },
    created_at: options.createdAt ?? "2026-12-29T06:28:28Z",
    transient_environment: false,
    production_environment: false,
  };
}

/** Its one status: where it ended up, and the deploy's own address. */
export function vercelDeploymentStatus(
  options: { state?: string; url?: string } = {},
): Record<string, unknown> {
  const url = options.url ?? "https://shop-34y76wac0-example-team.vercel.app";
  return {
    state: options.state ?? "success",
    description: "Deployment has completed",
    environment: "Preview",
    environment_url: url,
    log_url: url,
    target_url: url,
    created_at: "2026-12-29T06:28:28Z",
  };
}
