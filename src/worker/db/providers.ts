import {
  type ComponentState,
  FEED_STALE_AFTER_MS,
  type FeedProblem,
  PROVIDER_EVENT_RETENTION_DAYS,
  PROVIDER_ID_PATTERN,
  type ProviderEventKind,
  type ProviderId,
  type ProviderImpact,
} from "../../shared/providers";
import type { ParsedComponent, ParsedEvent } from "../connectors/status/parse";

const FEEDS_KEY = "provider_feeds";

/** What infrared knows about reading one feed. */
export interface FeedStatus {
  /** The last read that returned a usable feed. */
  lastReadAt: string | null;
  lastAttemptAt: string;
  /** Failed reads in a row, since the last good one. */
  failures: number;
  /** Why the latest read failed, or null when it worked. */
  problem: FeedProblem | null;
  /** The HTTP status, for an `http_status` problem. */
  httpStatus: number | null;
  /** The first good read on record. Absent on records written before it was kept. */
  firstReadAt?: string | null;
  /** While reads are failing: the last good read, where the gap in reading began. */
  gapSince?: string | null;
}

export type FeedStatuses = Partial<Record<ProviderId, FeedStatus>>;

function isFeedStatus(value: unknown): value is FeedStatus {
  if (typeof value !== "object" || value === null) return false;
  const status = value as Record<string, unknown>;
  return (
    (status.lastReadAt === null || typeof status.lastReadAt === "string") &&
    typeof status.lastAttemptAt === "string" &&
    typeof status.failures === "number"
  );
}

export async function readFeedStatuses(db: D1Database): Promise<FeedStatuses> {
  const row = await db
    .prepare("SELECT value FROM system_state WHERE key = ?")
    .bind(FEEDS_KEY)
    .first<{ value: string }>();
  if (row === null) return {};
  let value: unknown;
  try {
    value = JSON.parse(row.value);
  } catch {
    return {};
  }
  const statuses: FeedStatuses = {};
  if (typeof value !== "object" || value === null) return statuses;
  for (const [provider, status] of Object.entries(value as Record<string, unknown>)) {
    if (PROVIDER_ID_PATTERN.test(provider) && isFeedStatus(status)) statuses[provider] = status;
  }
  return statuses;
}

export function recordFeedStatuses(
  db: D1Database,
  statuses: FeedStatuses,
  at: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(FEEDS_KEY, JSON.stringify(statuses), at);
}

/**
 * A feed reads Unknown once it hasn't been read successfully for 15 minutes. Previews read no feeds,
 * so their sample data is judged as of its last attempted read instead of now: it stays as seeded.
 */
export function isFeedFresh(status: FeedStatus | undefined, now: number, preview = false): boolean {
  if (status?.lastReadAt == null) return false;
  const asOf = preview ? Date.parse(status.lastAttemptAt) : now;
  return asOf - Date.parse(status.lastReadAt) < FEED_STALE_AFTER_MS;
}

interface ComponentRow {
  component_id: string;
  name: string;
  group_name: string | null;
  state: ComponentState;
  changed_at: string;
}

/**
 * Statements that bring a provider's stored services in line with its feed: new and changed ones
 * written, ones the feed no longer lists removed. Unchanged services aren't touched.
 */
export async function syncComponents(
  db: D1Database,
  provider: ProviderId,
  components: readonly ParsedComponent[],
  at: string,
): Promise<D1PreparedStatement[]> {
  const { results } = await db
    .prepare(
      "SELECT component_id, name, group_name, state, changed_at FROM provider_components WHERE provider = ?",
    )
    .bind(provider)
    .all<ComponentRow>();
  const stored = new Map(results.map((row) => [row.component_id, row]));
  const statements: D1PreparedStatement[] = [];
  for (const component of components) {
    const row = stored.get(component.id);
    stored.delete(component.id);
    if (
      row?.name === component.name &&
      row.group_name === component.group &&
      row.state === component.state
    ) {
      continue;
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO provider_components (provider, component_id, name, group_name, state, changed_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (provider, component_id) DO UPDATE SET
             name = excluded.name,
             group_name = excluded.group_name,
             changed_at = CASE WHEN state = excluded.state THEN changed_at ELSE excluded.changed_at END,
             state = excluded.state`,
        )
        .bind(provider, component.id, component.name, component.group, component.state, at),
    );
  }
  for (const id of stored.keys()) {
    statements.push(
      db
        .prepare("DELETE FROM provider_components WHERE provider = ? AND component_id = ?")
        .bind(provider, id),
    );
  }
  return statements;
}

interface EventRow {
  event_id: string;
  kind: ProviderEventKind;
  title: string;
  impact: ProviderImpact;
  status: string;
  url: string | null;
  started_at: string;
  scheduled_until: string | null;
  ended_at: string | null;
  latest_update: string | null;
  latest_update_at: string | null;
  components: string;
  locations: string;
}

function sameEvent(row: EventRow, event: ParsedEvent): boolean {
  return (
    row.kind === event.kind &&
    row.title === event.title &&
    row.impact === event.impact &&
    row.status === event.status &&
    row.url === event.url &&
    row.started_at === event.startedAt &&
    row.scheduled_until === event.scheduledUntil &&
    row.ended_at === event.endedAt &&
    row.latest_update === event.latestUpdate &&
    row.latest_update_at === event.latestUpdateAt &&
    row.components === JSON.stringify(event.components) &&
    row.locations === JSON.stringify(event.locations)
  );
}

/**
 * Statements that bring a provider's stored incidents and maintenance in line with its feed. An
 * open event the feed no longer lists has ended, so it gets this read's time as its end; a
 * maintenance that disappears before it starts was cancelled, so it is removed.
 */
export async function syncEvents(
  db: D1Database,
  provider: ProviderId,
  events: readonly ParsedEvent[],
  at: string,
): Promise<D1PreparedStatement[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM provider_events
       WHERE provider = ? AND (ended_at IS NULL OR event_id IN (SELECT value FROM json_each(?)))`,
    )
    .bind(provider, JSON.stringify(events.map((event) => event.id)))
    .all<EventRow>();
  const stored = new Map(results.map((row) => [row.event_id, row]));
  const statements: D1PreparedStatement[] = [];

  for (const event of events) {
    const row = stored.get(event.id);
    stored.delete(event.id);
    if (row !== undefined && sameEvent(row, event)) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO provider_events
             (provider, event_id, kind, title, impact, status, url, started_at, scheduled_until,
              ended_at, latest_update, latest_update_at, components, locations, first_seen_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (provider, event_id) DO UPDATE SET
             kind = excluded.kind, title = excluded.title, impact = excluded.impact,
             status = excluded.status, url = excluded.url, started_at = excluded.started_at,
             scheduled_until = excluded.scheduled_until, ended_at = excluded.ended_at,
             latest_update = excluded.latest_update, latest_update_at = excluded.latest_update_at,
             components = excluded.components, locations = excluded.locations,
             updated_at = excluded.updated_at`,
        )
        .bind(
          provider,
          event.id,
          event.kind,
          event.title,
          event.impact,
          event.status,
          event.url,
          event.startedAt,
          event.scheduledUntil,
          event.endedAt,
          event.latestUpdate,
          event.latestUpdateAt,
          JSON.stringify(event.components),
          JSON.stringify(event.locations),
          at,
          at,
        ),
    );
  }

  for (const row of stored.values()) {
    if (row.ended_at !== null) continue;
    if (row.kind === "maintenance" && row.started_at > at) {
      statements.push(
        db
          .prepare("DELETE FROM provider_events WHERE provider = ? AND event_id = ?")
          .bind(provider, row.event_id),
      );
    } else {
      statements.push(
        db
          .prepare(
            `UPDATE provider_events SET ended_at = ?, status = ?, updated_at = ?
             WHERE provider = ? AND event_id = ?`,
          )
          .bind(
            at,
            row.kind === "maintenance" ? "completed" : "resolved",
            at,
            provider,
            row.event_id,
          ),
      );
    }
  }
  return statements;
}

/** A stretch when a feed went unread for longer than 15 minutes. */
export interface FeedGap {
  provider: ProviderId;
  startedAt: string;
  endedAt: string;
}

export function recordFeedGap(db: D1Database, gap: FeedGap): D1PreparedStatement {
  return db
    .prepare(
      "INSERT OR IGNORE INTO provider_feed_gaps (provider, started_at, ended_at) VALUES (?, ?, ?)",
    )
    .bind(gap.provider, gap.startedAt, gap.endedAt);
}

/** Recorded gaps that overlap a period, oldest first. */
export async function readFeedGaps(db: D1Database, from: string, to: string): Promise<FeedGap[]> {
  const { results } = await db
    .prepare(
      `SELECT provider, started_at, ended_at FROM provider_feed_gaps
       WHERE ended_at >= ? AND started_at <= ? ORDER BY started_at`,
    )
    .bind(from, to)
    .all<{ provider: ProviderId; started_at: string; ended_at: string }>();
  return results.map((row) => ({
    provider: row.provider,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  }));
}

/** Removes gaps that ended more than 90 days ago. */
export function deleteExpiredFeedGaps(db: D1Database, now: number): D1PreparedStatement {
  const cutoff = new Date(now - PROVIDER_EVENT_RETENTION_DAYS * 86_400_000).toISOString();
  return db.prepare("DELETE FROM provider_feed_gaps WHERE ended_at < ?").bind(cutoff);
}

/** Provider events that overlap a period, ended or not, oldest first. */
export async function readEventsBetween(
  db: D1Database,
  from: string,
  to: string,
): Promise<(StoredEvent & { endedAt: string | null })[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM provider_events
       WHERE started_at <= ? AND (ended_at IS NULL OR ended_at >= ?) ORDER BY started_at`,
    )
    .bind(to, from)
    .all<EventRow & { provider: ProviderId }>();
  return results.map((row) => ({ ...storedEvent(row), endedAt: row.ended_at }));
}

/** Removes provider events that ended more than 90 days ago. */
export function deleteExpiredProviderEvents(db: D1Database, now: number): D1PreparedStatement {
  const cutoff = new Date(now - PROVIDER_EVENT_RETENTION_DAYS * 86_400_000).toISOString();
  return db.prepare("DELETE FROM provider_events WHERE ended_at < ?").bind(cutoff);
}

export interface StoredComponent {
  provider: ProviderId;
  name: string;
  state: ComponentState;
  changedAt: string;
}

/** Stored services for the given providers. */
export async function readComponents(
  db: D1Database,
  providers: readonly ProviderId[],
): Promise<StoredComponent[]> {
  const { results } = await db
    .prepare(
      `SELECT provider, name, state, changed_at FROM provider_components
       WHERE provider IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(providers))
    .all<{ provider: ProviderId; name: string; state: ComponentState; changed_at: string }>();
  return results.map((row) => ({
    provider: row.provider,
    name: row.name,
    state: row.state,
    changedAt: row.changed_at,
  }));
}

export interface StoredEvent {
  provider: ProviderId;
  id: string;
  kind: ProviderEventKind;
  title: string;
  impact: ProviderImpact;
  status: string;
  url: string | null;
  startedAt: string;
  scheduledUntil: string | null;
  latestUpdate: string | null;
  latestUpdateAt: string | null;
  components: string[];
  locations: string[];
}

function stringArray(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Open incidents and maintenance that has started, newest first. */
export async function readOpenEvents(db: D1Database, now: number): Promise<StoredEvent[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM provider_events WHERE ended_at IS NULL AND started_at <= ?
       ORDER BY started_at DESC`,
    )
    .bind(new Date(now).toISOString())
    .all<EventRow & { provider: ProviderId }>();
  return results.map(storedEvent);
}

function storedEvent(row: EventRow & { provider: ProviderId }): StoredEvent {
  return {
    provider: row.provider,
    id: row.event_id,
    kind: row.kind,
    title: row.title,
    impact: row.impact,
    status: row.status,
    url: row.url,
    startedAt: row.started_at,
    scheduledUntil: row.scheduled_until,
    latestUpdate: row.latest_update,
    latestUpdateAt: row.latest_update_at,
    components: stringArray(row.components),
    locations: stringArray(row.locations),
  };
}
