/** The domains connector's own state in system_state: when each source was read, per domain. */

const KEY = "domains_connector";

/** One source's last read for one domain. */
export interface SourceRead {
  /** When it was last asked, whether or not that worked. */
  attemptedAt: string;
  /** When it last answered. Null until it has. */
  readAt: string | null;
  /** A fixed template, such as "DNS read failed · HTTP 503", or null when it answered. */
  problem: string | null;
}

export interface DomainReadState {
  name: string;
  /** The hosts DNS was last asked about, so a change to the monitors reads it again. */
  hosts: string[];
  dns: SourceRead | null;
  rdap: (SourceRead & { server: string | null }) | null;
}

export interface DomainsReadState {
  domains: DomainReadState[];
}

export function recordDomainsState(
  db: D1Database,
  state: DomainsReadState,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(KEY, JSON.stringify(state), now);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

function sourceRead(value: unknown): SourceRead | null {
  if (!isRecord(value) || typeof value.attemptedAt !== "string") return null;
  return {
    attemptedAt: value.attemptedAt,
    readAt: stringOrNull(value.readAt),
    problem: stringOrNull(value.problem),
  };
}

export async function readDomainsState(db: D1Database): Promise<DomainsReadState> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(KEY)
    .first<{ value: string }>();
  if (row === null) return { domains: [] };
  let value: unknown;
  try {
    value = JSON.parse(row.value);
  } catch {
    return { domains: [] };
  }
  if (!isRecord(value) || !Array.isArray(value.domains)) return { domains: [] };
  return {
    domains: (value.domains as unknown[]).flatMap((entry): DomainReadState[] => {
      if (!isRecord(entry) || typeof entry.name !== "string") return [];
      const rdap = sourceRead(entry.rdap);
      return [
        {
          name: entry.name,
          hosts: Array.isArray(entry.hosts)
            ? (entry.hosts as unknown[]).filter((host): host is string => typeof host === "string")
            : [],
          dns: sourceRead(entry.dns),
          rdap:
            rdap === null
              ? null
              : { ...rdap, server: isRecord(entry.rdap) ? stringOrNull(entry.rdap.server) : null },
        },
      ];
    }),
  };
}
