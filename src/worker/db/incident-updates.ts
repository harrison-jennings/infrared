import type {
  IncidentUpdateKind,
  IncidentUpdateView,
  LatestIncidentUpdate,
  UpdateStatus,
} from "../../shared/api";

/**
 * Incident updates and internal notes (see migrations/0009_incident_updates.sql). Notes are never
 * public: anything that builds public data reads updates only, through `latestUpdates`.
 */

interface UpdateRow {
  id: string;
  incident_id: string;
  kind: IncidentUpdateKind;
  status: UpdateStatus | null;
  message: string;
  created_at: string;
  edited_at: string | null;
}

/** D1 binds at most 100 parameters to one statement. */
const IDS_PER_QUERY = 100;

function toView(row: UpdateRow): IncidentUpdateView {
  return {
    id: row.id,
    kind: row.kind,
    status: row.kind === "note" ? null : row.status,
    message: row.message,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

/** An incident's updates and notes, oldest first. */
export async function updatesForIncident(
  db: D1Database,
  incidentId: string,
): Promise<IncidentUpdateView[]> {
  const { results } = await db
    .prepare(
      `SELECT id, incident_id, kind, status, message, created_at, edited_at FROM incident_updates
       WHERE incident_id = ? ORDER BY created_at, id`,
    )
    .bind(incidentId)
    .all<UpdateRow>();
  return results.map(toView);
}

/** One update or note on an incident; null when there's no such one on it. */
export async function readUpdate(
  db: D1Database,
  incidentId: string,
  id: string,
): Promise<IncidentUpdateView | null> {
  const row = await db
    .prepare(
      `SELECT id, incident_id, kind, status, message, created_at, edited_at FROM incident_updates
       WHERE id = ? AND incident_id = ?`,
    )
    .bind(id, incidentId)
    .first<UpdateRow>();
  return row === null ? null : toView(row);
}

/** How many updates and notes an incident has. */
export async function countUpdates(db: D1Database, incidentId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM incident_updates WHERE incident_id = ?")
    .bind(incidentId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export function insertUpdate(
  db: D1Database,
  incidentId: string,
  update: IncidentUpdateView,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO incident_updates (id, incident_id, kind, status, message, created_at, edited_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      update.id,
      incidentId,
      update.kind,
      update.status,
      update.message,
      update.createdAt,
      update.editedAt,
    );
}

/** Changes the text and status of an update, or the text of a note. Its kind never changes. */
export function editUpdate(
  db: D1Database,
  incidentId: string,
  id: string,
  status: UpdateStatus | null,
  message: string,
  at: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE incident_updates SET status = ?, message = ?, edited_at = ?
       WHERE id = ? AND incident_id = ?`,
    )
    .bind(status, message, at, id, incidentId);
}

export function deleteUpdate(db: D1Database, incidentId: string, id: string): D1PreparedStatement {
  return db
    .prepare("DELETE FROM incident_updates WHERE id = ? AND incident_id = ?")
    .bind(id, incidentId);
}

/**
 * Each incident's most recent update and how many it has, by incident ID. Notes are left out, so
 * they never count towards an incident's written status. Incidents without updates are absent.
 */
export async function latestUpdates(
  db: D1Database,
  incidentIds: readonly string[],
): Promise<Map<string, { latest: LatestIncidentUpdate; count: number }>> {
  const latest = new Map<string, { latest: LatestIncidentUpdate; count: number }>();
  if (incidentIds.length === 0) return latest;
  const chunks: string[][] = [];
  for (let start = 0; start < incidentIds.length; start += IDS_PER_QUERY) {
    chunks.push(incidentIds.slice(start, start + IDS_PER_QUERY));
  }
  const results = await db.batch<UpdateRow & { n: number; position: number }>(
    chunks.map((chunk) =>
      db
        .prepare(
          `SELECT * FROM (
             SELECT id, incident_id, kind, status, message, created_at, edited_at,
               COUNT(*) OVER (PARTITION BY incident_id) AS n,
               ROW_NUMBER() OVER (PARTITION BY incident_id ORDER BY created_at DESC, id DESC) AS position
             FROM incident_updates
             WHERE kind = 'update' AND incident_id IN (${chunk.map(() => "?").join(", ")})
           ) WHERE position = 1`,
        )
        .bind(...chunk),
    ),
  );
  for (const row of results.flatMap((result) => result.results)) {
    if (row.status === null) continue;
    latest.set(row.incident_id, {
      latest: { status: row.status, message: row.message, createdAt: row.created_at },
      count: row.n,
    });
  }
  return latest;
}
