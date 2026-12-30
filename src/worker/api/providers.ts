import type {
  CertificatesStatusView,
  CloudflareStatusView,
  ConnectorStatusView,
  ConnectorView,
  ListingsStatusView,
  ProviderDependencyView,
  ProviderFeedView,
  SystemResponse,
} from "../../shared/api";
import { type ConnectorId, CONNECTORS, connectorFor } from "../../shared/connectors";
import {
  BUILT_IN_PROVIDERS,
  INFRARED_DEPENDENCIES,
  PROVIDER_READ_INTERVAL_MINUTES,
  type ProviderInfo,
  type ShownComponentState,
  worstState,
} from "../../shared/providers";
import {
  type FeedStatuses,
  isFeedFresh,
  readComponents,
  readFeedStatuses,
  readOpenEvents,
  type StoredComponent,
  type StoredEvent,
} from "../db/providers";
import { eventView } from "./provider-status";

/**
 * The System page's provider views, from stored state. A feed that hasn't been read for 15 minutes
 * makes its components Unknown and hides its events, which may have changed since.
 */
export function providerViews(
  providers: readonly ProviderInfo[],
  statuses: FeedStatuses,
  components: readonly StoredComponent[],
  events: readonly StoredEvent[],
  now: number,
  preview = false,
): SystemResponse["providers"] {
  const dependencies = INFRARED_DEPENDENCIES.map((dependency): ProviderDependencyView => {
    const fresh = isFeedFresh(statuses[dependency.provider], now, preview);
    const stored = new Map(
      components
        .filter((component) => component.provider === dependency.provider)
        .map((component) => [component.name, component.state]),
    );
    const states = dependency.components.map(
      (name): { name: string; state: ShownComponentState } => ({
        name,
        state: fresh ? (stored.get(name) ?? "unknown") : "unknown",
      }),
    );
    const wanted = new Set(dependency.components);
    return {
      provider: dependency.provider,
      name: BUILT_IN_PROVIDERS[dependency.provider].name,
      mark: BUILT_IN_PROVIDERS[dependency.provider].mark,
      usedFor: dependency.usedFor,
      state: worstState(states.map((component) => component.state)),
      components: states,
      events: fresh
        ? events
            .filter(
              (event) =>
                event.provider === dependency.provider &&
                (event.components.length === 0 ||
                  event.components.some((name) => wanted.has(name))),
            )
            .map(eventView)
        : [],
    };
  });

  const feeds = providers.map((provider): ProviderFeedView => {
    const status = statuses[provider.id];
    return {
      provider: provider.id,
      name: provider.name,
      host: provider.host,
      connector: connectorFor(provider.format),
      lastReadAt: status?.lastReadAt ?? null,
      fresh: isFeedFresh(status, now, preview),
      failures: status?.failures ?? 0,
      problem: status?.problem ?? null,
      httpStatus: status?.httpStatus ?? null,
    };
  });

  return { dependencies, feeds, readIntervalMinutes: PROVIDER_READ_INTERVAL_MINUTES };
}

export async function readProviderViews(
  db: D1Database,
  providers: readonly ProviderInfo[],
  now: number,
  preview = false,
): Promise<SystemResponse["providers"]> {
  const [statuses, components, events] = await Promise.all([
    readFeedStatuses(db),
    readComponents(db, [
      ...new Set(INFRARED_DEPENDENCIES.map((dependency) => dependency.provider)),
    ]),
    readOpenEvents(db, now),
  ]);
  return providerViews(providers, statuses, components, events, now, preview);
}

/**
 * The connectors this install uses, in manifest order, each with the hosts it reads. GitHub and
 * Cloudflare are listed when the topology reads any node through them, with their status.
 */
export function connectorViews(
  providers: readonly ProviderInfo[],
  github: ConnectorStatusView | null,
  cloudflare: CloudflareStatusView | null = null,
  listings: ListingsStatusView | null = null,
  /** The RDAP servers the domains connector read, or null when no domain is listed. */
  rdapServers: readonly string[] | null = null,
  /** The certificates connector's state, or null when no monitored host has a certificate. */
  certificates: CertificatesStatusView | null = null,
): ConnectorView[] {
  const hosts = new Map<ConnectorId, string[]>();
  for (const provider of providers) {
    const id = connectorFor(provider.format);
    hosts.set(id, [...(hosts.get(id) ?? []), provider.host]);
  }
  if (github !== null) hosts.set("github", ["api.github.com"]);
  if (cloudflare !== null) hosts.set("cloudflare", ["api.cloudflare.com"]);
  if (listings !== null) {
    const egress = CONNECTORS.listings.egress;
    hosts.set("listings", egress.kind === "fixed" ? egress.hosts : []);
  }
  if (rdapServers !== null) {
    const egress = CONNECTORS.domains.egress;
    hosts.set("domains", [...(egress.kind === "fixed" ? egress.hosts : []), ...rdapServers]);
  }
  if (certificates !== null) {
    const egress = CONNECTORS.certificates.egress;
    hosts.set("certificates", egress.kind === "fixed" ? egress.hosts : []);
  }
  return (Object.keys(CONNECTORS) as ConnectorId[])
    .filter((id) => hosts.has(id))
    .map((id) => ({
      ...CONNECTORS[id],
      hosts: hosts.get(id) ?? [],
      status: id === "github" ? github : null,
      cloudflare: id === "cloudflare" ? cloudflare : null,
      listings: id === "listings" ? listings : null,
      certificates: id === "certificates" ? certificates : null,
    }));
}
