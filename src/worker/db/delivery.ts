import type {
  ChangeRecord,
  PreviewRecord,
  PullRequestRecord,
  RunKind,
  RunRecord,
  RunState,
  RunStep,
} from "../../shared/records";

/**
 * Storage for the delivery records connectors write (migration 0012). Every write is an upsert
 * that changes nothing when nothing changed, so a reconcile that finds what the webhooks already
 * delivered writes no rows.
 */

/** A run as a connector writes it: the record, and the provider's time for what was read. */
export interface RunWrite {
  connector: string;
  run: RunRecord;
  sourceUpdatedAt: string;
}

/** The incoming read is at least as new as the stored one. */
const NEWER = "excluded.source_updated_at >= runs.source_updated_at";

/**
 * Writes a run. A newer read replaces an older one; an older read only fills what's missing. A
 * known commit, branch, start, steps or version is never replaced with nothing: Workers Builds
 * reports a build in two check runs that arrive in either order, a run's steps and errors are read
 * after the run itself, and a post-deploy run's commit comes from the deployment it records. The
 * start is the earliest seen. A newer read that didn't fail clears the failing step and errors.
 */
export function upsertRun(db: D1Database, write: RunWrite, now: string): D1PreparedStatement {
  const { run } = write;
  return db
    .prepare(
      `INSERT INTO runs (connector, id, node, kind, name, number, state, branch, sha, started_at,
         ended_at, steps, failed_step, errors, url, version, by_hand, source_updated_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connector, id) DO UPDATE SET
         node = CASE WHEN ${NEWER} THEN excluded.node ELSE runs.node END,
         kind = CASE WHEN ${NEWER} THEN excluded.kind ELSE runs.kind END,
         by_hand = CASE WHEN ${NEWER} THEN excluded.by_hand ELSE runs.by_hand END,
         name = CASE WHEN ${NEWER} THEN excluded.name ELSE runs.name END,
         state = CASE WHEN ${NEWER} THEN excluded.state ELSE runs.state END,
         ended_at = CASE WHEN ${NEWER} THEN excluded.ended_at ELSE runs.ended_at END,
         number = COALESCE(runs.number, excluded.number),
         branch = COALESCE(runs.branch, excluded.branch),
         sha = COALESCE(runs.sha, excluded.sha),
         started_at = CASE
           WHEN runs.started_at IS NULL THEN excluded.started_at
           WHEN excluded.started_at IS NULL THEN runs.started_at
           ELSE min(runs.started_at, excluded.started_at) END,
         steps = CASE WHEN excluded.steps != '[]' AND (${NEWER} OR runs.steps = '[]')
                      THEN excluded.steps ELSE runs.steps END,
         failed_step = CASE
           WHEN ${NEWER} AND excluded.state != 'failed' THEN NULL
           WHEN excluded.failed_step IS NOT NULL
             AND (${NEWER} OR (runs.failed_step IS NULL AND runs.state = 'failed'))
             THEN excluded.failed_step
           ELSE runs.failed_step END,
         errors = CASE
           WHEN ${NEWER} AND excluded.state != 'failed' THEN '[]'
           WHEN excluded.errors != '[]' AND (${NEWER} OR (runs.errors = '[]' AND runs.state = 'failed'))
             THEN excluded.errors
           ELSE runs.errors END,
         url = COALESCE(runs.url, excluded.url),
         version = COALESCE(runs.version, excluded.version),
         source_updated_at = max(runs.source_updated_at, excluded.source_updated_at),
         updated_at = excluded.updated_at
       WHERE (${NEWER} AND (
           runs.node IS NOT excluded.node OR runs.kind IS NOT excluded.kind
           OR runs.by_hand IS NOT excluded.by_hand
           OR runs.name IS NOT excluded.name OR runs.state IS NOT excluded.state
           OR runs.ended_at IS NOT excluded.ended_at
           OR (excluded.steps != '[]' AND runs.steps IS NOT excluded.steps)
           OR (excluded.state != 'failed' AND (runs.failed_step IS NOT NULL OR runs.errors != '[]'))
           OR (excluded.failed_step IS NOT NULL AND runs.failed_step IS NOT excluded.failed_step)
           OR (excluded.errors != '[]' AND runs.errors IS NOT excluded.errors)))
         OR (runs.number IS NULL AND excluded.number IS NOT NULL)
         OR (runs.branch IS NULL AND excluded.branch IS NOT NULL)
         OR (runs.sha IS NULL AND excluded.sha IS NOT NULL)
         OR (excluded.started_at < runs.started_at)
         OR (runs.started_at IS NULL AND excluded.started_at IS NOT NULL)
         OR (runs.steps = '[]' AND excluded.steps != '[]')
         OR (runs.state = 'failed' AND runs.failed_step IS NULL AND excluded.failed_step IS NOT NULL)
         OR (runs.state = 'failed' AND runs.errors = '[]' AND excluded.errors != '[]')
         OR (runs.url IS NULL AND excluded.url IS NOT NULL)
         OR (runs.version IS NULL AND excluded.version IS NOT NULL)`,
    )
    .bind(
      write.connector,
      run.id,
      run.node,
      run.kind,
      run.name,
      run.number,
      run.state,
      run.branch,
      run.sha,
      run.startedAt,
      run.endedAt,
      JSON.stringify(run.steps),
      run.failedStep,
      JSON.stringify(run.errors),
      run.url,
      run.version,
      run.byHand === true ? 1 : 0,
      write.sourceUpdatedAt,
      now,
    );
}

/**
 * Gives runs the commit and branch they were about, from the deployment they recorded. A
 * post-deploy workflow runs on the default branch's head whatever it checked, so only the
 * deployment says. `ids` is a GLOB pattern over the connector's run IDs, such as every attempt of
 * one workflow run.
 */
export function linkRuns(
  db: D1Database,
  connector: string,
  ids: string,
  sha: string,
  branch: string,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE runs SET sha = ?, branch = ?, updated_at = ?
       WHERE connector = ? AND id GLOB ? AND (sha IS NOT ? OR branch IS NOT ?)`,
    )
    .bind(sha, branch, now, connector, ids, sha, branch);
}

/**
 * Removes runs, such as every attempt of a workflow run the topology now ignores. `ids` is a GLOB
 * pattern over the connector's run IDs.
 */
export function deleteRuns(db: D1Database, connector: string, ids: string): D1PreparedStatement {
  return db.prepare("DELETE FROM runs WHERE connector = ? AND id GLOB ?").bind(connector, ids);
}

/** Writes a change the first time it's seen; a commit's details never change. */
export function insertChange(
  db: D1Database,
  change: ChangeRecord,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (repository, sha) DO NOTHING`,
    )
    .bind(
      change.repository,
      change.sha,
      change.message,
      change.author,
      change.committedAt,
      change.branch,
      now,
    );
}

/** The commits of these, already stored for a repository. */
export async function knownChanges(
  db: D1Database,
  repository: string,
  shas: readonly string[],
): Promise<Set<string>> {
  if (shas.length === 0) return new Set();
  const { results } = await db
    .prepare(
      `SELECT sha FROM changes WHERE repository = ? AND sha IN (SELECT value FROM json_each(?))`,
    )
    .bind(repository, JSON.stringify(shas))
    .all<{ sha: string }>();
  return new Set(results.map((row) => row.sha));
}

/** A pull request as stored: the record without its CI and previews, which are worked out. */
export type StoredPullRequest = Omit<PullRequestRecord, "ci" | "previews">;

/** Writes an open pull request. An older read never replaces a newer one. */
export function upsertPullRequest(
  db: D1Database,
  pull: StoredPullRequest,
  sourceUpdatedAt: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO pull_requests (repository, number, title, author, draft, branch, sha, opened_at,
         source_updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (repository, number) DO UPDATE SET
         title = excluded.title, author = excluded.author, draft = excluded.draft,
         branch = excluded.branch, sha = excluded.sha, opened_at = excluded.opened_at,
         source_updated_at = excluded.source_updated_at
       WHERE excluded.source_updated_at >= pull_requests.source_updated_at
         AND (pull_requests.title IS NOT excluded.title OR pull_requests.author IS NOT excluded.author
           OR pull_requests.draft IS NOT excluded.draft OR pull_requests.branch IS NOT excluded.branch
           OR pull_requests.sha IS NOT excluded.sha)`,
    )
    .bind(
      pull.repository,
      pull.number,
      pull.title,
      pull.author,
      pull.draft ? 1 : 0,
      pull.branch,
      pull.sha,
      pull.openedAt,
      sourceUpdatedAt,
    );
}

/**
 * Removes a closed pull request, and its branch's previews unless another open pull request
 * shares the branch.
 */
export function deletePullRequest(
  db: D1Database,
  repository: string,
  number: number,
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `DELETE FROM previews WHERE repository = ?1 AND branch IN (
           SELECT branch FROM pull_requests WHERE repository = ?1 AND number = ?2)
         AND NOT EXISTS (
           SELECT 1 FROM pull_requests other WHERE other.repository = ?1 AND other.number != ?2
             AND other.branch = previews.branch)`,
      )
      .bind(repository, number),
    db
      .prepare("DELETE FROM pull_requests WHERE repository = ? AND number = ?")
      .bind(repository, number),
  ];
}

export async function readPullRequestNumbers(
  db: D1Database,
  repository: string,
): Promise<number[]> {
  const { results } = await db
    .prepare("SELECT number FROM pull_requests WHERE repository = ?")
    .bind(repository)
    .all<{ number: number }>();
  return results.map((row) => row.number);
}

/**
 * Writes a branch's latest preview on a node. A recorded address is never replaced by a worked-out
 * one for the same commit.
 */
export function upsertPreview(db: D1Database, preview: PreviewRecord): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO previews (repository, branch, node, url, sha, origin, at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (repository, branch, node) DO UPDATE SET
         url = excluded.url, sha = excluded.sha, origin = excluded.origin, at = excluded.at
       WHERE excluded.at >= previews.at
         AND NOT (previews.origin = 'deployment' AND excluded.origin = 'build'
                  AND previews.sha IS excluded.sha)
         AND (previews.url IS NOT excluded.url OR previews.sha IS NOT excluded.sha
              OR previews.origin IS NOT excluded.origin)`,
    )
    .bind(
      preview.repository,
      preview.branch,
      preview.node,
      preview.url,
      preview.sha,
      preview.origin,
      preview.at,
    );
}

interface RunRow {
  id: string;
  node: string;
  kind: RunRecord["kind"];
  name: string;
  number: number | null;
  state: RunState;
  branch: string | null;
  sha: string | null;
  started_at: string | null;
  ended_at: string | null;
  steps: string;
  failed_step: string | null;
  errors: string;
  url: string | null;
  version: string | null;
  by_hand: number;
}

function parseList<T>(json: string): T[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function runFromRow(row: RunRow): RunRecord {
  return {
    id: row.id,
    node: row.node,
    kind: row.kind,
    name: row.name,
    number: row.number,
    state: row.state,
    branch: row.branch,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    sha: row.sha,
    steps: parseList<RunStep>(row.steps),
    failedStep: row.failed_step,
    errors: parseList<string>(row.errors),
    url: row.url,
    version: row.version,
    ...(row.by_hand === 1 ? { byHand: true as const } : {}),
  };
}

/** A connector's run by its own ID, or null. */
export async function readRun(
  db: D1Database,
  connector: string,
  id: string,
): Promise<RunRecord | null> {
  const row = await db
    .prepare("SELECT * FROM runs WHERE connector = ? AND id = ?")
    .bind(connector, id)
    .first<RunRow>();
  return row === null ? null : runFromRow(row);
}

/**
 * The branch a commit was built on, for a preview deployment that names only its commit: an open
 * pull request's head, otherwise a run on one of these nodes that knows its branch.
 */
export async function readBranchOf(
  db: D1Database,
  repository: string,
  sha: string,
  nodes: readonly string[],
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT branch FROM (
         SELECT branch, 0 AS rank FROM pull_requests WHERE repository = ?1 AND sha = ?2
         UNION ALL
         SELECT branch, 1 AS rank FROM runs
         WHERE sha = ?2 AND branch IS NOT NULL AND node IN (SELECT value FROM json_each(?3))
       ) ORDER BY rank LIMIT 1`,
    )
    .bind(repository, sha, JSON.stringify(nodes))
    .first<{ branch: string }>();
  return row?.branch ?? null;
}

/** The runs on a commit, newest first. */
export async function readRunsForSha(db: D1Database, sha: string): Promise<RunRecord[]> {
  const { results } = await db
    .prepare("SELECT * FROM runs WHERE sha = ? ORDER BY started_at DESC")
    .bind(sha)
    .all<RunRow>();
  return results.map(runFromRow);
}

/**
 * CI on a commit: each workflow's latest run, worst first. A failure outranks one still running,
 * which outranks a pass; cancelled and skipped runs give no verdict. `runs` are oldest first.
 */
export function ciVerdict(
  runs: readonly Pick<RunRecord, "name" | "state">[],
): "passed" | "failed" | "running" | null {
  const latest = new Map<string, RunState>();
  for (const run of runs) latest.set(run.name, run.state);
  const states = new Set(latest.values());
  if (states.has("failed")) return "failed";
  if (states.has("running") || states.has("queued")) return "running";
  if (states.has("passed")) return "passed";
  return null;
}

/** A pull request's CI from the CI runs on its head commit, oldest first. */
export function pullRequestCi(runs: readonly RunRecord[]): PullRequestRecord["ci"] {
  const verdict = ciVerdict(runs.filter((run) => run.kind === "ci"));
  return verdict === "failed"
    ? "failing"
    : verdict === "running"
      ? "running"
      : verdict === "passed"
        ? "passing"
        : "none";
}

/** Deletes delivery records past their retention, at most `limit` rows per table. */
export function deleteExpiredDelivery(
  db: D1Database,
  before: string,
  deliveriesBefore: string,
  limit: number,
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `DELETE FROM runs WHERE (connector, id) IN (
           SELECT connector, id FROM runs WHERE updated_at < ? ORDER BY updated_at LIMIT ?)`,
      )
      .bind(before, limit),
    db
      .prepare(
        `DELETE FROM changes WHERE (repository, sha) IN (
           SELECT repository, sha FROM changes WHERE first_seen_at < ? ORDER BY first_seen_at LIMIT ?)`,
      )
      .bind(before, limit),
    db
      .prepare(
        `DELETE FROM previews WHERE (repository, branch, node) IN (
           SELECT repository, branch, node FROM previews WHERE at < ? ORDER BY at LIMIT ?)`,
      )
      .bind(before, limit),
    db
      .prepare(
        `DELETE FROM webhook_deliveries WHERE (source, id) IN (
           SELECT source, id FROM webhook_deliveries WHERE received_at < ? ORDER BY received_at LIMIT ?)`,
      )
      .bind(deliveriesBefore, limit),
    db
      .prepare(
        `DELETE FROM deployments WHERE (connector, id) IN (
           SELECT connector, id FROM deployments WHERE created_at < ? ORDER BY created_at LIMIT ?)`,
      )
      .bind(before, limit),
  ];
}

/** A repository node to read the head of: its repository and default branch. */
export interface HeadTarget {
  node: string;
  repository: string;
  branch: string;
}

/** The newest commit on a repository's default branch, with the CI runs on it. */
export interface HeadRead {
  node: string;
  sha: string;
  branch: string;
  committedAt: string;
  ci: { name: string; state: RunState; startedAt: string | null; endedAt: string | null }[];
}

/** A delivery's run, as its node's line needs it. */
export interface DeployRead {
  node: string;
  state: RunState;
  sha: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

/** A post-deploy check whose latest run on the default branch failed. */
export interface FailedCheck {
  node: string;
  name: string;
  sha: string;
  endedAt: string | null;
}

export interface DeliveryRead {
  heads: Map<string, HeadRead>;
  /** Each repository's post-deploy checks whose latest run on its default branch failed. */
  failedChecks: Map<string, FailedCheck[]>;
  /** Each delivery's newest deploy that wasn't skipped. */
  latest: Map<string, DeployRead>;
  /** Each delivery's newest deploy that passed: what its runtime is serving. */
  passed: Map<string, DeployRead>;
}

interface HeadRow {
  node: string;
  sha: string;
  branch: string;
  committed_at: string;
  name: string | null;
  state: RunState | null;
  started_at: string | null;
  ended_at: string | null;
}

interface DeployRow {
  node: string;
  state: RunState;
  sha: string | null;
  started_at: string | null;
  ended_at: string | null;
}

const deployRead = (row: DeployRow): DeployRead => ({
  node: row.node,
  state: row.state,
  sha: row.sha,
  startedAt: row.started_at,
  endedAt: row.ended_at,
});

/** Each delivery's newest deploy, of every state but skipped, or only those that passed. */
function newestDeploys(db: D1Database, nodes: readonly string[], passed: boolean) {
  return db
    .prepare(
      `SELECT node, state, sha, started_at, ended_at FROM (
         SELECT node, state, sha, started_at, ended_at, ROW_NUMBER() OVER (
           PARTITION BY node ORDER BY COALESCE(started_at, updated_at) DESC) AS rank
         FROM runs
         WHERE kind = 'deploy' AND node IN (SELECT value FROM json_each(?))
           AND ${passed ? "state = 'passed'" : "state != 'skipped'"})
       WHERE rank = 1`,
    )
    .bind(JSON.stringify(nodes));
}

/**
 * What the map's status lines need, in one round trip: for each repository node, the newest commit
 * on its default branch with the CI runs on it, and the post-deploy checks whose latest run there
 * failed; for each delivery, its newest deploy and its newest successful one.
 */
export async function readDelivery(
  db: D1Database,
  heads: readonly HeadTarget[],
  deliveries: readonly string[],
): Promise<DeliveryRead> {
  const read: DeliveryRead = {
    heads: new Map(),
    failedChecks: new Map(),
    latest: new Map(),
    passed: new Map(),
  };
  if (heads.length === 0 && deliveries.length === 0) return read;
  const [headRows, latestRows, passedRows, checkRows] = await db.batch([
    db
      .prepare(
        `WITH targets AS (
           SELECT json_extract(value, '$.node') AS node,
                  json_extract(value, '$.repository') AS repository,
                  json_extract(value, '$.branch') AS branch
           FROM json_each(?)),
         heads AS (
           SELECT node, sha, branch, committed_at FROM (
             SELECT t.node, c.sha, c.branch, c.committed_at, ROW_NUMBER() OVER (
               PARTITION BY t.node ORDER BY c.committed_at DESC) AS rank
             FROM targets t JOIN changes c ON c.repository = t.repository AND c.branch = t.branch)
           WHERE rank = 1)
         SELECT h.node, h.sha, h.branch, h.committed_at, r.name, r.state, r.started_at, r.ended_at
         FROM heads h
         LEFT JOIN runs r ON r.kind = 'ci' AND r.node = h.node AND r.sha = h.sha
           AND r.branch = h.branch
         ORDER BY r.started_at`,
      )
      .bind(JSON.stringify(heads)),
    newestDeploys(db, deliveries, false),
    newestDeploys(db, deliveries, true),
    // Each check's latest run on the default branch, by the commit it checked: from the deployment
    // it recorded, or its own when the topology names it. Unlinked checks say nothing.
    db
      .prepare(
        `WITH targets AS (
           SELECT json_extract(value, '$.node') AS node, json_extract(value, '$.branch') AS branch
           FROM json_each(?))
         SELECT node, name, state, sha, ended_at FROM (
           SELECT r.node, r.name, r.state, r.sha, r.ended_at, ROW_NUMBER() OVER (
             PARTITION BY r.node, r.name ORDER BY COALESCE(r.started_at, r.updated_at) DESC) AS rank
           FROM targets t JOIN runs r ON r.node = t.node AND r.branch = t.branch
           WHERE r.kind = 'check' AND r.sha IS NOT NULL AND r.state != 'skipped')
         WHERE rank = 1 AND state = 'failed'`,
      )
      .bind(JSON.stringify(heads)),
  ]);
  for (const row of (headRows?.results ?? []) as HeadRow[]) {
    const head = read.heads.get(row.node) ?? {
      node: row.node,
      sha: row.sha,
      branch: row.branch,
      committedAt: row.committed_at,
      ci: [],
    };
    if (row.name !== null && row.state !== null) {
      head.ci.push({
        name: row.name,
        state: row.state,
        startedAt: row.started_at,
        endedAt: row.ended_at,
      });
    }
    read.heads.set(row.node, head);
  }
  for (const row of (latestRows?.results ?? []) as DeployRow[]) {
    read.latest.set(row.node, deployRead(row));
  }
  for (const row of (passedRows?.results ?? []) as DeployRow[]) {
    read.passed.set(row.node, deployRead(row));
  }
  for (const row of (checkRows?.results ?? []) as {
    node: string;
    name: string;
    sha: string;
    ended_at: string | null;
  }[]) {
    const failed = read.failedChecks.get(row.node) ?? [];
    failed.push({ node: row.node, name: row.name, sha: row.sha, endedAt: row.ended_at });
    read.failedChecks.set(row.node, failed);
  }
  return read;
}

/** When any run last changed: the map reloads when this moves. Null before any run is stored. */
export async function lastRunChange(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare("SELECT max(updated_at) AS at FROM runs")
    .first<{ at: string | null }>();
  return row?.at ?? null;
}

// --- a node's panel ---------------------------------------------------------------------------

/** A node's newest runs of some kinds, skipped ones left out, newest first. */
export async function readRecentRuns(
  db: D1Database,
  node: string,
  kinds: readonly RunKind[],
  limit: number,
): Promise<RunRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM runs WHERE node = ? AND kind IN (SELECT value FROM json_each(?))
         AND state != 'skipped'
       ORDER BY COALESCE(started_at, updated_at) DESC LIMIT ?`,
    )
    .bind(node, JSON.stringify(kinds), limit)
    .all<RunRow>();
  return results.map(runFromRow);
}

/** What a repository's panel needs, read in one round trip once its head is known. */
export interface RepositoryRead {
  /** CI runs on the head, oldest first. */
  ci: RunRecord[];
  /** Each post-deploy check's latest run on the branch with a commit. */
  checks: RunRecord[];
  /** The newest finished CI run on the branch, on another commit. */
  lastFinished: RunRecord | null;
  pullRequests: StoredPullRequest[];
  /** CI runs on the open pull requests' heads, oldest first. */
  pullRequestCi: RunRecord[];
  previews: PreviewRecord[];
}

/** The newest commit on a repository's branch. */
export async function readHead(
  db: D1Database,
  repository: string,
  branch: string,
): Promise<ChangeRecord | null> {
  const row = await db
    .prepare(
      `SELECT repository, sha, message, author, committed_at, branch FROM changes
       WHERE repository = ? AND branch = ? ORDER BY committed_at DESC LIMIT 1`,
    )
    .bind(repository, branch)
    .first<{
      repository: string;
      sha: string;
      message: string;
      author: string;
      committed_at: string;
      branch: string;
    }>();
  return row === null
    ? null
    : {
        repository: row.repository,
        sha: row.sha,
        message: row.message,
        author: row.author,
        committedAt: row.committed_at,
        branch: row.branch,
      };
}

export async function readRepository(
  db: D1Database,
  node: string,
  repository: string,
  branch: string | null,
  head: string | null,
  pullLimit: number,
): Promise<RepositoryRead> {
  const [ci, checks, finished, pulls, pullCi, previews] = await db.batch([
    db
      .prepare(
        `SELECT * FROM runs WHERE node = ? AND kind = 'ci' AND sha = ? AND branch IS ?
         ORDER BY started_at`,
      )
      .bind(node, head, branch),
    db
      .prepare(
        `SELECT * FROM (
           SELECT *, ROW_NUMBER() OVER (
             PARTITION BY name ORDER BY COALESCE(started_at, updated_at) DESC) AS rank
           FROM runs WHERE node = ? AND kind = 'check' AND branch IS ? AND sha IS NOT NULL
             AND state != 'skipped')
         WHERE rank = 1 ORDER BY name`,
      )
      .bind(node, branch),
    db
      .prepare(
        `SELECT * FROM runs WHERE node = ? AND kind = 'ci' AND branch IS ? AND sha IS NOT ?
           AND ended_at IS NOT NULL AND state IN ('passed', 'failed')
         ORDER BY ended_at DESC LIMIT 1`,
      )
      .bind(node, branch, head),
    db
      .prepare(`SELECT * FROM pull_requests WHERE repository = ? ORDER BY opened_at DESC LIMIT ?`)
      .bind(repository, pullLimit),
    db
      .prepare(
        `SELECT r.* FROM runs r JOIN (
           SELECT sha, branch FROM pull_requests WHERE repository = ?
           ORDER BY opened_at DESC LIMIT ?) p ON r.sha = p.sha AND r.branch = p.branch
         WHERE r.node = ? AND r.kind = 'ci' ORDER BY r.started_at`,
      )
      .bind(repository, pullLimit, node),
    db.prepare("SELECT * FROM previews WHERE repository = ? ORDER BY at DESC").bind(repository),
  ]);
  const runs = (result: D1Result | undefined) =>
    ((result?.results ?? []) as RunRow[]).map(runFromRow);
  return {
    ci: runs(ci),
    checks: runs(checks),
    lastFinished: runs(finished)[0] ?? null,
    pullRequests: (
      (pulls?.results ?? []) as {
        repository: string;
        number: number;
        title: string;
        author: string;
        draft: number;
        branch: string;
        sha: string;
        opened_at: string;
      }[]
    ).map((row) => ({
      repository: row.repository,
      number: row.number,
      title: row.title,
      author: row.author,
      draft: row.draft === 1,
      branch: row.branch,
      sha: row.sha,
      openedAt: row.opened_at,
    })),
    pullRequestCi: runs(pullCi),
    previews: (
      (previews?.results ?? []) as {
        repository: string;
        branch: string;
        node: string;
        url: string;
        sha: string | null;
        origin: "deployment" | "build";
        at: string;
      }[]
    ).map((row) => ({
      repository: row.repository,
      branch: row.branch,
      node: row.node,
      url: row.url,
      sha: row.sha,
      origin: row.origin,
      at: row.at,
    })),
  };
}

/** The first lines of these commits' messages in a repository, by commit. */
export async function readMessages(
  db: D1Database,
  repository: string,
  shas: readonly string[],
): Promise<Map<string, string>> {
  if (shas.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT sha, message FROM changes
       WHERE repository = ? AND sha IN (SELECT value FROM json_each(?))`,
    )
    .bind(repository, JSON.stringify([...new Set(shas)]))
    .all<{ sha: string; message: string }>();
  return new Map(results.map((row) => [row.sha, row.message]));
}

// --- changes ----------------------------------------------------------------------------------

/** Every run on these commits, oldest first. */
export async function readRunsOn(db: D1Database, shas: readonly string[]): Promise<RunRecord[]> {
  if (shas.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM runs WHERE sha IN (SELECT value FROM json_each(?))
       ORDER BY COALESCE(started_at, updated_at)`,
    )
    .bind(JSON.stringify([...new Set(shas)]))
    .all<RunRow>();
  return results.map(runFromRow);
}

/** A monitor's check to find: its first scheduled after this minute. */
export interface FirstCheckTarget {
  monitor: string;
  /** A run ID (a scheduled minute, such as 2026-11-21T08:15Z); the check's must be later. */
  after: string;
}

/** Each monitor's first check after a minute, by monitor and minute. */
export async function readFirstChecks(
  db: D1Database,
  targets: readonly FirstCheckTarget[],
): Promise<Map<string, { outcome: "success" | "failure"; checkedAt: string }>> {
  const found = new Map<string, { outcome: "success" | "failure"; checkedAt: string }>();
  if (targets.length === 0) return found;
  const { results } = await db
    .prepare(
      `WITH targets AS (
         SELECT json_extract(value, '$.monitor') AS monitor, json_extract(value, '$.after') AS after
         FROM json_each(?)),
       firsts AS (
         SELECT t.monitor, t.after, (
           SELECT c.run_id FROM check_results c
           WHERE c.monitor_id = t.monitor AND c.run_id > t.after ORDER BY c.run_id LIMIT 1) AS run_id
         FROM targets t)
       SELECT f.monitor, f.after, c.outcome, c.checked_at FROM firsts f
       JOIN check_results c ON c.monitor_id = f.monitor AND c.run_id = f.run_id`,
    )
    .bind(JSON.stringify(targets))
    .all<{ monitor: string; after: string; outcome: "success" | "failure"; checked_at: string }>();
  for (const row of results) {
    found.set(`${row.monitor}|${row.after}`, { outcome: row.outcome, checkedAt: row.checked_at });
  }
  return found;
}

/** A commit, if stored. */
export async function readCommit(
  db: D1Database,
  repository: string,
  sha: string,
): Promise<ChangeRecord | null> {
  const row = await db
    .prepare(
      `SELECT repository, sha, message, author, committed_at, branch FROM changes
       WHERE repository = ? AND sha = ?`,
    )
    .bind(repository, sha)
    .first<{
      repository: string;
      sha: string;
      message: string;
      author: string;
      committed_at: string;
      branch: string;
    }>();
  return row === null
    ? null
    : {
        repository: row.repository,
        sha: row.sha,
        message: row.message,
        author: row.author,
        committedAt: row.committed_at,
        branch: row.branch,
      };
}

// --- what runtimes serve ----------------------------------------------------------------------

/** What joining a runtime's deployments to GitHub's records needs. */
export interface ServingRuns {
  /** Deploy runs that recorded the version they produced, by version. */
  runsByVersion: Map<string, RunRecord>;
  /** The deliveries' deploy runs that recorded no version, newest first. */
  unversionedRuns: RunRecord[];
  /** Commits on each branch, oldest first, by repository. */
  branchCommits: Map<string, { sha: string; committedAt: string }[]>;
}

export async function readServingRuns(
  db: D1Database,
  versions: readonly string[],
  deliveries: readonly string[],
  branches: readonly { repository: string; branch: string }[],
): Promise<ServingRuns> {
  const [byVersion, unversioned, commits] = await db.batch([
    db
      .prepare(
        `SELECT * FROM runs WHERE kind = 'deploy'
           AND version IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify([...new Set(versions)])),
    db
      .prepare(
        `SELECT * FROM runs WHERE kind = 'deploy' AND version IS NULL
           AND node IN (SELECT value FROM json_each(?))
         ORDER BY started_at DESC LIMIT 200`,
      )
      .bind(JSON.stringify(deliveries)),
    db
      .prepare(
        `SELECT c.repository, c.sha, c.committed_at FROM changes c
         JOIN json_each(?) j ON c.repository = json_extract(j.value, '$.repository')
           AND c.branch = json_extract(j.value, '$.branch')
         ORDER BY c.committed_at`,
      )
      .bind(JSON.stringify(branches)),
  ]);
  const runs = (result: D1Result | undefined) =>
    ((result?.results ?? []) as RunRow[]).map(runFromRow);
  const runsByVersion = new Map<string, RunRecord>();
  for (const run of runs(byVersion)) {
    if (run.version !== null) runsByVersion.set(run.version, run);
  }
  const branchCommits = new Map<string, { sha: string; committedAt: string }[]>();
  for (const row of (commits?.results ?? []) as {
    repository: string;
    sha: string;
    committed_at: string;
  }[]) {
    const list = branchCommits.get(row.repository) ?? [];
    list.push({ sha: row.sha, committedAt: row.committed_at });
    branchCommits.set(row.repository, list);
  }
  return { runsByVersion, unversionedRuns: runs(unversioned), branchCommits };
}

/**
 * Each scheduled workflow's recent runs on these nodes, newest first: up to `perWorkflow` its
 * schedule started, and the newest run by hand that passed or failed. By node, then by workflow
 * name in name order. Runs by hand are ranked apart, so they never crowd out the runs a missed
 * schedule is judged from.
 */
export async function readScheduledRuns(
  db: D1Database,
  nodes: readonly string[],
  perWorkflow: number,
): Promise<Map<string, Map<string, RunRecord[]>>> {
  const found = new Map<string, Map<string, RunRecord[]>>();
  if (nodes.length === 0) return found;
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT *, ROW_NUMBER() OVER (
           PARTITION BY node, name, by_hand ORDER BY COALESCE(started_at, updated_at) DESC) AS rank
         FROM runs WHERE kind = 'scheduled'
           AND CASE by_hand WHEN 1 THEN state IN ('passed', 'failed') ELSE state != 'skipped' END
           AND node IN (SELECT value FROM json_each(?)))
       WHERE rank <= CASE by_hand WHEN 1 THEN 1 ELSE ? END
       ORDER BY node, name, COALESCE(started_at, updated_at) DESC, by_hand`,
    )
    .bind(JSON.stringify(nodes), perWorkflow)
    .all<RunRow>();
  for (const row of results) {
    const run = runFromRow(row);
    const workflows = found.get(run.node) ?? new Map<string, RunRecord[]>();
    workflows.set(run.name, [...(workflows.get(run.name) ?? []), run]);
    found.set(run.node, workflows);
  }
  return found;
}

/** The workflows, by name, whose schedule has started runs on a node. */
export async function readScheduledNames(db: D1Database, node: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT DISTINCT name FROM runs WHERE node = ? AND kind = 'scheduled' AND by_hand = 0`)
    .bind(node)
    .all<{ name: string }>();
  return new Set(results.map((row) => row.name));
}

/** These nodes' runs of a kind since a time, by when they ended (or began), oldest first. */
export async function readRunsSince(
  db: D1Database,
  nodes: readonly string[],
  kind: RunRecord["kind"],
  since: string,
): Promise<RunRecord[]> {
  if (nodes.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM runs WHERE kind = ? AND state != 'skipped'
         AND node IN (SELECT value FROM json_each(?))
         AND COALESCE(ended_at, started_at, updated_at) >= ?
       ORDER BY COALESCE(started_at, updated_at)`,
    )
    .bind(kind, JSON.stringify(nodes), since)
    .all<RunRow>();
  return results.map(runFromRow);
}

/** These deliveries' deploy runs since a time, by when they ended (or began), oldest first. */
export function readDeployRunsSince(
  db: D1Database,
  nodes: readonly string[],
  since: string,
): Promise<RunRecord[]> {
  return readRunsSince(db, nodes, "deploy", since);
}

/** The most commits a project's history reads. */
export const HISTORY_COMMITS = 500;

/** A branch's commits since a time, newest first, at most HISTORY_COMMITS. */
export async function readCommitsSince(
  db: D1Database,
  repository: string,
  branch: string,
  since: string,
): Promise<ChangeRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT repository, sha, message, author, committed_at, branch FROM changes
       WHERE repository = ? AND branch = ? AND committed_at >= ?
       ORDER BY committed_at DESC LIMIT ?`,
    )
    .bind(repository, branch, since, HISTORY_COMMITS)
    .all<{
      repository: string;
      sha: string;
      message: string;
      author: string;
      committed_at: string;
      branch: string;
    }>();
  return results.map((row) => ({
    repository: row.repository,
    sha: row.sha,
    message: row.message,
    author: row.author,
    committedAt: row.committed_at,
    branch: row.branch,
  }));
}
