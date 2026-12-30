import type { ListingRecord, ReleaseRecord } from "../../shared/records";

/**
 * Storage for listing nodes' live versions and the GitHub releases they're compared with
 * (migration 0014). Writes change nothing when nothing changed.
 */

/** Releases kept per repository. */
export const RELEASES_KEPT = 20;

interface ListingRow {
  node: string;
  version: string | null;
  published_at: string | null;
  versions: string;
  url: string;
  changed_at: string;
}

/** Writes a listing's live version, or updates it only if something read about it changed. */
export function upsertListing(
  db: D1Database,
  listing: ListingRecord,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO listings (node, version, published_at, versions, url, changed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (node) DO UPDATE SET
         changed_at = CASE WHEN listings.version IS excluded.version
           THEN listings.changed_at ELSE excluded.changed_at END,
         version = excluded.version, published_at = excluded.published_at,
         versions = excluded.versions, url = excluded.url
       WHERE listings.version IS NOT excluded.version
         OR listings.published_at IS NOT excluded.published_at
         OR listings.versions IS NOT excluded.versions OR listings.url IS NOT excluded.url`,
    )
    .bind(
      listing.node,
      listing.version,
      listing.publishedAt,
      JSON.stringify(listing.versions),
      listing.url,
      now,
    );
}

/** Removes listings whose nodes are no longer in the topology. */
export function deleteListingsOutside(
  db: D1Database,
  nodes: readonly string[],
): D1PreparedStatement {
  return db
    .prepare("DELETE FROM listings WHERE node NOT IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(nodes));
}

export interface StoredListing extends ListingRecord {
  /** When the live version last changed. */
  changedAt: string;
}

function strings(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** These nodes' listings, by node. */
export async function readListings(
  db: D1Database,
  nodes: readonly string[],
): Promise<Map<string, StoredListing>> {
  const found = new Map<string, StoredListing>();
  if (nodes.length === 0) return found;
  const { results } = await db
    .prepare("SELECT * FROM listings WHERE node IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(nodes))
    .all<ListingRow>();
  for (const row of results) {
    found.set(row.node, {
      node: row.node,
      version: row.version,
      publishedAt: row.published_at,
      versions: strings(row.versions),
      url: row.url,
      changedAt: row.changed_at,
    });
  }
  return found;
}

/** Writes a repository's releases as just read, keeping only its newest RELEASES_KEPT. */
export function replaceReleases(
  db: D1Database,
  repository: string,
  releases: readonly ReleaseRecord[],
  now: string,
): D1PreparedStatement[] {
  return [
    ...releases.map((release) =>
      db
        .prepare(
          `INSERT INTO releases (repository, tag, name, published_at, url, first_seen_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (repository, tag) DO UPDATE SET
             name = excluded.name, published_at = excluded.published_at, url = excluded.url
           WHERE releases.name IS NOT excluded.name
             OR releases.published_at IS NOT excluded.published_at
             OR releases.url IS NOT excluded.url`,
        )
        .bind(repository, release.tag, release.name, release.publishedAt, release.url, now),
    ),
    db
      .prepare(
        `DELETE FROM releases WHERE repository = ? AND tag NOT IN (
           SELECT tag FROM releases WHERE repository = ? ORDER BY published_at DESC LIMIT ?)`,
      )
      .bind(repository, repository, RELEASES_KEPT),
  ];
}

interface ReleaseRow {
  repository: string;
  tag: string;
  name: string | null;
  published_at: string;
  url: string | null;
}

/** These repositories' newest releases, newest first, by repository. */
export async function readReleases(
  db: D1Database,
  repositories: readonly string[],
  perRepository: number,
): Promise<Map<string, ReleaseRecord[]>> {
  const found = new Map<string, ReleaseRecord[]>();
  if (repositories.length === 0) return found;
  const { results } = await db
    .prepare(
      `SELECT repository, tag, name, published_at, url FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY repository ORDER BY published_at DESC) AS rank
         FROM releases WHERE repository IN (SELECT value FROM json_each(?)))
       WHERE rank <= ? ORDER BY repository, rank`,
    )
    .bind(JSON.stringify(repositories), perRepository)
    .all<ReleaseRow>();
  for (const row of results) {
    found.set(row.repository, [
      ...(found.get(row.repository) ?? []),
      {
        repository: row.repository,
        tag: row.tag,
        name: row.name,
        publishedAt: row.published_at,
        url: row.url,
      },
    ]);
  }
  return found;
}
