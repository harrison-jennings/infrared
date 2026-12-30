/**
 * The Cloudflare connector's own state in system_state: how its last read went, and when the
 * credential guard last checked the token and what it found.
 */

const KEY = "cloudflare_connector";

export interface WorkerRead {
  worker: string;
  /** A fixed template, such as "Read failed · HTTP 403", or null when it read. */
  problem: string | null;
}

export interface CloudflareReadState {
  attemptedAt: string;
  /** When a read last reached every Worker it could. Null until one has. */
  lastReadAt: string | null;
  /** A problem that stopped the whole connector: the guard, or the token itself. */
  problem: string | null;
  /** When the guard last checked the token completely, and passed. */
  guardCheckedAt: string | null;
  workers: WorkerRead[];
}

export function recordCloudflareState(
  db: D1Database,
  state: CloudflareReadState,
): D1PreparedStatement {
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

export async function readCloudflareState(db: D1Database): Promise<CloudflareReadState | null> {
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
    problem: stringOrNull(value.problem),
    guardCheckedAt: stringOrNull(value.guardCheckedAt),
    workers: (Array.isArray(value.workers) ? (value.workers as unknown[]) : [])
      .filter(isRecord)
      .filter((entry) => typeof entry.worker === "string")
      .map((entry) => ({ worker: entry.worker as string, problem: stringOrNull(entry.problem) })),
  };
}
