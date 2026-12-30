import type { MaintenanceRef, MaintenanceStatus, MaintenanceWindowView } from "../../shared/api";

/**
 * Maintenance windows (see migrations/0008_maintenance_windows.sql). A window applies from
 * `starts_at` until `ends_at` to the monitors it lists, unless it was cancelled.
 */

interface WindowRow {
  id: string;
  title: string;
  note: string | null;
  starts_at: string;
  ends_at: string;
  planned_ends_at: string;
  open_ended: number;
  monitor_ids: string | null;
}

export interface MaintenanceWindow {
  id: string;
  title: string;
  note: string | null;
  startsAt: string;
  endsAt: string;
  plannedEndsAt: string;
  openEnded: boolean;
  monitorIds: string[];
}

const SELECT = `SELECT w.id, w.title, w.note, w.starts_at, w.ends_at, w.planned_ends_at, w.open_ended,
  (SELECT group_concat(monitor_id, char(31)) FROM maintenance_window_monitors m WHERE m.window_id = w.id) AS monitor_ids
  FROM maintenance_windows w`;

function toWindow(row: WindowRow): MaintenanceWindow {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    plannedEndsAt: row.planned_ends_at,
    openEnded: row.open_ended === 1,
    monitorIds: row.monitor_ids === null ? [] : row.monitor_ids.split("\u001f").sort(),
  };
}

export function statusAt(
  window: Pick<MaintenanceWindow, "startsAt" | "endsAt">,
  at: string,
): MaintenanceStatus {
  if (at < window.startsAt) return "upcoming";
  if (at < window.endsAt) return "active";
  return "completed";
}

export function toView(window: MaintenanceWindow, at: string): MaintenanceWindowView {
  return { ...window, status: statusAt(window, at) };
}

/** One window by ID, cancelled or not; null when there's no such window. */
export async function readWindow(
  db: D1Database,
  id: string,
): Promise<(MaintenanceWindow & { cancelled: boolean }) | null> {
  const row = await db
    .prepare(`${SELECT.replace("SELECT w.id", "SELECT w.cancelled_at, w.id")} WHERE w.id = ?`)
    .bind(id)
    .first<WindowRow & { cancelled_at: string | null }>();
  return row === null ? null : { ...toWindow(row), cancelled: row.cancelled_at !== null };
}

/**
 * Windows that haven't been cancelled and end after `since`: those in progress, upcoming, and
 * completed since then. Ordered by start, newest first.
 */
export async function listWindows(db: D1Database, since: string): Promise<MaintenanceWindow[]> {
  const { results } = await db
    .prepare(`${SELECT} WHERE w.cancelled_at IS NULL AND w.ends_at > ? ORDER BY w.starts_at DESC`)
    .bind(since)
    .all<WindowRow>();
  return results.map(toWindow);
}

/** How many windows are in progress or upcoming at `at`. */
export async function countOpenWindows(db: D1Database, at: string): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM maintenance_windows WHERE cancelled_at IS NULL AND ends_at > ?",
    )
    .bind(at)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/**
 * Each monitor in maintenance at `at`, with the window it's in. Where windows overlap, the one
 * ending last is shown.
 */
export async function activeMaintenance(
  db: D1Database,
  at: string,
): Promise<Map<string, MaintenanceRef>> {
  const { results } = await db
    .prepare(
      `SELECT m.monitor_id, w.id, w.title, w.starts_at, w.ends_at, w.open_ended
       FROM maintenance_windows w JOIN maintenance_window_monitors m ON m.window_id = w.id
       WHERE w.cancelled_at IS NULL AND w.ends_at > ? AND w.starts_at <= ?
       ORDER BY w.ends_at`,
    )
    .bind(at, at)
    .all<{
      monitor_id: string;
      id: string;
      title: string;
      starts_at: string;
      ends_at: string;
      open_ended: number;
    }>();
  const active = new Map<string, MaintenanceRef>();
  for (const row of results) {
    active.set(row.monitor_id, {
      id: row.id,
      title: row.title,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      openEnded: row.open_ended === 1,
    });
  }
  return active;
}

/** When one of a monitor's windows applied; the same shape as an incident's span. */
export interface MaintenanceSpan {
  openedAt: string;
  recoveredAt: string;
}

/** Each monitor's windows overlapping `start` to `end`, as spans. */
export async function maintenanceSpans(
  db: D1Database,
  monitorIds: readonly string[],
  start: string,
  end: string,
): Promise<Map<string, MaintenanceSpan[]>> {
  const spans = new Map<string, MaintenanceSpan[]>();
  if (monitorIds.length === 0) return spans;
  const { results } = await db
    .prepare(
      `SELECT m.monitor_id, w.starts_at, w.ends_at
       FROM maintenance_windows w JOIN maintenance_window_monitors m ON m.window_id = w.id
       WHERE w.cancelled_at IS NULL AND w.starts_at < ? AND w.ends_at > ?
         AND m.monitor_id IN (${monitorIds.map(() => "?").join(", ")})
       ORDER BY w.starts_at`,
    )
    .bind(end, start, ...monitorIds)
    .all<{ monitor_id: string; starts_at: string; ends_at: string }>();
  for (const row of results) {
    spans.set(row.monitor_id, [
      ...(spans.get(row.monitor_id) ?? []),
      { openedAt: row.starts_at, recoveredAt: row.ends_at },
    ]);
  }
  return spans;
}

/** Writes a new window, or replaces an existing one's details and monitors. */
export function saveWindow(
  db: D1Database,
  window: MaintenanceWindow,
  at: string,
  isNew: boolean,
): D1PreparedStatement[] {
  const write = isNew
    ? db
        .prepare(
          `INSERT INTO maintenance_windows (id, title, note, starts_at, ends_at, planned_ends_at, open_ended, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          window.id,
          window.title,
          window.note,
          window.startsAt,
          window.endsAt,
          window.plannedEndsAt,
          window.openEnded ? 1 : 0,
          at,
          at,
        )
    : db
        .prepare(
          `UPDATE maintenance_windows SET title = ?, note = ?, starts_at = ?, ends_at = ?, planned_ends_at = ?,
             open_ended = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          window.title,
          window.note,
          window.startsAt,
          window.endsAt,
          window.plannedEndsAt,
          window.openEnded ? 1 : 0,
          at,
          window.id,
        );
  return [
    write,
    db.prepare("DELETE FROM maintenance_window_monitors WHERE window_id = ?").bind(window.id),
    ...window.monitorIds.map((monitorId) =>
      db
        .prepare("INSERT INTO maintenance_window_monitors (window_id, monitor_id) VALUES (?, ?)")
        .bind(window.id, monitorId),
    ),
  ];
}

/** Cancels an upcoming window, so it never applies. */
export function cancelWindow(db: D1Database, id: string, at: string): D1PreparedStatement {
  return db
    .prepare("UPDATE maintenance_windows SET cancelled_at = ?, updated_at = ? WHERE id = ?")
    .bind(at, at, id);
}

/** Moves a window in progress's end: earlier to end it, later to extend it. */
export function moveWindowEnd(
  db: D1Database,
  id: string,
  endsAt: string,
  plannedEndsAt: string,
  at: string,
): D1PreparedStatement {
  return db
    .prepare(
      "UPDATE maintenance_windows SET ends_at = ?, planned_ends_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(endsAt, plannedEndsAt, at, id);
}
