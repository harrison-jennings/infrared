import type { TopologyNodeView, TopologyProjectView } from "../../shared/api";
import type { ProviderId } from "../../shared/providers";
import { listedName, MARKETPLACE_NAMES } from "../../shared/topology";

/** The states the ecosystem can be filtered by: an endpoint's runtime state, simplified. */
export type StatusFilter = "any" | "outage" | "suspect" | "operational" | "maintenance" | "unknown";

export interface EcosystemFilter {
  query: string;
  status: StatusFilter;
  /** A provider from the providers block: the nodes it reports something on, else all that use it. */
  provider: ProviderId | null;
}

export const NO_FILTER: EcosystemFilter = { query: "", status: "any", provider: null };

export function isFiltering(filter: EcosystemFilter): boolean {
  return filter.query.trim() !== "" || filter.status !== "any" || filter.provider !== null;
}

/**
 * The nodes a provider filter shows: those it reports something other than Operational on, or,
 * when it has nothing to report anywhere, every node that runs on it.
 */
export function providerNodes(
  projects: readonly TopologyProjectView[],
  provider: ProviderId,
): Set<string> {
  const using = projects.flatMap((project) =>
    project.nodes.flatMap((node) => {
      const view = node.providerStatus.find((candidate) => candidate.provider === provider);
      return view === undefined ? [] : [{ id: node.id, affected: view.state !== "operational" }];
    }),
  );
  const affected = using.filter((node) => node.affected);
  return new Set((affected.length > 0 ? affected : using).map((node) => node.id));
}

/** An endpoint's state as a filter value; null for nodes that carry no state. */
export function statusOf(node: TopologyNodeView): Exclude<StatusFilter, "any"> | null {
  if (node.kind !== "endpoint" || node.monitor === undefined) return null;
  const state = node.state?.runtimeState;
  if (state === "outage") return "outage";
  if (state === "suspect" || state === "degraded") return "suspect";
  if (state === "operational") return "operational";
  if (state === "maintenance") return "maintenance";
  return "unknown";
}

/** Words a node can be found by beyond its pipeline's or platform's name. */
const PLATFORM_WORDS: Record<string, string> = {
  "workers-builds": "Workers Builds Cloudflare",
  "github-actions": "GitHub Actions",
  "cloudflare-workers": "Cloudflare Workers",
  "google-cloud-run": "Google Cloud Run",
  dataform: "Dataform Google Cloud",
  bigquery: "BigQuery Google Cloud",
  vercel: "Vercel",
  netlify: "Netlify",
};

/** The words a node can be found by: its label, kind and platform, and "reported" when it is. */
function nodeText(node: TopologyNodeView): string {
  const infra = node.kind === "endpoint" || node.kind === "listing" ? null : node;
  const platform =
    infra?.tool != null
      ? infra.tool.name
      : node.kind === "delivery"
        ? PLATFORM_WORDS[node.pipeline]
        : node.kind === "runtime"
          ? PLATFORM_WORDS[node.platform]
          : node.kind === "repository"
            ? "GitHub"
            : node.kind === "listing"
              ? `${MARKETPLACE_NAMES[node.marketplace]} ${listedName(node)}`
              : "";
  const reported = infra?.reportedBy == null ? "" : " reported";
  return `${node.label} ${node.kind} ${platform ?? ""}${reported}`.toLowerCase();
}

export interface FilteredEcosystem {
  /** Projects with at least one matching node, in their original order. */
  projects: TopologyProjectView[];
  /** Nodes to fade back because they don't match. */
  dimmed: ReadonlySet<string>;
  /** Matching nodes in projects where only some nodes match, to draw the eye. */
  highlighted: ReadonlySet<string>;
}

/**
 * Applies a search and a status filter. A project stays when any of its nodes match. Searching for a
 * project's name or repository matches all of its nodes; otherwise a node matches by its own label,
 * kind or platform. The status filter matches endpoints in that state, and a provider filter the
 * nodes `providerNodes` gives.
 */
export function filterEcosystem(
  projects: readonly TopologyProjectView[],
  filter: EcosystemFilter,
): FilteredEcosystem {
  if (!isFiltering(filter))
    return { projects: [...projects], dimmed: new Set(), highlighted: new Set() };
  const query = filter.query.trim().toLowerCase();
  const dimmed = new Set<string>();
  const highlighted = new Set<string>();
  const kept: TopologyProjectView[] = [];
  const onProvider = filter.provider === null ? null : providerNodes(projects, filter.provider);

  for (const project of projects) {
    const projectHit =
      query === "" || `${project.label} ${project.repository}`.toLowerCase().includes(query);
    const matching = project.nodes.filter((node) => {
      if (filter.status !== "any" && statusOf(node) !== filter.status) return false;
      if (onProvider !== null && !onProvider.has(node.id)) return false;
      return projectHit || nodeText(node).includes(query);
    });
    if (matching.length === 0) continue;
    kept.push(project);
    const matched = new Set(matching.map((node) => node.id));
    const partial = matched.size < project.nodes.length;
    for (const node of project.nodes) {
      if (!matched.has(node.id)) dimmed.add(node.id);
      else if (partial) highlighted.add(node.id);
    }
  }
  return { projects: kept, dimmed, highlighted };
}

/** How many projects have at least one endpoint in each state, for the status menu. */
export function projectsByStatus(
  projects: readonly TopologyProjectView[],
): Record<Exclude<StatusFilter, "any">, number> {
  const counts = { outage: 0, suspect: 0, operational: 0, maintenance: 0, unknown: 0 };
  for (const project of projects) {
    const seen = new Set(project.nodes.map(statusOf));
    for (const status of ["outage", "suspect", "operational", "maintenance", "unknown"] as const) {
      if (seen.has(status)) counts[status] += 1;
    }
  }
  return counts;
}

/** A change's nodes, lit while its panel is open: the rest of its project fades back. */
export interface ChangeTrace {
  project: string;
  nodes: ReadonlySet<string>;
}

/** Adds a change's trace to a filtered ecosystem, within its project only. */
export function withTrace(
  filtered: FilteredEcosystem,
  trace: ChangeTrace | null,
): FilteredEcosystem {
  if (trace === null) return filtered;
  const project = filtered.projects.find((candidate) => candidate.id === trace.project);
  if (project === undefined) return filtered;
  const dimmed = new Set(filtered.dimmed);
  const highlighted = new Set(filtered.highlighted);
  for (const node of project.nodes) {
    if (trace.nodes.has(node.id)) {
      highlighted.add(node.id);
      dimmed.delete(node.id);
    } else {
      dimmed.add(node.id);
      highlighted.delete(node.id);
    }
  }
  return { projects: filtered.projects, dimmed, highlighted };
}
