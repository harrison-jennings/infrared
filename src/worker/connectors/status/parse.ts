import {
  type ComponentState,
  isLocation,
  PROVIDER_EVENT_RETENTION_DAYS,
  type ProviderEventKind,
  type ProviderImpact,
} from "../../../shared/providers";
import type { FeedDefinition } from "./feeds";

/** A provider's service and its current state. */
export interface ParsedComponent {
  id: string;
  name: string;
  group: string | null;
  state: ComponentState;
}

/** The provider's event status, from a fixed list; anything else reads "other". */
export type ProviderEventStatus =
  | "investigating"
  | "identified"
  | "monitoring"
  | "resolved"
  | "scheduled"
  | "in_progress"
  | "verifying"
  | "completed"
  | "ongoing"
  | "other";

/** A provider incident or maintenance, as the provider wrote it. */
export interface ParsedEvent {
  id: string;
  kind: ProviderEventKind;
  title: string;
  impact: ProviderImpact;
  status: ProviderEventStatus;
  url: string | null;
  startedAt: string;
  /** When a maintenance is planned to end. */
  scheduledUntil: string | null;
  /** Set when the feed says it has ended. */
  endedAt: string | null;
  latestUpdate: string | null;
  latestUpdateAt: string | null;
  /** Affected components or products, by the provider's names. */
  components: string[];
  /** Affected locations (Google Cloud regions), by ID. */
  locations: string[];
}

export interface ParsedFeed {
  components: ParsedComponent[];
  events: ParsedEvent[];
}

// Provider text is shown as written, so it is capped and stripped of control characters.
const LIMITS = {
  components: 1_000,
  events: 200,
  name: 120,
  title: 300,
  update: 1_000,
  namesPerEvent: 100,
};

const STATUSPAGE_STATES: Record<string, ComponentState> = {
  operational: "operational",
  degraded_performance: "degraded",
  partial_outage: "partial_outage",
  major_outage: "major_outage",
  under_maintenance: "maintenance",
};

const STATUSPAGE_IMPACTS: Record<string, ProviderImpact> = {
  none: "none",
  minor: "minor",
  major: "major",
  critical: "critical",
  maintenance: "maintenance",
};

const GOOGLE_IMPACTS: Record<string, ProviderImpact> = {
  low: "minor",
  medium: "major",
  high: "critical",
};

const EVENT_STATUSES = new Set<string>([
  "investigating",
  "identified",
  "monitoring",
  "resolved",
  "scheduled",
  "in_progress",
  "verifying",
  "completed",
]);

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** Plain text: control characters removed (newlines kept), trimmed and capped. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (text === "") return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A timestamp as UTC ISO, or null when it isn't one. */
function timestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** A link to one of the provider's own hosts, or null for anything else. */
function providerLink(value: unknown, hosts: readonly string[]): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && hosts.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

function names(items: Json[], key: string): string[] {
  const out = new Set<string>();
  for (const item of items) {
    const name = cleanText(item[key], LIMITS.name);
    if (name !== null) out.add(name);
    if (out.size >= LIMITS.namesPerEvent) break;
  }
  return [...out];
}

function eventStatus(value: unknown): ProviderEventStatus {
  if (typeof value !== "string") return "other";
  const status = value === "postmortem" ? "resolved" : value;
  return EVENT_STATUSES.has(status) ? (status as ProviderEventStatus) : "other";
}

/** The newest update's text and time. */
function latestUpdate(updates: Json[], timeKeys: string[], textKey: string) {
  let latest: { text: string | null; at: string } | null = null;
  for (const update of updates) {
    const at = timeKeys
      .map((key) => timestamp(update[key]))
      .find((value): value is string => value !== null);
    if (at === undefined) continue;
    if (latest === null || at > latest.at) {
      latest = { text: cleanText(update[textKey], LIMITS.update), at };
    }
  }
  return latest;
}

function statuspageComponents(
  body: Json,
  feed: FeedDefinition,
  locations: readonly string[],
): ParsedComponent[] {
  const all = records(body.components);
  const groups = new Map<string, string>();
  for (const item of all) {
    if (item.group === true && typeof item.id === "string") {
      groups.set(item.id, cleanText(item.name, LIMITS.name) ?? "");
    }
  }
  const services = new Set(feed.serviceGroups ?? []);
  const ignored = new Set(feed.ignoredGroups);
  const components: ParsedComponent[] = [];
  for (const item of all) {
    if (item.group === true || typeof item.id !== "string") continue;
    const name = cleanText(item.name, LIMITS.name);
    const state = typeof item.status === "string" ? STATUSPAGE_STATES[item.status] : undefined;
    if (name === null || state === undefined) continue;
    const group = typeof item.group_id === "string" ? (groups.get(item.group_id) ?? null) : null;
    const service =
      (group === null || !ignored.has(group)) &&
      (services.size === 0 || (group !== null && services.has(group)));
    if (!service && !locations.some((code) => isLocation(name, code))) continue;
    components.push({ id: item.id.slice(0, 64), name, group, state });
    if (components.length >= LIMITS.components) break;
  }
  return components;
}

function statuspageImpact(item: Json, kind: ProviderEventKind): ProviderImpact {
  if (kind === "maintenance") return "maintenance";
  return (typeof item.impact === "string" ? STATUSPAGE_IMPACTS[item.impact] : undefined) ?? "none";
}

function statuspageEvent(item: Json, kind: ProviderEventKind, host: string): ParsedEvent | null {
  if (typeof item.id !== "string") return null;
  const title = cleanText(item.name, LIMITS.title);
  const startedAt =
    kind === "maintenance"
      ? (timestamp(item.scheduled_for) ?? timestamp(item.started_at))
      : (timestamp(item.started_at) ?? timestamp(item.created_at));
  if (title === null || startedAt === null) return null;
  const status = eventStatus(item.status);
  const update = latestUpdate(records(item.incident_updates), ["display_at", "created_at"], "body");
  return {
    id: item.id.slice(0, 64),
    kind,
    title,
    impact: statuspageImpact(item, kind),
    status,
    // Statuspage links to an incident on the provider's page or through its stspg.io short links.
    url: providerLink(item.shortlink, [host, "stspg.io"]),
    startedAt,
    scheduledUntil: kind === "maintenance" ? timestamp(item.scheduled_until) : null,
    endedAt: status === "resolved" || status === "completed" ? timestamp(item.resolved_at) : null,
    latestUpdate: update?.text ?? null,
    latestUpdateAt: update?.at ?? null,
    components: names(records(item.components), "name"),
    locations: [],
  };
}

/**
 * Reads a Statuspage `summary.json`: the services' states and those of the data centres in
 * `locations` (codes such as "SYD"), unresolved incidents, and maintenance that affects one of them
 * or names no component. Null when it isn't a summary at all.
 */
export function parseStatuspage(
  body: unknown,
  feed: FeedDefinition,
  host: string,
  locations: readonly string[] = [],
): ParsedFeed | null {
  if (!isRecord(body) || !Array.isArray(body.components)) return null;
  const components = statuspageComponents(body, feed, locations);
  const kept = new Set(components.map((component) => component.name));
  const events: ParsedEvent[] = [];
  const sources: [unknown, ProviderEventKind][] = [
    [body.incidents, "incident"],
    [body.scheduled_maintenances, "maintenance"],
  ];
  for (const [list, kind] of sources) {
    for (const item of records(list)) {
      if (events.length >= LIMITS.events) break;
      const event = statuspageEvent(item, kind, host);
      if (event === null) continue;
      // Cloudflare schedules maintenance in some data centre nearly every day; only those on a
      // service or a watched data centre count.
      const touchesService =
        event.components.length === 0 || event.components.some((name) => kept.has(name));
      if (kind === "maintenance" && !touchesService) continue;
      events.push(event);
    }
  }
  return { components, events };
}

function googleEvent(item: Json, host: string, since: number): ParsedEvent | null {
  if (typeof item.id !== "string") return null;
  const title = cleanText(item.external_desc, LIMITS.title);
  const startedAt = timestamp(item.begin);
  if (title === null || startedAt === null) return null;
  const endedAt = timestamp(item.end);
  if (endedAt !== null && Date.parse(startedAt) < since) return null;
  const update = isRecord(item.most_recent_update)
    ? latestUpdate([item.most_recent_update], ["when", "created"], "text")
    : null;
  const uri =
    typeof item.uri === "string" && /^incidents\/[A-Za-z0-9]+$/.test(item.uri) ? item.uri : null;
  return {
    id: item.id.slice(0, 64),
    kind: "incident",
    title,
    impact:
      (typeof item.severity === "string" ? GOOGLE_IMPACTS[item.severity] : undefined) ?? "none",
    status: endedAt === null ? "ongoing" : "resolved",
    url: uri === null ? null : `https://${host}/${uri}`,
    startedAt,
    scheduledUntil: null,
    endedAt,
    latestUpdate: update?.text ?? null,
    latestUpdateAt: update?.at ?? null,
    components: names(records(item.affected_products), "title"),
    locations: names(
      [
        ...records(item.currently_affected_locations),
        ...records(item.previously_affected_locations),
      ],
      "id",
    ),
  };
}

/**
 * Reads Google Cloud's `incidents.json`: incidents that are open or began within the retention
 * period. Google Cloud publishes no component states. Null when it isn't an incident list.
 */
export function parseGoogleCloud(body: unknown, host: string, now: number): ParsedFeed | null {
  if (!Array.isArray(body)) return null;
  const since = now - PROVIDER_EVENT_RETENTION_DAYS * 86_400_000;
  const events: ParsedEvent[] = [];
  for (const item of records(body)) {
    if (events.length >= LIMITS.events) break;
    const event = googleEvent(item, host, since);
    if (event !== null) events.push(event);
  }
  return { components: [], events };
}
