/**
 * The GitHub connector's own state in system_state: how its last read went, kept by the reconcile,
 * and when GitHub last delivered a webhook, kept by the webhook. Separate keys, so neither
 * overwrites the other.
 */

const READ_KEY = "github_connector";
const WEBHOOK_KEY = "github_webhook";
const BRANCHES_KEY = "github_default_branches";

export interface RepositoryRead {
  repository: string;
  /** A fixed template, such as "Not installed on {repository}", or null when it read. */
  problem: string | null;
}

export interface GitHubReadState {
  /** When the last reconcile finished, whatever it found. */
  attemptedAt: string;
  /** When a reconcile last read every repository it could. Null until one has. */
  lastReadAt: string | null;
  /** A problem that stopped the whole connector: the credential guard, or signing in. */
  problem: string | null;
  repositories: RepositoryRead[];
}

export function recordReadState(db: D1Database, state: GitHubReadState): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(READ_KEY, JSON.stringify(state), state.attemptedAt);
}

/** Records a webhook delivery's time, at most once a minute, so a burst writes one row. */
export function recordWebhook(db: D1Database, at: string): D1PreparedStatement {
  const minuteAgo = new Date(Date.parse(at) - 60_000).toISOString();
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, '{}', ?)
       ON CONFLICT (key) DO UPDATE SET updated_at = excluded.updated_at
       WHERE system_state.updated_at <= ?`,
    )
    .bind(WEBHOOK_KEY, at, minuteAgo);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

export interface GitHubConnectorState {
  read: GitHubReadState | null;
  lastWebhookAt: string | null;
}

export async function readConnectorState(db: D1Database): Promise<GitHubConnectorState> {
  const { results } = await db
    .prepare("SELECT key, value, updated_at FROM system_state WHERE key IN (?, ?)")
    .bind(READ_KEY, WEBHOOK_KEY)
    .all<{ key: string; value: string; updated_at: string }>();
  let read: GitHubReadState | null = null;
  let lastWebhookAt: string | null = null;
  for (const row of results) {
    if (row.key === WEBHOOK_KEY) {
      lastWebhookAt = row.updated_at;
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      continue;
    }
    if (!isRecord(value) || typeof value.attemptedAt !== "string") continue;
    read = {
      attemptedAt: value.attemptedAt,
      lastReadAt: stringOrNull(value.lastReadAt),
      problem: stringOrNull(value.problem),
      repositories: (Array.isArray(value.repositories) ? (value.repositories as unknown[]) : [])
        .filter(isRecord)
        .filter((entry) => typeof entry.repository === "string")
        .map((entry) => ({
          repository: entry.repository as string,
          problem: stringOrNull(entry.problem),
        })),
    };
  }
  return { read, lastWebhookAt };
}

/** A JSON path to one repository in the default branches object; names may hold "." and "/". */
function branchPath(repository: string): string {
  return `$."${repository.replaceAll('"', "")}"`;
}

/**
 * Records a repository's default branch, read by each reconcile, writing only when it changes. Kept
 * apart from the read state so a failed read never forgets it.
 */
export function recordDefaultBranch(
  db: D1Database,
  repository: string,
  branch: string,
  at: string,
): D1PreparedStatement {
  const path = branchPath(repository);
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, json_object(?, ?), ?)
       ON CONFLICT (key) DO UPDATE SET
         value = json_set(system_state.value, ?, ?), updated_at = excluded.updated_at
       WHERE json_extract(system_state.value, ?) IS NOT ?`,
    )
    .bind(BRANCHES_KEY, repository, branch, at, path, branch, path, branch);
}

/** Each repository's default branch, as last read. */
export async function readDefaultBranches(db: D1Database): Promise<Map<string, string>> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(BRANCHES_KEY)
    .first<{ value: string }>();
  const branches = new Map<string, string>();
  if (row === null) return branches;
  let value: unknown;
  try {
    value = JSON.parse(row.value);
  } catch {
    return branches;
  }
  if (!isRecord(value)) return branches;
  for (const [repository, branch] of Object.entries(value)) {
    if (typeof branch === "string" && branch !== "") branches.set(repository, branch);
  }
  return branches;
}
