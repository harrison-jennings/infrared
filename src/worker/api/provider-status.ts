import type {
  DataCentreView,
  NodeProviderView,
  ProviderComponentView,
  ProviderEventView,
  ProviderTileView,
  TopologyResponse,
} from "../../shared/api";
import {
  type ComponentState,
  isLocation,
  type ProviderId,
  type ProviderDirectory,
  type ProviderImpact,
  type ProviderInfo,
  type ProviderMapping,
  providerDirectory,
  providerLabel,
  worstState,
} from "../../shared/providers";
import type { CompiledTopology, TopologyNode } from "../../shared/topology";
import {
  type FeedStatuses,
  isFeedFresh,
  readComponents,
  readFeedStatuses,
  readOpenEvents,
  type StoredComponent,
  type StoredEvent,
} from "../db/providers";

/** Stored provider state, read once per request. */
export interface ProviderData {
  /** The providers the compiled topology resolved, for names, hosts and marks. */
  directory: ProviderDirectory;
  statuses: FeedStatuses;
  components: readonly StoredComponent[];
  events: readonly StoredEvent[];
  now: number;
  /** In a Preview, feeds are judged as seeded, since nothing reads them there. */
  preview?: boolean;
}

export async function readProviderData(
  db: D1Database,
  topology: Pick<CompiledTopology, "projects" | "providers">,
  now: number,
  preview = false,
): Promise<ProviderData> {
  const providers = providersInUse(topology);
  const [statuses, components, events] = await Promise.all([
    readFeedStatuses(db),
    providers.length === 0 ? Promise.resolve([]) : readComponents(db, providers),
    readOpenEvents(db, now),
  ]);
  return {
    directory: providerDirectory(topology.providers),
    statuses,
    components,
    events,
    now,
    preview,
  };
}

/** The providers a topology's nodes depend on. */
export function providersInUse(topology: Pick<CompiledTopology, "projects">): ProviderId[] {
  const used = new Set<ProviderId>();
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" || node.kind === "listing") continue;
      for (const mapping of node.providers) used.add(mapping.provider);
    }
  }
  return [...used];
}

/**
 * Google Cloud publishes incidents, not component states, so a product's state comes from the
 * provider's own impact rating of its open incidents.
 */
const IMPACT_STATES: Record<ProviderImpact, ComponentState> = {
  none: "operational",
  minor: "degraded",
  major: "partial_outage",
  critical: "major_outage",
  maintenance: "maintenance",
};

export function eventView(event: StoredEvent): ProviderEventView {
  return {
    kind: event.kind,
    title: event.title,
    impact: event.impact,
    status: event.status,
    url: event.url,
    startedAt: event.startedAt,
    scheduledUntil: event.scheduledUntil,
    latestUpdate: event.latestUpdate,
    latestUpdateAt: event.latestUpdateAt,
    components: event.components,
  };
}

/** Whether a Google Cloud incident is in one of the regions, or global. No regions: anywhere. */
function inRegions(event: StoredEvent, regions: readonly string[]): boolean {
  if (regions.length === 0 || event.locations.length === 0) return true;
  return event.locations.some((location) => location === "global" || regions.includes(location));
}

function affects(event: StoredEvent, mapping: ProviderMapping, name: string): boolean {
  return (
    event.provider === mapping.provider &&
    event.components.includes(name) &&
    (mapping.provider !== "google-cloud" || inRegions(event, mapping.regions))
  );
}

/** One provider's status for one node. */
export function nodeProviderView(mapping: ProviderMapping, data: ProviderData): NodeProviderView {
  const info = providerLabel(data.directory, mapping.provider);
  const status = data.statuses[mapping.provider];
  const readAt = status?.lastReadAt ?? null;
  if (!isFeedFresh(status, data.now, data.preview)) {
    return {
      provider: info.id,
      name: info.name,
      host: info.host,
      mark: info.mark,
      state: "unknown",
      components: mapping.components.map((name) => ({ name, state: "unknown", since: null })),
      events: [],
      readAt,
    };
  }

  const stored = new Map(
    data.components
      .filter((component) => component.provider === mapping.provider)
      .map((component) => [component.name, component]),
  );
  const components = mapping.components.map((name): ProviderComponentView => {
    const events = data.events.filter((event) => affects(event, mapping, name));
    if (mapping.provider === "google-cloud") {
      const state = worstState(events.map((event) => IMPACT_STATES[event.impact]));
      const earliest = events.map((event) => event.startedAt).sort()[0] ?? null;
      return { name, state, since: state === "operational" ? null : earliest };
    }
    const component = stored.get(name);
    return {
      name,
      state: component?.state ?? "unknown",
      since: component?.changedAt ?? null,
    };
  });
  const events = data.events.filter((event) =>
    mapping.components.some((name) => affects(event, mapping, name)),
  );
  return {
    provider: info.id,
    name: info.name,
    host: info.host,
    mark: info.mark,
    state: worstState(components.map((component) => component.state)),
    components,
    events: events.map(eventView),
    readAt,
  };
}

export function nodeProviderViews(node: TopologyNode, data: ProviderData): NodeProviderView[] {
  if (node.kind === "endpoint" || node.kind === "listing") return [];
  return node.providers.map((mapping) => nodeProviderView(mapping, data));
}

/** An event's identity across nodes, which each carry their own copy of it. */
function eventKey(event: ProviderEventView): string {
  return `${event.kind}|${event.startedAt}|${event.title}`;
}

/**
 * One tile per provider the nodes run on: its worst state across them, each component they depend
 * on once, the open events on those components and the nodes it touches. Providers with something
 * to report come first, then the rest, each group by name.
 */
export function providerTiles(
  nodes: readonly { id: string; providerStatus: readonly NodeProviderView[] }[],
): ProviderTileView[] {
  const tiles = new Map<ProviderId, ProviderTileView>();
  for (const node of nodes) {
    for (const view of node.providerStatus) {
      let tile = tiles.get(view.provider);
      if (tile === undefined) {
        tile = {
          provider: view.provider,
          name: view.name,
          host: view.host,
          mark: view.mark,
          state: "operational",
          components: [],
          events: [],
          since: null,
          nodes: [],
          affected: [],
          readAt: view.readAt,
        };
        tiles.set(view.provider, tile);
      }
      tile.state = worstState([tile.state, view.state]);
      if (!tile.nodes.includes(node.id)) tile.nodes.push(node.id);
      if (view.state !== "operational" && !tile.affected.includes(node.id)) {
        tile.affected.push(node.id);
      }
      for (const component of view.components) {
        const known = tile.components.find((candidate) => candidate.name === component.name);
        // Nodes in different regions can see the same product differently: keep the worst.
        if (known === undefined) tile.components.push({ ...component });
        else if (worstState([known.state, component.state]) !== known.state) {
          known.state = component.state;
          known.since = component.since;
        }
      }
      for (const event of view.events) {
        if (!tile.events.some((candidate) => eventKey(candidate) === eventKey(event))) {
          tile.events.push(event);
        }
      }
    }
  }
  return [...tiles.values()]
    .map((tile) => {
      const events = [...tile.events].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      const changed = tile.components
        .filter((component) => component.state !== "operational" && component.state !== "unknown")
        .map((component) => component.since)
        .filter((since): since is string => since !== null)
        .sort()[0];
      return {
        ...tile,
        events,
        since: tile.state === "operational" ? null : (events[0]?.startedAt ?? changed ?? null),
      };
    })
    .sort(
      (a, b) =>
        Number(b.state !== "operational") - Number(a.state !== "operational") ||
        a.name.localeCompare(b.name),
    );
}

/** The data centres the topology names, with their state and any events on them. */
export function dataCentreViews(
  providers: readonly ProviderInfo[],
  data: ProviderData,
): DataCentreView[] {
  const views: DataCentreView[] = [];
  for (const { id: provider, locations } of providers) {
    const fresh = isFeedFresh(data.statuses[provider], data.now, data.preview);
    for (const code of locations) {
      const component = data.components.find(
        (candidate) => candidate.provider === provider && isLocation(candidate.name, code),
      );
      const name = component?.name ?? code;
      views.push({
        provider,
        code,
        name,
        state: fresh ? (component?.state ?? "unknown") : "unknown",
        events: fresh
          ? data.events
              .filter((event) => event.provider === provider && event.components.includes(name))
              .map(eventView)
          : [],
      });
    }
  }
  return views;
}

export function providerSection(
  nodes: readonly { id: string; providerStatus: readonly NodeProviderView[] }[],
  providers: readonly ProviderInfo[],
  data: ProviderData,
): TopologyResponse["providers"] {
  return { tiles: providerTiles(nodes), dataCentres: dataCentreViews(providers, data) };
}
