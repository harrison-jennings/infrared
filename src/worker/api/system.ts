import { Hono } from "hono";
import type {
  AlertChannelView,
  CloudflareStatusView,
  ListingsStatusView,
  ConnectorStatusView,
  BudgetResponse,
  CycleView,
  DrillRequest,
  DrillView,
  ErrorResponse,
  ReleaseView,
  ReporterView,
  SystemResponse,
  WatchdogView,
} from "../../shared/api";
import { readReportDay, readReporterStates } from "../db/reports";
import { reportKey } from "../reports/keys";
import {
  ABSOLUTE_MAX_ENABLED_MONITORS,
  PAID_INCLUDED,
  projectDailyUsage,
  RESEND_FREE,
  RETENTION,
  SAFEGUARDS,
  SCHEDULER_STALE_AFTER_SECONDS,
} from "../../shared/budget";
import { countSentSince, lastSettledEmail } from "../db/notifications";
import {
  type DrillState,
  readDrill,
  readLastCleanup,
  readLastCycle,
  readLatestRelease,
  recordDrill,
  type LatestRelease,
} from "../db/system-state";
import { DEVELOPMENT_VERSION, INFRARED_VERSION, isNewer } from "../../shared/version";
import { updateCheckEnabled } from "../maintenance/updates";
import { latestIncidentFor } from "../db/incidents";
import { DRILL_ID } from "../../shared/drill";
import { drillAvailable } from "../drill";
import { type CycleRecord, readCycles, readUsageDay, utcDay } from "../db/usage";
import { toRunId } from "../monitor/cycle";
import { watchdogTarget } from "../monitor/watchdog";
import { isMonitoringEnabled } from "../monitor/run";
import { watchdogService } from "../../shared/watchdog";
import { webhookSecret } from "../hooks/resend";
import { readAlertConfig } from "../notify/config";
import { environmentOf } from "../environment";
import { summariseUsage } from "./usage";
import { topology } from "../topology";
import {
  type CompiledTopology,
  readsDomains,
  readsGitHub,
  readsListings,
} from "../../shared/topology";
import { connectorViews, readProviderViews } from "./providers";
import { schedulerStatus } from "./scheduler";
import { githubAppConfig, githubWebhookSecret } from "../connectors/github/app";
import { type GitHubConnectorState, readConnectorState } from "../connectors/github/state";
import { githubTargets } from "../connectors/github/targets";
import { cloudflareTargets } from "../connectors/cloudflare/read";
import { type CloudflareReadState, readCloudflareState } from "../connectors/cloudflare/state";
import { cloudflareToken } from "../connectors/cloudflare/token";
import { type ListingsReadState, readListingsState } from "../connectors/listings/state";
import { marketplaceName } from "./listings";
import { domainViews, rdapHosts } from "./domains";
import { certificatesStatus } from "./certificates";
import { certificateHosts, readsCertificates } from "../../shared/certificates";

const enabledMonitors = () => topology.monitors.filter((monitor) => monitor.enabled).length;
const projection = () =>
  projectDailyUsage(
    enabledMonitors(),
    topology.dailyAlertEmailCap,
    readsGitHub(topology),
    readsListings(topology),
    // Domains and certificates are read in the same step.
    readsDomains(topology) || readsCertificates(topology),
    topology.cloudflare.accountId !== null,
  );

/** The address part of a sender such as `infrared <alerts@example.com>`. */
function addressOf(sender: string): string {
  return /<([^>]+)>/.exec(sender)?.[1] ?? sender;
}

/** A Worker variable or secret, or "" when it isn't set (as in a Preview, which has no secrets). */
function setting(env: Env, name: "RESEND_API_KEY" | "ALERT_RECIPIENTS_JSON"): string {
  const value: unknown = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
}

function alertChannel(
  env: Env,
  preview: boolean,
  sentToday: number,
  lastEmail: AlertChannelView["lastEmail"],
): AlertChannelView {
  const config = readAlertConfig({
    RESEND_API_KEY: setting(env, "RESEND_API_KEY"),
    ALERT_RECIPIENTS_JSON: setting(env, "ALERT_RECIPIENTS_JSON"),
    ALERT_FROM: env.ALERT_FROM,
    DASHBOARD_ORIGIN: env.DASHBOARD_ORIGIN,
  });
  const recipients = config.ok ? config.config.recipients : [];
  const status = preview
    ? "off"
    : !config.ok
      ? "misconfigured"
      : recipients.length === 0
        ? "off"
        : "ready";
  return {
    status,
    problem: preview || config.ok ? null : config.problem,
    from: addressOf(env.ALERT_FROM),
    recipients: recipients.length,
    recipientLabels: recipients.map(
      (recipient, slot) => recipient.label ?? `Recipient ${String(slot + 1)}`,
    ),
    deliveryEvents: webhookSecret(env) === "" ? "off" : "on",
    sentToday,
    dailyCap: topology.dailyAlertEmailCap,
    lastEmail,
  };
}

/**
 * The GitHub connector's status, when the topology reads GitHub. Previews have no secrets, so it's
 * always off there; what the production connector read is in the shared tables either way.
 */
function githubStatus(
  env: Env,
  preview: boolean,
  state: GitHubConnectorState,
): ConnectorStatusView | null {
  const targets = [...githubTargets(topology).values()];
  if (targets.length === 0) return null;
  const read = state.read;
  return {
    app: !preview && githubAppConfig(env) !== null ? "on" : "off",
    webhook: !preview && githubWebhookSecret(env) !== "" ? "on" : "off",
    problem: read?.problem ?? null,
    attemptedAt: read?.attemptedAt ?? null,
    lastReadAt: read?.lastReadAt ?? null,
    lastWebhookAt: state.lastWebhookAt,
    repositories: targets.map((target) => ({
      repository: target.repository,
      problem:
        read?.repositories.find((entry) => entry.repository === target.repository)?.problem ?? null,
    })),
  };
}

/** The Cloudflare connector's status, when a runtime names a Worker. Off in Previews. */
function listingsStatus(state: ListingsReadState | null): ListingsStatusView | null {
  const listings = topology.projects.flatMap((project) =>
    project.nodes.filter((node) => node.kind === "listing"),
  );
  if (listings.length === 0) return null;
  return {
    lastReadAt: state?.lastReadAt ?? null,
    listings: listings.map((node) => ({
      node: node.id,
      label: node.label,
      marketplace: marketplaceName(node),
      problem: state?.listings.find((entry) => entry.node === node.id)?.problem ?? null,
    })),
  };
}

function cloudflareStatus(
  env: Env,
  preview: boolean,
  state: CloudflareReadState | null,
): CloudflareStatusView | null {
  const { workers } = cloudflareTargets(topology);
  if (workers.length === 0) return null;
  return {
    token: !preview && cloudflareToken(env) !== "" ? "on" : "off",
    problem: state?.problem ?? null,
    lastReadAt: state?.lastReadAt ?? null,
    guardCheckedAt: state?.guardCheckedAt ?? null,
    workers: workers.map((target) => ({
      worker: target.worker,
      problem: state?.workers.find((entry) => entry.worker === target.worker)?.problem ?? null,
    })),
  };
}

/** The watchdog's setting and the newest ping among the last hour's cycles. */
export function watchdogView(
  target: ReturnType<typeof watchdogTarget>,
  cycles: readonly CycleRecord[],
): WatchdogView {
  if (target === null) return { setup: "off", service: null, last: null };
  if ("problem" in target) return { setup: "invalid", service: null, last: null };
  const pinged = cycles.findLast((cycle) => cycle.watchdog !== null);
  return {
    setup: "on",
    service: watchdogService(target.url.host),
    last:
      pinged === undefined || pinged.watchdog === null
        ? null
        : { at: pinged.completedAt, status: pinged.watchdog },
  };
}

/** The running release, and a newer one from the last look at npm when there is one. */
export function releaseView(
  version: string,
  enabled: boolean,
  latest: LatestRelease | null,
): ReleaseView {
  if (version === DEVELOPMENT_VERSION) {
    return { version, check: "development", newer: null, checkedAt: null };
  }
  if (!enabled) return { version, check: "off", newer: null, checkedAt: null };
  const candidate = latest?.version ?? null;
  return {
    version,
    check: "on",
    newer: candidate !== null && isNewer(candidate, version) ? candidate : null,
    checkedAt: latest?.checkedAt ?? null,
  };
}

export const systemApi = new Hono<{ Bindings: Env }>();

systemApi.get("/", async (c) => {
  const now = Date.now();
  const midnight = `${utcDay(now)}T00:00:00.000Z`;
  const environment = environmentOf(c.env, c.req.url);
  const [
    lastCycle,
    lastCleanup,
    usageDay,
    cycles,
    sentToday,
    lastEmail,
    drill,
    providers,
    githubState,
    cloudflareState,
    listingsState,
    domains,
    certificates,
    latestRelease,
  ] = await Promise.all([
    readLastCycle(c.env.DB),
    readLastCleanup(c.env.DB),
    readUsageDay(c.env.DB, utcDay(now)),
    readCycles(c.env.DB, toRunId(now - 60 * 60_000)),
    countSentSince(c.env.DB, midnight),
    lastSettledEmail(c.env.DB),
    readDrill(c.env.DB),
    readProviderViews(c.env.DB, topology.providers, now, environment === "preview"),
    readConnectorState(c.env.DB),
    readCloudflareState(c.env.DB),
    readListingsState(c.env.DB),
    domainViews(c.env.DB, topology.domains, now),
    certificatesStatus(c.env.DB, c.env, certificateHosts(topology.monitors), now),
    readLatestRelease(c.env.DB),
  ]);
  const reporters = await reporterViews(
    c.env.DB,
    topology,
    c.env.DASHBOARD_ORIGIN,
    // A Preview has no keys of its own.
    (name) => (environment === "preview" ? "" : reportKey(c.env, name)),
    now,
  );
  const drillIncident = await latestIncidentFor(c.env.DB, DRILL_ID);
  const monitoring = isMonitoringEnabled(c.env);
  const version = c.env.CF_VERSION_METADATA;

  return c.json<SystemResponse>({
    environment,
    worker: c.env.WORKER_NAME,
    version: {
      id: version.id,
      tag: version.tag === "" ? null : version.tag,
      uploadedAt: version.timestamp === "" ? null : version.timestamp,
    },
    release: releaseView(INFRARED_VERSION, updateCheckEnabled(c.env), latestRelease),
    monitoring: monitoring ? "enabled" : "disabled",
    scheduler: {
      status: schedulerStatus(monitoring, lastCycle, Date.now()),
      staleAfterSeconds: SCHEDULER_STALE_AFTER_SECONDS,
      lastCycle,
    },
    topology: {
      hash: topology.hash,
      projects: topology.projects.length,
      monitors: topology.monitors.length,
      enabledMonitors: enabledMonitors(),
      maxEnabledMonitors: topology.maxEnabledMonitors,
    },
    retention: { ...RETENTION, incidents: "indefinite" },
    usage: summariseUsage(usageDay, projection(), sentToday, now),
    alerts: alertChannel(c.env, environment === "preview", sentToday, lastEmail),
    cycles: cycles.map((cycle): CycleView => ({
      runId: cycle.runId,
      durationMs: cycle.durationMs,
      checked: cycle.checked,
      failed: cycle.failed,
    })),
    watchdog: watchdogView(environment === "preview" ? null : watchdogTarget(c.env), cycles),
    lastCleanup,
    drill: drillView(drill, drillIncident),
    connectors: connectorViews(
      topology.providers,
      githubStatus(c.env, environment === "preview", githubState),
      cloudflareStatus(c.env, environment === "preview", cloudflareState),
      listingsStatus(listingsState),
      readsDomains(topology) ? rdapHosts(domains) : null,
      readsCertificates(topology) ? certificates : null,
    ),
    reporters,
    domains,
    providers,
  });
});

/**
 * Each reporter the topology names: whether its key is set (never the key), the nodes it writes,
 * its last report and refusal, and today's counts.
 */
export async function reporterViews(
  db: D1Database,
  topology: Pick<CompiledTopology, "reporters" | "projects" | "heartbeats">,
  origin: string,
  /** A Worker secret's value, or "" when it isn't set. */
  secret: (name: string) => string,
  now: number,
): Promise<ReporterView[]> {
  if (topology.reporters.length === 0) return [];
  const ids = topology.reporters.map((reporter) => reporter.id);
  const [states, today] = await Promise.all([
    readReporterStates(db, ids),
    readReportDay(db, utcDay(now)),
  ]);
  return topology.reporters.map((reporter): ReporterView => {
    const state = states.get(reporter.id);
    const counts = today.get(reporter.id) ?? {};
    const previousSet = secret(`${reporter.secret}_PREVIOUS`) !== "";
    return {
      id: reporter.id,
      label: reporter.label,
      endpoint: `${origin}/hooks/events/${reporter.id}`,
      secret: reporter.secret,
      keySet: secret(reporter.secret) !== "",
      previousKey: previousSet ? { usedAt: state?.previousKeyUsedAt ?? null } : null,
      dailyCap: reporter.dailyCap,
      writes: topology.projects.flatMap((project) =>
        project.nodes.flatMap((node) =>
          node.kind !== "endpoint" && node.kind !== "listing" && node.reportedBy === reporter.id
            ? [{ node: node.id, label: node.label, kind: node.kind }]
            : [],
        ),
      ),
      heartbeats: topology.heartbeats.flatMap((heartbeat) =>
        heartbeat.reporter === reporter.id ? [{ id: heartbeat.id, label: heartbeat.label }] : [],
      ),
      lastAcceptedAt: state?.lastAcceptedAt ?? null,
      lastRefusal: state?.lastRefusal ?? null,
      today: {
        accepted: counts.accepted ?? 0,
        duplicate: counts.duplicate ?? 0,
        refused:
          (counts.stale ?? 0) +
          (counts.invalid ?? 0) +
          (counts.out_of_scope ?? 0) +
          (counts.rate ?? 0) +
          (counts.cap ?? 0),
      },
    };
  });
}

function drillView(
  state: DrillState,
  incident: { id: string; openedAt: string; recoveredAt: string | null } | null,
): DrillView {
  return {
    active: state.active,
    failing: state.failing,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    available: drillAvailable(),
    incident:
      incident === null
        ? null
        : { id: incident.id, openedAt: incident.openedAt, recoveredAt: incident.recoveredAt },
  };
}

/**
 * Runs the failure drill. "simulate" starts a drill with a failing target, so its monitor opens a
 * real incident after its usual failed checks and emails every recipient; "end" lets the target
 * pass again, and the drill ends itself once its incident recovers.
 */
systemApi.post("/drill", async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const action = typeof body === "object" && body !== null ? (body as DrillRequest).action : null;
  if (action !== "simulate" && action !== "end") {
    return c.json<ErrorResponse>({ error: "invalid_request" }, 400);
  }
  const current = await readDrill(c.env.DB);
  const at = new Date().toISOString();
  if (action === "simulate") {
    if (!drillAvailable()) return c.json<ErrorResponse>({ error: "conflict" }, 409);
    // A new drill starts from a clean slate, so a previous drill's counts can't carry over.
    if (!current.active) {
      await c.env.DB.prepare("DELETE FROM monitor_state WHERE monitor_id = ?").bind(DRILL_ID).run();
    }
    await recordDrill(
      c.env.DB,
      {
        active: true,
        failing: true,
        startedAt: current.active ? current.startedAt : at,
        finishedAt: null,
      },
      at,
    ).run();
  } else {
    if (!current.active) return c.json<ErrorResponse>({ error: "conflict" }, 409);
    await recordDrill(
      c.env.DB,
      { active: true, failing: false, startedAt: current.startedAt, finishedAt: null },
      at,
    ).run();
  }
  console.log(JSON.stringify({ event: "drill_changed", action }));
  const [drill, incident] = await Promise.all([
    readDrill(c.env.DB),
    latestIncidentFor(c.env.DB, DRILL_ID),
  ]);
  return c.json<DrillView>(drillView(drill, incident));
});

systemApi.get("/budget", (c) =>
  c.json<BudgetResponse>({
    projection: projection(),
    included: PAID_INCLUDED,
    resendFree: RESEND_FREE,
    safeguards: SAFEGUARDS,
    dailyAlertEmailCap: topology.dailyAlertEmailCap,
    absoluteMaxEnabledMonitors: ABSOLUTE_MAX_ENABLED_MONITORS,
  }),
);
