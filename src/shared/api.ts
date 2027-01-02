/** Response contracts shared by the Worker API and the web client. */

import type { ResourceType, RunRecord, RunState } from "./records";
import type { BudgetProjection, PAID_INCLUDED, RESEND_FREE, SAFEGUARDS } from "./budget";
import type { ConnectorId, ConnectorManifest } from "./connectors";
import type {
  FeedProblem,
  ProviderEventKind,
  ProviderId,
  ProviderImpact,
  ProviderMark,
  ShownComponentState,
} from "./providers";
import type { CertificateWarning } from "./certificates";
import type { DomainWarning } from "./domains";
import type { HeartbeatRunState } from "./heartbeats";
import type { RuntimeState } from "./state";
import type {
  Assertion,
  IncidentPolicy,
  Marketplace,
  ToolMark,
  TopologyEdge,
  TopologyNode,
} from "./topology";

export interface HealthResponse {
  status: "ok" | "degraded";
  database: "ok" | "unavailable";
}

export interface ErrorResponse {
  error:
    | "not_found"
    | "invalid_window"
    | "unauthorized"
    | "forbidden"
    | "invalid_request"
    | "conflict"
    | "rate_limited"
    | "internal_error";
  /** For `rate_limited`: when another request will be accepted. */
  retryAfterSeconds?: number;
}

export type FailureReason =
  | "timeout"
  | "network_error"
  | "unexpected_status"
  | "assertion_failed"
  | "redirect_limit"
  | "unsafe_redirect"
  | "internal_error"
  /** A heartbeat's run didn't report `passed` within its grace. Heartbeat incidents only. */
  | "missed"
  /** A heartbeat's run reported `failed`. Heartbeat incidents only. */
  | "reported_failure";

/** One stored check result. Response bodies and headers are never stored. */
export interface CheckRecord {
  /** Scheduled minute of the cycle in UTC, for example 2026-11-21T08:15Z. */
  runId: string;
  checkedAt: string;
  outcome: "success" | "failure";
  failureReason: FailureReason | null;
  statusCode: number | null;
  latencyMs: number | null;
  assertionPassed: boolean | null;
  finalHost: string | null;
}

/** A monitor's runtime state. Monitors that have never been checked are `unknown`. */
export interface MonitorStateView {
  runtimeState: RuntimeState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  /** When the runtime state last changed; null if never checked. */
  since: string | null;
  /** In outage, with at least one successful check towards recovery. */
  recovering: boolean;
  lastFailureReason: FailureReason | null;
  openIncidentId: string | null;
  /** The maintenance window the monitor is in now, if any. */
  maintenance: MaintenanceRef | null;
}

/** A maintenance window in progress, as a monitor's state shows it. */
export interface MaintenanceRef {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** Scheduled "until I end it"; `endsAt` is then its 24-hour limit. */
  openEnded: boolean;
}

export type MaintenanceStatus = "upcoming" | "active" | "completed";

export interface MaintenanceWindowView {
  id: string;
  title: string;
  note: string | null;
  startsAt: string;
  endsAt: string;
  /** When it was planned to end; later than `endsAt` when it was ended early. */
  plannedEndsAt: string;
  openEnded: boolean;
  status: MaintenanceStatus;
  monitorIds: string[];
}

/** Windows in progress and upcoming, then completed ones from the last 90 days, newest first. */
export interface MaintenanceResponse {
  windows: MaintenanceWindowView[];
}

/** Scheduling or editing a window. */
export interface MaintenanceRequest {
  title: string;
  note: string | null;
  /** Null starts it now. */
  startsAt: string | null;
  /** Null runs it until it's ended, for at most 24 hours. */
  minutes: number | null;
  monitorIds: string[];
}

export interface ExtendMaintenanceRequest {
  minutes: number;
}

/** The limits a window must keep to. */
export const MAINTENANCE_LIMITS = {
  titleLength: 120,
  noteLength: 500,
  minMinutes: 5,
  /** Also how long a window "until I end it" lasts at most. */
  maxMinutes: 24 * 60,
  /** How far ahead a window may start. */
  maxDaysAhead: 90,
  /** Windows in progress or upcoming at once. */
  maxOpenWindows: 50,
} as const;

export interface MonitorSummary {
  id: string;
  label: string;
  project: string;
  /** The project's label, or its ID if it is no longer in the topology. */
  projectLabel: string;
  /** The project's site icon path, or null. */
  icon: string | null;
  url: string;
  enabled: boolean;
  state: MonitorStateView;
  latestCheck: CheckRecord | null;
}

export interface MonitorDetail extends MonitorSummary {
  intervalSeconds: number;
  timeoutMs: number;
  assertion: Assertion;
  incidentPolicy: IncidentPolicy;
  /** The listed domain its host is on; null when none is listed for it. */
  domain: HostDomainView | null;
  /** Its HTTPS host's certificate; null for an address no public certificate names. */
  certificate: CertificateView | null;
}

export const CHECK_WINDOWS = ["1h", "24h"] as const;
export type CheckWindow = (typeof CHECK_WINDOWS)[number];

export const STATS_WINDOWS = ["1h", "24h", "7d", "30d", "90d"] as const;
export type StatsWindow = (typeof STATS_WINDOWS)[number];

/**
 * One slice of a window: a minute in the 1-hour view, 15 minutes in the 24-hour view, 2 hours in the
 * 7-day view. Response times count passing checks only and are estimates beyond the 1-hour view.
 */
export interface StatsBucket {
  /** Start of the slice, in run ID form. */
  start: string;
  minutes: number;
  checks: number;
  failures: number;
  medianMs: number | null;
  p95Ms: number | null;
  /** The slice's most recent failure. */
  lastFailure: { reason: FailureReason; statusCode: number | null } | null;
  /** Minutes of the slice with an incident open, outside maintenance, to a tenth of a minute. */
  downMinutes: number;
  /** Minutes of the slice in maintenance, to a tenth of a minute. */
  maintenanceMinutes: number;
}

export interface MonitorStats {
  monitorId: string;
  checks: number;
  failures: number;
  /** Share of checks that passed, from 0 to 1; null when nothing was checked. */
  uptime: number | null;
  /**
   * Share of the time not in an incident, from 0 to 1, counted from the monitor's first check in the
   * window and leaving out maintenance; null when nothing was checked. Kinder than `uptime`, which
   * counts single failed checks.
   */
  availability: number | null;
  /** Minutes in an incident during the window, outside maintenance, to a tenth of a minute. */
  downMinutes: number;
  /** Minutes in maintenance during the window, which availability leaves out. */
  maintenanceMinutes: number;
  /** Incidents open at any point during the window. */
  incidents: number;
  medianMs: number | null;
  p95Ms: number | null;
  /** Oldest first. Slices with no checks have `checks: 0`. */
  buckets: StatsBucket[];
}

export interface MonitorStatsResponse {
  window: StatsWindow;
  /** The cycle the window ends at: the last completed one, or the current minute before any. */
  end: string;
  /** Every enabled monitor, in topology order. */
  monitors: MonitorStats[];
}

export interface MonitorStatsDetail extends MonitorStats {
  window: StatsWindow;
  end: string;
  /** Up to 8 of the window's failed checks, most recent first. */
  recentFailures: CheckRecord[];
}

export interface MonitorChecksResponse {
  monitorId: string;
  window: CheckWindow;
  /** Oldest first. */
  checks: CheckRecord[];
}

export interface IncidentRecord {
  id: string;
  monitorId: string;
  status: "open" | "recovered";
  openedAt: string;
  openingRunId: string;
  firstFailureRunId: string;
  openingReason: FailureReason;
  recoveredAt: string | null;
  recoveryRunId: string | null;
}

export interface IncidentSummary extends IncidentRecord {
  /** A failure drill's incident, shown only while its drill runs. */
  drill: boolean;
  /**
   * What it's about: a monitor's checks, or a heartbeat's runs (its `monitorId` is then the
   * heartbeat's ID, and `host` is null).
   */
  kind: "monitor" | "heartbeat";
  /** The monitor's or heartbeat's current label, or its ID if it is no longer in the topology. */
  monitorLabel: string;
  /** The monitored hostname, or null if the monitor is no longer in the topology. */
  host: string | null;
  /** The monitor's project, for a link to its page; null for a drill or a monitor no longer there. */
  project: string | null;
  /** The monitor's project label, or null if it is no longer in the topology. */
  projectLabel: string | null;
  /** The project's site icon path, or null. */
  icon: string | null;
  /** How each of the incident's emails went; `recovery` is null while the incident is open. */
  emails: { alert: AlertDelivery; recovery: AlertDelivery | null };
  /** The most recent written update, never a note; null when none has been written. */
  latestUpdate: LatestIncidentUpdate | null;
  /** How many updates have been written, not counting notes. */
  updateCount: number;
}

/** Where an incident stands, in the words of whoever is fixing it. */
export type UpdateStatus = "investigating" | "identified" | "monitoring" | "resolved";

/**
 * - `update`: has a status, and is meant for the public status page.
 * - `note`: has no status, and is never public.
 */
export type IncidentUpdateKind = "update" | "note";

export interface IncidentUpdateView {
  id: string;
  kind: IncidentUpdateKind;
  /** Null for a note. */
  status: UpdateStatus | null;
  /** Plain text. */
  message: string;
  createdAt: string;
  /** When it was last edited; null if never. */
  editedAt: string | null;
}

export interface LatestIncidentUpdate {
  status: UpdateStatus;
  message: string;
  createdAt: string;
}

/** Writing an update or a note. A note has no status. */
export interface IncidentUpdateRequest {
  kind: IncidentUpdateKind;
  status: UpdateStatus | null;
  message: string;
}

/** Editing one. Its kind can't change, so a note's status stays null. */
export interface EditIncidentUpdateRequest {
  status: UpdateStatus | null;
  message: string;
}

/** The limits updates and notes keep to. */
export const INCIDENT_UPDATE_LIMITS = {
  messageLength: 1000,
  /** Updates and notes on one incident, together. */
  maxPerIncident: 200,
} as const;

/**
 * How an incident email went, across every recipient: the best of `opened`, `delivered` and `sent`
 * (Resend's delivery events, when its webhook is set up), otherwise `pending`, `bounced`, `failed`
 * or `suppressed`; `none` when no email was queued, for example because no recipients are set up.
 */
export type AlertDelivery =
  "opened" | "delivered" | "sent" | "pending" | "bounced" | "failed" | "suppressed" | "none";

export interface OpenIncidentSummary extends IncidentSummary {
  /** The same as `emails.alert`. */
  alert: AlertDelivery;
}

export interface IncidentsResponse {
  /** Newest first. */
  open: OpenIncidentSummary[];
  /** Recovered incidents opened in the last 90 days, newest first, at most 500. */
  recovered: IncidentSummary[];
}

export interface IncidentEventRecord {
  occurredAt: string;
  type: "opened" | "recovered";
  summary: string;
  runId: string;
}

/** Alert delivery metadata. Recipient addresses and provider message IDs are never exposed. */
export interface NotificationRecord {
  event: "opened" | "recovered";
  /** Position of the recipient in the configured list. */
  recipientSlot: number;
  /** The recipient's label when the email was queued, such as "Personal inbox"; never an address. */
  recipientLabel: string | null;
  status: "pending" | "sent" | "failed" | "suppressed";
  /** The best delivery state, combining `status` with Resend's delivery events. */
  delivery: Exclude<AlertDelivery, "none">;
  attempts: number;
  createdAt: string;
  attemptedAt: string | null;
  sentAt: string | null;
  /** A normalised code such as `daily_cap` or a provider error name; never error text. */
  failureCode: string | null;
  /** When Resend reported the email delivered, first opened or bounced. */
  deliveredAt: string | null;
  openedAt: string | null;
  bouncedAt: string | null;
}

/** Another monitor whose incident overlapped this one. */
export interface OverlappingIncident {
  incidentId: string;
  monitorId: string;
  host: string | null;
  icon: string | null;
}

/**
 * How far an incident spread: alone; together with other monitors that share a repository, platform
 * or domain (each set only when every affected monitor shares it); or across every monitor, which
 * points to infrared or its network rather than the sites.
 */
export interface IncidentScope {
  kind: "alone" | "together" | "everything";
  others: OverlappingIncident[];
  /** Other enabled monitors that kept passing. */
  passing: number;
  shared: { repository: string | null; platform: string | null; domain: string | null };
}

/** A place to look next, along the endpoint's path in the topology. */
export interface IncidentLink {
  kind: "logs" | "crons" | "deploys" | "commits" | "site";
  /** For a platform mark: workers, cloudflare, actions, github or site. */
  mark: "workers" | "cloudflare" | "actions" | "github" | "site";
  label: string;
  detail: string;
  url: string;
}

/** A provider event that overlapped an incident, on something its endpoint runs on. */
export interface IncidentProviderEvent extends ProviderEventView {
  provider: ProviderId;
  name: string;
  host: string;
  /** A built-in provider's mark, or null for a declared one. */
  mark: ProviderMark | null;
  endedAt: string | null;
  /** The components on the endpoint's path it affected, by the provider's names. */
  pathComponents: string[];
}

/**
 * A deploy on an incident's path while it was happening: a pipeline run (a delivery's deploy) or
 * a deployment Cloudflare saw that no pipeline run made (a dashboard deploy, a rollback, a rebuild).
 */
export type IncidentDeployView =
  | {
      kind: "run";
      node: string;
      label: string;
      /** The pipeline, as the map names it: "Workers Builds", or its tool's name: "GitLab CI". */
      platform: string;
      /** The tool's mark, for a pipeline infrared has no name for; null otherwise. */
      mark: ToolMark | null;
      /** The runtime it deploys, by label. */
      runtime: string | null;
      run: RunView;
      /** What the runtime was on before: the delivery's previous passed deploy. */
      previous: { sha: string | null; at: string } | null;
    }
  | {
      kind: "deployment";
      node: string;
      label: string;
      deployment: RuntimeDeploymentView;
      previous: { sha: string | null; version: string; at: string } | null;
    };

/** Deploys on an incident's path, and what each runtime on it served when it opened. */
export interface IncidentDeploysView {
  /** The endpoint's project, for links to a change. */
  project: string;
  from: string;
  to: string;
  /** Oldest first. */
  deploys: IncidentDeployView[];
  /** Each runtime on the path that a connector reads, with what it served when the incident opened. */
  serving: {
    node: string;
    label: string;
    sha: string | null;
    version: string | null;
    at: string;
  }[];
  /** The window is older than the 90 days records are kept. */
  expired: boolean;
}

/**
 * What providers reported while an incident was happening, from 30 minutes before it opened until
 * it recovered: overlap, never cause. It also says what was checked, and when that check is
 * incomplete: feeds that couldn't be read, reading that began later, or events no longer kept.
 */
export interface IncidentProvidersView {
  from: string;
  to: string;
  events: IncidentProviderEvent[];
  /** Each provider on the endpoint's path, with the components checked. */
  checked: { provider: ProviderId; name: string; components: string[] }[];
  /** Stretches within the period when a checked provider's feed couldn't be read. */
  unread: { provider: ProviderId; name: string; from: string; to: string | null }[];
  /** When the checked feeds were first read, if that was after the period began. */
  readingSince: string | null;
  /** The period ended more than 90 days ago, so events from then are no longer kept. */
  expired: boolean;
}

export interface IncidentDetail extends IncidentSummary {
  /** Oldest first. */
  events: IncidentEventRecord[];
  notifications: NotificationRecord[];
  /** Checks from the first failure to recovery (or now), oldest first. */
  checks: CheckRecord[];
  /** True when older checks were omitted; the most recent 1,440 are returned. */
  checksTruncated: boolean;
  /** Up to 12 checks before the first failure and after recovery, oldest first. */
  before: CheckRecord[];
  after: CheckRecord[];
  /** Null when the monitor is no longer in the topology. */
  scope: IncidentScope | null;
  links: IncidentLink[];
  /**
   * The listed domain the monitor's host is on, as last read; null for a heartbeat's incident or a
   * host on no listed domain. Shown when checks failed to connect.
   */
  domain: HostDomainView | null;
  /** The monitor's HTTPS host's certificate, as last read; null otherwise. Shown alongside it. */
  certificate: CertificateView | null;
  /** The monitor's incident policy and timeout, for explaining when it opened and recovers. */
  policy: { failuresToOpen: number; successesToRecover: number; timeoutMs: number } | null;
  /** Updates and notes, oldest first. */
  updates: IncidentUpdateView[];
  /** Null for a drill, or when the monitor is no longer in the topology. */
  providers: IncidentProvidersView | null;
  /** Deploys on the endpoint's path at the time; null for a drill or an endpoint nothing reads. */
  deploys: IncidentDeploysView | null;
  /**
   * Whether the monitor appears on the public status page, so its updates are public. Always false
   * until monitors can be made public.
   */
  onStatusPage: boolean;
  /** A heartbeat's incident: the heartbeat and its runs. Null for a monitor's. */
  heartbeat: HeartbeatIncidentView | null;
}

/** What a heartbeat's incident page shows in place of checks. */
export interface HeartbeatIncidentView {
  id: string;
  label: string;
  /** The node it hangs beneath, and what that runs on: "atlas · Cloudflare Worker". */
  node: string;
  runsOn: string | null;
  cron: string | null;
  timezone: string | null;
  everyMinutes: number | null;
  graceMinutes: number;
  failuresToOpen: number;
  successesToRecover: number;
  /** Its runs up to the one that recovered it (or the newest), oldest first, at most 14. */
  runs: HeartbeatRunView[];
  /** When its next run is due, while the incident is open. */
  nextDue: string | null;
  /** Its reporter, when it last had a report accepted, and its last refusal (never what it sent). */
  reporter: {
    id: string;
    label: string;
    lastAcceptedAt: string | null;
    lastRefusal: { reason: ReportRefusal; at: string } | null;
  };
}

export interface LastCycleView {
  runId: string;
  completedAt: string;
  checked: number;
  failed: number;
  /** Every checked monitor failed the same way: possibly a problem on infrared's side. */
  observerSuspect: boolean;
}

/**
 * - `disabled`: MONITORING_ENABLED is not "true".
 * - `never_run`: no cycle has completed yet.
 * - `stale`: no cycle has completed within two intervals (plus a grace period).
 * - `healthy`: cycles are completing on schedule.
 */
export type SchedulerStatus = "disabled" | "never_run" | "stale" | "healthy";

/** Where this instance runs. Previews use sample data and never run checks. */
export type Environment = "production" | "preview" | "development";

export interface SummaryResponse {
  environment: Environment;
  /** The name the interface greets, from DISPLAY_NAME; null when unset. */
  displayName: string | null;
  monitoring: "enabled" | "disabled";
  scheduler: SchedulerStatus;
  lastCycle: LastCycleView | null;
  monitors: {
    total: number;
    enabled: number;
    /** Counts of enabled monitors by runtime state. */
    byState: Record<RuntimeState, number>;
  };
  openIncidents: number;
  /** The failure drill, while one runs: shown across the app, and counted only until it ends. */
  drill: {
    active: boolean;
    failing: boolean;
    startedAt: string | null;
    openIncidentId: string | null;
  };
}

/** A provider incident or maintenance, as the provider wrote it. */
export interface ProviderEventView {
  kind: ProviderEventKind;
  title: string;
  impact: ProviderImpact;
  /** The provider's status word, such as "identified" or "in_progress". */
  status: string;
  /** The event on the provider's status page. */
  url: string | null;
  startedAt: string;
  /** When a maintenance is planned to end. */
  scheduledUntil: string | null;
  latestUpdate: string | null;
  latestUpdateAt: string | null;
  /** Affected components, by the provider's names. */
  components: string[];
}

/** One provider infrared itself depends on, for the System page. */
export interface ProviderDependencyView {
  provider: ProviderId;
  name: string;
  mark: ProviderMark;
  usedFor: string;
  /** The worst of its components. Unknown when the feed hasn't been read for 15 minutes. */
  state: ShownComponentState;
  components: { name: string; state: ShownComponentState }[];
  /** Open incidents and maintenance in progress on these components, or naming none. */
  events: ProviderEventView[];
}

/** A connector's manifest, with the hosts it reads in this install. */
/** How a connector with a credential is doing: set up, stopped, and when it last read. */
export interface ConnectorStatusView {
  /** Whether the App's sign-in settings are set; always "off" in Previews, which have no secrets. */
  app: "off" | "on";
  /** Whether the webhook's secret is set. */
  webhook: "off" | "on";
  /** A fixed template that stopped the connector, such as a credential guard finding. */
  problem: string | null;
  /** When the last reconcile finished, and when one last read every repository. */
  attemptedAt: string | null;
  lastReadAt: string | null;
  lastWebhookAt: string | null;
  /** Each repository the topology reads, with a fixed template when its last read failed. */
  repositories: { repository: string; problem: string | null }[];
}

/** The Cloudflare connector's status, for the System page. */
export interface CloudflareStatusView {
  /** Whether the token is set; always "off" in Previews, which have no secrets. */
  token: "off" | "on";
  /** A fixed template that stopped the connector: the token, or a credential guard finding. */
  problem: string | null;
  lastReadAt: string | null;
  /** When the guard last checked the token completely and found it no broader than the manifest. */
  guardCheckedAt: string | null;
  /** Each Worker the topology reads, with a fixed template when its last read failed. */
  workers: { worker: string; problem: string | null }[];
}

/** The listings connector's status: its last full read, and each listing's last read. */
export interface ListingsStatusView {
  lastReadAt: string | null;
  /** Each listing node, by its label and marketplace, with a fixed template when its read failed. */
  listings: { node: string; label: string; marketplace: string; problem: string | null }[];
}

/**
 * One source's last read: a domain's DNS or its registry's RDAP server, or a host's certificate
 * from Cert Spotter.
 */
export interface DomainSourceView {
  /** When it last answered; null until it has. */
  readAt: string | null;
  /** When it was last asked, whether or not it answered; null until it has been. */
  attemptedAt: string | null;
  /**
   * A fixed template from its last try, such as "DNS read failed · HTTP 503"; null when it
   * answered. A failed try is retried within the hour, and the last answer stands meanwhile.
   */
  problem: string | null;
  /**
   * Not answered for two of its reads (12 hours for DNS, 2 days for registration and
   * certificates), or never.
   */
  stale: boolean;
}

/** A monitored HTTPS host's certificate, as Certificate Transparency last showed it. */
export interface CertificateView {
  host: string;
  /**
   * The unexpired certificate covering it that expires last, as last found; it stays once
   * expired until a newer one is found. Null until one has been.
   */
  certificate: {
    notBefore: string;
    notAfter: string;
    /** The issuer's short name, such as "Google Trust Services". */
    issuer: string;
    issuerDn: string | null;
    /** The names it covers, the host's own first. */
    names: string[];
  } | null;
  /** Whether the last answer held a certificate covering the host; null before one. */
  found: boolean | null;
  read: DomainSourceView;
  /** Set while renewal is overdue or it has expired. */
  warning: CertificateWarning | null;
}

/** The certificates connector's own state. */
export interface CertificatesStatusView {
  /** Whether CERTSPOTTER_API_KEY is set. */
  key: "on" | "off";
  /** Set while Cert Spotter has asked to wait. */
  pausedUntil: string | null;
  hosts: CertificateView[];
}

/** A listed domain on the System page, as last read from DNS and its registry. */
export interface DomainView {
  name: string;
  /** Its enabled monitors' hosts, and whether each had an address at the last read (null before). */
  hosts: { host: string; resolves: boolean | null }[];
  /** Lower case, sorted; null until DNS has answered. */
  nameServers: string[] | null;
  /** When they were first read, and their latest change still kept (90 days). */
  nameServersSince: string | null;
  nameServersChangedAt: string | null;
  dnssec: "signed" | "unsigned" | "broken" | null;
  /** When it expires: as its registry publishes, or as the topology declares when it doesn't. */
  expires: { at: string; source: "registry" | "declared" } | null;
  registrar: string | null;
  /** Status codes as the registry writes them, such as "client hold". */
  statuses: string[];
  dns: DomainSourceView;
  registration: DomainSourceView & { server: string | null };
}

/** The listed domain a monitored host is on, as last read, with what needs attention. */
export interface HostDomainView extends DomainView {
  host: string;
  /** Whether the host had an address at the last DNS read; null before one. */
  resolves: boolean | null;
  /** Most pressing first; empty when nothing needs attention. */
  warnings: DomainWarning[];
}

/** Why a reporter's report was refused once its signature passed. */
export type ReportRefusal = "stale" | "invalid" | "out_of_scope" | "rate" | "cap";

/** A reporter on the System page: its key, what it writes, and how its reports are going. */
export interface ReporterView {
  id: string;
  label: string;
  /** Where it sends reports: the dashboard's address and /hooks/events/{id}. */
  endpoint: string;
  /** The Worker secret that holds its key. */
  secret: string;
  /** Whether that secret is set; while it isn't, the endpoint answers 404. */
  keySet: boolean;
  /** While a previous key is still accepted: when it last signed a report. */
  previousKey: { usedAt: string | null } | null;
  /** Reports accepted per UTC day. */
  dailyCap: number;
  /** The nodes it writes, in topology order. */
  writes: { node: string; label: string; kind: "repository" | "delivery" | "runtime" }[];
  /** The heartbeats whose runs it reports, in topology order. */
  heartbeats: { id: string; label: string }[];
  lastAcceptedAt: string | null;
  /** Its last refusal's reason and time; never what it sent. */
  lastRefusal: { reason: ReportRefusal; at: string } | null;
  /** Its reports today (UTC), by outcome. */
  today: { accepted: number; duplicate: number; refused: number };
}

export type ConnectorView = ConnectorManifest & {
  hosts: string[];
  /** GitHub's status; null for other connectors. */
  status: ConnectorStatusView | null;
  /** Cloudflare's status; null for other connectors. */
  cloudflare: CloudflareStatusView | null;
  /** The listings connector's status; null for other connectors. */
  listings: ListingsStatusView | null;
  /** The certificates connector's status; null for other connectors. */
  certificates: CertificatesStatusView | null;
};

/** One status feed and how its reads are going. */
export interface ProviderFeedView {
  provider: ProviderId;
  name: string;
  host: string;
  /** The connector that reads it. */
  connector: ConnectorId;
  lastReadAt: string | null;
  /** Read successfully within the last 15 minutes. */
  fresh: boolean;
  /** Failed reads in a row. */
  failures: number;
  problem: FeedProblem | null;
  httpStatus: number | null;
}

/**
 * The watchdog ping each completed cycle sends to an outside heartbeat service.
 * - `setup`: `off` without WATCHDOG_URL (and in a Preview), `invalid` when it isn't an https URL.
 * - `service`: the service's name, from the URL's host; the URL itself is a secret.
 * - `last`: the newest ping in the last hour, with its HTTP status (0 when nothing answered).
 */
export interface WatchdogView {
  setup: "off" | "invalid" | "on";
  service: string | null;
  last: { at: string; status: number } | null;
}

/**
 * infrared's release: the running version and, when the daily look at npm found one, a newer
 * release. `check` is `off` when the install turned the look off (updateCheck in infrared.jsonc),
 * and `development` for a build without a release version, which has nothing to compare.
 */
export interface ReleaseView {
  version: string;
  check: "on" | "off" | "development";
  /** A newer release on npm, or null. */
  newer: string | null;
  /** When infrared last looked; null before the first look. */
  checkedAt: string | null;
}

export interface SystemResponse {
  environment: Environment;
  /** The dashboard Worker's name, which also names its Workflows. */
  worker: string;
  version: { id: string; tag: string | null; uploadedAt: string | null };
  release: ReleaseView;
  monitoring: "enabled" | "disabled";
  scheduler: {
    status: SchedulerStatus;
    staleAfterSeconds: number;
    lastCycle: LastCycleView | null;
  };
  topology: {
    hash: string;
    projects: number;
    monitors: number;
    enabledMonitors: number;
    maxEnabledMonitors: number;
  };
  retention: {
    checkResultDays: number;
    checkRollupDays: number;
    notificationDays: number;
    cycleRecordDays: number;
    usageDays: number;
    workflowInstanceSuccessDays: number;
    workflowInstanceErrorDays: number;
    /** Incidents and incident events are kept indefinitely. */
    incidents: "indefinite";
  };
  usage: SystemUsage;
  alerts: AlertChannelView;
  /** Cycles in the last hour, oldest first. Minutes without a record had no cycle. */
  cycles: CycleView[];
  watchdog: WatchdogView;
  drill: DrillView;
  /** Each connector in use, with the hosts it reads. */
  connectors: ConnectorView[];
  /** Each reporter the topology names; empty when nothing reports. */
  reporters: ReporterView[];
  /** Each domain the topology lists; empty when none is. */
  domains: DomainView[];
  providers: {
    dependencies: ProviderDependencyView[];
    feeds: ProviderFeedView[];
    readIntervalMinutes: number;
  };
  lastCleanup: {
    date: string;
    completedAt: string;
    checkResultsDeleted: number;
    rollupsDeleted: number;
    notificationsDeleted: number;
  } | null;
}

/**
 * How a usage line is doing: on track; above the pace the topology implies; heading past infrared's
 * target of 30% of a day's included share (`high`); or, for alert email, at its daily cap
 * (later alerts are held back).
 */
export type UsageStatus = "on_track" | "above_pace" | "high" | "capped";

export interface UsageMeasure {
  used: number;
  /**
   * Where the day is heading: for topology-driven measures, used so far plus the rest of the day at
   * the projected rate; for reads and requests, partly today's pace; for email, the daily cap.
   */
  projected: number;
  /**
   * What the line is measured against: a day's share of what Workers Paid includes each month, or
   * for email, Resend's Free daily limit.
   */
  limit: number;
  basis: "topology" | "pace" | "cap";
  status: UsageStatus;
}

/**
 * Usage infrared counted itself today (UTC), against a day's share of what Workers Paid includes.
 * Not billing data: the included amounts are shared with the account's other Workers.
 */
export interface SystemUsage {
  day: string;
  /** Midnight UTC, or later on the first day infrared counted. */
  since: string;
  cycles: number;
  /** Cycles due between `since` and now. */
  expectedCycles: number;
  checks: number;
  workflowSteps: UsageMeasure;
  /** Worker requests: one Workflow instance a minute, plus the dashboard's API requests. */
  requests: UsageMeasure;
  d1RowsWritten: UsageMeasure;
  d1RowsRead: UsageMeasure;
  alertEmails: UsageMeasure;
}

/** The alert email channel. Recipient addresses are never exposed, only how many there are. */
export interface AlertChannelView {
  /** Off when no recipients are set up, or in a Preview, which never sends email. */
  status: "ready" | "off" | "misconfigured";
  problem:
    "missing_api_key" | "invalid_recipients" | "invalid_sender" | "invalid_dashboard_origin" | null;
  /** The sending address, for example alerts@example.com. */
  from: string | null;
  recipients: number;
  /** Each recipient's label, or "Recipient n" for one without; never an address. */
  recipientLabels: string[];
  /** Whether Resend's delivery webhook is set up, so delivered, opened and bounced are tracked. */
  deliveryEvents: "on" | "off";
  sentToday: number;
  dailyCap: number;
  lastEmail: {
    event: "opened" | "recovered" | "notice";
    status: Exclude<AlertDelivery, "none" | "pending">;
    at: string;
  } | null;
}

/**
 * infrared's built-in failure drill. While it runs, its monitor and incident appear everywhere like
 * any other; once its incident recovers it ends itself and drops out of every instance-wide view.
 */
export interface DrillView {
  /** Whether a drill is running. */
  active: boolean;
  /** Whether its target is failing (between "Simulate incident" and "End simulation"). */
  failing: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Whether a drill can start: it needs room for one more monitor under the absolute limit. */
  available: boolean;
  /** The running drill's incident or, between drills, the last one's. */
  incident: { id: string; openedAt: string; recoveredAt: string | null } | null;
}

export interface DrillRequest {
  /** Start a drill with a failing target, or let the running one recover. */
  action: "simulate" | "end";
}

/** One monitoring cycle, for the cycle-duration chart. */
export interface CycleView {
  runId: string;
  durationMs: number;
  checked: number;
  failed: number;
}

export interface BudgetResponse {
  projection: BudgetProjection;
  /** What Workers Paid includes each month, shared by every Worker on the account. */
  included: typeof PAID_INCLUDED;
  /** Resend's Free plan limits. */
  resendFree: typeof RESEND_FREE;
  safeguards: typeof SAFEGUARDS;
  /** The topology's daily alert email cap. */
  dailyAlertEmailCap: number;
  absoluteMaxEnabledMonitors: number;
}

/** A topology node with the runtime state of its monitor, for monitored endpoints. */
/** How many recent checks the topology returns for each monitored endpoint. */
export const TOPOLOGY_RECENT_CHECKS = 60;

/** One check, reduced to what a history strip needs. */
export interface RecentCheck {
  runId: string;
  outcome: "success" | "failure";
  latencyMs: number | null;
  failureReason: FailureReason | null;
  statusCode: number | null;
}

/** Live check detail for a monitored endpoint, so the canvas can draw it without more requests. */
export interface EndpointChecksView {
  latestCheck: CheckRecord | null;
  /** Up to TOPOLOGY_RECENT_CHECKS of the most recent checks, oldest first. */
  recent: RecentCheck[];
  intervalSeconds: number;
  failuresToOpen: number;
  successesToRecover: number;
}

/** A provider component's state, as a node or data centre shows it. */
export interface ProviderComponentView {
  name: string;
  state: ShownComponentState;
  /** When infrared first saw it in this state, or when its earliest open incident began. */
  since: string | null;
}

/** One provider's status for a node, from its public status page. Context only. */
export interface NodeProviderView {
  provider: ProviderId;
  name: string;
  host: string;
  /** A built-in provider's mark, or null for a declared one. */
  mark: ProviderMark | null;
  /** The worst of the node's components. Unknown when the feed hasn't been read for 15 minutes. */
  state: ShownComponentState;
  components: ProviderComponentView[];
  /** Open incidents and maintenance in progress on these components, newest first. */
  events: ProviderEventView[];
  /** The feed's last good read. */
  readAt: string | null;
}

/**
 * A repository, delivery or runtime node's own status from the delivery records, for its status
 * line. The words are the web's fixed templates; this is only their data. Context only: it never
 * changes a project's state, opens incidents or reaches the public page.
 */
export type ListingState = "matches" | "behind" | "publishing" | "pending" | "unknown";

export type DeliveryLineView =
  /** CI on the default branch's newest commit: the worst of its workflows' latest runs. */
  | { line: "ci"; state: "passed" | "failed" | "running"; branch: string; sha: string }
  /**
   * A post-deploy check whose latest run on the default branch failed, on the commit it checked.
   * Shown unless CI is failing too.
   */
  | { line: "check"; state: "failed"; branch: string; sha: string }
  /** The default branch's newest commit, when no CI gave it a verdict. */
  | { line: "commit"; branch: string; sha: string; at: string }
  /**
   * A delivery's newest deploy. `at` is when it ended, or for one running, when it began. A
   * delivery that publishes listings names the GitHub release its passed run made, as `tag`.
   */
  | {
      line: "deploy";
      state: Exclude<RunState, "skipped">;
      sha: string | null;
      at: string | null;
      tag?: string;
    }
  /**
   * What a runtime is serving: from Cloudflare where its connector reads the Worker (`version`
   * is the Worker version's ID, `sha` its commit when known), else its delivery's newest
   * successful deploy.
   */
  | { line: "version"; sha: string | null; version: string | null; at: string | null }
  /**
   * A listing's live version against its project's newest GitHub release: matching it; publishing,
   * while the run that made it is going; pending, for 30 minutes once it's out and that run has
   * ended; behind it, at once when the listing's own step is known not to have published it; or
   * with no release to compare. `version` is null when the marketplace lists nothing.
   */
  | {
      line: "listing";
      state: ListingState;
      version: string | null;
      release: string | null;
      at: string | null;
    }
  /** Nothing stored for it: records are kept 90 days. */
  | { line: "none"; what: "runs" | "deploys" }
  /** The connector hasn't read for a while, so no state is shown. `since` is null before any read. */
  | { line: "stale"; connector: string; since: string | null };

/**
 * Something attached to a node rather than on its path: a runtime's resource binding or cron
 * trigger, or a repository's scheduled workflow. Hangs beneath its node, always shown.
 */
export type AttachedItemView =
  | {
      kind: "binding";
      id: string;
      type: Exclude<ResourceType, "schedule">;
      /** The binding's name. */
      name: string;
      /** Its own provider component, such as Cloudflare's D1, where the status page lists it. */
      providerStatus: NodeProviderView[];
    }
  /** A cron trigger, with the heartbeat declared on the same schedule, which reports its runs. */
  | { kind: "cron"; id: string; schedule: string; heartbeat: HeartbeatLineView | null }
  /** A heartbeat no cron trigger on its node matches: its schedule as words, such as "Every 6 h". */
  | { kind: "heartbeat"; id: string; schedule: string; heartbeat: HeartbeatLineView }
  /**
   * Something about the listed domain an endpoint's host is on that needs attention, shown only
   * while it does. Never changes the endpoint's state.
   */
  | { kind: "domain"; id: string; domain: string; warning: DomainWarning }
  /**
   * An endpoint's HTTPS host's certificate needs renewing and no newer one has been issued, shown
   * only while it does. Never changes the endpoint's state.
   */
  | { kind: "certificate"; id: string; host: string; warning: CertificateWarning }
  /** Work a delivery runs on a schedule, as the topology declares it. Nothing checks it ran. */
  | { kind: "schedule"; id: string; name: string; cron: string; timezone: string | null }
  | {
      kind: "workflow";
      id: string;
      /** The workflow's name, as GitHub reports it. */
      name: string;
      /** Its newest run's state, when it ended, or when it started if still running. */
      state: RunState;
      at: string | null;
      url: string | null;
      /** When its next run was due, set only once it's late enough to count as missed. */
      missedDue: string | null;
      providerStatus: NodeProviderView[];
    };

/**
 * How a heartbeat's newest run reads: ran on time, late, missed, failed, still running, or
 * `waiting` before its first report.
 */
export type HeartbeatShownState = "ran" | "late" | "missed" | "failed" | "running" | "waiting";

/** A heartbeat's newest run, as its row on the map says it. */
export interface HeartbeatLineView {
  id: string;
  label: string;
  state: HeartbeatShownState;
  /** When its newest run was due; null before its first report. */
  due: string | null;
  /** When that run reported: when it ended, or when it started while it's running. */
  at: string | null;
  /** From its `started` report to its end; null without both. */
  durationMs: number | null;
}

export type TopologyNodeView = TopologyNode & {
  state: MonitorStateView | null;
  /** Present only on endpoints with an enabled monitor. */
  checks: EndpointChecksView | null;
  /** Repository, delivery and runtime nodes: each provider they depend on. Empty for endpoints. */
  providerStatus: NodeProviderView[];
  /** The node's own status from a connector, or null when nothing reads it. */
  delivery: DeliveryLineView | null;
  /** What hangs beneath it, in order: bindings, then cron triggers, then scheduled workflows. */
  attached: AttachedItemView[];
};

/**
 * One provider the map's nodes run on, for the providers block above the map: its state across
 * those nodes, the components they depend on, any open events on them, and which nodes it touches.
 * Context only: it never changes a node's or a project's own state.
 */
export interface ProviderTileView {
  provider: ProviderId;
  mark: ProviderMark | null;
  name: string;
  host: string;
  /** The worst across the nodes it touches. Unknown when the feed hasn't been read for 15 minutes. */
  state: ShownComponentState;
  /** Every component the nodes depend on, once each, in the order the nodes name them. */
  components: ProviderComponentView[];
  /** Open incidents and maintenance on those components, newest first. */
  events: ProviderEventView[];
  /** When the newest event began, or when the earliest affected component changed. */
  since: string | null;
  /** Every node that runs on it, in map order. */
  nodes: string[];
  /** The nodes it reports something other than Operational on, in map order. */
  affected: string[];
  readAt: string | null;
}

/** A data centre the topology asks to show, with its state and any event on it. */
export interface DataCentreView {
  provider: ProviderId;
  /** The code from the topology, such as "SYD". */
  code: string;
  /** The provider's name for it, or the code when the feed doesn't list it. */
  name: string;
  state: ShownComponentState;
  events: ProviderEventView[];
}

/**
 * One stage of a change, across the nodes it touches. `not-run` is CI with no run at all on the
 * commit, as where CI runs only on pull requests and a merge makes a new commit; `skipped` is a
 * run that was skipped or cancelled.
 */
export type StageState = "passed" | "failed" | "running" | "waiting" | "skipped" | "not-run";

/**
 * A change's stages, one dot each: its CI, the deploys, the runtimes' new versions and infrared's
 * first check of each endpoint after its deploy. Null for a stage the project's topology can't
 * produce, such as a first check where no monitored endpoint is served by a deployed runtime.
 */
export interface ChangeStages {
  ci: StageState | null;
  deploy: StageState | null;
  version: StageState | null;
  check: StageState | null;
  /** Where a delivery publishes listings: its run on the commit, and the release reaching each. */
  release: StageState | null;
}

/** A project's latest change: its default branch's newest commit. */
export interface LatestChangeView {
  sha: string;
  committedAt: string;
  stages: ChangeStages;
}

/**
 * Something on a project that needs attention, beside its unchanged state: a failed deploy, or CI
 * or a post-deploy check failing on the default branch. It never changes the project's state.
 */
export type ProjectItemView =
  | { kind: "deploy-failed"; node: string; label: string; at: string | null }
  | { kind: "ci-failing"; node: string; branch: string; at: string | null }
  | { kind: "check-failing"; node: string; branch: string; at: string | null }
  | { kind: "scheduled-failed"; node: string; label: string; at: string | null }
  | { kind: "scheduled-missed"; node: string; label: string; due: string }
  | { kind: "listing-behind"; node: string; label: string; release: string }
  /** A heartbeat whose newest run was missed or failed: the project needs attention. */
  | { kind: "heartbeat-missed"; node: string; heartbeat: string; label: string; due: string }
  | { kind: "heartbeat-failed"; node: string; heartbeat: string; label: string; due: string }
  /**
   * Something about a listed domain one of the project's monitored hosts is on, such as its expiry
   * within 30 days. `node` is the first endpoint on it, and `monitor` that endpoint's monitor, whose
   * page it opens. Never changes the project's state.
   */
  | {
      kind: "domain-warning";
      node: string;
      monitor: string;
      domain: string;
      warning: DomainWarning;
    }
  /**
   * A monitored host's certificate whose renewal is overdue. `node` is the first endpoint on the
   * host, and `monitor` that endpoint's monitor, whose page it opens. Never changes the project's
   * state.
   */
  | {
      kind: "certificate-warning";
      node: string;
      monitor: string;
      host: string;
      warning: CertificateWarning;
    };

export interface TopologyProjectView {
  id: string;
  label: string;
  repository: string;
  /** Path of the project's site icon under /icons, or null. */
  icon: string | null;
  /** The most severe state of the project's monitored endpoints; `unknown` if none is monitored. */
  runtimeState: RuntimeState;
  nodes: TopologyNodeView[];
  edges: TopologyEdge[];
  /** Null when no connector reads the project's repository, or it hasn't read a commit yet. */
  latestChange: LatestChangeView | null;
  items: ProjectItemView[];
}

export interface TopologyResponse {
  hash: string;
  projects: TopologyProjectView[];
  providers: {
    /** A tile for each provider in use: those with something to report first, each group by name. */
    tiles: ProviderTileView[];
    dataCentres: DataCentreView[];
  };
  /**
   * Whether monitoring has checked recently. When it hasn't (paused or stalled), projects show
   * when they were last checked rather than their last state.
   */
  monitoring: { fresh: boolean; lastCheckedAt: string | null };
}

/** The provider's own short reference for a run: "#182" for a workflow run, a build's ID. */
export interface RunReference {
  kind: "run" | "build";
  id: string;
}

/** A run as a panel shows it: the record, its commit's first line and links at its source. */
export interface RunView extends RunRecord {
  reference: RunReference | null;
  /** The commit's first line, as written; null when not stored or under `privacy: minimal`. */
  message: string | null;
  commitUrl: string | null;
}

/** An open pull request as a panel shows it. */
export interface PullRequestView {
  number: number;
  title: string;
  author: string;
  draft: boolean;
  branch: string;
  sha: string;
  openedAt: string;
  url: string;
  /** Its CI: each workflow's latest run on its head, worst first. */
  ci: "passing" | "failing" | "running" | "none";
  previews: { node: string; label: string; url: string; at: string }[];
}

/** A delivery's details: its recent deploys and what its runtime is still serving. */
export interface DeliveryDetailView {
  /** Newest first, at most 8, skipped runs left out. */
  runs: RunView[];
  /** The runtime it deploys to. */
  runtime: { id: string; label: string } | null;
  /** Its newest successful deploy: what the runtime serves as far as the pipeline knows. */
  serving: { sha: string | null; at: string | null } | null;
  /** For a failed newest run: provider events on what it runs on that overlapped it. */
  events: IncidentProviderEvent[];
}

/** A repository's details: its default branch's newest commit, its runs, and open pull requests. */
export interface RepositoryDetailView {
  branch: string | null;
  head: { sha: string; message: string | null; committedAt: string; url: string } | null;
  /** Each CI workflow's latest run on the head. */
  ci: RunView[];
  /** Each post-deploy check's latest run on the default branch, linked to the commit it checked. */
  checks: RunView[];
  /** While CI runs on the head, the newest CI run that finished on the default branch before it. */
  lastFinished: RunView | null;
  /** Newest first, at most 10. */
  pullRequests: PullRequestView[];
  /** Each scheduled workflow, by name. */
  scheduled: ScheduledWorkflowView[];
}

/** A scheduled workflow in its repository's panel: its latest result and how often it runs. */
export interface ScheduledWorkflowView {
  name: string;
  /** Its newest run, or a newer run by hand that passed or failed. */
  latest: RunView;
  /** The recent runs its schedule started, oldest first, at most eight. */
  recent: { state: RunState; startedAt: string }[];
  /** How often it runs, from its recent runs; null with fewer than three. */
  everyMs: number | null;
  /** When its next run was due, set only once it's late enough to count as missed. */
  missedDue: string | null;
}

/** infrared's first scheduled check of an endpoint that started after a deploy finished. */
export interface FirstCheckView {
  outcome: "success" | "failure";
  checkedAt: string;
  /** Seconds from the deploy finishing to the check finishing. */
  secondsAfter: number;
}

/** One node's part in a change. */
export type ChangeNodeView =
  | { kind: "repository"; node: string; label: string; runs: RunView[] }
  | { kind: "delivery"; node: string; label: string; run: RunView | null }
  | {
      kind: "runtime";
      node: string;
      label: string;
      /** The version this change gave it, from its delivery's deploy. */
      version: string | null;
      deployedAt: string | null;
      /**
       * Whether it still serves this change: from Cloudflare where it's read, else as far as the
       * pipeline knows. Null when what it serves has no known commit.
       */
      live: boolean | null;
      /** Its deploy is still to come or running, so a new version may follow. */
      waiting: boolean;
    }
  | {
      kind: "endpoint";
      node: string;
      label: string;
      firstCheck: FirstCheckView | null;
      /** No first check yet, but the deploy finished recently enough that one is due. */
      waiting: boolean;
    }
  | {
      kind: "listing";
      node: string;
      label: string;
      /** The version the change's release made ("1.1.8"), or null when no release is known. */
      version: string | null;
      /** Whether the listing lists that version. */
      listed: boolean;
      /** The listing's live version now. */
      live: string | null;
      /** Its release is running, or recent enough that the marketplace may not show it yet. */
      waiting: boolean;
    };

/** One commit's journey across a project's systems, grouped by node. */
export interface ChangeDetailResponse {
  project: { id: string; label: string };
  sha: string;
  message: string | null;
  author: string | null;
  committedAt: string | null;
  branch: string | null;
  url: string;
  stages: ChangeStages;
  /** Runtimes serving this change, of those whose serving commit is known. */
  live: { serving: number; of: number };
  /** Listings that list the version this change released, of its listings; of is 0 without one. */
  published: { listed: number; of: number };
  nodes: ChangeNodeView[];
  connector: NodeDetailResponse["connector"];
}

/** How far back a project's history page looks. */
export const HISTORY_RANGES = ["7d", "30d", "90d"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

/** A commit on the project's default branch, with its stages and when it went live. */
export interface HistoryCommitView {
  sha: string;
  message: string | null;
  author: string | null;
  committedAt: string;
  url: string;
  stages: ChangeStages;
  /** When the last of its deploys finished, once every runtime it deploys to took it; else null. */
  liveAt: string | null;
  /** A deploy of it that failed, and the commit its runtime kept serving (null when unknown). */
  failed: { delivery: string; label: string; run: RunView; keptServing: string | null } | null;
}

/** One deploy, for the activity strip's counts: a pipeline run, or a deployment no run made. */
export interface HistoryDeployView {
  at: string;
  node: string;
  state: "passed" | "failed" | "running";
  /** `outside` covers rollbacks, rebuilds and dashboard deploys. */
  kind: "run" | "outside";
}

/** A deployment no pipeline run made: a rollback, a rebuild or a dashboard deploy. */
export interface HistoryOutsideView {
  node: string;
  label: string;
  deployment: RuntimeDeploymentView;
  previous: { sha: string | null; version: string; at: string } | null;
}

/** An incident on one of the project's endpoints or heartbeats. */
export interface HistoryIncidentView {
  id: string;
  /** A monitor's checks or a heartbeat's reports; for a heartbeat, `monitorId` is its ID. */
  kind: "monitor" | "heartbeat";
  monitorId: string;
  monitorLabel: string;
  host: string | null;
  openedAt: string;
  recoveredAt: string | null;
  openingReason: FailureReason;
  /** The cycle that opened it; for a heartbeat, when the time it missed or failed was due. */
  openingRunId: string;
  latestUpdate: LatestIncidentUpdate | null;
  /**
   * Deploys on its path from 30 minutes before it opened until it recovered: the endpoint's, or
   * for a heartbeat the node it hangs beneath and everything upstream.
   */
  deploysOnPath: number;
}

/**
 * A time one of the project's heartbeats was due and missed, or reported a failure, that didn't
 * open an incident of its own: one while its incident was already open, in maintenance, or before
 * enough in a row to open one.
 */
export interface HistoryHeartbeatView {
  heartbeat: string;
  label: string;
  /** When it was due, as an ISO time. */
  due: string;
  state: "missed" | "failed";
  /** When a failure was reported; null for a missed one. */
  reportedAt: string | null;
  /** The first of a failed report's error lines, if any were kept. */
  error: string | null;
  /** The heartbeat's incident it was part of, if any. */
  incidentId: string | null;
  /**
   * Why it opened no incident of its own: `incident`, one was already open or it led up to one;
   * `maintenance`, a window covered it; `streak`, too few missed or failed in a row to open one.
   */
  context: "incident" | "maintenance" | "streak";
}

/** A GitHub release, and whether each of the project's listings has its version. */
export interface HistoryReleaseView {
  tag: string;
  name: string | null;
  publishedAt: string;
  url: string | null;
  /** The publishing run that made it, when one ran around its publication. */
  run: RunView | null;
  listings: {
    node: string;
    label: string;
    marketplace: Marketplace;
    listed: boolean;
    /** When the marketplace published it, known only while it's the listing's live version. */
    at: string | null;
  }[];
}

/** A scheduled workflow's run that failed, by its schedule or by hand. */
export interface HistoryScheduledView {
  node: string;
  run: RunView;
}

/** A maintenance window on one of the project's endpoints or heartbeats. */
export interface HistoryMaintenanceView {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** The project's monitors and heartbeats it covers. */
  monitors: string[];
}

/**
 * One project's history over a range, from the viewer's midnight `range` days back: figures, and
 * every record kept in the range. The page groups records into the viewer's days.
 */
export interface ProjectHistoryResponse {
  project: string;
  range: HistoryRange;
  from: string;
  to: string;
  figures: {
    /** Null when the project has no enabled monitors. */
    availability: {
      /** The lowest of its endpoints'. */
      lowest: number | null;
      monitors: { id: string; label: string; host: string; availability: number | null }[];
    } | null;
    /** Null when no connector reads a delivery that deploys. */
    deploys: { total: number; failed: number; outside: number } | null;
    incidents: { count: number; longestMinutes: number | null; downMinutes: number };
    /** The median time from commit to live, over commits that went live. Null with no deploys. */
    commitToLive: { medianSeconds: number | null; of: number } | null;
    /** Null when the project has no listings. */
    releases: {
      count: number;
      latest: { tag: string; listed: number; of: number } | null;
    } | null;
    /** Of its heartbeats' times due in the range, how many reported on time. Null without any. */
    heartbeats: { onTime: number; due: number } | null;
  };
  commits: HistoryCommitView[];
  deploys: HistoryDeployView[];
  outside: HistoryOutsideView[];
  incidents: HistoryIncidentView[];
  releases: HistoryReleaseView[];
  providerEvents: IncidentProviderEvent[];
  scheduled: HistoryScheduledView[];
  /** Missed or failed times due that didn't open an incident, newest first. */
  heartbeats: HistoryHeartbeatView[];
  maintenance: HistoryMaintenanceView[];
  /** The connectors history comes from, and whether each has read recently. */
  connectors: { name: string; readAt: string | null; fresh: boolean }[];
  /** The window starts before what's kept: runs, commits and deployments are kept 90 days. */
  truncated: boolean;
}

/**
 * Where a version a runtime serves came from: a GitHub build or deploy, a declared rebuild of the
 * newest commit, the provider's own dashboard, or nothing infrared can tell.
 */
/** `reported` is a version its reporter said a runtime serves. */
export type ServedOrigin = "pipeline" | "rebuild" | "outside" | "reported" | "unknown";

/** One version a Worker deployment serves, and what's known of where it came from. */
export interface ServedVersionView {
  version: string;
  percent: number;
  origin: ServedOrigin;
  sha: string | null;
  message: string | null;
  commitUrl: string | null;
  /** The GitHub run that built it, for one from the pipeline. */
  reference: RunReference | null;
  /** The delivery that built or rebuilt it. */
  delivery: { id: string; label: string } | null;
}

/** One deployment of a runtime's Worker. */
export interface RuntimeDeploymentView {
  id: string;
  createdAt: string;
  /** How it was made, as the provider names it, such as wrangler or dashboard. */
  source: string | null;
  /** What made it, as the provider names it, such as deployment or rollback. */
  triggeredBy: string | null;
  versions: ServedVersionView[];
}

/** A runtime's details from the Cloudflare connector. */
export interface RuntimeDetailView {
  /** Newest first; the first is what it serves now. At most 8. */
  deployments: RuntimeDeploymentView[];
  /** Resource bindings and cron schedules, by type then name. */
  resources: { type: ResourceType; name: string }[];
}

/** One node's details from its connector, for its panel. */
export interface NodeDetailResponse {
  node: string;
  /**
   * The connector that reads it, and how recently; null when nothing does. For a node a reporter
   * writes, `reported` is true, `name` is the reporter's label and `lastReadAt` its last report.
   */
  connector: {
    name: string;
    lastReadAt: string | null;
    lastWebhookAt: string | null;
    fresh: boolean;
    reported: boolean;
  } | null;
  delivery: DeliveryDetailView | null;
  repository: RepositoryDetailView | null;
  runtime: RuntimeDetailView | null;
  listing: ListingDetailView | null;
}

/** A listing's details for its panel, from the listings connector and the project's releases. */
export interface ListingDetailView {
  /** Its line, as on the map. */
  line: DeliveryLineView;
  /** The listing's public page. */
  url: string;
  version: string | null;
  publishedAt: string | null;
  /** The project's newest GitHub release; null when there's none to compare. */
  release: { tag: string; publishedAt: string; url: string | null } | null;
  /**
   * Where a release stopped short of this listing: the failed run that made the newest release, or
   * its delivery's newest run, if that failed before making one.
   */
  stopped: RunView | null;
  /** The project's recent releases, newest first, and whether this listing lists each. */
  releases: { tag: string; publishedAt: string; url: string | null; listed: boolean }[];
  /** The other listings the same deliveries publish, with their lines. */
  siblings: { node: string; label: string; marketplace: string; line: DeliveryLineView }[];
}

/**
 * When any delivery record last changed, polled by the Control Room so a webhook shows on the map
 * within seconds rather than at the next monitoring cycle.
 */
export interface TopologyChangedResponse {
  runsChangedAt: string | null;
}

/** How often the Control Room asks whether delivery records changed, while it's visible. */
export const TOPOLOGY_CHANGED_POLL_MS = 10_000;

/** How often one monitor can be checked on demand. */
export const MANUAL_CHECK_INTERVAL_SECONDS = 30;

/**
 * The result of a check run on demand. It is never stored, so it never opens or closes an incident
 * and never stands in for the scheduled check.
 */
export interface ManualCheckResponse {
  monitorId: string;
  check: Omit<CheckRecord, "runId">;
}

/** One of a heartbeat's runs in its panel. */
export interface HeartbeatRunView {
  /** When it was due, in run-ID form. */
  due: string;
  state: HeartbeatRunState;
  startedAt: string | null;
  endedAt: string | null;
  /** A failed run's error lines, as reported; empty under `privacy: minimal`. */
  errors: string[];
}

/** GET /api/heartbeats/:id: a heartbeat's panel. */
export interface HeartbeatDetailResponse {
  id: string;
  label: string;
  project: string;
  projectLabel: string;
  /** The node it hangs beneath. */
  node: string;
  cron: string | null;
  timezone: string | null;
  everyMinutes: number | null;
  graceMinutes: number;
  line: HeartbeatLineView;
  /** When its next run is due; null for an `every` heartbeat before its first report. */
  nextDue: string | null;
  /** Its last runs, oldest first, at most HEARTBEAT_RUNS_SHOWN. */
  runs: HeartbeatRunView[];
  reporter: { id: string; label: string };
  /** Its open incident, if any. */
  incident: { id: string; openedAt: string; alert: AlertDelivery } | null;
}

/** How many of a heartbeat's runs its panel shows. */
export const HEARTBEAT_RUNS_SHOWN = 14;

/** How far back the Monitors page counts a heartbeat's runs. */
export const HEARTBEAT_LIST_DAYS = 14;
/** At most this many of those runs are drawn, the newest. */
export const HEARTBEAT_BARS = 28;

/** Of a heartbeat's times due in a period: how many settled, reported at all, passed on time, and failed. */
export interface HeartbeatCounts {
  /** Every time due that's no longer waiting on a report. */
  settled: number;
  /** Those it reported, on time, late or as a failure. */
  reported: number;
  onTime: number;
  failed: number;
}

/** GET /api/heartbeats: each heartbeat as the Monitors page lists it, in topology order. */
export interface HeartbeatSummary {
  id: string;
  label: string;
  project: string;
  projectLabel: string;
  /** The node it hangs beneath, by ID and label. */
  node: string;
  nodeLabel: string;
  cron: string | null;
  timezone: string | null;
  everyMinutes: number | null;
  line: HeartbeatLineView;
  /** Of its times due in the last HEARTBEAT_LIST_DAYS days. */
  counts: HeartbeatCounts;
  /** The newest of those runs, oldest first, at most HEARTBEAT_BARS. */
  bars: { due: string; state: HeartbeatRunState }[];
  /** When it last reported a run's end, or its start while running; null before then. */
  lastReportAt: string | null;
  /** Its open incident, if any. */
  incidentId: string | null;
}

/** One heartbeat's figures over a stats window, for the printable summary and the export. */
export interface HeartbeatStats {
  id: string;
  label: string;
  projectLabel: string;
  nodeLabel: string;
  cron: string | null;
  timezone: string | null;
  everyMinutes: number | null;
  counts: HeartbeatCounts;
  /** Its incidents open at any time in the window. */
  incidents: number;
}

/** Every heartbeat's figures over a window, from its first slice's start to the last cycle. */
export interface HeartbeatStatsResponse {
  window: StatsWindow;
  from: string;
  end: string;
  heartbeats: HeartbeatStats[];
}
