/**
 * Domains the topology lists: their name servers, DNSSEC and whether each monitored host resolves,
 * from DNS, and their registration (expiry, registrar and status codes) from the registry's RDAP
 * server. Shared by the compiler, the reads and the System page.
 */

/** At most this many domains may be listed. */
export const MAX_DOMAINS = 20;

/** DNS is read at most this often. */
export const DNS_READ_INTERVAL_MS = 6 * 60 * 60_000;

/** Registration is read at most this often. */
export const RDAP_READ_INTERVAL_MS = 24 * 60 * 60_000;

/** A read that went wrong is tried again after this, rather than at the next full interval. */
export const RETRY_AFTER_PROBLEM_MS = 60 * 60_000;

/**
 * A source is stale once two of its reads have been missed: the System page then says "Not read
 * since".
 */
export const DNS_STALE_AFTER_MS = 2 * DNS_READ_INTERVAL_MS;
export const RDAP_STALE_AFTER_MS = 2 * RDAP_READ_INTERVAL_MS;

/** Whether a host is the domain or one of its subdomains. */
export function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The distinct hosts of these monitor addresses that are on the domain, in order. */
export function hostsOnDomain(urls: readonly string[], domain: string): string[] {
  const hosts: string[] = [];
  for (const url of urls) {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (onDomain(host, domain) && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

/** A domain's expiry needs attention this many days ahead. */
export const EXPIRY_WARNING_DAYS = 30;

/** A name-server change is shown for this long after it was read. */
export const NAME_SERVER_CHANGE_SHOWN_MS = 7 * 24 * 60 * 60_000;

/**
 * Something about a domain that needs attention, from its last reads. Never an incident: an
 * expired domain or broken DNS already fails its monitors.
 * - `expiring`: it expires within 30 days, or has expired, by the registry's date or the declared one;
 * - `name-servers`: its name servers changed in the last 7 days;
 * - `dnssec`: its answers fail DNSSEC validation.
 */
export type DomainWarning =
  | { kind: "expiring"; at: string; source: "registry" | "declared" }
  | { kind: "name-servers"; at: string }
  | { kind: "dnssec" };

/** What the warnings are worked out from: a domain as the API shows it. */
export interface DomainFacts {
  expires: { at: string; source: "registry" | "declared" } | null;
  nameServersChangedAt: string | null;
  dnssec: "signed" | "unsigned" | "broken" | null;
}

/** A domain's warnings, most pressing first. */
export function domainWarnings(domain: DomainFacts, now: number): DomainWarning[] {
  const warnings: DomainWarning[] = [];
  if (
    domain.expires !== null &&
    Date.parse(domain.expires.at) - now <= EXPIRY_WARNING_DAYS * 24 * 60 * 60_000
  ) {
    warnings.push({ kind: "expiring", at: domain.expires.at, source: domain.expires.source });
  }
  if (domain.dnssec === "broken") warnings.push({ kind: "dnssec" });
  if (
    domain.nameServersChangedAt !== null &&
    now - Date.parse(domain.nameServersChangedAt) < NAME_SERVER_CHANGE_SHOWN_MS
  ) {
    warnings.push({ kind: "name-servers", at: domain.nameServersChangedAt });
  }
  return warnings;
}

/** The listed domain a host is on, if any. */
export function domainOfHost<T extends { name: string }>(
  domains: readonly T[],
  host: string,
): T | undefined {
  const lower = host.toLowerCase();
  return domains.find((domain) => onDomain(lower, domain.name));
}
