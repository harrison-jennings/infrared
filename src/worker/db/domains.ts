/**
 * Storage for listed domains as last read from DNS and RDAP, and their name-server changes
 * (migration 0017). A row is rewritten only when something it holds changes.
 */

export type DnssecState = "signed" | "unsigned" | "broken";

/** What DNS said about a domain. */
export interface DnsRecord {
  /** Lower case, without the trailing dot, sorted. */
  nameServers: string[];
  dnssec: DnssecState;
  hosts: { host: string; resolves: boolean }[];
}

/** What the registry's RDAP server said about a domain. */
export interface RegistrationRecord {
  /** The expiry the registry publishes, or null when it publishes none. */
  expiresAt: string | null;
  registrar: string | null;
  /** EPP status codes as the registry writes them, such as "client hold". */
  statuses: string[];
}

export interface StoredDomain {
  name: string;
  /**
   * Null until DNS has been read. `dnssecSince` is when its DNSSEC state was first read as it is
   * now (before migration 0019, when DNS was first read).
   */
  dns: (DnsRecord & { since: string; dnssecSince: string }) | null;
  /** Null until registration has been read. */
  registration: (RegistrationRecord & { since: string }) | null;
  updatedAt: string;
}

interface DomainRow {
  name: string;
  name_servers: string | null;
  dnssec: DnssecState | null;
  hosts: string;
  expires_at: string | null;
  registrar: string | null;
  statuses: string;
  dns_since: string | null;
  dnssec_since: string | null;
  rdap_since: string | null;
  updated_at: string;
}

function parseArray(text: string | null): unknown[] {
  if (text === null) return [];
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const strings = (text: string | null) =>
  parseArray(text).filter((value): value is string => typeof value === "string");

function hostsOf(text: string): DnsRecord["hosts"] {
  return parseArray(text).flatMap((value) => {
    if (typeof value !== "object" || value === null) return [];
    const entry = value as Record<string, unknown>;
    return typeof entry.host === "string" && typeof entry.resolves === "boolean"
      ? [{ host: entry.host, resolves: entry.resolves }]
      : [];
  });
}

function fromRow(row: DomainRow): StoredDomain {
  return {
    name: row.name,
    dns:
      row.name_servers === null || row.dnssec === null || row.dns_since === null
        ? null
        : {
            nameServers: strings(row.name_servers),
            dnssec: row.dnssec,
            hosts: hostsOf(row.hosts),
            since: row.dns_since,
            dnssecSince: row.dnssec_since ?? row.dns_since,
          },
    registration:
      row.rdap_since === null
        ? null
        : {
            expiresAt: row.expires_at,
            registrar: row.registrar,
            statuses: strings(row.statuses),
            since: row.rdap_since,
          },
    updatedAt: row.updated_at,
  };
}

export async function readDomains(db: D1Database): Promise<StoredDomain[]> {
  const { results } = await db.prepare("SELECT * FROM domains ORDER BY name").all<DomainRow>();
  return results.map(fromRow);
}

/**
 * Writes what DNS said, changing the row only when the name servers, DNSSEC or a host's answer
 * changed, and records a name-server change against the last read. The first read records none.
 */
export function writeDns(
  db: D1Database,
  name: string,
  dns: DnsRecord,
  previous: StoredDomain | undefined,
  now: string,
): D1PreparedStatement[] {
  const nameServers = JSON.stringify(dns.nameServers);
  const statements = [
    db
      .prepare(
        `INSERT INTO domains (name, name_servers, dnssec, hosts, dns_since, dnssec_since, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET
           name_servers = excluded.name_servers, dnssec = excluded.dnssec, hosts = excluded.hosts,
           dns_since = COALESCE(domains.dns_since, excluded.dns_since),
           dnssec_since = CASE WHEN domains.dnssec IS excluded.dnssec
             THEN COALESCE(domains.dnssec_since, domains.dns_since, excluded.dnssec_since)
             ELSE excluded.dnssec_since END,
           updated_at = excluded.updated_at
         WHERE domains.name_servers IS NOT excluded.name_servers
           OR domains.dnssec IS NOT excluded.dnssec OR domains.hosts IS NOT excluded.hosts`,
      )
      .bind(name, nameServers, dns.dnssec, JSON.stringify(dns.hosts), now, now, now),
  ];
  const before = previous?.dns?.nameServers;
  if (before !== undefined && JSON.stringify(before) !== nameServers) {
    statements.push(
      db
        .prepare(
          `INSERT INTO domain_events (domain, at, kind, before, after)
           VALUES (?, ?, 'name_servers', ?, ?) ON CONFLICT DO NOTHING`,
        )
        .bind(name, now, JSON.stringify(before), nameServers),
    );
  }
  return statements;
}

/** Writes what the registry said, changing the row only when something it holds changed. */
export function writeRegistration(
  db: D1Database,
  name: string,
  registration: RegistrationRecord,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO domains (name, expires_at, registrar, statuses, rdap_since, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET
         expires_at = excluded.expires_at, registrar = excluded.registrar,
         statuses = excluded.statuses,
         rdap_since = COALESCE(domains.rdap_since, excluded.rdap_since),
         updated_at = excluded.updated_at
       WHERE domains.rdap_since IS NULL OR domains.expires_at IS NOT excluded.expires_at
         OR domains.registrar IS NOT excluded.registrar OR domains.statuses IS NOT excluded.statuses`,
    )
    .bind(
      name,
      registration.expiresAt,
      registration.registrar,
      JSON.stringify(registration.statuses),
      now,
      now,
    );
}

/** Removes domains no longer listed, with their name-server changes. */
export function deleteDomainsOutside(
  db: D1Database,
  names: readonly string[],
): D1PreparedStatement[] {
  const list = JSON.stringify(names);
  return [
    db.prepare("DELETE FROM domains WHERE name NOT IN (SELECT value FROM json_each(?))").bind(list),
    db
      .prepare("DELETE FROM domain_events WHERE domain NOT IN (SELECT value FROM json_each(?))")
      .bind(list),
  ];
}

export interface NameServerChange {
  domain: string;
  at: string;
  before: string[];
  after: string[];
}

/** Each domain's latest name-server change still kept, if any. */
export async function readLatestNameServerChanges(
  db: D1Database,
): Promise<Map<string, NameServerChange>> {
  const { results } = await db
    .prepare(
      // SQLite takes the bare columns from the row holding MAX(at).
      `SELECT domain, MAX(at) AS at, before, after FROM domain_events
       WHERE kind = 'name_servers' GROUP BY domain`,
    )
    .all<{ domain: string; at: string; before: string; after: string }>();
  return new Map(
    results.map((row) => [
      row.domain,
      { domain: row.domain, at: row.at, before: strings(row.before), after: strings(row.after) },
    ]),
  );
}

/** Deletes name-server changes recorded before `before`, at most `limit`. */
export function deleteExpiredDomainEvents(
  db: D1Database,
  before: string,
  limit: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM domain_events WHERE (domain, at, kind) IN (
         SELECT domain, at, kind FROM domain_events WHERE at < ? ORDER BY at LIMIT ?)`,
    )
    .bind(before, limit);
}
