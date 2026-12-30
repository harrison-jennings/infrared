import type {
  IncidentLink,
  IncidentRecord,
  IncidentScope,
  OverlappingIncident,
} from "../../shared/api";
import {
  commitRepository,
  type CompiledTopology,
  type Heartbeat,
  type Monitor,
  PLATFORM_NAMES,
  type Project,
  type TopologyNode,
} from "../../shared/topology";

/** Second-level labels that sit under a country code, as in example.com.au. */
const SECOND_LEVEL = new Set(["com", "net", "org", "edu", "gov", "co", "ac"]);

/** The registrable domain of a hostname: www.example.com.au → example.com.au. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split(".");
  const keep =
    labels.length >= 3 &&
    (labels.at(-1)?.length ?? 0) === 2 &&
    SECOND_LEVEL.has(labels.at(-2) ?? "")
      ? 3
      : 2;
  return labels.slice(-keep).join(".");
}

interface Path {
  project: Project;
  endpoint: TopologyNode | undefined;
  runtime: TopologyNode | undefined;
  delivery: TopologyNode | undefined;
  repository: TopologyNode | undefined;
}

/** The endpoint for a monitor and what sits upstream of it: runtime, delivery and repository. */
function pathOf(topology: CompiledTopology, monitor: Monitor): Path | null {
  const project = topology.projects.find((candidate) => candidate.id === monitor.project);
  if (project === undefined) return null;
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const into = (id: string | undefined, kind: TopologyNode["kind"]) =>
    id === undefined
      ? undefined
      : project.edges
          .filter((edge) => edge.to === id)
          .map((edge) => nodes.get(edge.from))
          .find((node) => node?.kind === kind);
  const endpoint = project.nodes.find(
    (node) => node.kind === "endpoint" && node.monitor === monitor.id,
  );
  const runtime = into(endpoint?.id, "runtime");
  const delivery = into(runtime?.id, "delivery");
  const repository =
    into(delivery?.id, "repository") ?? project.nodes.find((node) => node.kind === "repository");
  return { project, endpoint, runtime, delivery, repository };
}

/**
 * Where to look next for an incident on `monitor`: the Worker's logs, its recent deploys, the
 * repository's commits and the site. Cloudflare links use the dashboard's `:account` form, so they
 * open in whichever account is signed in.
 */
export function incidentLinks(topology: CompiledTopology, monitor: Monitor): IncidentLink[] {
  const path = pathOf(topology, monitor);
  if (path === null) return [];
  return [
    ...pathLinks(path, false),
    { kind: "site", mark: "site", label: "The site", detail: monitor.url, url: monitor.url },
  ];
}

/**
 * Where to look next for a heartbeat's incident: the logs, cron triggers and deploys of the node it
 * hangs beneath, and the repository's commits.
 */
export function heartbeatLinks(topology: CompiledTopology, heartbeat: Heartbeat): IncidentLink[] {
  const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
  const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
  if (project === undefined || node === undefined) return [];
  const nodes = new Map(project.nodes.map((each) => [each.id, each]));
  const into = (id: string, kind: TopologyNode["kind"]) =>
    project.edges
      .filter((edge) => edge.to === id)
      .map((edge) => nodes.get(edge.from))
      .find((each) => each?.kind === kind);
  const runtime = node.kind === "runtime" ? node : undefined;
  const delivery =
    node.kind === "delivery"
      ? node
      : runtime === undefined
        ? undefined
        : into(runtime.id, "delivery");
  const repository =
    node.kind === "repository"
      ? node
      : ((delivery === undefined ? undefined : into(delivery.id, "repository")) ??
        project.nodes.find((each) => each.kind === "repository"));
  return pathLinks(
    { project, endpoint: undefined, runtime, delivery, repository },
    heartbeat.cron !== null,
  );
}

/** A path's links: its Worker's logs (and cron triggers), its deploys and its commits. */
function pathLinks(path: Path, crons: boolean): IncidentLink[] {
  const links: IncidentLink[] = [];
  const repo = path.project.repository;
  const worker =
    path.runtime?.kind === "runtime" && path.runtime.platform === "cloudflare-workers"
      ? path.runtime.label
      : null;
  const workerUrl = (section: string) =>
    `https://dash.cloudflare.com/?to=/:account/workers/services/view/${encodeURIComponent(worker ?? "")}/production/${section}`;

  if (worker !== null) {
    links.push({
      kind: "logs",
      mark: "workers",
      label: `Logs for the ${worker} Worker`,
      detail: `Cloudflare · Workers › ${worker} › Observability`,
      url: workerUrl("observability"),
    });
    if (crons) {
      links.push({
        kind: "crons",
        mark: "cloudflare",
        label: "Cron Triggers",
        detail: `Cloudflare · Workers › ${worker} › Settings`,
        url: workerUrl("settings"),
      });
    }
  }
  if (path.delivery?.kind === "delivery") {
    if (path.delivery.pipeline === "workers-builds" && worker !== null) {
      links.push({
        kind: "deploys",
        mark: "cloudflare",
        label: "Recent builds and deploys",
        detail: `Cloudflare · Workers › ${worker} › Builds`,
        url: workerUrl("builds"),
      });
    } else if (path.delivery.pipeline === "github-actions") {
      links.push({
        kind: "deploys",
        mark: "actions",
        label: "Recent workflow runs",
        detail: `GitHub Actions · ${repo}`,
        url: `https://github.com/${repo}/actions`,
      });
    }
  }
  // A repository hosted somewhere other than GitHub has no GitHub commits to link to.
  if (commitRepository(path.project) !== null) {
    links.push({
      kind: "commits",
      mark: "github",
      label: "Recent commits",
      detail: `GitHub · ${repo}`,
      url: `https://github.com/${repo}/commits`,
    });
  }
  return links;
}

interface Traits {
  repository: string;
  platform: string | null;
  domain: string;
}

function traitsOf(topology: CompiledTopology, monitor: Monitor): Traits {
  const path = pathOf(topology, monitor);
  return {
    repository: path?.project.repository ?? monitor.project,
    platform:
      path?.runtime?.kind === "runtime"
        ? (path.runtime.tool?.name ?? PLATFORM_NAMES[path.runtime.platform])
        : null,
    domain: registrableDomain(new URL(monitor.url).host),
  };
}

/**
 * How far an incident spread, from the other monitors' incidents that overlapped it: alone, together
 * with others (naming what they all share), or across every enabled monitor when there are at
 * least three.
 */
export function incidentScope(
  topology: CompiledTopology,
  monitor: Monitor,
  overlapping: readonly IncidentRecord[],
): IncidentScope {
  const enabledOthers = topology.monitors.filter(
    (candidate) => candidate.enabled && candidate.id !== monitor.id,
  );
  const seen = new Set<string>();
  const others: OverlappingIncident[] = [];
  const affected: Monitor[] = [];
  for (const incident of overlapping) {
    if (seen.has(incident.monitorId)) continue;
    seen.add(incident.monitorId);
    const other = topology.monitors.find((candidate) => candidate.id === incident.monitorId);
    const project = topology.projects.find((candidate) => candidate.id === other?.project);
    if (other !== undefined) affected.push(other);
    others.push({
      incidentId: incident.id,
      monitorId: incident.monitorId,
      host: other === undefined ? null : new URL(other.url).host,
      icon: project?.icon ?? null,
    });
  }
  const passing = enabledOthers.filter((candidate) => !seen.has(candidate.id)).length;
  const all = [monitor, ...affected].map((candidate) => traitsOf(topology, candidate));
  const common = <K extends keyof Traits>(key: K): Traits[K] | null => {
    const first = all[0]?.[key] ?? null;
    return all.every((traits) => traits[key] === first) ? first : null;
  };
  return {
    kind:
      others.length === 0
        ? "alone"
        : // Two monitors failing together isn't enough to blame infrared; it takes three or more.
          enabledOthers.length >= 2 && passing === 0
          ? "everything"
          : "together",
    others,
    passing,
    shared: {
      repository: others.length === 0 ? null : common("repository"),
      platform: others.length === 0 ? null : common("platform"),
      domain: others.length === 0 ? null : common("domain"),
    },
  };
}
