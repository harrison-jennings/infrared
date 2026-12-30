import type { DeliveryLineView } from "../../shared/api";
import type { Project } from "../../shared/topology";
import type { ReportedLines } from "../db/reports";
import {
  ciVerdict,
  type DeliveryRead,
  type FailedCheck,
  type HeadRead,
  type HeadTarget,
} from "../db/delivery";

/** The reconcile runs every 15 minutes; after three missed reads, nothing it read is shown. */
export const CONNECTOR_STALE_MS = 45 * 60_000;

/** How fresh a connector's reads are. */
export interface ConnectorFreshness {
  /** The connector's display name, as the stale line names it. */
  name: string;
  readAt: string | null;
  fresh: boolean;
}

export function connectorFreshness(
  name: string,
  readAt: string | null,
  now: number,
  preview: boolean,
): ConnectorFreshness {
  // Previews read nothing themselves, so their sample records always count as fresh.
  const fresh = preview || (readAt !== null && now - Date.parse(readAt) <= CONNECTOR_STALE_MS);
  return { name, readAt, fresh };
}

/** The repository nodes to read heads for, and the deliveries to read deploys for. */
export function deliveryTargets(
  projects: readonly Project[],
  branches: ReadonlyMap<string, string>,
): { heads: HeadTarget[]; deliveries: string[] } {
  const heads: HeadTarget[] = [];
  const deliveries: string[] = [];
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind === "repository" && node.source !== null) {
        const branch = branches.get(node.source.repository);
        if (branch !== undefined) {
          heads.push({ node: node.id, repository: node.source.repository, branch });
        }
      } else if (node.kind === "delivery" && (node.source !== null || node.reportedBy !== null)) {
        deliveries.push(node.id);
      }
    }
  }
  return { heads, deliveries };
}

/** The repositories and runtimes reporters write, whose lines come from their reports. */
export function reportedTargets(projects: readonly Project[]): {
  repositories: string[];
  runtimes: string[];
} {
  const repositories: string[] = [];
  const runtimes: string[] = [];
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind === "repository" && node.reportedBy !== null) repositories.push(node.id);
      if (node.kind === "runtime" && node.reportedBy !== null) runtimes.push(node.id);
    }
  }
  return { repositories, runtimes };
}

/** CI on a commit: the worst of each workflow's latest run (see `ciVerdict`). */
export function ciState(head: HeadRead): "passed" | "failed" | "running" | null {
  return ciVerdict(head.ci);
}

/**
 * A repository's line: failing CI first, then a failing post-deploy check (the newest to fail),
 * then CI running or passing, then the commit with no verdict. Checks that pass or are running
 * leave the line to CI, so it doesn't flicker after every deploy.
 */
function repositoryLine(
  head: HeadRead | undefined,
  checks: readonly FailedCheck[],
  branch: string | undefined,
): DeliveryLineView {
  const state = head === undefined ? null : ciState(head);
  if (head !== undefined && state === "failed") {
    return { line: "ci", state, branch: head.branch, sha: head.sha };
  }
  const failed = [...checks].sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""))[0];
  const checkBranch = head?.branch ?? branch;
  if (failed !== undefined && checkBranch !== undefined) {
    return { line: "check", state: "failed", branch: checkBranch, sha: failed.sha };
  }
  if (head === undefined) return { line: "none", what: "runs" };
  return state === null
    ? { line: "commit", branch: head.branch, sha: head.sha, at: head.committedAt }
    : { line: "ci", state, branch: head.branch, sha: head.sha };
}

/**
 * Each repository, delivery and runtime node's own status line, by node ID, from what the
 * connector stored. A repository shows CI on its default branch's newest commit, or a failing
 * post-deploy check; a delivery, its newest deploy; a runtime, the newest successful deploy of the
 * deliveries that deploy it. Nodes nothing reads are left out. While the connector is stale, every
 * line it feeds says so instead.
 */
export function deliveryLines(
  projects: readonly Project[],
  read: DeliveryRead,
  connector: ConnectorFreshness,
  branches: ReadonlyMap<string, string> = new Map(),
  /**
   * The Cloudflare connector's freshness and what each runtime it reads serves now (the largest
   * share of its newest deployment); null while it has never read, so runtimes fall back to the
   * GitHub connector's last deploy.
   */
  cloudflare: {
    freshness: ConnectorFreshness;
    serving: ReadonlyMap<string, { version: string; sha: string | null; at: string }>;
  } | null = null,
  /**
   * What reporters said of the repositories and runtimes they write. Reports are pushed, not read,
   * so their lines are never stale: they show the newest report, however old.
   */
  reported: ReportedLines = { ci: new Map(), versions: new Map() },
): Map<string, DeliveryLineView> {
  const lines = new Map<string, DeliveryLineView>();
  const stale: DeliveryLineView = {
    line: "stale",
    connector: connector.name,
    since: connector.readAt,
  };
  for (const project of projects) {
    const readNodes = new Set<string>();
    const reportedNodes = new Set<string>();
    for (const node of project.nodes) {
      if (node.kind === "repository" && node.reportedBy !== null) {
        const ci = reported.ci.get(node.id);
        lines.set(
          node.id,
          ci === undefined
            ? { line: "none", what: "runs" }
            : {
                line: "ci",
                state: ci.state === "passed" || ci.state === "failed" ? ci.state : "running",
                branch: ci.branch ?? "",
                sha: ci.sha ?? "",
              },
        );
      } else if (node.kind === "repository" && node.source !== null) {
        readNodes.add(node.id);
        lines.set(
          node.id,
          connector.fresh
            ? repositoryLine(
                read.heads.get(node.id),
                read.failedChecks.get(node.id) ?? [],
                branches.get(node.source.repository),
              )
            : stale,
        );
      } else if (node.kind === "delivery" && (node.source !== null || node.reportedBy !== null)) {
        readNodes.add(node.id);
        if (node.reportedBy !== null) reportedNodes.add(node.id);
        const deploy = read.latest.get(node.id);
        lines.set(
          node.id,
          !connector.fresh && node.reportedBy === null
            ? stale
            : deploy === undefined
              ? { line: "none", what: "deploys" }
              : {
                  line: "deploy",
                  state: deploy.state === "skipped" ? "cancelled" : deploy.state,
                  sha: deploy.sha,
                  at: deploy.state === "running" ? deploy.startedAt : deploy.endedAt,
                },
        );
      }
    }
    for (const node of project.nodes) {
      if (node.kind !== "runtime") continue;
      if (node.reportedBy !== null) {
        const now = reported.versions.get(node.id);
        lines.set(
          node.id,
          now === undefined
            ? { line: "none", what: "deploys" }
            : { line: "version", sha: now.sha, version: now.version, at: now.at },
        );
        continue;
      }
      // Where the Cloudflare connector has read this Worker, its line is what Cloudflare serves.
      if (node.source !== null && cloudflare !== null) {
        if (!cloudflare.freshness.fresh) {
          lines.set(node.id, {
            line: "stale",
            connector: cloudflare.freshness.name,
            since: cloudflare.freshness.readAt,
          });
          continue;
        }
        const now = cloudflare.serving.get(node.id);
        lines.set(
          node.id,
          now === undefined
            ? { line: "none", what: "deploys" }
            : { line: "version", sha: now.sha, version: now.version, at: now.at },
        );
        continue;
      }
      const feeding = project.edges
        .filter((edge) => edge.to === node.id && edge.relationship === "deploys")
        .map((edge) => edge.from)
        .filter((id) => readNodes.has(id));
      if (feeding.length === 0) continue;
      if (!connector.fresh && feeding.some((id) => !reportedNodes.has(id))) {
        lines.set(node.id, stale);
        continue;
      }
      const serving = feeding
        .flatMap((id) => {
          const deploy = read.passed.get(id);
          return deploy === undefined ? [] : [deploy];
        })
        .sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""))[0];
      lines.set(
        node.id,
        serving === undefined
          ? { line: "none", what: "deploys" }
          : { line: "version", sha: serving.sha, version: null, at: serving.endedAt },
      );
    }
  }
  return lines;
}
