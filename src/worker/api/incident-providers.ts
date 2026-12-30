import type { IncidentProviderEvent, IncidentProvidersView } from "../../shared/api";
import {
  FEED_STALE_AFTER_MS,
  PROVIDER_EVENT_RETENTION_DAYS,
  type ProviderId,
  type ProviderMapping,
  providerDirectory,
  providerLabel,
} from "../../shared/providers";
import type {
  CompiledTopology,
  Heartbeat,
  Monitor,
  Project,
  TopologyNode,
} from "../../shared/topology";
import type { FeedGap, FeedStatuses, StoredEvent } from "../db/providers";
import { eventView } from "./provider-status";

/** Provider events this long before an incident opened still count as happening at the same time. */
export const PROVIDER_LOOKBACK_MS = 30 * 60_000;

/**
 * Everything an endpoint runs on: the runtimes that serve it and the ones they proxy to, the
 * deliveries that deploy those, and the repositories behind them.
 */
export function pathNodes(project: Project, endpointId: string): TopologyNode[] {
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const found = new Map<string, TopologyNode>();
  const visit = (id: string) => {
    const node = nodes.get(id);
    if (node === undefined || found.has(id)) return;
    found.set(id, node);
    for (const edge of project.edges) {
      // Upstream: whatever serves, deploys or feeds this node. Downstream: what a runtime proxies to.
      if (edge.to === id && edge.relationship !== "proxies-to") visit(edge.from);
      if (edge.from === id && edge.relationship === "proxies-to") visit(edge.to);
    }
  };
  visit(endpointId);
  found.delete(endpointId);
  return [...found.values()];
}

/** The nodes an incident's "Happening at the same time" covers, in their project. */
export interface IncidentPath {
  project: Project;
  nodes: TopologyNode[];
}

/** What a monitored endpoint runs on (its path, without the endpoint itself). */
export function monitorPath(topology: CompiledTopology, monitor: Monitor): IncidentPath | null {
  const project = topology.projects.find((candidate) => candidate.id === monitor.project);
  const endpoint = project?.nodes.find(
    (node) => node.kind === "endpoint" && node.monitor === monitor.id,
  );
  if (project === undefined || endpoint === undefined) return null;
  return { project, nodes: pathNodes(project, endpoint.id) };
}

/** The node a heartbeat hangs beneath, and what deploys and feeds it. */
export function heartbeatPath(
  topology: CompiledTopology,
  heartbeat: Heartbeat,
): IncidentPath | null {
  const project = topology.projects.find((candidate) => candidate.id === heartbeat.project);
  const node = project?.nodes.find((candidate) => candidate.id === heartbeat.on);
  if (project === undefined || node === undefined) return null;
  return { project, nodes: [node, ...pathNodes(project, node.id)] };
}

/** The path's provider components, merged per provider in the order they first appear. */
export function pathMappings(nodes: readonly TopologyNode[]): ProviderMapping[] {
  const merged = new Map<ProviderId, ProviderMapping>();
  for (const node of nodes) {
    if (node.kind === "endpoint" || node.kind === "listing") continue;
    for (const mapping of node.providers) {
      const current = merged.get(mapping.provider);
      if (current === undefined) {
        merged.set(mapping.provider, {
          provider: mapping.provider,
          components: [...mapping.components],
          regions: [...mapping.regions],
        });
        continue;
      }
      for (const name of mapping.components) {
        if (!current.components.includes(name)) current.components.push(name);
      }
      // A node with no regions takes incidents anywhere, so the merged path does too.
      current.regions =
        current.regions.length === 0 || mapping.regions.length === 0
          ? []
          : [...new Set([...current.regions, ...mapping.regions])];
    }
  }
  return [...merged.values()];
}

/** The components on the path an event affected, honouring Google Cloud regions. */
export function affectedOnPath(event: StoredEvent, mapping: ProviderMapping): string[] {
  if (event.provider !== mapping.provider) return [];
  if (
    mapping.provider === "google-cloud" &&
    mapping.regions.length > 0 &&
    event.locations.length > 0 &&
    !event.locations.some((location) => location === "global" || mapping.regions.includes(location))
  ) {
    return [];
  }
  return mapping.components.filter((name) => event.components.includes(name));
}

export interface IncidentProviderData {
  statuses: FeedStatuses;
  events: readonly (StoredEvent & { endedAt: string | null })[];
  gaps: readonly FeedGap[];
  now: number;
}

/** The period searched: 30 minutes before an incident opened until it recovered, or now. */
export function providerWindow(
  openedAt: string,
  recoveredAt: string | null,
  now: number,
): { from: string; to: string } {
  return {
    from: new Date(Date.parse(openedAt) - PROVIDER_LOOKBACK_MS).toISOString(),
    to: recoveredAt ?? new Date(now).toISOString(),
  };
}

/** Provider events on an endpoint's path that overlapped an incident, and how complete that is. */
export function incidentProviders(
  topology: CompiledTopology,
  monitor: Monitor,
  window: { from: string; to: string },
  data: IncidentProviderData,
): IncidentProvidersView | null {
  return providersOnPath(topology, monitorPath(topology, monitor), window, data);
}

/** Provider events on a path that overlapped an incident, and how complete that is. */
export function providersOnPath(
  topology: CompiledTopology,
  path: IncidentPath | null,
  window: { from: string; to: string },
  data: IncidentProviderData,
): IncidentProvidersView | null {
  if (path === null) return null;
  const mappings = pathMappings(path.nodes);
  const directory = providerDirectory(topology.providers);
  const checkedProviders = new Set(mappings.map((mapping) => mapping.provider));

  const events: IncidentProviderEvent[] = [];
  for (const event of data.events) {
    const mapping = mappings.find((candidate) => candidate.provider === event.provider);
    const pathComponents = mapping === undefined ? [] : affectedOnPath(event, mapping);
    if (pathComponents.length === 0) continue;
    const info = providerLabel(directory, event.provider);
    events.push({
      ...eventView(event),
      provider: info.id,
      name: info.name,
      host: info.host,
      mark: info.mark,
      endedAt: event.endedAt,
      pathComponents,
    });
  }

  // A feed reads Unknown 15 minutes after its last good read, until the next one.
  const unread: IncidentProvidersView["unread"] = [];
  const addUnread = (provider: ProviderId, since: string, until: string | null) => {
    const from = new Date(Date.parse(since) + FEED_STALE_AFTER_MS).toISOString();
    if ((until ?? new Date(data.now).toISOString()) <= from) return;
    if (from > window.to || (until !== null && until < window.from)) return;
    unread.push({ provider, name: providerLabel(directory, provider).name, from, to: until });
  };
  for (const gap of data.gaps) {
    if (checkedProviders.has(gap.provider)) addUnread(gap.provider, gap.startedAt, gap.endedAt);
  }
  for (const provider of checkedProviders) {
    const gapSince = data.statuses[provider]?.gapSince;
    if (gapSince != null) addUnread(provider, gapSince, null);
  }

  const firstReads = [...checkedProviders].map(
    (provider) => data.statuses[provider]?.firstReadAt ?? null,
  );
  const latestFirstRead = firstReads.includes(null)
    ? new Date(data.now).toISOString()
    : (firstReads as string[]).sort().at(-1);
  const readingSince =
    latestFirstRead !== undefined && latestFirstRead > window.from ? latestFirstRead : null;

  return {
    from: window.from,
    to: window.to,
    events,
    checked: mappings.map((mapping) => ({
      provider: mapping.provider,
      name: providerLabel(directory, mapping.provider).name,
      components: mapping.components,
    })),
    unread,
    readingSince,
    expired: data.now - Date.parse(window.to) > PROVIDER_EVENT_RETENTION_DAYS * 86_400_000,
  };
}
