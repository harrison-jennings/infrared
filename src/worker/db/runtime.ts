import type { DeploymentRecord, ResourceRecord } from "../../shared/records";

/**
 * Storage for what the Cloudflare connector reads of a runtime (migration 0013): its deployments,
 * and its resource bindings and cron schedules. Writes change nothing when nothing changed.
 */

/** Writes a deployment, or updates it if what it serves changed. */
export function upsertDeployment(
  db: D1Database,
  connector: string,
  deployment: DeploymentRecord,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connector, id) DO UPDATE SET
         node = excluded.node, source = excluded.source, triggered_by = excluded.triggered_by,
         versions = excluded.versions, updated_at = excluded.updated_at
       WHERE deployments.node IS NOT excluded.node OR deployments.source IS NOT excluded.source
         OR deployments.triggered_by IS NOT excluded.triggered_by
         OR deployments.versions IS NOT excluded.versions`,
    )
    .bind(
      connector,
      deployment.id,
      deployment.node,
      deployment.createdAt,
      deployment.source,
      deployment.triggeredBy,
      JSON.stringify(deployment.versions),
      now,
    );
}

/**
 * Replaces a node's resources with what was just read: new ones are added, ones no longer there
 * removed, and the rest left as they are.
 */
export function replaceResources(
  db: D1Database,
  node: string,
  resources: readonly ResourceRecord[],
  now: string,
): D1PreparedStatement[] {
  const keys = JSON.stringify(resources.map((resource) => [resource.type, resource.name]));
  return [
    db
      .prepare(
        `DELETE FROM resources WHERE node = ? AND NOT EXISTS (
           SELECT 1 FROM json_each(?) j
           WHERE json_extract(j.value, '$[0]') = resources.type
             AND json_extract(j.value, '$[1]') = resources.name)`,
      )
      .bind(node, keys),
    ...resources.map((resource) =>
      db
        .prepare(
          `INSERT INTO resources (node, type, name, first_seen_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (node, type, name) DO NOTHING`,
        )
        .bind(node, resource.type, resource.name, now),
    ),
  ];
}

/** Removes resources of nodes the topology no longer reads. */
export function deleteResourcesOutside(
  db: D1Database,
  nodes: readonly string[],
): D1PreparedStatement {
  return db
    .prepare("DELETE FROM resources WHERE node NOT IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(nodes));
}

/** A node's deployments, newest first. */
export async function readDeployments(
  db: D1Database,
  node: string,
  limit: number,
): Promise<DeploymentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT id, node, created_at, source, triggered_by, versions FROM deployments
       WHERE node = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(node, limit)
    .all<{
      id: string;
      node: string;
      created_at: string;
      source: string | null;
      triggered_by: string | null;
      versions: string;
    }>();
  return results.map((row) => {
    let versions: DeploymentRecord["versions"] = [];
    try {
      const parsed: unknown = JSON.parse(row.versions);
      if (Array.isArray(parsed)) versions = parsed as DeploymentRecord["versions"];
    } catch {
      versions = [];
    }
    return {
      id: row.id,
      node: row.node,
      createdAt: row.created_at,
      source: row.source,
      triggeredBy: row.triggered_by,
      versions,
    };
  });
}

/** A node's resources, by type then name. */
export async function readResources(db: D1Database, node: string): Promise<ResourceRecord[]> {
  const { results } = await db
    .prepare("SELECT node, type, name FROM resources WHERE node = ? ORDER BY type, name")
    .bind(node)
    .all<ResourceRecord>();
  return results;
}

/** Each node's newest deployments, newest first. */
export async function readLatestDeployments(
  db: D1Database,
  nodes: readonly string[],
  perNode: number,
): Promise<Map<string, DeploymentRecord[]>> {
  const found = new Map<string, DeploymentRecord[]>();
  if (nodes.length === 0) return found;
  const { results } = await db
    .prepare(
      `SELECT id, node, created_at, source, triggered_by, versions FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY node ORDER BY created_at DESC) AS rank
         FROM deployments WHERE node IN (SELECT value FROM json_each(?)))
       WHERE rank <= ? ORDER BY node, created_at DESC`,
    )
    .bind(JSON.stringify(nodes), perNode)
    .all<{
      id: string;
      node: string;
      created_at: string;
      source: string | null;
      triggered_by: string | null;
      versions: string;
    }>();
  for (const row of results) {
    let versions: DeploymentRecord["versions"] = [];
    try {
      const parsed: unknown = JSON.parse(row.versions);
      if (Array.isArray(parsed)) versions = parsed as DeploymentRecord["versions"];
    } catch {
      versions = [];
    }
    const list = found.get(row.node) ?? [];
    list.push({
      id: row.id,
      node: row.node,
      createdAt: row.created_at,
      source: row.source,
      triggeredBy: row.triggered_by,
      versions,
    });
    found.set(row.node, list);
  }
  return found;
}

/** The resources of several nodes, by node, each by type then name. */
export async function readResourcesFor(
  db: D1Database,
  nodes: readonly string[],
): Promise<Map<string, ResourceRecord[]>> {
  const found = new Map<string, ResourceRecord[]>();
  if (nodes.length === 0) return found;
  const { results } = await db
    .prepare(
      `SELECT node, type, name FROM resources WHERE node IN (SELECT value FROM json_each(?))
       ORDER BY node, type, name`,
    )
    .bind(JSON.stringify(nodes))
    .all<ResourceRecord>();
  for (const row of results) found.set(row.node, [...(found.get(row.node) ?? []), row]);
  return found;
}
