/** The certificates connector's own state in system_state: when each host was read, and its budget. */

import type { SourceRead } from "../domains/state";

const KEY = "certificates_connector";

/** One host's last read. */
export interface HostRead extends SourceRead {
  host: string;
  /** Whether its last answer held a certificate covering it; null until one has. */
  found: boolean | null;
}

export interface CertificatesReadState {
  hosts: HostRead[];
  /** When Cert Spotter last limited reads, no host is asked until this. */
  pausedUntil: string | null;
  /** The requests sent in the hour that started at `start`. */
  hour: { start: string; requests: number } | null;
}

export const EMPTY_STATE: CertificatesReadState = { hosts: [], pausedUntil: null, hour: null };

export function recordCertificatesState(
  db: D1Database,
  state: CertificatesReadState,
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

function hostRead(value: unknown): HostRead[] {
  if (!isRecord(value) || typeof value.host !== "string") return [];
  if (typeof value.attemptedAt !== "string") return [];
  return [
    {
      host: value.host,
      attemptedAt: value.attemptedAt,
      readAt: stringOrNull(value.readAt),
      problem: stringOrNull(value.problem),
      found: typeof value.found === "boolean" ? value.found : null,
    },
  ];
}

export async function readCertificatesState(db: D1Database): Promise<CertificatesReadState> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(KEY)
    .first<{ value: string }>();
  if (row === null) return EMPTY_STATE;
  let value: unknown;
  try {
    value = JSON.parse(row.value);
  } catch {
    return EMPTY_STATE;
  }
  if (!isRecord(value)) return EMPTY_STATE;
  const hour =
    isRecord(value.hour) &&
    typeof value.hour.start === "string" &&
    typeof value.hour.requests === "number"
      ? { start: value.hour.start, requests: value.hour.requests }
      : null;
  return {
    hosts: Array.isArray(value.hosts) ? (value.hosts as unknown[]).flatMap(hostRead) : [],
    pausedUntil: stringOrNull(value.pausedUntil),
    hour,
  };
}
