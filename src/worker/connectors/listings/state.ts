/** The listings connector's own state in system_state: how its last read went, per listing. */

const KEY = "listings_connector";

export interface ListingRead {
  node: string;
  /** A fixed template, such as "Read failed · HTTP 404", or null when it read. */
  problem: string | null;
}

export interface ListingsReadState {
  attemptedAt: string;
  /** When a read last reached every listing. Null until one has. */
  lastReadAt: string | null;
  listings: ListingRead[];
}

export function recordListingsState(db: D1Database, state: ListingsReadState): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(KEY, JSON.stringify(state), state.attemptedAt);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

export async function readListingsState(db: D1Database): Promise<ListingsReadState | null> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(KEY)
    .first<{ value: string }>();
  if (row === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(row.value);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.attemptedAt !== "string") return null;
  return {
    attemptedAt: value.attemptedAt,
    lastReadAt: stringOrNull(value.lastReadAt),
    listings: (Array.isArray(value.listings) ? (value.listings as unknown[]) : [])
      .filter(isRecord)
      .filter((entry) => typeof entry.node === "string")
      .map((entry) => ({ node: entry.node as string, problem: stringOrNull(entry.problem) })),
  };
}
