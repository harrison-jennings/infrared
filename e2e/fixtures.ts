import type { Page } from "@playwright/test";
import type {
  HeartbeatDetailResponse,
  HeartbeatStatsResponse,
  HeartbeatSummary,
  HeartbeatLineView,
  EditIncidentUpdateRequest,
  IncidentUpdateRequest,
  IncidentUpdateView,
  BudgetResponse,
  CheckRecord,
  DrillView,
  EndpointChecksView,
  IncidentDetail,
  IncidentsResponse,
  IncidentSummary,
  MonitorChecksResponse,
  MonitorDetail,
  MonitorStats,
  MonitorStateView,
  MonitorSummary,
  ChangeDetailResponse,
  NodeDetailResponse,
  HistoryRange,
  ProjectHistoryResponse,
  RunView,
  StatsBucket,
  StatsWindow,
  SummaryResponse,
  SystemResponse,
  SystemUsage,
  TopologyResponse,
  UsageMeasure,
  MaintenanceRequest,
  MaintenanceWindowView,
  NodeProviderView,
  CertificateView,
  DomainView,
  HostDomainView,
} from "../src/shared/api";
import { STATS_WINDOWS, TOPOLOGY_RECENT_CHECKS } from "../src/shared/api";
import { CONNECTORS } from "../src/shared/connectors";
import { certificateWarning } from "../src/shared/certificates";
import { domainWarnings } from "../src/shared/domains";

/**
 * The fixtures' "now": the real time, except in the early hours, when it moves to midday that day so
 * incidents from earlier "today" stay on today. The browser's clock starts from it too (mockApi).
 */
const NOW = (() => {
  const now = new Date();
  if (now.getHours() >= 8) return now.getTime();
  now.setHours(12, 0, 0, 0);
  return now.getTime();
})();
/** When the browser's clock was last set to NOW: each test sets it afresh (mockApi). */
let clockSetAt = Date.now();

/** The fixtures' clock now, running on from NOW since the browser's clock was set, like the browser's. */
function fixtureNow(): number {
  return NOW + (Date.now() - clockSetAt);
}
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

/** The website's newest commit, whose deploy failed, and the one its Worker still serves. */
const HEAD_SHA = "a91f3c0".padEnd(40, "4");
const PREVIOUS_SHA = "4e2b7d1".padEnd(40, "5");
const runId = (minutesAgo: number) => `${iso(minutesAgo).slice(0, 16)}Z`;

const operational: MonitorStateView = {
  runtimeState: "operational",
  consecutiveFailures: 0,
  consecutiveSuccesses: 2,
  since: iso(600),
  recovering: false,
  lastFailureReason: null,
  openIncidentId: null,
  maintenance: null,
};

const OPEN_INCIDENT = "inkwell-site";
const RECOVERED_INCIDENT = "docs-site";

function timedOut(minutesAgo: number): CheckRecord {
  return {
    ...check(minutesAgo, "failure"),
    failureReason: "timeout",
    statusCode: null,
    latencyMs: null,
    finalHost: null,
  };
}

function check(minutesAgo: number, outcome: "success" | "failure" = "success"): CheckRecord {
  return {
    runId: runId(minutesAgo),
    checkedAt: iso(minutesAgo),
    outcome,
    failureReason: outcome === "success" ? null : "unexpected_status",
    statusCode: outcome === "success" ? 200 : 503,
    latencyMs: outcome === "success" ? 120 + (minutesAgo % 7) * 10 : 180,
    assertionPassed: outcome === "success" ? true : null,
    finalHost: "www.example.com",
  };
}

const monitors: MonitorSummary[] = [
  {
    id: "website",
    label: "Example website",
    project: "website",
    projectLabel: "Example website",
    icon: null,
    url: "https://www.example.com/",
    enabled: true,
    state: operational,
    latestCheck: check(0),
  },
  {
    id: "inkwell",
    label: "Inkwell website",
    project: "inkwell",
    projectLabel: "Inkwell",
    icon: null,
    url: "https://inkwell.example.com/",
    enabled: true,
    state: {
      runtimeState: "outage",
      consecutiveFailures: 2,
      consecutiveSuccesses: 0,
      since: iso(23),
      recovering: false,
      lastFailureReason: "unexpected_status",
      openIncidentId: OPEN_INCIDENT,
      maintenance: null,
    },
    latestCheck: check(0, "failure"),
  },
];

/** The topology's live check detail for an endpoint: 32 recent checks, failing at the end if asked. */
function endpointChecks(latest: CheckRecord | null, failing: boolean): EndpointChecksView {
  const recent = Array.from({ length: TOPOLOGY_RECENT_CHECKS }, (_, index) => {
    const minutesAgo = TOPOLOGY_RECENT_CHECKS - 1 - index;
    const record = check(minutesAgo, failing && minutesAgo < 2 ? "failure" : "success");
    return {
      runId: record.runId,
      outcome: record.outcome,
      latencyMs: record.latencyMs,
      failureReason: record.failureReason,
      statusCode: record.statusCode,
    };
  });
  return {
    latestCheck: latest,
    recent,
    intervalSeconds: 60,
    failuresToOpen: 2,
    successesToRecover: 2,
  };
}

const ok = (name: string) => ({ name, state: "operational" as const, since: iso(3 * 1_440) });

/** Cloudflare's incident on Workers, as its status page wrote it. */
const workersIncident = {
  kind: "incident" as const,
  title: "Increased error rates for Workers in some locations",
  impact: "minor" as const,
  status: "identified",
  url: "https://www.cloudflarestatus.com/incidents/example",
  startedAt: iso(48),
  scheduledUntil: null,
  latestUpdate: "We have identified the cause and are rolling out a fix.",
  latestUpdateAt: iso(16),
  components: ["Workers"],
};

const github = (components: string[]): NodeProviderView => ({
  provider: "github",
  name: "GitHub",
  host: "www.githubstatus.com",
  mark: "github",
  state: "operational",
  components: components.map(ok),
  events: [],
  readAt: iso(2),
});

const cloudflareBuilds: NodeProviderView = {
  provider: "cloudflare",
  name: "Cloudflare",
  host: "www.cloudflarestatus.com",
  mark: "cloudflare",
  state: "operational",
  components: [ok("Workers Builds")],
  events: [],
  readAt: iso(2),
};

const cloudflareWorkers: NodeProviderView = {
  provider: "cloudflare",
  name: "Cloudflare",
  host: "www.cloudflarestatus.com",
  mark: "cloudflare",
  state: "degraded",
  components: [
    { name: "Workers", state: "degraded", since: iso(48) },
    ok("Workers Assets"),
    ok("D1"),
    ok("Workers KV"),
  ],
  events: [workersIncident],
  readAt: iso(2),
};

/** A heartbeat on the website's Worker, beside its cron trigger: it reported on time this morning. */
const NIGHTLY_DUE = runId(6 * 60);
const nightlyLine: HeartbeatLineView = {
  id: "nightly-export",
  label: "Nightly export",
  state: "ran",
  due: new Date(Date.parse(NIGHTLY_DUE)).toISOString(),
  at: iso(6 * 60 - 1),
  durationMs: 1_400,
};

function heartbeatRuns(last: "passed" | "missed"): HeartbeatDetailResponse["runs"] {
  return Array.from({ length: 14 }, (_, index) => {
    const due = runId((13 - index) * 1_440 + 6 * 60);
    const newest = index === 13;
    const state = newest ? last : index === 8 ? "late" : "passed";
    const start = Date.parse(due) + (state === "late" ? 24 * 60_000 : 0);
    return {
      due,
      state,
      startedAt: state === "missed" ? null : new Date(start).toISOString(),
      endedAt: state === "missed" ? null : new Date(start + 1_400).toISOString(),
      errors: [],
    };
  });
}

function nightlyDetail(missed: boolean): HeartbeatDetailResponse {
  return {
    id: "nightly-export",
    label: "Nightly export",
    project: "website",
    projectLabel: "example.com",
    node: "website-worker",
    cron: "17 3 * * *",
    timezone: null,
    everyMinutes: null,
    graceMinutes: 15,
    line: missed ? { ...nightlyLine, state: "missed", at: null, durationMs: null } : nightlyLine,
    nextDue: new Date(Date.parse(NIGHTLY_DUE) + 86_400_000).toISOString(),
    runs: heartbeatRuns(missed ? "missed" : "passed"),
    reporter: { id: "ci-box", label: "CI box" },
    incident: missed ? { id: HEARTBEAT_INCIDENT, openedAt: iso(6 * 60 - 15), alert: "sent" } : null,
  };
}

const HEARTBEAT_INCIDENT = "nightly-export-incident";

/** Every heartbeat's figures over a stats window, for the summary and the export. */
function heartbeatStats(window: StatsWindow, missed: boolean): HeartbeatStatsResponse {
  const due = window === "1h" ? 0 : window === "24h" ? 1 : window === "7d" ? 7 : 14;
  return {
    window,
    from: runId(due * 1_440),
    end: runId(1),
    heartbeats: [
      {
        id: "nightly-export",
        label: "Nightly export",
        projectLabel: "Example website",
        nodeLabel: "website",
        cron: "17 3 * * *",
        timezone: null,
        everyMinutes: null,
        counts:
          due === 0
            ? { settled: 0, reported: 0, onTime: 0, failed: 0 }
            : {
                // Missed the newest time, or reported it late.
                settled: due,
                reported: missed ? due - 1 : due,
                onTime: due - 1,
                failed: 0,
              },
        incidents: missed && due > 0 ? 1 : 0,
      },
      {
        id: "cache-warm",
        label: "Cache warm",
        projectLabel: "Example website",
        nodeLabel: "website",
        cron: null,
        timezone: null,
        everyMinutes: 360,
        counts: { settled: 0, reported: 0, onTime: 0, failed: 0 },
        incidents: 0,
      },
    ],
  };
}

/** The Monitors page's heartbeats: the nightly one, and one every 6 h that hasn't reported. */
function heartbeatList(missed: boolean): HeartbeatSummary[] {
  const nightly = nightlyDetail(missed);
  const settled = nightly.runs.length;
  return [
    {
      id: nightly.id,
      label: nightly.label,
      project: "website",
      projectLabel: "Example website",
      node: "website-worker",
      nodeLabel: "website",
      cron: nightly.cron,
      timezone: null,
      everyMinutes: null,
      line: nightly.line,
      counts: {
        settled,
        reported: missed ? settled - 1 : settled,
        onTime: settled - (missed ? 2 : 1),
        failed: 0,
      },
      bars: nightly.runs.map((run) => ({ due: run.due, state: run.state })),
      lastReportAt: missed ? iso(26 * 60) : iso(6 * 60 - 1),
      incidentId: missed ? HEARTBEAT_INCIDENT : null,
    },
    {
      id: "cache-warm",
      label: "Cache warm",
      project: "website",
      projectLabel: "Example website",
      node: "website-worker",
      nodeLabel: "website",
      cron: null,
      timezone: null,
      everyMinutes: 360,
      line: {
        id: "cache-warm",
        label: "Cache warm",
        state: "waiting",
        due: null,
        at: null,
        durationMs: null,
      },
      counts: { settled: 0, reported: 0, onTime: 0, failed: 0 },
      bars: [],
      lastReportAt: null,
      incidentId: null,
    },
  ];
}

const topology: TopologyResponse = {
  hash: "sha256-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  projects: [
    {
      id: "website",
      label: "Example website",
      repository: "example-org/website",
      icon: null,
      runtimeState: "operational",
      nodes: [
        {
          id: "website-repo",
          kind: "repository",
          source: null,
          reportedBy: null,
          tool: null,
          providers: [
            { provider: "github", components: ["Git Operations", "Pull Requests"], regions: [] },
          ],
          label: "website",
          state: null,
          providerStatus: [github(["Git Operations", "Pull Requests"])],
          delivery: { line: "ci", state: "passed", branch: "main", sha: HEAD_SHA },
          attached: [],
          checks: null,
        },
        {
          id: "website-build",
          kind: "delivery",
          source: null,
          reportedBy: null,
          tool: null,
          providers: [
            { provider: "cloudflare", components: ["Workers Builds"], regions: [] },
            { provider: "github", components: ["Webhooks", "Git Operations"], regions: [] },
          ],
          label: "Deploy main",
          pipeline: "workers-builds",
          schedules: [],
          state: null,
          providerStatus: [cloudflareBuilds, github(["Webhooks", "Git Operations"])],
          delivery: { line: "deploy", state: "failed", sha: HEAD_SHA, at: iso(12) },
          attached: [],
          checks: null,
        },
        {
          id: "website-worker",
          kind: "runtime",
          providers: [
            {
              provider: "cloudflare",
              components: ["Workers", "Workers Assets", "D1", "Workers KV"],
              regions: [],
            },
          ],
          label: "website",
          platform: "cloudflare-workers",
          source: null,
          reportedBy: null,
          tool: null,
          state: null,
          providerStatus: [cloudflareWorkers],
          delivery: { line: "version", sha: PREVIOUS_SHA, version: null, at: iso(3 * 1_440) },
          attached: [
            {
              kind: "cron",
              id: "website-worker:cron:17 3 * * *",
              schedule: "17 3 * * *",
              heartbeat: nightlyLine,
            },
            {
              kind: "heartbeat",
              id: "website-worker:heartbeat:cache-warm",
              schedule: "Every 6 h",
              heartbeat: {
                id: "cache-warm",
                label: "Cache warm",
                state: "waiting",
                due: null,
                at: null,
                durationMs: null,
              },
            },
          ],
          checks: null,
        },
        {
          id: "website-endpoint",
          kind: "endpoint",
          label: "www.example.com",
          monitor: "website",
          state: operational,
          providerStatus: [],
          delivery: null,
          attached: [],
          checks: endpointChecks(monitors[0]?.latestCheck ?? null, false),
        },
      ],
      edges: [
        { from: "website-repo", to: "website-build", relationship: "deploys-through" },
        { from: "website-build", to: "website-worker", relationship: "deploys" },
        { from: "website-worker", to: "website-endpoint", relationship: "serves" },
      ],
      latestChange: {
        sha: HEAD_SHA,
        committedAt: iso(15),
        stages: {
          ci: "passed",
          deploy: "failed",
          version: "skipped",
          check: "skipped",
          release: null,
        },
      },
      items: [{ kind: "deploy-failed", node: "website-build", label: "Deploy main", at: iso(12) }],
    },
    {
      id: "inkwell",
      label: "Inkwell",
      repository: "example-org/inkwell",
      icon: null,
      runtimeState: "outage",
      nodes: [
        {
          id: "inkwell-repo",
          kind: "repository",
          source: null,
          reportedBy: null,
          tool: null,
          providers: [],
          label: "inkwell",
          state: null,
          providerStatus: [],
          delivery: null,
          attached: [],
          checks: null,
        },
        {
          id: "inkwell-endpoint",
          kind: "endpoint",
          label: "inkwell.example.com",
          monitor: "inkwell",
          state: monitors[1]?.state ?? null,
          providerStatus: [],
          delivery: null,
          attached: [],
          checks: endpointChecks(monitors[1]?.latestCheck ?? null, true),
        },
      ],
      edges: [{ from: "inkwell-repo", to: "inkwell-endpoint", relationship: "serves" }],
      latestChange: null,
      items: [],
    },
  ],
  providers: {
    tiles: [
      {
        provider: "cloudflare",
        name: "Cloudflare",
        host: "www.cloudflarestatus.com",
        mark: "cloudflare",
        state: "degraded",
        components: [
          ok("Workers Builds"),
          { name: "Workers", state: "degraded", since: iso(48) },
          ok("Workers Assets"),
          ok("D1"),
          ok("Workers KV"),
        ],
        events: [workersIncident],
        since: iso(48),
        nodes: ["website-build", "website-worker"],
        affected: ["website-worker"],
        readAt: iso(2),
      },
      {
        provider: "github",
        name: "GitHub",
        host: "www.githubstatus.com",
        mark: "github",
        state: "operational",
        components: [ok("Git Operations"), ok("Pull Requests"), ok("Webhooks")],
        events: [],
        since: null,
        nodes: ["website-repo", "website-build"],
        affected: [],
        readAt: iso(2),
      },
    ],
    dataCentres: [
      {
        provider: "cloudflare",
        code: "SYD",
        name: "Sydney, Australia - (SYD)",
        state: "maintenance",
        events: [
          {
            kind: "maintenance",
            title: "SYD (Sydney) on 2026-11-28",
            impact: "maintenance",
            status: "in_progress",
            url: "https://www.cloudflarestatus.com/incidents/syd",
            startedAt: iso(30),
            scheduledUntil: iso(-90),
            latestUpdate: null,
            latestUpdateAt: null,
            components: ["Sydney, Australia - (SYD)"],
          },
        ],
      },
      {
        provider: "cloudflare",
        code: "MEL",
        name: "Melbourne, Australia - (MEL)",
        state: "operational",
        events: [],
      },
    ],
  },
  monitoring: { fresh: true, lastCheckedAt: iso(0) },
};

const recoveredIncident: IncidentsResponse["recovered"][number] = {
  id: RECOVERED_INCIDENT,
  monitorId: "website",
  monitorLabel: "Example website",
  drill: false,
  kind: "monitor",
  status: "recovered",
  openedAt: iso(373),
  openingRunId: runId(373),
  firstFailureRunId: runId(374),
  openingReason: "timeout",
  recoveredAt: iso(359),
  recoveryRunId: runId(359),
  host: "www.example.com",
  project: "website",
  projectLabel: "Example website",
  icon: null,
  emails: { alert: "opened", recovery: "failed" },
  latestUpdate: {
    status: "resolved",
    message:
      "Fixed. The host restarted and the site is back. More at https://www.example.com/status.",
    createdAt: iso(355),
  },
  updateCount: 1,
};

/** Older recovered incidents, for the list's day groups, totals and chart. */
function olderIncident(
  id: string,
  monitorId: "website" | "inkwell",
  daysAgo: number,
  minutes: number,
  reason: IncidentSummary["openingReason"],
  emails: IncidentSummary["emails"] = { alert: "sent", recovery: "sent" },
): IncidentSummary {
  const opened = daysAgo * 1440;
  return {
    id,
    monitorId,
    monitorLabel: monitorId === "website" ? "Example website" : "Inkwell website",
    drill: false,
    kind: "monitor",
    status: "recovered",
    openedAt: iso(opened),
    openingRunId: runId(opened),
    firstFailureRunId: runId(opened + 1),
    openingReason: reason,
    recoveredAt: iso(opened - minutes),
    recoveryRunId: runId(opened - minutes),
    host: monitorId === "website" ? "www.example.com" : "inkwell.example.com",
    project: monitorId,
    projectLabel: monitorId === "website" ? "Example website" : "Inkwell",
    icon: null,
    emails,
    latestUpdate: null,
    updateCount: 0,
  };
}

const incidents: IncidentsResponse = {
  open: [
    {
      id: OPEN_INCIDENT,
      monitorId: "inkwell",
      monitorLabel: "Inkwell website",
      drill: false,
      kind: "monitor",
      status: "open",
      openedAt: iso(23),
      openingRunId: runId(23),
      firstFailureRunId: runId(24),
      openingReason: "unexpected_status",
      recoveredAt: null,
      recoveryRunId: null,
      host: "inkwell.example.com",
      project: "inkwell",
      projectLabel: "Inkwell",
      icon: null,
      emails: { alert: "sent", recovery: null },
      alert: "sent",
      latestUpdate: {
        status: "investigating",
        message: "Inkwell is returning errors on every page. We’re looking into it.",
        createdAt: iso(20),
      },
      updateCount: 1,
    },
  ],
  recovered: [
    recoveredIncident,
    olderIncident("inkwell-500", "inkwell", 2, 2, "unexpected_status"),
    olderIncident("website-network", "website", 12, 3, "network_error", {
      alert: "failed",
      recovery: "sent",
    }),
    olderIncident("inkwell-old", "inkwell", 40, 22, "timeout"),
  ],
};

const recoveredDetail: IncidentDetail = {
  ...recoveredIncident,
  events: [
    {
      occurredAt: iso(373),
      type: "opened",
      summary: "Opened after 2 consecutive failed checks (timeout).",
      runId: runId(373),
    },
    {
      occurredAt: iso(359),
      type: "recovered",
      summary: "Recovered after 2 consecutive successful checks.",
      runId: runId(359),
    },
  ],
  notifications: [
    {
      event: "opened",
      recipientSlot: 0,
      recipientLabel: "Personal inbox",
      status: "sent",
      delivery: "opened",
      attempts: 1,
      createdAt: iso(373),
      attemptedAt: iso(373),
      sentAt: iso(373),
      failureCode: null,
      deliveredAt: iso(373),
      openedAt: iso(371),
      bouncedAt: null,
    },
    {
      event: "recovered",
      recipientSlot: 0,
      recipientLabel: "Personal inbox",
      status: "failed",
      delivery: "failed",
      attempts: 3,
      createdAt: iso(359),
      attemptedAt: iso(357),
      sentAt: null,
      failureCode: "application_error",
      deliveredAt: null,
      openedAt: null,
      bouncedAt: null,
    },
  ],
  checks: [
    timedOut(374),
    timedOut(373),
    ...Array.from({ length: 12 }, (_, index) => timedOut(372 - index)),
    check(360),
    check(359),
  ],
  checksTruncated: false,
  before: Array.from({ length: 12 }, (_, index) => check(386 - index)),
  after: Array.from({ length: 12 }, (_, index) => check(358 - index)),
  scope: {
    kind: "alone",
    others: [],
    passing: 1,
    shared: { repository: null, platform: null, domain: null },
  },
  links: [
    {
      kind: "logs",
      mark: "workers",
      label: "Logs for the example-website Worker",
      detail: "Cloudflare · Workers › example-website › Observability",
      url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/example-website/production/observability",
    },
    {
      kind: "deploys",
      mark: "cloudflare",
      label: "Recent builds and deploys",
      detail: "Cloudflare · Workers › example-website › Builds",
      url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/example-website/production/builds",
    },
    {
      kind: "commits",
      mark: "github",
      label: "Recent commits",
      detail: "GitHub · example/website",
      url: "https://github.com/example/website/commits",
    },
    {
      kind: "site",
      mark: "site",
      label: "The site",
      detail: "https://www.example.com/",
      url: "https://www.example.com/",
    },
  ],
  policy: { failuresToOpen: 2, successesToRecover: 2, timeoutMs: 10_000 },
  heartbeat: null,
  domain: null,
  certificate: null,
  // A Workers Builds deploy finished 2 minutes before this incident opened.
  deploys: {
    project: "website",
    from: iso(403),
    to: iso(359),
    deploys: [
      {
        kind: "run",
        node: "website-build",
        label: "Deploy main",
        platform: "Workers Builds",
        mark: null,
        runtime: "website",
        run: {
          id: "workers-builds:2c90d417-0000-4000-8000-000000000000",
          node: "website-build",
          kind: "deploy",
          name: "Workers Builds: website",
          number: null,
          state: "passed",
          branch: "main",
          startedAt: iso(377),
          endedAt: iso(375),
          sha: HEAD_SHA,
          steps: [],
          failedStep: null,
          errors: [],
          url: "https://dash.cloudflare.com/example/builds/2c90d417",
          version: "2c90d417-0000-4000-8000-000000000000",
          reference: { kind: "build", id: "2c90d417" },
          message: "chore(ci): bump the actions group",
          commitUrl: `https://github.com/example-org/website/commit/${HEAD_SHA}`,
        },
        previous: { sha: "ac39280".padEnd(40, "2"), at: iso(377 + 7 * 1_440) },
      },
    ],
    serving: [
      {
        node: "website-worker",
        label: "website",
        sha: HEAD_SHA,
        version: "2c90d417-0000-4000-8000-000000000000",
        at: iso(375),
      },
    ],
    expired: false,
  },
  // Cloudflare reported Workers degraded from 3 minutes before this incident opened.
  providers: {
    from: iso(403),
    to: iso(359),
    events: [
      {
        ...workersIncident,
        startedAt: iso(376),
        endedAt: iso(340),
        provider: "cloudflare",
        name: "Cloudflare",
        host: "www.cloudflarestatus.com",
        mark: "cloudflare",
        pathComponents: ["Workers"],
      },
    ],
    checked: [
      {
        provider: "cloudflare",
        name: "Cloudflare",
        components: ["Workers", "Workers Assets", "D1", "Workers KV", "Workers Builds"],
      },
      {
        provider: "github",
        name: "GitHub",
        components: ["Webhooks", "Git Operations", "Pull Requests"],
      },
    ],
    unread: [],
    readingSince: null,
    expired: false,
  },
  updates: [
    {
      id: "update-resolved",
      kind: "update",
      status: "resolved",
      message:
        "Fixed. The host restarted and the site is back. More at https://www.example.com/status.",
      createdAt: iso(355),
      editedAt: null,
    },
  ],
  onStatusPage: false,
};

/** The open incident's updates and notes, before a test changes them. */
const OPEN_UPDATES: IncidentUpdateView[] = [
  {
    id: "update-investigating",
    kind: "update",
    status: "investigating",
    message: "Inkwell is returning errors on every page. We’re looking into it.",
    createdAt: iso(20),
    editedAt: null,
  },
  {
    id: "note-rollback",
    kind: "note",
    status: null,
    message: "Rolling back to the previous build in Cloudflare Builds.",
    createdAt: iso(15),
    editedAt: null,
  },
];

const openDetail: IncidentDetail = {
  ...(incidents.open[0] as IncidentSummary),
  events: [
    {
      occurredAt: iso(23),
      type: "opened",
      summary: "Opened after 2 consecutive failed checks (unexpected_status).",
      runId: runId(23),
    },
  ],
  notifications: [
    {
      event: "opened",
      recipientSlot: 0,
      recipientLabel: null,
      status: "sent",
      delivery: "delivered",
      attempts: 1,
      createdAt: iso(23),
      attemptedAt: iso(23),
      sentAt: iso(23),
      failureCode: null,
      deliveredAt: iso(23),
      openedAt: null,
      bouncedAt: null,
    },
  ],
  checks: Array.from({ length: 25 }, (_, minutesAgo) => check(24 - minutesAgo, "failure")),
  checksTruncated: false,
  before: Array.from({ length: 12 }, (_, index) => check(36 - index)),
  after: [],
  scope: {
    kind: "together",
    others: [
      {
        incidentId: RECOVERED_INCIDENT,
        monitorId: "website",
        host: "www.example.com",
        icon: null,
      },
    ],
    passing: 0,
    shared: { repository: null, platform: "Cloudflare Workers", domain: "example.com" },
  },
  links: [],
  policy: { failuresToOpen: 2, successesToRecover: 2, timeoutMs: 10_000 },
  heartbeat: null,
  domain: null,
  certificate: null,
  updates: OPEN_UPDATES,
  // No deploys on its path at the time.
  deploys: {
    project: "inkwell",
    from: iso(53),
    to: iso(0),
    deploys: [],
    serving: [],
    expired: false,
  },
  // Nothing reported on its path, and the feed was read throughout.
  providers: {
    from: iso(53),
    to: iso(0),
    events: [],
    checked: [
      { provider: "github", name: "GitHub", components: ["Git Operations", "Pull Requests"] },
    ],
    unread: [],
    readingSince: null,
    expired: false,
  },
  onStatusPage: false,
};

/** The nightly heartbeat's open incident: it missed this morning's run. */
function heartbeatDetail(): IncidentDetail {
  const nightly = nightlyDetail(true);
  return {
    ...heartbeatIncident(),
    events: [
      {
        occurredAt: iso(6 * 60 - 15),
        type: "opened",
        summary: "Opened: nothing reported within 15 min of its run.",
        runId: NIGHTLY_DUE,
      },
    ],
    notifications: [
      {
        event: "opened",
        recipientSlot: 0,
        recipientLabel: "Personal inbox",
        status: "sent",
        delivery: "sent",
        attempts: 1,
        createdAt: iso(6 * 60 - 15),
        attemptedAt: iso(6 * 60 - 15),
        sentAt: iso(6 * 60 - 15),
        failureCode: null,
        deliveredAt: null,
        openedAt: null,
        bouncedAt: null,
      },
    ],
    checks: [],
    checksTruncated: false,
    before: [],
    after: [],
    scope: null,
    links: [
      {
        kind: "logs",
        mark: "workers",
        label: "Worker logs",
        detail: "Cloudflare · Workers › website › Logs",
        url: "https://dash.cloudflare.com/",
      },
      {
        kind: "crons",
        mark: "cloudflare",
        label: "Cron Triggers",
        detail: "Cloudflare · Workers › website › Settings",
        url: "https://dash.cloudflare.com/",
      },
    ],
    policy: null,
    updates: [],
    deploys: {
      project: "website",
      from: iso(6 * 60 + 30),
      to: iso(0),
      deploys: [],
      serving: [],
      expired: false,
    },
    providers: null,
    onStatusPage: false,
    domain: null,
    certificate: null,
    heartbeat: {
      id: nightly.id,
      label: nightly.label,
      node: nightly.node,
      runsOn: "website · Cloudflare Worker",
      cron: nightly.cron,
      timezone: null,
      everyMinutes: null,
      graceMinutes: 15,
      failuresToOpen: 1,
      successesToRecover: 1,
      // Two days before, it reported a failure.
      runs: nightly.runs.map((run, index) =>
        index === 11
          ? { ...run, state: "failed", errors: ["D1_ERROR: query timed out after 30 s"] }
          : run,
      ),
      nextDue: nightly.nextDue,
      reporter: { ...nightly.reporter, lastAcceptedAt: iso(26 * 60), lastRefusal: null },
    },
  };
}

const budget: BudgetResponse = {
  projection: {
    enabledMonitors: 2,
    workflowInstancesPerDay: { projected: 1920, limit: 333333 },
    workflowStepsPerDay: { projected: 1728, worstCase: 3456, limit: 16667 },
    checksPerDay: 2880,
    worstCaseCheckSeconds: { projected: 10, limit: 40 },
    d1RowsWrittenPerDay: {
      checkResults: 2880,
      rollupUpdates: 2880,
      cycleRecords: 1440,
      providerRecords: 576,
      connectorRecords: 0,
      retentionDeletes: 3072,
      projected: 10848,
      limit: 1666667,
    },
    alertEmailsPerDay: { projected: 100, limit: 100 },
  },
  included: {
    workerRequestsPerMonth: 10_000_000,
    workflowStepsPerMonth: 500_000,
    d1RowsReadPerMonth: 25_000_000_000,
    d1RowsWrittenPerMonth: 50_000_000,
    cpuMillisecondsPerMonth: 30_000_000,
  },
  resendFree: { emailsPerDay: 100, emailsPerMonth: 3000 },
  safeguards: {
    checkIntervalSeconds: 60,
    stepRetryLimit: 1,
    maxRedirects: 2,
    maxEmailsPerCycle: 20,
    defaultDailyAlertEmailCap: 100,
    maxDailyAlertEmailCap: 1000,
    defaultReporterDailyCap: 1000,
    reportsPerMinute: 60,
    maxReportBytes: 8192,
  },
  dailyAlertEmailCap: 100,
  absoluteMaxEnabledMonitors: 24,
};

export interface Scenario {
  environment?: SummaryResponse["environment"];
  scheduler?: SummaryResponse["scheduler"];
  observerSuspect?: boolean;
  /** The open incident's alert delivery; `sent` unless given. */
  alert?: IncidentsResponse["open"][number]["alert"];
  /** A failure drill is already running, simulating an incident. */
  drillActive?: boolean;
  /** On-demand checks are refused as too soon after the last one. */
  checkLimited?: boolean;
  /** Today's alert emails have reached the daily cap. */
  emailsCapped?: boolean;
  /**
   * The open incident moves on as the test sets `stage`: 1, recovered with its recovery email sent;
   * 2, the alert email opened and the recovery delivered.
   */
  recovers?: { stage: 0 | 1 | 2 };
  /** Every API request returns 401, as when the Access session has expired. */
  unauthorized?: boolean;
  /** One more monitor, in a maintenance window, so the summary shows a fifth tile. */
  maintenance?: boolean;
  /** The website's nightly heartbeat missed this morning's run: its incident is open. */
  heartbeatMissed?: boolean;
  /**
   * example.com renews in 9 days and its name servers changed 2 days ago; the open incident failed
   * without a response, so it shows what DNS last said.
   */
  domainWarnings?: boolean;
  /**
   * www.example.com's certificate expires in 9 days and no newer one has been issued: a row on its
   * endpoint, an item in its project's header and a pill on its monitor's page.
   */
  certificateWarning?: boolean;
  /** Eight more website deploys on the day of its first one: more than that day's strip shows. */
  busyDay?: boolean;
  /** The last cycle's watchdog ping got no answer. */
  watchdogFailing?: boolean;
  /** The website's CI runs only on pull requests, so the merge commit on main has no CI run. */
  ciNotRun?: boolean;
}

/** The topology with the nightly heartbeat missed, on its row and in its project's header. */
function withMissedHeartbeat(base: TopologyResponse): TopologyResponse {
  return {
    ...base,
    projects: base.projects.map((project) =>
      project.id !== "website"
        ? project
        : {
            ...project,
            items: [
              {
                kind: "heartbeat-missed",
                node: "website-worker",
                heartbeat: "nightly-export",
                label: "Nightly export",
                due: nightlyLine.due ?? "",
              },
              ...project.items,
            ],
            nodes: project.nodes.map((node) => ({
              ...node,
              attached: node.attached.map((item) =>
                item.kind === "cron" && item.heartbeat !== null
                  ? { ...item, heartbeat: nightlyDetail(true).line }
                  : item,
              ),
            })),
          },
    ),
  };
}

/** The heartbeat's open incident, as the Control Room lists it. */
function heartbeatIncident(): IncidentsResponse["open"][number] {
  return {
    id: HEARTBEAT_INCIDENT,
    monitorId: "nightly-export",
    monitorLabel: "Nightly export",
    drill: false,
    kind: "heartbeat",
    status: "open",
    openedAt: iso(6 * 60 - 15),
    openingRunId: NIGHTLY_DUE,
    firstFailureRunId: NIGHTLY_DUE,
    openingReason: "missed",
    recoveredAt: null,
    recoveryRunId: null,
    host: null,
    project: "website",
    projectLabel: "example.com",
    icon: null,
    emails: { alert: "sent", recovery: null },
    alert: "sent",
    latestUpdate: null,
    updateCount: 0,
  };
}

function summary(scenario: Scenario, drill?: DrillView): SummaryResponse {
  const scheduler = scenario.scheduler ?? "healthy";
  return {
    environment: scenario.environment ?? "production",
    displayName: "Sam",
    monitoring: scheduler === "disabled" ? "disabled" : "enabled",
    scheduler,
    lastCycle:
      scheduler === "never_run"
        ? null
        : {
            runId: runId(scheduler === "stale" ? 12 : 0),
            completedAt: iso(scheduler === "stale" ? 12 : 0),
            checked: 2,
            failed: 1,
            observerSuspect: scenario.observerSuspect ?? false,
          },
    monitors: {
      total: scenario.maintenance === true ? 3 : 2,
      enabled: scenario.maintenance === true ? 3 : 2,
      byState: {
        operational: 1,
        suspect: 0,
        degraded: 0,
        outage: 1,
        maintenance: scenario.maintenance === true ? 1 : 0,
        unknown: 0,
      },
    },
    openIncidents: 1,
    drill: {
      active: drill?.active ?? false,
      failing: drill?.failing ?? false,
      startedAt: drill?.active === true ? drill.startedAt : null,
      openIncidentId: null,
    },
  };
}

function measure(
  used: number,
  projected: number,
  limit: number,
  basis: UsageMeasure["basis"] = "topology",
  status: UsageMeasure["status"] = "on_track",
): UsageMeasure {
  return { used, projected, limit, basis, status };
}

function usage(scenario: Scenario): SystemUsage {
  const midnight = Math.floor(NOW / 86_400_000) * 86_400_000;
  const cycles = Math.floor((NOW - midnight) / 60_000);
  return {
    day: new Date(midnight).toISOString().slice(0, 10),
    since: new Date(midnight).toISOString(),
    cycles,
    expectedCycles: cycles,
    checks: cycles * 2,
    workflowSteps: measure(cycles, 1_440, 16_667),
    requests: measure(cycles * 3, 4_320, 333_333, "pace"),
    d1RowsWritten: measure(4_200 + cycles * 7, 14_280, 1_666_667),
    d1RowsRead: measure(cycles * 210, 302_400, 833_333_333, "pace"),
    alertEmails:
      scenario.emailsCapped === true
        ? measure(100, 100, 100, "cap", "capped")
        : measure(3, 100, 100, "cap"),
  };
}

/** Cloudflare reports Workers degraded, and Google Cloud's feed hasn't answered for 18 minutes. */
function providers(): SystemResponse["providers"] {
  const ok = (name: string) => ({ name, state: "operational" as const });
  return {
    dependencies: [
      {
        provider: "cloudflare",
        name: "Cloudflare",
        mark: "cloudflare",
        usedFor: "the monitoring cycle, this dashboard and the status page",
        state: "degraded",
        components: [
          { name: "Workers", state: "degraded" },
          ok("Workflows"),
          ok("D1"),
          ok("Workers KV"),
          ok("Access"),
        ],
        events: [
          {
            kind: "incident",
            title: "Increased error rates for Workers in some locations",
            impact: "minor",
            status: "identified",
            url: "https://www.cloudflarestatus.com/incidents/example",
            startedAt: iso(48),
            scheduledUntil: null,
            latestUpdate: "We have identified the cause and are rolling out a fix.",
            latestUpdateAt: iso(16),
            components: ["Workers"],
          },
        ],
      },
      {
        provider: "resend",
        name: "Resend",
        mark: "resend",
        usedFor: "alert emails and their delivery reports",
        state: "operational",
        components: [ok("Single Email"), ok("Email Events")],
        events: [],
      },
      {
        provider: "github",
        name: "GitHub",
        mark: "github",
        usedFor: "infrared’s repository and the builds it triggers",
        state: "operational",
        components: [ok("Git Operations"), ok("Webhooks")],
        events: [],
      },
    ],
    feeds: [
      {
        provider: "cloudflare",
        name: "Cloudflare",
        host: "www.cloudflarestatus.com",
        connector: "statuspage",
        lastReadAt: iso(2),
        fresh: true,
        failures: 0,
        problem: null,
        httpStatus: null,
      },
      {
        provider: "github",
        name: "GitHub",
        host: "www.githubstatus.com",
        connector: "statuspage",
        lastReadAt: iso(2),
        fresh: true,
        failures: 0,
        problem: null,
        httpStatus: null,
      },
      {
        provider: "resend",
        name: "Resend",
        host: "resend-status.com",
        connector: "statuspage",
        lastReadAt: iso(2),
        fresh: true,
        failures: 0,
        problem: null,
        httpStatus: null,
      },
      {
        provider: "google-cloud",
        name: "Google Cloud",
        host: "status.cloud.google.com",
        connector: "google-cloud-status",
        lastReadAt: iso(18),
        fresh: false,
        failures: 4,
        problem: "timeout",
        httpStatus: null,
      },
    ],
    readIntervalMinutes: 5,
  };
}

function system(scenario: Scenario, drill: DrillView): SystemResponse {
  const base = summary(scenario);
  return {
    environment: base.environment,
    worker: "acme-ops",
    version: { id: "a1b2c3d4-0000-4000-8000-000000000000", tag: null, uploadedAt: iso(90) },
    release: { version: "0.1.0", check: "on", newer: "0.2.0", checkedAt: iso(240) },
    monitoring: base.monitoring,
    scheduler: { status: base.scheduler, staleAfterSeconds: 150, lastCycle: base.lastCycle },
    topology: {
      hash: topology.hash,
      projects: 2,
      monitors: 2,
      enabledMonitors: 2,
      maxEnabledMonitors: 24,
    },
    retention: {
      checkResultDays: 30,
      checkRollupDays: 90,
      notificationDays: 90,
      cycleRecordDays: 1,
      usageDays: 90,
      workflowInstanceSuccessDays: 1,
      workflowInstanceErrorDays: 3,
      incidents: "indefinite",
    },
    usage: usage(scenario),
    alerts: {
      status: scenario.environment === "preview" ? "off" : "ready",
      problem: null,
      from: "alerts@example.com",
      recipients: 2,
      recipientLabels: ["Personal inbox", "Recipient 2"],
      deliveryEvents: "on",
      sentToday: scenario.emailsCapped === true ? 100 : 3,
      dailyCap: 100,
      lastEmail: { event: "opened", status: "delivered", at: iso(23) },
    },
    // The last hour, missing two minutes and with one slow cycle. It runs up to the current minute,
    // so the chart's latest slot has a cycle even if the page's clock has moved into a new minute.
    cycles: Array.from({ length: 61 }, (_, index) => 60 - index)
      .filter((ago) => ago !== 40 && ago !== 41)
      .map((ago) => ({
        runId: runId(ago),
        durationMs: ago === 12 ? 10_400 : 520 + ((ago * 37) % 380),
        checked: 2,
        failed: ago <= 23 ? 1 : 0,
      })),
    watchdog: {
      setup: "on",
      service: "Better Stack",
      last:
        scenario.watchdogFailing === true
          ? { at: iso(1), status: 0 }
          : { at: new Date(NOW - 12_000).toISOString(), status: 200 },
    },
    drill,
    connectors: [
      {
        ...CONNECTORS.statuspage,
        hosts: ["www.cloudflarestatus.com", "www.githubstatus.com", "resend-status.com"],
        status: null,
        cloudflare: null,
        listings: null,
        certificates: null,
      },
      {
        ...CONNECTORS["google-cloud-status"],
        hosts: ["status.cloud.google.com"],
        status: null,
        cloudflare: null,
        listings: null,
        certificates: null,
      },
      {
        ...CONNECTORS.github,
        hosts: ["api.github.com"],
        status: {
          app: "on",
          webhook: "on",
          problem: null,
          attemptedAt: iso(4),
          lastReadAt: iso(4),
          lastWebhookAt: iso(1),
          repositories: [
            { repository: "example-org/website", problem: null },
            {
              repository: "example-org/inkwell",
              problem: "Not installed on example-org/inkwell",
            },
          ],
        },
        cloudflare: null,
        listings: null,
        certificates: null,
      },
      {
        ...CONNECTORS.cloudflare,
        hosts: ["api.cloudflare.com"],
        status: null,
        cloudflare: {
          token: "on",
          problem: null,
          lastReadAt: iso(3),
          guardCheckedAt: iso(150),
          workers: [{ worker: "website", problem: null }],
        },
        listings: null,
        certificates: null,
      },
      {
        ...CONNECTORS.listings,
        hosts: ["marketplace.visualstudio.com", "open-vsx.org", "registry.npmjs.org"],
        status: null,
        cloudflare: null,
        listings: {
          lastReadAt: iso(2),
          listings: [
            {
              node: "inkwell-vscode",
              label: "atlas.inkwell",
              marketplace: "VS Code Marketplace",
              problem: null,
            },
            {
              node: "inkwell-openvsx",
              label: "atlas/inkwell",
              marketplace: "Open VSX",
              problem: null,
            },
          ],
        },
        certificates: null,
      },
      {
        ...CONNECTORS.domains,
        hosts: ["cloudflare-dns.com", "data.iana.org", "rdap.verisign.com", "rdap.cctld.au"],
        status: null,
        cloudflare: null,
        listings: null,
        certificates: null,
      },
      {
        ...CONNECTORS.certificates,
        hosts: ["api.certspotter.com"],
        status: null,
        cloudflare: null,
        listings: null,
        certificates: {
          key: "off",
          pausedUntil: null,
          hosts: [
            certificateFor("www.example.com", scenario.certificateWarning === true),
            certificateFor("inkwell.example.com", false),
          ],
        },
      },
    ],
    reporters: [
      {
        id: "gitlab-ci",
        label: "GitLab CI",
        endpoint: "https://infrared.example.com/hooks/events/gitlab-ci",
        secret: "REPORT_KEY_GITLAB_CI",
        keySet: true,
        previousKey: { usedAt: iso(26 * 60) },
        dailyCap: 1000,
        writes: [
          { node: "stock-api-repo", label: "stock-api", kind: "repository" },
          { node: "stock-api-deploy", label: "Deploy", kind: "delivery" },
          { node: "stock-api-runtime", label: "stock-api", kind: "runtime" },
        ],
        heartbeats: [],
        lastAcceptedAt: iso(8),
        lastRefusal: { reason: "stale", at: iso(95) },
        today: { accepted: 14, duplicate: 2, refused: 1 },
      },
    ],
    domains: [
      exampleCom(scenario.domainWarnings === true),
      {
        name: "example.com.au",
        hosts: [{ host: "shop.example.com.au", resolves: false }],
        nameServers: ["ns1.example.net", "ns2.example.net"],
        nameServersSince: iso(40 * 24 * 60),
        nameServersChangedAt: iso(3 * 24 * 60),
        dnssec: "broken",
        expires: { at: "2028-11-05T00:00:00.000Z", source: "declared" },
        registrar: null,
        statuses: [],
        dns: {
          readAt: iso(14 * 60),
          attemptedAt: iso(20),
          problem: "DNS read failed · HTTP 503",
          stale: true,
        },
        // Its registry turned the last try away; the read before still stands.
        registration: {
          readAt: iso(20 * 60),
          attemptedAt: iso(50),
          problem: "Registration read failed · HTTP 429",
          stale: false,
          server: "rdap.cctld.au",
        },
      },
    ],
    providers: providers(),
    lastCleanup: {
      date: iso(0).slice(0, 10),
      completedAt: iso(30),
      checkResultsDeleted: 2880,
      rollupsDeleted: 192,
      notificationsDeleted: 0,
    },
  };
}

/**
 * example.com, as the domains connector last read it: renewing in 200 days, or, with domain
 * warnings, in 9 days with its name servers changed 2 days ago.
 */
function exampleCom(warn: boolean): DomainView {
  return {
    name: "example.com",
    hosts: [
      { host: "www.example.com", resolves: true },
      { host: "inkwell.example.com", resolves: true },
    ],
    nameServers: warn
      ? ["ana.ns.cloudflare.com", "rob.ns.cloudflare.com"]
      : ["kara.ns.cloudflare.com", "rob.ns.cloudflare.com"],
    nameServersSince: iso(200 * 24 * 60),
    nameServersChangedAt: warn ? iso(2 * 24 * 60) : null,
    dnssec: "signed",
    expires: { at: iso(-(warn ? 9 : 200) * 24 * 60 - 60), source: "registry" },
    registrar: "Example Registrar, Inc.",
    statuses: ["client transfer prohibited"],
    dns: { readAt: iso(2 * 60), attemptedAt: iso(2 * 60), problem: null, stale: false },
    registration: {
      readAt: iso(5 * 60),
      attemptedAt: iso(5 * 60),
      problem: null,
      stale: false,
      server: "rdap.verisign.com",
    },
  };
}

/**
 * A monitored host's certificate, as Cert Spotter last showed it: Google Trust Services, renewed
 * 20 days ago and expiring in 70; or, warned, issued 81 days ago and expiring in 9.
 */
function certificateFor(host: string, warn: boolean): CertificateView {
  const DAY = 24 * 60;
  const notAfter = iso(-(warn ? 9 : 70) * DAY - 60);
  const certificate = {
    notBefore: iso((warn ? 81 : 20) * DAY),
    notAfter,
    issuer: "Google Trust Services",
    issuerDn: "C=US, O=Google Trust Services, CN=WE1",
    names: [host, `*.${host.slice(host.indexOf(".") + 1)}`],
  };
  return {
    host,
    certificate,
    found: true,
    read: { readAt: iso(3 * 60), attemptedAt: iso(3 * 60), problem: null, stale: false },
    warning: certificateWarning(certificate, Date.parse(iso(0))),
  };
}

/** The topology with www.example.com's certificate overdue: on its endpoint and header. */
function withCertificateWarning(base: TopologyResponse): TopologyResponse {
  const view = certificateFor("www.example.com", true);
  const warning = view.warning;
  if (warning === null) return base;
  return {
    ...base,
    projects: base.projects.map((project) => {
      const endpoint = project.nodes.find(
        (node) => node.kind === "endpoint" && node.label === "www.example.com",
      );
      if (endpoint?.kind !== "endpoint" || endpoint.monitor === undefined) return project;
      return {
        ...project,
        items: [
          ...project.items,
          {
            kind: "certificate-warning" as const,
            node: endpoint.id,
            monitor: endpoint.monitor,
            host: view.host,
            warning,
          },
        ],
        nodes: project.nodes.map((node) =>
          node.id !== endpoint.id
            ? node
            : {
                ...node,
                attached: [
                  {
                    kind: "certificate" as const,
                    id: `${node.id}:certificate`,
                    host: view.host,
                    warning,
                  },
                  ...node.attached,
                ],
              },
        ),
      };
    }),
  };
}

/** A monitored host on example.com, with what needs attention, as the API gives it. */
function hostOnExampleCom(host: string, warn: boolean): HostDomainView {
  const domain = exampleCom(warn);
  return {
    ...domain,
    host,
    resolves: true,
    warnings: domainWarnings(domain, Date.parse(iso(0))),
  };
}

/** The topology with example.com's warnings: rows on its endpoints, items in their headers. */
function withDomainWarnings(base: TopologyResponse): TopologyResponse {
  return {
    ...base,
    projects: base.projects.map((project) => {
      const endpoint = project.nodes.find((node) => node.kind === "endpoint");
      if (endpoint?.kind !== "endpoint" || endpoint.monitor === undefined) return project;
      const { warnings } = hostOnExampleCom(endpoint.label, true);
      return {
        ...project,
        items: [
          ...project.items,
          ...warnings.map((warning) => ({
            kind: "domain-warning" as const,
            node: endpoint.id,
            monitor: endpoint.monitor ?? "",
            domain: "example.com",
            warning,
          })),
        ],
        nodes: project.nodes.map((node) =>
          node.id !== endpoint.id
            ? node
            : {
                ...node,
                attached: [
                  ...node.attached,
                  ...warnings.map((warning) => ({
                    kind: "domain" as const,
                    id: `${node.id}:domain:${warning.kind}`,
                    domain: "example.com",
                    warning,
                  })),
                ],
              },
        ),
      };
    }),
  };
}

function monitorDetail(
  id: string,
  warn: boolean,
  certificateWarned = false,
): MonitorDetail | undefined {
  const monitor = monitors.find((candidate) => candidate.id === id);
  if (monitor === undefined) return undefined;
  const host = new URL(monitor.url).hostname;
  return {
    ...monitor,
    domain: hostOnExampleCom(host, warn),
    certificate: certificateFor(host, certificateWarned && host === "www.example.com"),
    intervalSeconds: 60,
    timeoutMs: 10000,
    assertion:
      id === "inkwell"
        ? { type: "exact", value: "ok", expectedStatus: 200, maxBytes: 64 }
        : {
            type: "html",
            selector: 'link[rel="canonical"]',
            attribute: "href",
            comparison: "equals",
            value: monitor.url,
            maxBytes: 32768,
          },
    incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
  };
}

function checksFor(id: string): MonitorChecksResponse {
  const failing = id === "inkwell";
  return {
    monitorId: id,
    window: "24h",
    checks: Array.from({ length: 120 }, (_, index) => {
      const minutesAgo = 119 - index;
      return check(minutesAgo, failing && minutesAgo < 24 ? "failure" : "success");
    }),
  };
}

const STATS_SHAPES: Record<StatsWindow, { slices: number; minutes: number }> = {
  "1h": { slices: 60, minutes: 1 },
  "24h": { slices: 96, minutes: 15 },
  "7d": { slices: 84, minutes: 120 },
  "30d": { slices: 30, minutes: 1440 },
  "90d": { slices: 90, minutes: 1440 },
};

/**
 * Stats over a window: Inkwell has failed for its last 23 minutes, with an incident open for the
 * last 22; the website had one isolated failure three hours ago, which opened no incident.
 */
function statsFor(id: string, window: StatsWindow): MonitorStats {
  const { slices, minutes } = STATS_SHAPES[window];
  const size = minutes * 60_000;
  const last = Math.floor(NOW / size) * size;
  // Count whole minutes up to and including the current one, so totals don't depend on the clock.
  const nowMinute = Math.floor(NOW / 60_000) * 60_000;
  const failingFrom = id === "inkwell" ? nowMinute - 23 * 60_000 : Infinity;
  const isolated = id === "website" ? nowMinute - 180 * 60_000 : -Infinity;
  const incidentFrom = id === "inkwell" ? nowMinute - 22 * 60_000 : Infinity;
  const buckets: StatsBucket[] = Array.from({ length: slices }, (_, index) => {
    const start = last - (slices - 1 - index) * size;
    const end = Math.min(start + size, nowMinute + 60_000);
    const checks = Math.max(0, Math.round((end - start) / 60_000));
    const failingMinutes = Math.max(0, Math.round((end - Math.max(start, failingFrom)) / 60_000));
    const failures =
      Math.min(checks, failingMinutes) + (isolated >= start && isolated < end ? 1 : 0);
    const median = 120 + (index % 7) * 10;
    return {
      start: `${new Date(start).toISOString().slice(0, 16)}Z`,
      minutes,
      checks,
      failures,
      medianMs: failures >= checks ? null : median,
      p95Ms: failures >= checks ? null : median + 60,
      lastFailure: failures > 0 ? { reason: "unexpected_status", statusCode: 503 } : null,
      downMinutes: Math.max(0, Math.round((end - Math.max(start, incidentFrom)) / 60_000)),
      maintenanceMinutes: 0,
    };
  });
  const checks = buckets.reduce((sum, bucket) => sum + bucket.checks, 0);
  const failures = buckets.reduce((sum, bucket) => sum + bucket.failures, 0);
  const downMinutes = buckets.reduce((sum, bucket) => sum + bucket.downMinutes, 0);
  return {
    monitorId: id,
    checks,
    failures,
    uptime: checks === 0 ? null : (checks - failures) / checks,
    availability: checks === 0 ? null : 1 - downMinutes / checks,
    downMinutes,
    maintenanceMinutes: 0,
    incidents: id === "inkwell" ? 1 : 0,
    medianMs: 150,
    p95Ms: 210,
    buckets,
  };
}

function windowOf(url: URL): StatsWindow {
  const window = url.searchParams.get("window");
  return window === "1h" || window === "7d" || window === "30d" || window === "90d"
    ? window
    : "24h";
}

/** Answers every /api request for `page` from the fixtures above. */
/** A delivery's and a repository's panel details. */
const runFixture = (overrides: Partial<RunView>): RunView => ({
  id: "workers-builds:9f1e2a3b",
  node: "website-build",
  kind: "deploy",
  name: "Workers Builds: website",
  number: null,
  state: "passed",
  branch: "main",
  startedAt: iso(13),
  endedAt: iso(12),
  sha: HEAD_SHA,
  steps: [],
  failedStep: null,
  errors: [],
  url: "https://dash.cloudflare.com/example/workers/services/view/website/production/builds/9f1e2a3b",
  version: null,
  reference: { kind: "build", id: "9f1e2a3b" },
  message: "Add the consent region header",
  commitUrl: `https://github.com/example-org/website/commit/${HEAD_SHA}`,
  ...overrides,
});

const nodeDetails: Record<string, NodeDetailResponse> = {
  "website-build": {
    node: "website-build",
    connector: {
      name: "GitHub",
      lastReadAt: iso(4),
      lastWebhookAt: iso(12),
      fresh: true,
      reported: false,
    },
    delivery: {
      runs: [
        runFixture({ state: "failed" }),
        runFixture({
          id: "workers-builds:0d23d85b",
          sha: PREVIOUS_SHA,
          startedAt: iso(3 * 1_440 + 1),
          endedAt: iso(3 * 1_440),
          version: "8745f0c9-0000-4000-8000-000000000000",
          reference: { kind: "build", id: "0d23d85b" },
          message: "Forward the client IP",
        }),
      ],
      runtime: { id: "website-worker", label: "website" },
      serving: { sha: PREVIOUS_SHA, at: iso(3 * 1_440) },
      events: [
        {
          kind: "incident",
          title: "Delayed webhook deliveries",
          impact: "minor",
          status: "investigating",
          url: "https://www.githubstatus.com/incidents/example",
          startedAt: iso(19),
          scheduledUntil: null,
          latestUpdate: null,
          latestUpdateAt: null,
          components: ["Webhooks"],
          provider: "github",
          name: "GitHub",
          host: "www.githubstatus.com",
          mark: "github",
          endedAt: null,
          pathComponents: ["Webhooks"],
        },
      ],
    },
    repository: null,
    runtime: null,
    listing: null,
  },
  "website-repo": {
    node: "website-repo",
    connector: {
      name: "GitHub",
      lastReadAt: iso(4),
      lastWebhookAt: null,
      fresh: true,
      reported: false,
    },
    delivery: null,
    repository: {
      branch: "main",
      head: {
        sha: HEAD_SHA,
        message: "Add the consent region header",
        committedAt: iso(15),
        url: `https://github.com/example-org/website/commit/${HEAD_SHA}`,
      },
      ci: [
        runFixture({
          id: "actions:1:1",
          node: "website-repo",
          kind: "ci",
          name: "CI",
          number: 40,
          startedAt: iso(15),
          endedAt: iso(13),
          url: "https://github.com/example-org/website/actions/runs/1",
          reference: { kind: "run", id: "#40" },
        }),
      ],
      checks: [],
      lastFinished: null,
      pullRequests: [
        {
          number: 125,
          title: "feat: reading time on posts",
          author: "example-author",
          draft: true,
          branch: "feat/reading-time",
          sha: "b81c4e0".padEnd(40, "6"),
          openedAt: iso(120),
          url: "https://github.com/example-org/website/pull/125",
          ci: "passing",
          previews: [
            {
              node: "website-worker",
              label: "website",
              url: "https://feat-reading-time-website.example.workers.dev/",
              at: iso(115),
            },
          ],
        },
      ],
      scheduled: [],
    },
    runtime: null,
    listing: null,
  },
  "website-worker": {
    node: "website-worker",
    connector: {
      name: "Cloudflare",
      lastReadAt: iso(3),
      lastWebhookAt: null,
      fresh: true,
      reported: false,
    },
    delivery: null,
    repository: null,
    runtime: {
      deployments: [
        {
          id: "dep-rebuild-0001",
          createdAt: iso(8 * 60),
          source: "wrangler",
          triggeredBy: "deployment",
          versions: [
            {
              version: "90c180ed-1111-4000-8000-000000000000",
              percent: 100,
              origin: "rebuild",
              sha: PREVIOUS_SHA,
              message: "Forward the client IP",
              commitUrl: `https://github.com/example-org/website/commit/${PREVIOUS_SHA}`,
              reference: null,
              delivery: { id: "website-build", label: "Deploy main" },
            },
          ],
        },
        {
          id: "dep-build-0002",
          createdAt: iso(3 * 1_440),
          source: "wrangler",
          triggeredBy: "deployment",
          versions: [
            {
              version: "8745f0c9-2222-4000-8000-000000000000",
              percent: 100,
              origin: "pipeline",
              sha: PREVIOUS_SHA,
              message: "Forward the client IP",
              commitUrl: `https://github.com/example-org/website/commit/${PREVIOUS_SHA}`,
              reference: { kind: "build", id: "0d23d85b" },
              delivery: { id: "website-build", label: "Deploy main" },
            },
          ],
        },
        {
          id: "dep-rollback-0003",
          createdAt: iso(4 * 1_440),
          source: "dashboard",
          triggeredBy: "rollback",
          versions: [
            {
              version: "c07a9150-3333-4000-8000-000000000000",
              percent: 100,
              origin: "outside",
              sha: null,
              message: null,
              commitUrl: null,
              reference: null,
              delivery: null,
            },
          ],
        },
      ],
      resources: [
        { type: "d1", name: "SESSIONS_DB" },
        { type: "schedule", name: "17 1,14 * * *" },
      ],
    },
    listing: null,
  },
};

/** The website's latest change: CI passed, its deploy failed, so no new version. */
const changeDetail: ChangeDetailResponse = {
  project: { id: "website", label: "Example website" },
  sha: HEAD_SHA,
  message: "Add the consent region header",
  author: "Example Author",
  committedAt: iso(15),
  branch: "main",
  url: `https://github.com/example-org/website/commit/${HEAD_SHA}`,
  stages: {
    ci: "passed",
    deploy: "failed",
    version: "skipped",
    check: "skipped",
    release: null,
  },
  live: { serving: 0, of: 1 },
  published: { listed: 0, of: 0 },
  nodes: [
    {
      kind: "repository",
      node: "website-repo",
      label: "website",
      runs: nodeDetails["website-repo"]?.repository?.ci.slice(0, 1) ?? [],
    },
    {
      kind: "delivery",
      node: "website-build",
      label: "Deploy main",
      run: nodeDetails["website-build"]?.delivery?.runs[0] ?? null,
    },
    {
      kind: "runtime",
      node: "website-worker",
      label: "website",
      version: null,
      deployedAt: null,
      live: false,
      waiting: false,
    },
  ],
  connector: {
    name: "GitHub",
    lastReadAt: iso(4),
    lastWebhookAt: iso(12),
    fresh: true,
    reported: false,
  },
};

/** The website project's history: a live commit, a failed one, a rollback and an incident. */
const LIVE_SHA = "ac39280".padEnd(40, "2");
function websiteHistory(range: HistoryRange, heartbeatMissed = false): ProjectHistoryResponse {
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const run = (
    id: string,
    state: "passed" | "failed",
    sha: string,
    start: number,
    end: number,
  ): RunView => ({
    id: `workers-builds:${id}`,
    node: "website-build",
    kind: "deploy",
    name: "Workers Builds: website",
    number: null,
    state,
    branch: "main",
    startedAt: iso(start),
    endedAt: iso(end),
    sha,
    steps: [],
    failedStep: null,
    errors: [],
    url: `https://dash.cloudflare.com/example/builds/${id}`,
    version: null,
    reference: { kind: "build", id },
    message: null,
    commitUrl: null,
  });
  return {
    project: "website",
    range,
    // From midnight at the start of the range, as the API sends it.
    from: iso((days - 1) * 1_440),
    to: iso(0),
    figures: {
      availability: {
        lowest: 0.9989,
        monitors: [
          {
            id: "website",
            label: "Example website",
            host: "www.example.com",
            availability: 0.9989,
          },
        ],
      },
      deploys: { total: 3, failed: 1, outside: 1 },
      incidents: { count: 1, longestMinutes: 14, downMinutes: 14 },
      commitToLive: { medianSeconds: 184, of: 1 },
      releases: null,
      heartbeats: heartbeatMissed ? { onTime: 12, due: 14 } : { onTime: 13, due: 14 },
    },
    commits: [
      {
        sha: HEAD_SHA,
        message: "Add the consent region header",
        author: "Example Author",
        committedAt: iso(15),
        url: `https://github.com/example-org/website/commit/${HEAD_SHA}`,
        stages: {
          ci: "passed",
          deploy: "failed",
          version: "skipped",
          check: "skipped",
          release: null,
        },
        liveAt: null,
        failed: {
          delivery: "website-build",
          label: "Deploy main",
          run: run("17f71da7", "failed", HEAD_SHA, 14, 12),
          keptServing: LIVE_SHA,
        },
      },
      {
        sha: LIVE_SHA,
        message: "Tighten the cache headers",
        author: "Example Author",
        committedAt: iso(2 * 1_440 + 400),
        url: `https://github.com/example-org/website/commit/${LIVE_SHA}`,
        stages: {
          ci: "passed",
          deploy: "passed",
          version: "passed",
          check: "passed",
          release: null,
        },
        liveAt: new Date(Date.parse(iso(2 * 1_440 + 400)) + 184_000).toISOString(),
        failed: null,
      },
    ],
    deploys: [
      { at: iso(2 * 1_440 + 397), node: "website-build", state: "passed", kind: "run" },
      { at: iso(1_440 + 300), node: "website-worker", state: "passed", kind: "outside" },
      { at: iso(12), node: "website-build", state: "failed", kind: "run" },
    ],
    outside: [
      {
        node: "website-worker",
        label: "website",
        deployment: {
          id: "dep-back",
          createdAt: iso(1_440 + 300),
          source: "dashboard",
          triggeredBy: "rollback",
          versions: [
            {
              version: "1f0c88a2-0000-4000-8000-000000000000",
              percent: 100,
              origin: "pipeline",
              sha: LIVE_SHA,
              message: "Tighten the cache headers",
              commitUrl: null,
              reference: null,
              delivery: null,
            },
          ],
        },
        previous: null,
      },
    ],
    incidents: [
      ...(heartbeatMissed
        ? [
            {
              id: HEARTBEAT_INCIDENT,
              kind: "heartbeat" as const,
              monitorId: "nightly-export",
              monitorLabel: "Nightly export",
              host: null,
              openedAt: iso(6 * 60 - 15),
              recoveredAt: null,
              openingReason: "missed" as const,
              openingRunId: NIGHTLY_DUE,
              latestUpdate: null,
              deploysOnPath: 0,
            },
          ]
        : []),
      {
        id: RECOVERED_INCIDENT,
        kind: "monitor",
        monitorId: "website",
        monitorLabel: "Example website",
        host: "www.example.com",
        openedAt: iso(373),
        recoveredAt: iso(359),
        openingReason: "timeout",
        openingRunId: runId(373),
        latestUpdate: recoveredIncident.latestUpdate,
        deploysOnPath: 1,
      },
    ],
    releases: [],
    providerEvents: [
      {
        ...workersIncident,
        provider: "cloudflare",
        name: "Cloudflare",
        host: "www.cloudflarestatus.com",
        mark: "cloudflare",
        endedAt: null,
        pathComponents: ["Workers"],
      },
    ],
    scheduled: [],
    // A failure in maintenance the day before, which opened nothing.
    heartbeats: heartbeatMissed
      ? [
          {
            heartbeat: "nightly-export",
            label: "Nightly export",
            due: iso(30 * 60),
            state: "failed",
            reportedAt: iso(30 * 60 - 1),
            error: "D1_ERROR: no such table: exports",
            incidentId: null,
            context: "maintenance",
          },
        ]
      : [],
    maintenance: [],
    connectors: [
      { name: "GitHub", readAt: iso(2), fresh: true },
      { name: "Cloudflare", readAt: iso(2), fresh: true },
    ],
    truncated: false,
  };
}

export async function mockApi(page: Page, scenario: Scenario = {}): Promise<void> {
  // The failure drill's state for this page, changed by its POST like the real API.
  let drill: DrillView = {
    active: scenario.drillActive === true,
    failing: scenario.drillActive === true,
    startedAt: scenario.drillActive === true ? iso(3) : null,
    finishedAt: null,
    available: true,
    incident: null,
  };
  // Maintenance windows for this page, changed by its requests like the real API.
  let windows: MaintenanceWindowView[] = [
    {
      id: "window-next",
      title: "DNS provider change",
      note: null,
      startsAt: new Date(NOW + 2 * 86_400_000).toISOString(),
      endsAt: new Date(NOW + 2 * 86_400_000 + 3_600_000).toISOString(),
      plannedEndsAt: new Date(NOW + 2 * 86_400_000 + 3_600_000).toISOString(),
      openEnded: false,
      status: "upcoming",
      monitorIds: ["website"],
    },
  ];
  // The open incident's updates and notes, changed by its requests like the real API.
  let openUpdates = [...OPEN_UPDATES];
  clockSetAt = Date.now();
  await page.clock.install({ time: NOW });
  await page.route("**/api/**", async (route) => {
    if (scenario.unauthorized === true) {
      await route.fulfill({ status: 401, json: { error: "unauthorized" } });
      return;
    }
    const url = new URL(route.request().url());
    const path = url.pathname;
    const send = (body: unknown) => route.fulfill({ json: body });
    const notFound = () => route.fulfill({ status: 404, json: { error: "not_found" } });

    const manual = /^\/api\/monitors\/([^/]+)\/check$/.exec(path);
    if (manual?.[1] !== undefined && route.request().method() === "POST") {
      if (scenario.checkLimited === true) {
        return route.fulfill({
          status: 429,
          headers: { "Retry-After": "24" },
          json: { error: "rate_limited", retryAfterSeconds: 24 },
        });
      }
      const failing = manual[1] === "inkwell";
      return send({
        monitorId: manual[1],
        check: {
          checkedAt: new Date(fixtureNow()).toISOString(),
          outcome: failing ? "failure" : "success",
          failureReason: failing ? "unexpected_status" : null,
          statusCode: failing ? 503 : 200,
          latencyMs: failing ? 180 : 142,
          assertionPassed: failing ? null : true,
          finalHost: failing ? "inkwell.example.com" : "www.example.com",
        },
      });
    }

    const method = route.request().method();
    if (path === "/api/maintenance" && method === "GET") return send({ windows });
    if (path === "/api/maintenance" && method === "POST") {
      const body = route.request().postDataJSON() as MaintenanceRequest;
      const start = body.startsAt === null ? fixtureNow() : Date.parse(body.startsAt);
      const end = new Date(start + (body.minutes ?? 1440) * 60_000).toISOString();
      const created: MaintenanceWindowView = {
        id: `window-${String(windows.length + 1)}`,
        title: body.title,
        note: body.note,
        startsAt: new Date(start).toISOString(),
        endsAt: end,
        plannedEndsAt: end,
        openEnded: body.minutes === null,
        status: body.startsAt === null ? "active" : "upcoming",
        monitorIds: body.monitorIds,
      };
      windows = [...windows, created];
      return route.fulfill({ status: 201, json: created });
    }
    const updatePath = /^\/api\/incidents\/([^/]+)\/updates(?:\/([^/]+))?$/.exec(path);
    if (updatePath?.[1] === OPEN_INCIDENT) {
      const id = updatePath[2];
      if (id === undefined && method === "POST") {
        const body = route.request().postDataJSON() as IncidentUpdateRequest;
        const created: IncidentUpdateView = {
          id: `written-${String(openUpdates.length + 1)}`,
          kind: body.kind,
          status: body.status,
          message: body.message.trim(),
          createdAt: new Date(fixtureNow()).toISOString(),
          editedAt: null,
        };
        openUpdates = [...openUpdates, created];
        return route.fulfill({ status: 201, json: created });
      }
      if (id !== undefined && method === "DELETE") {
        openUpdates = openUpdates.filter((update) => update.id !== id);
        return route.fulfill({ status: 204 });
      }
      if (id !== undefined && method === "PUT") {
        const body = route.request().postDataJSON() as EditIncidentUpdateRequest;
        openUpdates = openUpdates.map((update) =>
          update.id === id
            ? {
                ...update,
                status: body.status,
                message: body.message.trim(),
                editedAt: new Date(fixtureNow()).toISOString(),
              }
            : update,
        );
        return send(openUpdates.find((update) => update.id === id));
      }
    }
    const windowPath = /^\/api\/maintenance\/([^/]+)(?:\/(end|extend))?$/.exec(path);
    if (windowPath?.[1] !== undefined) {
      const id = windowPath[1];
      if (method === "DELETE") {
        windows = windows.filter((window) => window.id !== id);
        return route.fulfill({ status: 204 });
      }
      if (windowPath[2] === "end") {
        windows = windows.map((window) =>
          window.id === id
            ? { ...window, status: "completed", endsAt: new Date(fixtureNow()).toISOString() }
            : window,
        );
        return send(windows.find((window) => window.id === id));
      }
    }

    if (path === "/api/summary") return send(summary(scenario, drill));
    if (path === "/api/topology") {
      // Projects show when they were last checked once monitoring has stalled or paused.
      const fresh = (scenario.scheduler ?? "healthy") === "healthy";
      const missed = scenario.heartbeatMissed === true ? withMissedHeartbeat(topology) : topology;
      const warned = scenario.domainWarnings === true ? withDomainWarnings(missed) : missed;
      const shown = scenario.certificateWarning === true ? withCertificateWarning(warned) : warned;
      return send({ ...shown, monitoring: { fresh, lastCheckedAt: iso(fresh ? 0 : 12) } });
    }
    if (path === "/api/heartbeats") return send(heartbeatList(scenario.heartbeatMissed === true));
    if (path === "/api/heartbeats/stats") {
      const asked = url.searchParams.get("window") ?? "30d";
      const window = (STATS_WINDOWS as readonly string[]).includes(asked)
        ? (asked as StatsWindow)
        : "30d";
      return send(heartbeatStats(window, scenario.heartbeatMissed === true));
    }
    if (path === "/api/heartbeats/nightly-export") {
      return send(nightlyDetail(scenario.heartbeatMissed === true));
    }
    if (path.startsWith("/api/heartbeats/")) return notFound();
    const nodeDetail = /^\/api\/nodes\/([^/]+)$/.exec(path)?.[1];
    if (nodeDetail !== undefined) {
      const found = nodeDetails[nodeDetail];
      return found === undefined
        ? send({
            node: nodeDetail,
            connector: null,
            delivery: null,
            repository: null,
            runtime: null,
          })
        : send(found);
    }
    if (path === "/api/topology/changed") return send({ runsChangedAt: iso(12) });
    if (path === `/api/changes/website/${HEAD_SHA}`) {
      return send(
        scenario.ciNotRun === true
          ? {
              ...changeDetail,
              stages: { ...changeDetail.stages, ci: "not-run" },
              nodes: changeDetail.nodes.map((part) =>
                part.kind === "repository" ? { ...part, runs: [] } : part,
              ),
            }
          : changeDetail,
      );
    }
    if (path === "/api/projects/website/history") {
      const range = url.searchParams.get("range");
      const history = websiteHistory(
        range === "7d" || range === "90d" ? range : "30d",
        scenario.heartbeatMissed === true,
      );
      const [first] = history.deploys;
      if (scenario.busyDay === true && first !== undefined) {
        history.deploys.push(...Array.from({ length: 8 }, () => ({ ...first })));
      }
      return send(history);
    }
    if (path === "/api/monitors") return send(monitors);
    if (path === "/api/incidents") {
      const alert = scenario.alert;
      const listed =
        scenario.heartbeatMissed === true
          ? { ...incidents, open: [...incidents.open, heartbeatIncident()] }
          : incidents;
      return send(
        alert === undefined
          ? listed
          : { ...listed, open: listed.open.map((incident) => ({ ...incident, alert })) },
      );
    }
    if (path === "/api/system/drill" && route.request().method() === "POST") {
      const { action } = route.request().postDataJSON() as { action: "simulate" | "end" };
      drill =
        action === "simulate"
          ? {
              ...drill,
              active: true,
              failing: true,
              startedAt: new Date(fixtureNow()).toISOString(),
            }
          : { ...drill, failing: false };
      return send(drill);
    }
    if (path === "/api/system") return send(system(scenario, drill));
    if (path === "/api/domains") return send(system(scenario, drill).domains);
    if (path === "/api/system/budget") return send(budget);
    if (path === `/api/incidents/${RECOVERED_INCIDENT}`) return send(recoveredDetail);
    if (path === `/api/incidents/${HEARTBEAT_INCIDENT}`) return send(heartbeatDetail());
    if (path === `/api/incidents/${OPEN_INCIDENT}`) {
      const written = openUpdates.filter((update) => update.kind === "update");
      const last = written.at(-1);
      const warn = scenario.domainWarnings === true;
      const stage = scenario.recovers?.stage ?? 0;
      const recovered = stage >= 1;
      const settled = stage >= 2;
      const [alertEmail] = openDetail.notifications;
      return send({
        ...openDetail,
        ...(recovered && alertEmail !== undefined
          ? {
              recoveredAt: iso(0),
              notifications: [
                settled ? { ...alertEmail, delivery: "opened", openedAt: iso(0) } : alertEmail,
                {
                  ...alertEmail,
                  event: "recovered",
                  delivery: settled ? "delivered" : "sent",
                  createdAt: iso(0),
                  attemptedAt: iso(0),
                  sentAt: iso(0),
                  deliveredAt: settled ? iso(0) : null,
                },
              ],
            }
          : {}),
        openingReason: warn ? "network_error" : openDetail.openingReason,
        domain: hostOnExampleCom("inkwell.example.com", warn),
        certificate: certificateFor("inkwell.example.com", false),
        updates: openUpdates,
        updateCount: written.length,
        latestUpdate:
          last?.status == null
            ? null
            : { status: last.status, message: last.message, createdAt: last.createdAt },
      });
    }

    if (path === "/api/monitors/stats") {
      return send({
        window: windowOf(url),
        end: runId(0),
        monitors: monitors.map((monitor) => statsFor(monitor.id, windowOf(url))),
      });
    }
    const stats = /^\/api\/monitors\/([^/]+)\/stats$/.exec(path);
    if (stats?.[1] !== undefined) {
      const id = stats[1];
      if (monitors.every((monitor) => monitor.id !== id)) return notFound();
      const entry = statsFor(id, windowOf(url));
      const from = entry.buckets[0]?.start ?? "";
      const failures =
        id === "inkwell"
          ? Array.from({ length: 8 }, (_, minutesAgo) => check(minutesAgo, "failure"))
          : [check(180, "failure")];
      return send({
        ...entry,
        window: windowOf(url),
        end: runId(0),
        recentFailures: failures.filter((failure) => failure.runId >= from),
      });
    }
    const checks = /^\/api\/monitors\/([^/]+)\/checks$/.exec(path);
    if (checks?.[1] !== undefined) return send(checksFor(checks[1]));
    const detail = /^\/api\/monitors\/([^/]+)$/.exec(path);
    if (detail?.[1] !== undefined) {
      const monitor = monitorDetail(
        detail[1],
        scenario.domainWarnings === true,
        scenario.certificateWarning === true,
      );
      return monitor === undefined ? notFound() : send(monitor);
    }
    return notFound();
  });
}

/** A time this many milliseconds before the fixtures' clock, as the browser's clock sees it. */
const before = (ms: number) => new Date(fixtureNow() - ms).toISOString();

export const FIXTURE = { OPEN_INCIDENT, RECOVERED_INCIDENT, topology, nodeDetails, before };
