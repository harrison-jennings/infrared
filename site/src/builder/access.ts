/**
 * What a topology needs access to, from the connector manifests (src/shared/connectors.ts), for the
 * connectors its nodes use: the GitHub App's permissions and the repositories to install it on, the
 * Cloudflare token's Workers, and a key for each reporter. Every permission is read-only. The
 * builder lists them; it never asks for one.
 */
import { CONNECTORS } from "../../../src/shared/connectors.ts";
import type { CompiledTopology } from "../../../src/shared/topology.ts";

export interface AccessRow {
  name: string;
  /** What needs it, such as the Workers a token reads. */
  detail: string;
}

export interface AccessGroup {
  id: "github" | "cloudflare" | "reporters";
  mark: "github" | "cloudflare" | "server";
  title: string;
  rows: AccessRow[];
}

function list(items: readonly string[]): string {
  return [...new Set(items)].join(", ");
}

export function accessFor(topology: CompiledTopology): AccessGroup[] {
  const nodes = topology.projects.flatMap((project) =>
    project.nodes.map((node) => ({ project, node })),
  );
  const groups: AccessGroup[] = [];

  const github = nodes.filter(
    ({ node }) => (node.kind === "repository" || node.kind === "delivery") && node.source !== null,
  );
  if (github.length > 0) {
    const repositories = list(github.map(({ project }) => project.repository));
    groups.push({
      id: "github",
      mark: "github",
      title: CONNECTORS.github.credential?.kind ?? "GitHub App",
      rows: [
        { name: "Installed on", detail: repositories },
        ...CONNECTORS.github.permissions.map((permission) => ({
          name: permission.name,
          detail: permission.name === "Metadata" ? "required by GitHub" : "read-only",
        })),
      ],
    });
  }

  const workers = nodes.flatMap(({ node }) =>
    node.kind === "runtime" && node.source?.connector === "cloudflare" ? [node.source.worker] : [],
  );
  if (workers.length > 0) {
    groups.push({
      id: "cloudflare",
      mark: "cloudflare",
      title: `Cloudflare ${CONNECTORS.cloudflare.credential?.kind.toLowerCase() ?? "API token"}`,
      rows: [{ name: "Workers Metadata Read-Only", detail: list(workers) }],
    });
  }

  if (topology.reporters.length > 0) {
    groups.push({
      id: "reporters",
      mark: "server",
      title: "Reporter keys",
      rows: topology.reporters.map((reporter) => ({
        name: reporter.secret,
        detail: reporter.label,
      })),
    });
  }
  return groups;
}
