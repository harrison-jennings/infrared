import { Hono } from "hono";
import type {
  AttachedItemView,
  DomainSourceView,
  DomainView,
  HostDomainView,
  ProjectItemView,
} from "../../shared/api";
import {
  DNS_STALE_AFTER_MS,
  domainOfHost,
  domainWarnings,
  RDAP_STALE_AFTER_MS,
} from "../../shared/domains";
import type { Domain, Monitor, Project, TopologyNode } from "../../shared/topology";
import { readDomainsState, type SourceRead } from "../connectors/domains/state";
import { readDomains, readLatestNameServerChanges } from "../db/domains";
import { topology } from "../topology";

function sourceView(read: SourceRead | null, staleAfter: number, now: number): DomainSourceView {
  const readAt = read?.readAt ?? null;
  return {
    readAt,
    attemptedAt: read?.attemptedAt ?? null,
    problem: read?.problem ?? null,
    stale: readAt === null || now - Date.parse(readAt) >= staleAfter,
  };
}

/**
 * Each listed domain as last read: its name servers and their latest change, DNSSEC, each monitored
 * host's answer, and its registration, with the expiry its registry publishes or else the one the
 * topology declares.
 */
export async function domainViews(
  db: D1Database,
  domains: readonly Domain[],
  now: number,
): Promise<DomainView[]> {
  if (domains.length === 0) return [];
  const [stored, state, changes] = await Promise.all([
    readDomains(db),
    readDomainsState(db),
    readLatestNameServerChanges(db),
  ]);
  return domains.map((domain): DomainView => {
    const row = stored.find((entry) => entry.name === domain.name);
    const read = state.domains.find((entry) => entry.name === domain.name);
    const dns = row?.dns ?? null;
    const registration = row?.registration ?? null;
    const published = registration?.expiresAt ?? null;
    return {
      name: domain.name,
      hosts: domain.hosts.map((host) => ({
        host,
        resolves: dns?.hosts.find((entry) => entry.host === host)?.resolves ?? null,
      })),
      nameServers: dns?.nameServers ?? null,
      nameServersSince: dns?.since ?? null,
      nameServersChangedAt: changes.get(domain.name)?.at ?? null,
      dnssec: dns?.dnssec ?? null,
      expires:
        published !== null
          ? { at: published, source: "registry" }
          : domain.renews !== null
            ? { at: `${domain.renews}T00:00:00.000Z`, source: "declared" }
            : null,
      registrar: registration?.registrar ?? null,
      statuses: registration?.statuses ?? [],
      dns: sourceView(read?.dns ?? null, DNS_STALE_AFTER_MS, now),
      registration: {
        ...sourceView(read?.rdap ?? null, RDAP_STALE_AFTER_MS, now),
        server: read?.rdap?.server ?? null,
      },
    };
  });
}

/** The RDAP servers this install's domains were last read from, for the connector's hosts. */
export function rdapHosts(views: readonly DomainView[]): string[] {
  return [
    ...new Set(
      views.flatMap((view) =>
        view.registration.server === null ? [] : [view.registration.server],
      ),
    ),
  ];
}

/** The listed domain a monitored address's host is on, with its warnings; null when none is. */
export function hostDomain(
  views: readonly DomainView[],
  url: string,
  now: number,
): HostDomainView | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const view = domainOfHost(views, host);
  if (view === undefined) return null;
  return {
    ...view,
    host,
    resolves: view.hosts.find((entry) => entry.host === host)?.resolves ?? null,
    warnings: domainWarnings(view, now),
  };
}

/** An endpoint's rows for its domain's warnings, one each, while they last. */
export function domainAttachments(
  node: TopologyNode,
  monitor: Monitor | undefined,
  views: readonly DomainView[],
  now: number,
): AttachedItemView[] {
  if (node.kind !== "endpoint" || monitor?.enabled !== true) return [];
  const domain = hostDomain(views, monitor.url, now);
  if (domain === null) return [];
  return domain.warnings.map((warning) => ({
    kind: "domain",
    id: `${node.id}:domain:${warning.kind}`,
    domain: domain.name,
    warning,
  }));
}

/**
 * A project's header items for the warnings of each listed domain its enabled monitors' hosts are
 * on: one per domain and warning, linked to the first endpoint on it.
 */
export function domainItems(
  project: Project,
  monitors: ReadonlyMap<string, Monitor>,
  views: readonly DomainView[],
  now: number,
): ProjectItemView[] {
  const items: ProjectItemView[] = [];
  const seen = new Set<string>();
  for (const node of project.nodes) {
    if (node.kind !== "endpoint" || node.monitor === undefined) continue;
    const monitor = monitors.get(node.monitor);
    if (monitor?.enabled !== true) continue;
    const domain = hostDomain(views, monitor.url, now);
    if (domain === null) continue;
    for (const warning of domain.warnings) {
      const key = `${domain.name}:${warning.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        kind: "domain-warning",
        node: node.id,
        monitor: monitor.id,
        domain: domain.name,
        warning,
      });
    }
  }
  return items;
}

export const domainsApi = new Hono<{ Bindings: Env }>();

/** Each listed domain as last read, for the Monitors page's Domains section. */
domainsApi.get("/", async (c) =>
  c.json<DomainView[]>(await domainViews(c.env.DB, topology.domains, Date.now())),
);
