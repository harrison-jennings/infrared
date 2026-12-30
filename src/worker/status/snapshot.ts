import type { IncidentUpdateView, MonitorStats } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type {
  PublicComponent,
  PublicDay,
  PublicGroup,
  PublicIncident,
  PublicMaintenance,
  PublicSnapshot,
  PublicState,
} from "../../shared/status";
import type { PublicListing, StatusPageSettings } from "../../shared/topology";
import type { IncidentSpan } from "../db/incidents";
import { coveredMinutes } from "../api/stats";

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** A monitor on the status page, in topology order. */
export interface ListedMonitor {
  monitorId: string;
  listing: PublicListing;
  icon: string | null;
}

export interface SnapshotSource {
  now: number;
  settings: StatusPageSettings;
  listed: readonly ListedMonitor[];
  /** Each listed monitor's stored runtime state; absent if it has never been checked. */
  states: ReadonlyMap<string, RuntimeState>;
  /** Monitors with an open incident. */
  openIncidents: ReadonlySet<string>;
  /** Monitors in a maintenance window now. */
  inMaintenance: ReadonlySet<string>;
  /** Each listed monitor's days, oldest first, and its availability over them. */
  history: ReadonlyMap<string, { days: PublicDay[]; uptime: number | null }>;
  incidents: readonly {
    monitorId: string;
    openedAt: string;
    recoveredAt: string | null;
    /** Every update and note; notes are dropped here. */
    updates: readonly IncidentUpdateView[];
  }[];
  maintenance: readonly {
    title: string;
    note: string | null;
    startsAt: string;
    endsAt: string;
    monitorIds: readonly string[];
  }[];
}

/**
 * The public state: an open incident is an outage, a window is maintenance, a monitor never
 * checked has no data, and anything else (suspect included) is operational.
 */
export function publicState(
  stored: RuntimeState | undefined,
  open: boolean,
  inMaintenance: boolean,
): PublicState {
  if (open) return "outage";
  if (inMaintenance) return "maintenance";
  if (stored === undefined || stored === "unknown") return "none";
  return "operational";
}

/** The page's time zone's offset from UTC in minutes at `at`, such as 660 for AEDT. */
export function zoneOffsetMinutes(timeZone: string, at: number): number {
  const name =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(new Date(at))
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (match === null) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -minutes : minutes;
}

/** The share of `observed` minutes not down, or null when nothing was observed. */
function availability(down: number, observed: number): number | null {
  return observed <= 0 ? null : Math.max(0, Math.min(1, 1 - down / observed));
}

/**
 * Days from the private 90-day stats, which slice by the page's time zone. A day with no checks
 * has no data. `offset` is the zone's offset, used to name each day by its local date.
 */
export function daysFromStats(stats: MonitorStats, now: number, offset: number): PublicDay[] {
  return stats.buckets.map((bucket) => {
    const start = Date.parse(bucket.start);
    const elapsed = Math.min(DAY_MINUTES, Math.max(0, (now - start) / MINUTE_MS));
    return {
      date: new Date(start + offset * MINUTE_MS).toISOString().slice(0, 10),
      availability:
        bucket.checks === 0
          ? null
          : availability(bucket.downMinutes, elapsed - bucket.maintenanceMinutes),
      downMinutes: Math.round(bucket.downMinutes),
      maintenanceMinutes: Math.round(bucket.maintenanceMinutes),
    };
  });
}

/**
 * Today's figures brought up to `now` from its incidents and windows, between the history's
 * 15-minute rebuilds. A day without data stays without until the monitor has been checked.
 */
export function refreshToday(
  day: PublicDay,
  dayStart: number,
  now: number,
  incidents: readonly IncidentSpan[],
  maintenance: readonly IncidentSpan[],
  checked: boolean,
): PublicDay {
  const inMaintenance = coveredMinutes(maintenance, dayStart, now);
  const down = Math.max(
    0,
    coveredMinutes([...incidents, ...maintenance], dayStart, now) - inMaintenance,
  );
  const observed = (now - dayStart) / MINUTE_MS - inMaintenance;
  return {
    date: day.date,
    availability: day.availability === null && !checked ? null : availability(down, observed),
    downMinutes: Math.round(down),
    maintenanceMinutes: Math.round(inMaintenance),
  };
}

/**
 * Builds the public snapshot. Only the fields of PublicSnapshot are copied across, by name: no ID,
 * URL, failure reason or note can reach it. Components keep topology order; a group sits where its
 * first component does, and a component without a group stands alone.
 */
export function buildSnapshot(source: SnapshotSource): PublicSnapshot {
  const groups: PublicGroup[] = [];
  const built = new Map<string, PublicComponent>();
  const byName = new Map<string, PublicGroup>();
  for (const monitor of source.listed) {
    const history = source.history.get(monitor.monitorId);
    const component: PublicComponent = {
      name: monitor.listing.name,
      link: monitor.listing.link,
      icon: monitor.icon,
      state: publicState(
        source.states.get(monitor.monitorId),
        source.openIncidents.has(monitor.monitorId),
        source.inMaintenance.has(monitor.monitorId),
      ),
      uptime: history?.uptime ?? null,
      days: (history?.days ?? []).map((day) => ({
        date: day.date,
        availability: day.availability,
        downMinutes: day.downMinutes,
        maintenanceMinutes: day.maintenanceMinutes,
      })),
    };
    const groupName = monitor.listing.group;
    const existing = groupName === null ? undefined : byName.get(groupName);
    if (existing === undefined) {
      const group: PublicGroup = { name: groupName, components: [component] };
      groups.push(group);
      if (groupName !== null) byName.set(groupName, group);
    } else {
      existing.components.push(component);
    }
    built.set(monitor.monitorId, component);
  }
  // Positions count through groups in display order, which can differ from topology order.
  const order = groups.flatMap((group) => group.components);
  const indexOf = new Map<string, number>();
  for (const [monitorId, component] of built) indexOf.set(monitorId, order.indexOf(component));

  const incidents: PublicIncident[] = source.incidents
    .filter((incident) => indexOf.has(incident.monitorId))
    .map((incident) => ({
      component: indexOf.get(incident.monitorId) ?? 0,
      startedAt: incident.openedAt,
      resolvedAt: incident.recoveredAt,
      updates: incident.updates
        .filter((update) => update.kind === "update" && update.status !== null)
        .map((update) => ({
          status: update.status ?? "investigating",
          message: update.message,
          at: update.createdAt,
        }))
        .reverse(),
    }))
    .sort((a, b) => {
      if ((a.resolvedAt === null) !== (b.resolvedAt === null))
        return a.resolvedAt === null ? -1 : 1;
      return b.startedAt.localeCompare(a.startedAt);
    });

  const maintenance: PublicMaintenance[] = source.maintenance
    .map((window) => ({
      title: window.title,
      note: window.note,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      components: window.monitorIds
        .map((id) => indexOf.get(id))
        .filter((at): at is number => at !== undefined)
        .sort((a, b) => a - b),
    }))
    .filter((window) => window.components.length > 0)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return {
    version: 1,
    generatedAt: new Date(source.now).toISOString(),
    page: {
      title: source.settings.title,
      link: source.settings.link,
      icon: source.settings.icon,
      timeZone: source.settings.timeZone,
      profiles: source.settings.profiles.map((profile) => ({
        platform: profile.platform,
        url: profile.url,
      })),
    },
    groups,
    incidents,
    maintenance,
  };
}
