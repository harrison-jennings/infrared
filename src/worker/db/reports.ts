import type { ReportRefusal } from "../../shared/api";
import type { RunState } from "../../shared/records";
import { utcDay } from "./usage";

/*
 * Storage for signed reports (migration 0015): each reporter's daily counts by outcome, its state
 * in system_state, and the versions it reports. Its runs go into the runs table through
 * `upsertRun`, under the connector "report".
 */

export const REPORT_CONNECTOR = "report";

export type ReportOutcome = "accepted" | "duplicate" | ReportRefusal;

/** Adds one report to its reporter's count for the day and outcome. */
export function countReport(
  db: D1Database,
  reporter: string,
  at: number,
  outcome: ReportOutcome,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO report_days (reporter, day, outcome, count) VALUES (?, ?, ?, 1)
       ON CONFLICT (reporter, day, outcome) DO UPDATE SET count = count + 1`,
    )
    .bind(reporter, utcDay(at), outcome);
}

/** The reports a reporter has had accepted today, duplicates included: what its daily cap counts. */
export async function reportsToday(db: D1Database, reporter: string, at: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(count), 0) AS total FROM report_days
       WHERE reporter = ? AND day = ? AND outcome IN ('accepted', 'duplicate')`,
    )
    .bind(reporter, utcDay(at))
    .first<{ total: number }>();
  return row?.total ?? 0;
}

/**
 * A reporter's state, as the System page shows it: when it was last accepted, when its previous key
 * last signed one, and its last refusal's reason (never the body).
 */
export interface ReporterState {
  lastAcceptedAt: string | null;
  previousKeyUsedAt: string | null;
  lastRefusal: { reason: ReportRefusal; at: string } | null;
}

/** A reporter's stored state, or nothing when it can't be read. */
function storedState(value: string): Partial<ReporterState> {
  try {
    return JSON.parse(value) as Partial<ReporterState>;
  } catch {
    return {};
  }
}

/** Each reporter's state, by ID; a reporter that has never sent a signed report has none. */
export async function readReporterStates(
  db: D1Database,
  reporters: readonly string[],
): Promise<Map<string, ReporterState>> {
  const states = new Map<string, ReporterState>();
  if (reporters.length === 0) return states;
  const { results } = await db
    .prepare(
      `SELECT key, value FROM system_state
       WHERE key IN (SELECT 'reporter:' || value FROM json_each(?))`,
    )
    .bind(JSON.stringify(reporters))
    .all<{ key: string; value: string }>();
  for (const row of results) {
    const stored = storedState(row.value);
    states.set(row.key.slice("reporter:".length), {
      lastAcceptedAt: stored.lastAcceptedAt ?? null,
      previousKeyUsedAt: stored.previousKeyUsedAt ?? null,
      lastRefusal: stored.lastRefusal ?? null,
    });
  }
  return states;
}

/** Each reporter's counts for a UTC day, by outcome. */
export async function readReportDay(
  db: D1Database,
  day: string,
): Promise<Map<string, Partial<Record<ReportOutcome, number>>>> {
  const { results } = await db
    .prepare(`SELECT reporter, outcome, count FROM report_days WHERE day = ?`)
    .bind(day)
    .all<{ reporter: string; outcome: ReportOutcome; count: number }>();
  const days = new Map<string, Partial<Record<ReportOutcome, number>>>();
  for (const row of results) {
    days.set(row.reporter, { ...days.get(row.reporter), [row.outcome]: row.count });
  }
  return days;
}

/** Merges what changed into a reporter's state; fields left out keep their values. */
export function updateReporterState(
  db: D1Database,
  reporter: string,
  change: Partial<ReporterState>,
  at: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET
         value = json_patch(system_state.value, excluded.value), updated_at = excluded.updated_at`,
    )
    .bind(`reporter:${reporter}`, JSON.stringify(change), at);
}

/**
 * A version a runtime now serves, as a reporter said: a deployment of all its traffic, with the
 * commit it was built from when the reporter gave one. Written once per report ID.
 */
export function insertReportedVersion(
  db: D1Database,
  version: { id: string; node: string; version: string; sha: string | null; deployedAt: string },
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, sha,
         updated_at)
       VALUES (?, ?, ?, ?, 'report', NULL, ?, ?, ?)
       ON CONFLICT (connector, id) DO NOTHING`,
    )
    .bind(
      REPORT_CONNECTOR,
      version.id,
      version.node,
      version.deployedAt,
      JSON.stringify([{ version: version.version, percent: 100 }]),
      version.sha,
      now,
    );
}

/** A version a reporter said a runtime serves. */
export interface ReportedVersionRecord {
  id: string;
  version: string;
  sha: string | null;
  deployedAt: string;
}

/** A runtime's reported versions, newest first. */
export async function readReportedVersions(
  db: D1Database,
  node: string,
  limit: number,
): Promise<ReportedVersionRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT id, created_at, versions, sha FROM deployments
       WHERE connector = ? AND node = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(REPORT_CONNECTOR, node, limit)
    .all<{ id: string; created_at: string; versions: string; sha: string | null }>();
  return results.flatMap((row) => {
    const version = firstVersion(row.versions);
    return version === null
      ? []
      : [{ id: row.id, version, sha: row.sha, deployedAt: row.created_at }];
  });
}

/** The version a stored deployment serves all its traffic, or null when it can't be read. */
function firstVersion(versions: string): string | null {
  try {
    const parsed: unknown = JSON.parse(versions);
    if (!Array.isArray(parsed)) return null;
    const first: unknown = parsed[0];
    return typeof first === "object" && first !== null && "version" in first
      ? String(first.version)
      : null;
  } catch {
    return null;
  }
}

/** Deletes daily report counts older than `before` (a UTC day), at most `limit` rows. */
export function deleteExpiredReportDays(
  db: D1Database,
  before: string,
  limit: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM report_days WHERE (reporter, day, outcome) IN (
         SELECT reporter, day, outcome FROM report_days WHERE day < ? ORDER BY day LIMIT ?)`,
    )
    .bind(before, limit);
}

/** What reported repositories and runtimes show on their status lines. */
export interface ReportedLines {
  /** Each reported repository's newest CI run that wasn't skipped or cancelled. */
  ci: Map<string, { state: RunState; branch: string | null; sha: string | null }>;
  /** Each reported runtime's newest version. */
  versions: Map<string, { version: string; sha: string | null; at: string }>;
}

/** The newest reported CI run of each repository and the newest reported version of each runtime. */
export async function readReportedLines(
  db: D1Database,
  repositories: readonly string[],
  runtimes: readonly string[],
): Promise<ReportedLines> {
  const lines: ReportedLines = { ci: new Map(), versions: new Map() };
  if (repositories.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT node, state, branch, sha FROM (
           SELECT *, ROW_NUMBER() OVER (
             PARTITION BY node ORDER BY COALESCE(started_at, updated_at) DESC) AS rank
           FROM runs
           WHERE connector = ? AND kind = 'ci' AND state NOT IN ('skipped', 'cancelled')
             AND node IN (SELECT value FROM json_each(?)))
         WHERE rank = 1`,
      )
      .bind(REPORT_CONNECTOR, JSON.stringify(repositories))
      .all<{ node: string; state: RunState; branch: string | null; sha: string | null }>();
    for (const row of results) {
      lines.ci.set(row.node, { state: row.state, branch: row.branch, sha: row.sha });
    }
  }
  if (runtimes.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT node, created_at, versions, sha FROM (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY node ORDER BY created_at DESC) AS rank
           FROM deployments
           WHERE connector = ? AND node IN (SELECT value FROM json_each(?)))
         WHERE rank = 1`,
      )
      .bind(REPORT_CONNECTOR, JSON.stringify(runtimes))
      .all<{ node: string; created_at: string; versions: string; sha: string | null }>();
    for (const row of results) {
      const version = firstVersion(row.versions);
      if (version !== null) {
        lines.versions.set(row.node, { version, sha: row.sha, at: row.created_at });
      }
    }
  }
  return lines;
}
