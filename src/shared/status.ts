import type { UpdateStatus } from "./api";
import type { ProfilePlatform } from "./topology";

/**
 * The public status snapshot: everything the public status page shows, and nothing else. The
 * monitoring cycle builds it from an allowlist (src/worker/status/snapshot.ts) and writes it to KV;
 * the status Worker only reads it. It never holds monitored URLs or hostnames (unless chosen as a
 * public name or link), monitor or incident IDs, failure reasons, status codes, response times,
 * check counts, internal notes, email delivery or anything about the topology.
 */

/** The KV key the status Worker reads. */
export const SNAPSHOT_KEY = "snapshot";

/** The status page shows a stale notice when the snapshot is older than this. */
export const SNAPSHOT_STALE_MS = 5 * 60_000;

/** How far back daily bars go, and how far back past incidents are listed. */
export const PUBLIC_HISTORY_DAYS = 90;
export const PUBLIC_INCIDENT_DAYS = 14;

/**
 * A component's state as the public sees it. A suspect monitor reads operational: one failed check
 * isn't confirmed. `none` is a monitor that hasn't been checked yet.
 */
export type PublicState = "operational" | "outage" | "maintenance" | "none";

/** One day, midnight to midnight in the page's time zone. */
export interface PublicDay {
  /** YYYY-MM-DD. */
  date: string;
  /** Share of the observed time not in an incident, maintenance left out; null without data. */
  availability: number | null;
  downMinutes: number;
  maintenanceMinutes: number;
}

export interface PublicComponent {
  name: string;
  link: string | null;
  /** Path of the site icon the status Worker serves, or null. */
  icon: string | null;
  state: PublicState;
  /** Availability over the days with data; null without any. */
  uptime: number | null;
  /** Oldest first, ending today. */
  days: PublicDay[];
}

export interface PublicGroup {
  /** Null for a component that stands alone. */
  name: string | null;
  components: PublicComponent[];
}

export interface PublicUpdate {
  status: UpdateStatus;
  message: string;
  at: string;
}

export interface PublicIncident {
  /** The component's position counting through every group in order, from 0. */
  component: number;
  startedAt: string;
  /** Null while it's still open. */
  resolvedAt: string | null;
  /** Written updates only, newest first. */
  updates: PublicUpdate[];
}

export interface PublicMaintenance {
  title: string;
  note: string | null;
  startsAt: string;
  endsAt: string;
  /** Positions of the components it covers, as for incidents. */
  components: number[];
}

export interface PublicSnapshot {
  version: 1;
  generatedAt: string;
  page: {
    title: string;
    link: string | null;
    icon: string | null;
    timeZone: string;
    profiles: { platform: ProfilePlatform; url: string }[];
  };
  groups: PublicGroup[];
  /** Open ones, then those started in the last 14 days, newest first. */
  incidents: PublicIncident[];
  /** Upcoming, in progress and ended in the last 14 days, earliest first. */
  maintenance: PublicMaintenance[];
}
