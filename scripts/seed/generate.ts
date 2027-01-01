/**
 * Builds SQL that fills a local or Preview database with believable sample data for the compiled
 * topology's monitors: 24 hours of checks, and 15-minute summaries with a few incidents going back 90
 * days. Never run it against production: it deletes existing data.
 */
import { incidentIdFor } from "../../src/worker/monitor/state-machine.ts";
import { certificateHosts } from "../../src/shared/certificates.ts";
import { dueTimes, runIdOf } from "../../src/shared/heartbeats.ts";
import { summarise } from "../../src/shared/latency.ts";
import type { CompiledTopology, ListingNode } from "../../src/shared/topology.ts";
import { listingUrl } from "../../src/worker/connectors/listings/map.ts";
import { bucketOf, ROLLUP_COLUMNS, rollupSql } from "../../src/worker/db/rollup-sql.ts";

interface Outcome {
  status: number | null;
  reason: string | null;
  latency: number | null;
}

const MINUTE = 60_000;

function runIdFor(time: number): string {
  return `${new Date(Math.floor(time / MINUTE) * MINUTE).toISOString().slice(0, 16)}Z`;
}

function sql(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/** Deterministic pseudo-random numbers, so the sample data is the same on every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

interface Scenario {
  /** Minutes ago (inclusive) that failed, with the failure for each. */
  failures: Map<number, Outcome>;
}

const SUCCESS: Outcome = { status: 200, reason: null, latency: 0 };

/** The monitor still failing when the sample data ends: its incident is open. */
export const STILL_DOWN = "inkwell";

/** The heartbeat whose newest run reported a failure, its incident open: the last, when there are two or more. */
export function failingHeartbeat(topology: CompiledTopology): string | null {
  return topology.heartbeats.length < 2 ? null : (topology.heartbeats.at(-1)?.id ?? null);
}

/**
 * Sample story: Inkwell hasn't answered for 25 minutes (an open incident from a network error), the
 * Compass docs had a 14-minute timeout incident six hours ago, the design system failed its
 * latest check (suspect) and the Relay failed once three hours ago.
 */
function scenarioFor(monitorId: string): Scenario {
  const failures = new Map<number, Outcome>();
  const range = (from: number, to: number, outcome: Outcome) => {
    for (let ago = from; ago >= to; ago--) failures.set(ago, outcome);
  };
  if (monitorId === STILL_DOWN)
    range(24, 0, { status: null, reason: "network_error", latency: null });
  if (monitorId === "compass-docs")
    range(374, 361, { status: null, reason: "timeout", latency: null });
  if (monitorId === "design-system")
    range(0, 0, { status: 200, reason: "assertion_failed", latency: 140 });
  if (monitorId === "relay")
    range(180, 180, { status: 502, reason: "unexpected_status", latency: 95 });
  return { failures };
}

/** Older incidents, before the last 24 hours: days ago, minutes after midnight UTC, and length. */
interface PastIncident {
  daysAgo: number;
  atMinute: number;
  minutes: number;
  reason: string;
  status: number | null;
}

const PAST_INCIDENTS: Record<string, PastIncident[]> = {
  inkwell: [
    { daysAgo: 12, atMinute: 380, minutes: 38, reason: "unexpected_status", status: 503 },
    { daysAgo: 47, atMinute: 1210, minutes: 9, reason: "timeout", status: null },
  ],
  "compass-docs": [
    { daysAgo: 23, atMinute: 700, minutes: 72, reason: "network_error", status: null },
  ],
  "atlas-site": [
    { daysAgo: 61, atMinute: 95, minutes: 6, reason: "unexpected_status", status: 502 },
  ],
  "design-system": [
    { daysAgo: 5, atMinute: 1330, minutes: 18, reason: "assertion_failed", status: 200 },
  ],
  relay: [{ daysAgo: 33, atMinute: 610, minutes: 4, reason: "unexpected_status", status: 502 }],
};

const DAY = 24 * 60 * MINUTE;

/** The monitor in a maintenance window right now, in the sample story. */
const MAINTENANCE_MONITOR = "relay";
/** How far back the sample summaries go, matching their retention. */
const HISTORY_DAYS = 90;

export function generateSeedSql(topology: CompiledTopology, now: number): string {
  const statements: string[] = [
    "DELETE FROM maintenance_window_monitors",
    "DELETE FROM maintenance_windows",
    "DELETE FROM notification_log",
    "DELETE FROM incident_updates",
    "DELETE FROM incident_events",
    "DELETE FROM incidents",
    "DELETE FROM monitor_state",
    "DELETE FROM check_rollups",
    "DELETE FROM check_results",
    "DELETE FROM system_state",
    "DELETE FROM cycles",
    "DELETE FROM usage_days",
    "DELETE FROM provider_components",
    "DELETE FROM provider_events",
    "DELETE FROM provider_feed_gaps",
    "DELETE FROM runs",
    "DELETE FROM changes",
    "DELETE FROM pull_requests",
    "DELETE FROM previews",
    "DELETE FROM deployments",
    "DELETE FROM resources",
    "DELETE FROM listings",
    "DELETE FROM releases",
    "DELETE FROM report_days",
    "DELETE FROM heartbeat_runs",
    "DELETE FROM domains",
    "DELETE FROM domain_events",
    "DELETE FROM certificates",
  ];
  const latestRun = Math.floor(now / MINUTE) * MINUTE;
  const at = (ago: number, seconds = 2) =>
    new Date(latestRun - ago * MINUTE + seconds * 1000).toISOString();
  const runAt = (ago: number) => runIdFor(latestRun - ago * MINUTE);

  topology.monitors
    .filter((monitor) => monitor.enabled)
    .forEach((monitor, index) => {
      const next = random(index + 1);
      const base = 60 + index * 35;
      const { failures } = scenarioFor(monitor.id);
      const host = new URL(monitor.url).host;
      const rows: string[] = [];

      for (let ago = 24 * 60 - 1; ago >= 0; ago--) {
        const failure = failures.get(ago);
        const outcome = failure ?? { ...SUCCESS, latency: Math.round(base + next() * base * 0.6) };
        rows.push(
          `(${[
            sql(monitor.id),
            sql(runAt(ago)),
            sql(at(ago)),
            sql(failure === undefined ? "success" : "failure"),
            sql(outcome.reason),
            sql(outcome.status),
            sql(outcome.latency),
            failure === undefined ? "1" : outcome.reason === "assertion_failed" ? "0" : "NULL",
            sql(outcome.status === null ? null : host),
          ].join(", ")})`,
        );
      }
      for (let start = 0; start < rows.length; start += 200) {
        statements.push(
          `INSERT INTO check_results (monitor_id, run_id, checked_at, outcome, failure_reason, status_code, latency_ms, assertion_passed, final_host) VALUES\n${rows
            .slice(start, start + 200)
            .join(",\n")}`,
        );
      }

      // Older history as 15-minute summaries, up to the first bucket the raw checks cover.
      const firstRaw = Date.parse(bucketOf(runAt(24 * 60 - 1)));
      const past = (PAST_INCIDENTS[monitor.id] ?? []).map((incident) => {
        const first =
          Math.floor((latestRun - incident.daysAgo * DAY) / DAY) * DAY + incident.atMinute * MINUTE;
        const opening = first + (monitor.incidentPolicy.failuresToOpen - 1) * MINUTE;
        return { ...incident, first, opening, recovery: opening + incident.minutes * MINUTE };
      });
      const failingAt = (minute: number) =>
        past.find((incident) => minute >= incident.first && minute < incident.recovery);
      const history = random(index + 101);
      const rollups: string[] = [];
      for (
        let bucket = firstRaw - 15 * MINUTE;
        bucket >= firstRaw - HISTORY_DAYS * DAY + DAY;
        bucket -= 15 * MINUTE
      ) {
        const latencies: number[] = [];
        let failed: PastIncident | undefined;
        let failures = 0;
        for (let minute = bucket; minute < bucket + 15 * MINUTE; minute += MINUTE) {
          const incident = failingAt(minute);
          if (incident === undefined) latencies.push(Math.round(base + history() * base * 0.6));
          else {
            failures++;
            failed = incident;
          }
        }
        const summary = summarise(latencies);
        rollups.push(
          `(${[
            sql(monitor.id),
            sql(runIdFor(bucket)),
            "15",
            sql(failures),
            sql(latencies.length),
            sql(latencies.reduce((sum, latency) => sum + latency, 0)),
            sql(summary.max),
            ...summary.bands.map(sql),
            sql(failed?.reason ?? null),
            sql(failed?.status ?? null),
          ].join(", ")})`,
        );
      }
      for (let start = 0; start < rollups.length; start += 200) {
        statements.push(
          `INSERT INTO check_rollups (${ROLLUP_COLUMNS.join(", ")}) VALUES\n${rollups
            .slice(start, start + 200)
            .join(",\n")}`,
        );
      }
      for (const incident of past) {
        const id = incidentIdFor(monitor.id, runIdFor(incident.opening));
        const openedAt = new Date(incident.opening + 4_000).toISOString();
        const recoveredAt = new Date(incident.recovery + 3_000).toISOString();
        statements.push(
          `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id) VALUES (${[
            sql(id),
            sql(monitor.id),
            sql("recovered"),
            sql(openedAt),
            sql(runIdFor(incident.opening)),
            sql(runIdFor(incident.first)),
            sql(incident.reason),
            sql(recoveredAt),
            sql(runIdFor(incident.recovery)),
          ].join(", ")})`,
          `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id) VALUES (${[
            sql(id),
            sql(openedAt),
            sql("opened"),
            sql(
              `Opened after ${String(monitor.incidentPolicy.failuresToOpen)} consecutive failed checks (${incident.reason}).`,
            ),
            sql(runIdFor(incident.opening)),
          ].join(", ")}), (${[
            sql(id),
            sql(recoveredAt),
            sql("recovered"),
            sql(
              `Recovered after ${String(monitor.incidentPolicy.successesToRecover)} consecutive successful checks.`,
            ),
            sql(runIdFor(incident.recovery)),
          ].join(", ")})`,
          notification(id, "opened", openedAt, new Date(incident.opening + 6_000).toISOString()),
          notification(
            id,
            "recovered",
            recoveredAt,
            new Date(incident.recovery + 5_000).toISOString(),
          ),
        );
      }

      // The current failing streak: consecutive failed minutes counting back from the latest run.
      let streak = 0;
      while (failures.has(streak)) streak++;
      const failingNow = streak > 0;
      const consecutiveFailures = Math.min(streak, monitor.incidentPolicy.failuresToOpen);
      const inOutage = consecutiveFailures >= monitor.incidentPolicy.failuresToOpen;
      const firstFailureAgo = failingNow ? streak - 1 : null;
      const openingAgo =
        firstFailureAgo === null
          ? null
          : firstFailureAgo - (monitor.incidentPolicy.failuresToOpen - 1);
      const openIncidentId =
        inOutage && openingAgo !== null ? incidentIdFor(monitor.id, runAt(openingAgo)) : null;
      const lastFailure = [...failures.entries()].sort(([a], [b]) => a - b)[0]?.[1];

      statements.push(
        `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures, consecutive_successes, state_changed_at, failing_since_run_id, last_failure_reason, open_incident_id) VALUES (${[
          sql(monitor.id),
          sql(
            inOutage
              ? "outage"
              : failingNow
                ? "suspect"
                : monitor.id === MAINTENANCE_MONITOR
                  ? "maintenance"
                  : "operational",
          ),
          sql(consecutiveFailures),
          sql(failingNow ? 0 : monitor.incidentPolicy.successesToRecover),
          sql(
            at(
              inOutage && openingAgo !== null
                ? openingAgo
                : failingNow
                  ? 0
                  : monitor.id === MAINTENANCE_MONITOR
                    ? 20
                    : 24 * 60 - 1,
            ),
          ),
          sql(firstFailureAgo === null ? null : runAt(firstFailureAgo)),
          sql(lastFailure?.reason ?? null),
          sql(openIncidentId),
        ].join(", ")})`,
      );

      if (openIncidentId !== null && openingAgo !== null && firstFailureAgo !== null) {
        const reason = failures.get(openingAgo)?.reason ?? "internal_error";
        statements.push(
          `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason) VALUES (${[
            sql(openIncidentId),
            sql(monitor.id),
            sql("open"),
            sql(at(openingAgo)),
            sql(runAt(openingAgo)),
            sql(runAt(firstFailureAgo)),
            sql(reason),
          ].join(", ")})`,
          `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id) VALUES (${[
            sql(openIncidentId),
            sql(at(openingAgo)),
            sql("opened"),
            sql(
              `Opened after ${String(monitor.incidentPolicy.failuresToOpen)} consecutive failed checks (${reason}).`,
            ),
            sql(runAt(openingAgo)),
          ].join(", ")})`,
          notification(openIncidentId, "opened", at(openingAgo), at(openingAgo, 4)),
          ...incidentUpdates(
            openIncidentId,
            [
              [
                openingAgo - 6,
                "update",
                "investigating",
                "The site isn’t answering. We’re looking into it.",
              ],
              [
                openingAgo - 11,
                "note",
                null,
                "DNS still resolves, so it’s the server. The last deploy is the likely cause; rolling back.",
              ],
              [
                openingAgo - 15,
                "update",
                "identified",
                "The last deploy left the site without a route. We’re rolling it back now.",
              ],
            ].filter(([ago]) => (ago as number) > 0) as SampleUpdate[],
            at,
          ),
        );
      }

      if (monitor.id === "compass-docs") {
        const first = 374;
        const opening = first - (monitor.incidentPolicy.failuresToOpen - 1);
        const recovery = 361 - monitor.incidentPolicy.successesToRecover;
        const id = incidentIdFor(monitor.id, runAt(opening));
        statements.push(
          `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id) VALUES (${[
            sql(id),
            sql(monitor.id),
            sql("recovered"),
            sql(at(opening, 10)),
            sql(runAt(opening)),
            sql(runAt(first)),
            sql("timeout"),
            sql(at(recovery)),
            sql(runAt(recovery)),
          ].join(", ")})`,
          `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id) VALUES (${[
            sql(id),
            sql(at(opening, 10)),
            sql("opened"),
            sql(
              `Opened after ${String(monitor.incidentPolicy.failuresToOpen)} consecutive failed checks (timeout).`,
            ),
            sql(runAt(opening)),
          ].join(", ")}), (${[
            sql(id),
            sql(at(recovery)),
            sql("recovered"),
            sql(
              `Recovered after ${String(monitor.incidentPolicy.successesToRecover)} consecutive successful checks.`,
            ),
            sql(runAt(recovery)),
          ].join(", ")})`,
          notification(id, "opened", at(opening, 10), at(opening, 12)),
          notification(id, "recovered", at(recovery), at(recovery, 2)),
          ...incidentUpdates(
            id,
            [
              [
                opening - 4,
                "update",
                "investigating",
                "The API reference is slow to respond. We’re looking into it.",
              ],
              [
                recovery - 5,
                "update",
                "resolved",
                "Its host restarted and it’s back to normal. Nothing was lost.",
              ],
            ],
            at,
          ),
        );
      }
    });

  const enabled = topology.monitors.filter((monitor) => monitor.enabled);
  statements.push(...maintenanceWindows(new Set(enabled.map((monitor) => monitor.id)), latestRun));
  const failedNow = enabled.filter((monitor) => scenarioFor(monitor.id).failures.has(0)).length;
  statements.push(
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("last_cycle"),
      sql(
        JSON.stringify({
          runId: runAt(0),
          completedAt: at(0, 3),
          checked: enabled.length,
          failed: failedNow,
          observerSuspect: false,
        }),
      ),
      sql(at(0, 3)),
    ].join(", ")})`,
  );

  // The last hour of cycles, with one slow one, and today's usage as the cycles would have counted it.
  const timing = random(97);
  const cycleRows: string[] = [];
  for (let ago = 59; ago >= 0; ago--) {
    const failed = enabled.filter((monitor) => scenarioFor(monitor.id).failures.has(ago)).length;
    // A slow cycle, as when a check waits out its 10-second timeout.
    const duration = ago === 23 ? 10_400 : Math.round(480 + timing() * 420);
    cycleRows.push(
      `(${[
        sql(runAt(ago)),
        sql(at(ago, 1 + duration / 1000)),
        sql(duration),
        sql(enabled.length),
        sql(failed),
        sql(enabled.length),
      ].join(", ")})`,
    );
  }
  statements.push(
    `INSERT INTO cycles (run_id, completed_at, duration_ms, checked, failed, subrequests) VALUES\n${cycleRows.join(",\n")}`,
  );
  const cyclesToday = Math.floor((latestRun % 86_400_000) / MINUTE) + 1;
  const apiRequests = Math.round(cyclesToday * 1.6);
  const providerReads = Math.floor(cyclesToday / 5);
  statements.push(
    `INSERT INTO usage_days (day, first_run_id, cycles, step_attempts, checks, rows_read, rows_written, api_requests, provider_reads, peak_subrequests) VALUES (${[
      sql(new Date(latestRun).toISOString().slice(0, 10)),
      sql(runIdFor(latestRun - (cyclesToday - 1) * MINUTE)),
      sql(cyclesToday),
      sql(cyclesToday + providerReads + 2),
      sql(cyclesToday * enabled.length),
      sql(cyclesToday * (40 + enabled.length * 6) + apiRequests * 180),
      // The daily cleanup, then each cycle's results, rollups and bookkeeping, then the dashboard's counting.
      sql(
        enabled.length * (1_440 + 96) +
          1_440 +
          cyclesToday * (enabled.length * 2 + 3) +
          apiRequests,
      ),
      sql(apiRequests),
      sql(providerReads),
      sql(enabled.length + 2),
    ].join(", ")})`,
  );
  statements.push(...providerStatus(topology, latestRun));
  statements.push(...deliveryRecords(topology, latestRun));
  statements.push(...reportRecords(topology, latestRun));
  statements.push(...heartbeatRecords(topology, latestRun));

  // Today's cleanup, a few minutes after midnight UTC.
  const cleanupAt = new Date(Math.floor(latestRun / 86_400_000) * 86_400_000 + 5 * MINUTE + 3_000);
  statements.push(
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("last_cleanup"),
      sql(
        JSON.stringify({
          date: cleanupAt.toISOString().slice(0, 10),
          completedAt: cleanupAt.toISOString(),
          checkResultsDeleted: enabled.length * 1_440,
          rollupsDeleted: enabled.length * 96,
          notificationsDeleted: 0,
        }),
      ),
      sql(cleanupAt.toISOString()),
    ].join(", ")})`,
  );

  // Summarise the seeded history into 15-minute rollups, as each cycle would have.
  statements.push(rollupSql(null));
  return `${statements.join(";\n")};\n`;
}

/** A made-up commit hash, the same for the same seed. */
function fakeSha(seed: string): string {
  let hash = 0x811c9dc5;
  let out = "";
  for (let round = 0; out.length < 40; round++) {
    for (const char of `${seed}:${String(round)}`)
      hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    out += (hash >>> 0).toString(16).padStart(8, "0");
  }
  return out.slice(0, 40);
}

/**
 * Sample delivery records, as the GitHub connector would store them, so a Preview's map and panels
 * show each state: the first project has CI and its deploys running, open pull requests with
 * previews and a passing post-deploy check; the second a failed Workers Builds deploy; the third a
 * commit no CI ran on; the fourth CI failing on main with where it failed; and a GitHub Actions
 * delivery a failed deploy with its steps and error line, during a GitHub incident since resolved.
 * The rest passed.
 */
/**
 * Sample reports, as reporters would send them, for the nodes a reporter writes: a repository's CI
 * on its three newest commits, a delivery's deploys (one failed three days ago, with its error
 * lines), a runtime's versions, and each reporter's counts and state, with a stale report refused
 * today. A topology without reporters gets none.
 */
function reportRecords(topology: CompiledTopology, latestRun: number): string[] {
  const iso = (minutesAgo: number) => new Date(latestRun - minutesAgo * MINUTE).toISOString();
  const statements: string[] = [];
  const run = (
    reporter: string,
    options: {
      id: string;
      node: string;
      kind: string;
      name: string;
      state: string;
      sha: string;
      startedAgo: number;
      endedAgo: number | null;
      errors?: string[];
      version?: string | null;
    },
  ) =>
    `INSERT INTO runs (connector, id, node, kind, name, number, state, branch, sha, started_at, ended_at, steps, failed_step, errors, url, version, source_updated_at, updated_at) VALUES (${[
      sql("report"),
      sql(`${reporter}:${options.id}`),
      sql(options.node),
      sql(options.kind),
      sql(options.name),
      "NULL",
      sql(options.state),
      sql("main"),
      sql(options.sha),
      sql(iso(options.startedAgo)),
      options.endedAgo === null ? "NULL" : sql(iso(options.endedAgo)),
      sql("[]"),
      "NULL",
      sql(JSON.stringify(options.errors ?? [])),
      "NULL",
      options.version == null ? "NULL" : sql(options.version),
      sql(iso(options.endedAgo ?? options.startedAgo)),
      sql(iso(options.endedAgo ?? options.startedAgo)),
    ].join(", ")})`;
  // Three commits a day apart, newest 20 minutes ago.
  const commits = [20, 20 + 1_440, 20 + 3 * 1_440];
  for (const project of topology.projects) {
    const sha = (index: number) => fakeSha(`${project.id}:reported:${String(index)}`);
    // A runtime a connector-read delivery deploys reports the commits that delivery deployed
    // (deliveryRecords), not these.
    const readDeploys = new Set(
      project.edges
        .filter((edge) => edge.relationship === "deploys")
        .filter((edge) =>
          project.nodes.some(
            (node) => node.id === edge.from && node.kind === "delivery" && node.source !== null,
          ),
        )
        .map((edge) => edge.to),
    );
    for (const node of project.nodes) {
      if (node.kind === "endpoint" || node.kind === "listing" || node.reportedBy === null) continue;
      if (readDeploys.has(node.id)) continue;
      const reporter = node.reportedBy;
      commits.forEach((ago, index) => {
        if (node.kind === "repository") {
          statements.push(
            run(reporter, {
              id: `ci-${node.id}-${String(index)}`,
              node: node.id,
              kind: "ci",
              name: "test",
              state: "passed",
              sha: sha(index),
              startedAgo: ago + 4,
              endedAgo: ago + 1,
            }),
          );
        } else if (node.kind === "delivery") {
          const failed = index === 2;
          statements.push(
            run(reporter, {
              id: `deploy-${node.id}-${String(index)}`,
              node: node.id,
              kind: "deploy",
              name: "deploy:production",
              state: failed ? "failed" : "passed",
              sha: sha(index),
              startedAgo: ago,
              endedAgo: ago - 2,
              ...(failed
                ? { errors: ["Health check on port 8080 timed out after 60 s"] }
                : { version: `v1.4.${String(2 - index)}` }),
            }),
          );
        } else if (index < 2) {
          // The failed deploy made no version.
          statements.push(
            `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, sha, updated_at) VALUES (${[
              sql("report"),
              sql(`${reporter}:version-${node.id}-${String(index)}`),
              sql(node.id),
              sql(iso(ago - 2)),
              sql("report"),
              "NULL",
              sql(JSON.stringify([{ version: `v1.4.${String(2 - index)}`, percent: 100 }])),
              sql(sha(index)),
              sql(iso(ago - 2)),
            ].join(", ")})`,
          );
        }
      });
    }
  }
  const day = iso(0).slice(0, 10);
  for (const reporter of topology.reporters) {
    for (const [outcome, count] of [
      ["accepted", 14],
      ["duplicate", 2],
      ["stale", 1],
    ] as const) {
      statements.push(
        `INSERT INTO report_days (reporter, day, outcome, count) VALUES (${[
          sql(reporter.id),
          sql(day),
          sql(outcome),
          String(count),
        ].join(", ")})`,
      );
    }
    statements.push(
      `INSERT INTO system_state (key, value, updated_at) VALUES (${[
        sql(`reporter:${reporter.id}`),
        sql(
          JSON.stringify({
            lastAcceptedAt: iso(18),
            lastRefusal: { reason: "stale", at: iso(95) },
          }),
        ),
        sql(iso(18)),
      ].join(", ")})`,
    );
  }
  return statements;
}

/**
 * Thirty days of each heartbeat's runs, newest first, each already judged, with the incidents they
 * opened. Most pass on time; the first heartbeat has a late run, and a missed and a failed run whose
 * incidents recovered at the next pass. The last heartbeat's newest run reported a failure, whose
 * incident is open, and it missed a run nine back (recovered). Any between missed a run two back
 * (recovered) and pass now.
 */
function heartbeatRecords(topology: CompiledTopology, latestRun: number): string[] {
  const iso = (at: number) => new Date(at).toISOString();
  const failingId = failingHeartbeat(topology);
  return topology.heartbeats.flatMap((heartbeat, index) => {
    const grace = heartbeat.graceMinutes * MINUTE;
    const upTo = latestRun - grace;
    const dues =
      heartbeat.everyMinutes === null
        ? dueTimes(heartbeat, null, upTo - 30 * 1_440 * MINUTE, upTo, 200)
        : Array.from(
            { length: Math.min(200, Math.floor((30 * 1_440) / heartbeat.everyMinutes)) },
            (_, step) => upTo - step * (heartbeat.everyMinutes ?? 0) * MINUTE,
          );
    const failing =
      index === 0
        ? { late: 3, missed: 8, failed: 15 }
        : heartbeat.id === failingId
          ? { failed: 0, missed: 9 }
          : { missed: 2, failed: -1 };
    const runs = dues.map((due, step) => {
      const state =
        step === failing.missed
          ? "missed"
          : step === failing.failed
            ? "failed"
            : "late" in failing && step === failing.late
              ? "late"
              : "passed";
      const started = due + 2_000;
      const ended =
        state === "late" ? due + grace + 7 * MINUTE : started + 1_400 + ((step * 137) % 900);
      return { due, dueRunId: runIdOf(due), state, started, ended };
    });
    const statements = runs.map(
      ({ dueRunId, state, started, ended }) =>
        `INSERT INTO heartbeat_runs (heartbeat_id, due_run_id, state, started_at, ended_at, report_id, errors, judged_run_id) VALUES (${[
          sql(heartbeat.id),
          sql(dueRunId),
          sql(state),
          state === "missed" ? "NULL" : sql(iso(started)),
          state === "missed" ? "NULL" : sql(iso(ended)),
          state === "missed" ? "NULL" : sql(`${heartbeat.id}-${dueRunId}`),
          state === "failed"
            ? sql(
                JSON.stringify([
                  "D1_ERROR: query timed out after 30 s",
                  "at retention (src/cron.ts:41)",
                ]),
              )
            : "NULL",
          sql(dueRunId),
        ].join(", ")})`,
    );

    // Each missed or failed run opened an incident; the next run, which passed, recovered it.
    let open: { id: string; at: string; dueRunId: string; reason: string } | null = null;
    for (const [step, run] of runs.entries()) {
      if (run.state !== "missed" && run.state !== "failed") continue;
      const id = incidentIdFor(heartbeat.id, run.dueRunId);
      const openedAt = iso(run.state === "missed" ? run.due + grace : run.ended);
      const reason = run.state === "missed" ? "missed" : "reported_failure";
      const next = runs[step - 1];
      const recovered = next === undefined ? null : { at: iso(next.ended), runId: next.dueRunId };
      const due = `${run.dueRunId.slice(0, 10)} ${run.dueRunId.slice(11, 16)} UTC`;
      statements.push(
        `INSERT INTO incidents (id, monitor_id, status, opened_at, opening_run_id, first_failure_run_id, opening_reason, recovered_at, recovery_run_id) VALUES (${[
          sql(id),
          sql(heartbeat.id),
          sql(recovered === null ? "open" : "recovered"),
          sql(openedAt),
          sql(run.dueRunId),
          sql(run.dueRunId),
          sql(reason),
          sql(recovered?.at ?? null),
          sql(recovered?.runId ?? null),
        ].join(", ")})`,
        `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id) VALUES (${[
          sql(id),
          sql(openedAt),
          sql("opened"),
          sql(
            run.state === "missed"
              ? `The run due ${due} didn't report within its grace (${String(heartbeat.graceMinutes)} min).`
              : `The run due ${due} reported a failure.`,
          ),
          sql(run.dueRunId),
        ].join(", ")})`,
        notification(id, "opened", openedAt, iso(Date.parse(openedAt) + 4_000)),
      );
      if (recovered === null) {
        open = { id, at: openedAt, dueRunId: run.dueRunId, reason };
        continue;
      }
      statements.push(
        `INSERT INTO incident_events (incident_id, occurred_at, event_type, summary, run_id) VALUES (${[
          sql(id),
          sql(recovered.at),
          sql("recovered"),
          sql(
            `The run due ${recovered.runId.slice(0, 10)} ${recovered.runId.slice(11, 16)} UTC passed.`,
          ),
          sql(recovered.runId),
        ].join(", ")})`,
        notification(id, "recovered", recovered.at, iso(Date.parse(recovered.at) + 4_000)),
      );
    }
    const newest = runs[0];
    statements.push(
      `INSERT INTO monitor_state (monitor_id, runtime_state, consecutive_failures, consecutive_successes, state_changed_at, failing_since_run_id, last_failure_reason, open_incident_id) VALUES (${[
        sql(heartbeat.id),
        sql(open === null ? "operational" : "outage"),
        sql(open === null ? 0 : 1),
        sql(open === null ? 1 : 0),
        sql(open?.at ?? iso(newest?.ended ?? latestRun)),
        sql(open?.dueRunId ?? null),
        sql(open === null ? (index === 0 ? "reported_failure" : "missed") : open.reason),
        sql(open?.id ?? null),
      ].join(", ")})`,
    );
    return statements;
  });
}

/**
 * For each project with listings: four releases over 75 days, the newest made two days ago, the
 * first listing on it and the rest still on the one before, so one reads as matching and the
 * others as behind.
 */
/**
 * Each listed domain as if read: signed, every host resolving, a name-server change five days ago,
 * DNS read 2 hours ago and registration 5 hours ago, with a sample registrar.
 */
function domainRecords(topology: CompiledTopology, iso: (minutesAgo: number) => string): string[] {
  if (topology.domains.length === 0) return [];
  const DAY = 24 * 60;
  const nameServers = ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"];
  return [
    ...topology.domains.flatMap((domain) => [
      `INSERT INTO domains (name, name_servers, dnssec, hosts, expires_at, registrar, statuses, dns_since, rdap_since, updated_at) VALUES (${[
        sql(domain.name),
        sql(JSON.stringify(nameServers)),
        sql("signed"),
        sql(JSON.stringify(domain.hosts.map((host) => ({ host, resolves: true })))),
        sql(domain.renews === null ? iso(-200 * DAY) : null),
        sql("Sample Registrar Pty Ltd"),
        sql(JSON.stringify(["server renew prohibited"])),
        sql(iso(40 * DAY)),
        sql(iso(40 * DAY)),
        sql(iso(5 * DAY)),
      ].join(", ")})`,
      `INSERT INTO domain_events (domain, at, kind, before, after) VALUES (${[
        sql(domain.name),
        sql(iso(5 * DAY)),
        sql("name_servers"),
        sql(JSON.stringify(["old1.example.net", "old2.example.net"])),
        sql(JSON.stringify(nameServers)),
      ].join(", ")})`,
    ]),
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("domains_connector"),
      sql(
        JSON.stringify({
          domains: topology.domains.map((domain) => ({
            name: domain.name,
            hosts: domain.hosts,
            dns: { attemptedAt: iso(120), readAt: iso(120), problem: null },
            rdap: {
              attemptedAt: iso(300),
              readAt: iso(300),
              problem: null,
              server: "rdap.example.org",
            },
          })),
        }),
      ),
      sql(iso(120)),
    ].join(", ")})`,
  ];
}

/**
 * Each monitored host's certificate as if read 3 hours ago: Google Trust Services, issued 20 days
 * ago for 90 days, except the second host's, issued 81 days ago and never renewed, so its renewal
 * shows as overdue.
 */
function certificateRecords(
  topology: CompiledTopology,
  iso: (minutesAgo: number) => string,
): string[] {
  const hosts = certificateHosts(topology.monitors);
  if (hosts.length === 0) return [];
  const DAY = 24 * 60;
  return [
    ...hosts.map((host, index) => {
      const issued = index === 1 ? 81 : 20;
      return `INSERT INTO certificates (host, not_before, not_after, issuer, issuer_dn, names, since, updated_at) VALUES (${[
        sql(host),
        sql(iso(issued * DAY)),
        sql(iso((issued - 90) * DAY)),
        sql("Google Trust Services"),
        sql("C=US, O=Google Trust Services, CN=WE1"),
        sql(JSON.stringify([host])),
        sql(iso(issued * DAY)),
        sql(iso(issued * DAY)),
      ].join(", ")})`;
    }),
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("certificates_connector"),
      sql(
        JSON.stringify({
          hosts: hosts.map((host) => ({
            host,
            attemptedAt: iso(180),
            readAt: iso(180),
            problem: null,
            found: true,
          })),
          pausedUntil: null,
          hour: { start: iso(180), requests: hosts.length * 2 },
        }),
      ),
      sql(iso(180)),
    ].join(", ")})`,
  ];
}

function listingRecords(topology: CompiledTopology, iso: (minutesAgo: number) => string): string[] {
  const DAY = 24 * 60;
  return topology.projects.flatMap((project) => {
    const listings = project.nodes.filter((node): node is ListingNode => node.kind === "listing");
    if (listings.length === 0) return [];
    const release = (tag: string, ago: number) =>
      `INSERT INTO releases (repository, tag, name, published_at, url, first_seen_at) VALUES (${[
        sql(project.repository),
        sql(tag),
        sql(tag.slice(1)),
        sql(iso(ago)),
        sql(`https://github.com/${project.repository}/releases/tag/${tag}`),
        sql(iso(ago)),
      ].join(", ")})`;
    return [
      release("v1.2.0", 2 * DAY),
      release("v1.1.9", 9 * DAY),
      release("v1.1.8", 40 * DAY),
      release("v1.1.7", 75 * DAY),
      ...listings.map((node, index) => {
        const version = index === 0 ? "1.2.0" : "1.1.9";
        const ago = index === 0 ? 2 * DAY - 6 : 9 * DAY - 6;
        const url = listingUrl(
          node.marketplace === "npm"
            ? { node: node.id, marketplace: node.marketplace, package: node.package }
            : { node: node.id, marketplace: node.marketplace, extension: node.extension },
        );
        return `INSERT INTO listings (node, version, published_at, versions, url, changed_at) VALUES (${[
          sql(node.id),
          sql(version),
          sql(iso(ago)),
          sql(
            JSON.stringify(
              index === 0 ? ["1.2.0", "1.1.9", "1.1.8", "1.1.7"] : ["1.1.9", "1.1.8", "1.1.7"],
            ),
          ),
          sql(url),
          sql(iso(ago)),
        ].join(", ")})`;
      }),
    ];
  });
}

/** Sample commit messages, so a Preview's commits read like real ones. */
const MESSAGES = [
  "Tighten the cache headers",
  "Update the header layout",
  "Fix the mobile menu's focus order",
  "Lazy-load images below the fold",
  "Add an RSS feed",
  "Retry failed fetches once",
  "Move fonts to the same origin",
  "Fix a typo on the about page",
  "Show the build date in the footer",
  "Tighten the content security policy",
  "Add a 404 page",
  "Update dependencies",
  "Cache API responses for a minute",
  "Trim unused CSS",
  "Add structured data to posts",
  "Fix dark mode contrast on links",
];

/** Older commits for a project's 90-day history: one every five to eight days, oldest last. */
function olderCommits(projectId: string, index: number, after: number) {
  const DAY = 24 * 60;
  const found: { sha: string; ago: number; message: string }[] = [];
  let ago = after;
  for (let k = 0; k < 14; k += 1) {
    ago += DAY * (5 + ((index + k) % 4)) + 97 * ((k % 3) + 1);
    if (ago > 88 * DAY) break;
    found.push({
      sha: fakeSha(`${projectId}:older:${String(k)}`),
      ago,
      message: MESSAGES[(index * 3 + k + 2) % MESSAGES.length] ?? "Update dependencies",
    });
  }
  return found;
}

function deliveryRecords(topology: CompiledTopology, latestRun: number): string[] {
  const iso = (minutesAgo: number) => new Date(latestRun - minutesAgo * MINUTE).toISOString();
  const statements: string[] = [];
  const branches: Record<string, string> = {};
  let runNumber = 100;
  const actionsFailedAgo = 12;

  const run = (options: {
    id: string;
    node: string;
    kind: string;
    name: string;
    state: string;
    sha: string;
    branch: string;
    startedAgo: number;
    endedAgo: number | null;
    number?: number | null;
    steps?: { name: string; state: string }[];
    failedStep?: string | null;
    errors?: string[];
    url?: string | null;
    version?: string | null;
    byHand?: boolean;
  }) =>
    `INSERT INTO runs (connector, id, node, kind, name, number, state, branch, sha, started_at, ended_at, steps, failed_step, errors, url, version, by_hand, source_updated_at, updated_at) VALUES (${[
      sql("github"),
      sql(options.id),
      sql(options.node),
      sql(options.kind),
      sql(options.name),
      options.number === undefined || options.number === null ? "NULL" : String(options.number),
      sql(options.state),
      sql(options.branch),
      sql(options.sha),
      sql(iso(options.startedAgo)),
      options.endedAgo === null ? "NULL" : sql(iso(options.endedAgo)),
      sql(JSON.stringify(options.steps ?? [])),
      options.failedStep == null ? "NULL" : sql(options.failedStep),
      sql(JSON.stringify(options.errors ?? [])),
      options.url == null ? "NULL" : sql(options.url),
      options.version == null ? "NULL" : sql(options.version),
      options.byHand === true ? "1" : "0",
      sql(iso(options.endedAgo ?? options.startedAgo)),
      sql(iso(options.endedAgo ?? options.startedAgo)),
    ].join(", ")})`;
  const change = (repository: string, sha: string, message: string, ago: number, branch: string) =>
    `INSERT INTO changes (repository, sha, message, author, committed_at, branch, first_seen_at) VALUES (${[
      sql(repository),
      sql(sha),
      sql(message),
      sql("Sample author"),
      sql(iso(ago)),
      sql(branch),
      sql(iso(ago)),
    ].join(", ")})`;

  topology.projects.forEach((project, index) => {
    const repo = project.nodes.find((node) => node.kind === "repository");
    const deliveries = project.nodes.filter(
      (node) => node.kind === "delivery" && node.source !== null,
    );
    if (repo?.kind !== "repository" || repo.source === null) return;
    const repository = repo.source.repository;
    branches[repository] = "main";
    const head = fakeSha(`${project.id}:head`);
    const previous = fakeSha(`${project.id}:previous`);
    // The third project's newest commit deploys 8 minutes before its open incident opens (23
    // minutes ago), so the incident page shows it, and the rollback after it.
    const headAgo = index === 0 ? 2 : index === 1 ? 14 : index === 2 ? 33 : 60 * (index + 2);
    const previousAgo = 60 * 24 * (index + 3);
    const older = olderCommits(project.id, index, previousAgo);
    statements.push(
      ...older.map((commit) => change(repository, commit.sha, commit.message, commit.ago, "main")),
      change(
        repository,
        previous,
        MESSAGES[(index * 3 + 1) % MESSAGES.length] ?? "",
        previousAgo,
        "main",
      ),
      change(repository, head, MESSAGES[(index * 3) % MESSAGES.length] ?? "", headAgo, "main"),
    );
    const actionsUrl = (number: number) =>
      `https://github.com/${repository}/actions/runs/${String(number)}`;

    // CI on main's newest commit, and the one before it.
    const ci = (
      name: string,
      state: string,
      sha: string,
      ago: number,
      extra: Partial<Parameters<typeof run>[0]> = {},
    ) => {
      runNumber += 1;
      return run({
        id: `actions:${String(runNumber)}:1`,
        node: repo.id,
        kind: "ci",
        name,
        state,
        sha,
        branch: "main",
        startedAgo: ago,
        endedAgo: state === "running" ? null : ago - 9,
        number: runNumber,
        url: actionsUrl(runNumber),
        ...extra,
      });
    };
    statements.push(
      ...older.map((commit) => ci("CI", "passed", commit.sha, commit.ago - 1)),
      ci("CI", "passed", previous, previousAgo),
    );
    if (index === 0) {
      statements.push(ci("CI", "running", head, headAgo), ci("Docs", "passed", head, headAgo + 10));
    } else if (index === 3) {
      statements.push(
        ci("CI", "failed", head, headAgo, {
          failedStep: "test / unit · Run tests",
          errors: ["Expected status 200, received 500 in header.test.ts"],
          steps: [
            { name: "lint", state: "passed" },
            { name: "test / unit", state: "failed" },
          ],
        }),
      );
    } else if (index !== 2) {
      statements.push(ci("CI", "passed", head, headAgo));
    }

    // Scheduled workflows with their history: a daily one running on time on the first project,
    // and on the second a weekly one whose run is well overdue, so it reads as missed. Runs by hand
    // follow: on the first, a weekly one fixed and run by hand after its schedule failed; on the
    // second, one run by hand that leaves the overdue workflow missed.
    const scheduled = (
      name: string,
      state: string,
      ago: number,
      byHand: { attempt?: number; runNumber?: number } | null = null,
    ) => {
      if (byHand?.runNumber === undefined) runNumber += 1;
      const number = byHand?.runNumber ?? runNumber;
      return run({
        id: `actions:${String(number)}:${String(byHand?.attempt ?? 1)}`,
        node: repo.id,
        kind: "scheduled",
        name,
        state,
        sha: previous,
        branch: "main",
        startedAgo: ago,
        endedAgo: ago - 2,
        number,
        url: actionsUrl(number),
        byHand: byHand !== null,
      });
    };
    const DAY_MINUTES = 24 * 60;
    if (index === 0) {
      for (let day = 7; day >= 0; day -= 1) {
        statements.push(scheduled("Nightly audit", "passed", 6 * 60 + day * DAY_MINUTES));
      }
      for (let week = 4; week >= 1; week -= 1) {
        statements.push(scheduled("Dependency audit", "passed", (5 + 7 * week) * DAY_MINUTES));
      }
      statements.push(scheduled("Dependency audit", "failed", 5 * DAY_MINUTES));
      // Re-run on the same commit, then run by hand before and after the fix.
      statements.push(
        scheduled("Dependency audit", "failed", 4 * DAY_MINUTES, {
          attempt: 2,
          runNumber,
        }),
        scheduled("Dependency audit", "failed", 3 * DAY_MINUTES, {}),
        scheduled("Dependency audit", "passed", DAY_MINUTES, {}),
      );
    }
    if (index === 1) {
      for (let week = 5; week >= 0; week -= 1) {
        statements.push(scheduled("Weekly link check", "passed", (13 + 7 * week) * DAY_MINUTES));
      }
      statements.push(scheduled("Weekly link check", "passed", 2 * DAY_MINUTES, {}));
    }

    for (const delivery of deliveries) {
      if (delivery.kind !== "delivery") continue;
      const runtime = project.edges.find(
        (edge) => edge.from === delivery.id && edge.relationship === "deploys",
      )?.to;
      const actions = delivery.pipeline === "github-actions";
      const vercel = delivery.pipeline === "vercel";
      // A Vercel deploy as its commit status links it: vercel.com/{team}/{project}/{deploy}.
      const vercelRun = (seed: string) => {
        const id = fakeSha(seed).slice(0, 28);
        return {
          id: `vercel:${id}`,
          url: `https://vercel.com/example-team/${repository.split("/")[1] ?? ""}/${id}`,
        };
      };
      const deploy = (state: string, sha: string, startedAgo: number, endedAgo: number | null) => {
        runNumber += 1;
        const build = fakeSha(`${delivery.id}:${sha}`);
        if (vercel) {
          return run({
            ...vercelRun(build),
            node: delivery.id,
            kind: "deploy",
            name: "Vercel",
            state,
            sha,
            branch: "main",
            startedAgo,
            endedAgo,
          });
        }
        const steps = actions
          ? [
              { name: "Check out repository", state: "passed" },
              { name: "Install dependencies", state: "passed" },
              { name: "Run tests", state: "passed" },
              { name: "Deploy Worker", state: state === "failed" ? "failed" : "passed" },
              { name: "Smoke test", state: state === "failed" ? "skipped" : "passed" },
            ]
          : [];
        return run({
          id: actions
            ? `actions:${String(runNumber)}:1`
            : `workers-builds:${build.slice(0, 8)}-${build.slice(8, 12)}-4${build.slice(13, 16)}-8${build.slice(17, 20)}-${build.slice(20, 32)}`,
          node: delivery.id,
          kind: "deploy",
          name: actions ? delivery.label : `Workers Builds: ${delivery.source?.worker ?? ""}`,
          state,
          sha,
          branch: "main",
          startedAgo,
          endedAgo,
          number: actions ? runNumber : null,
          steps: state === "running" ? [] : steps,
          failedStep: state === "failed" && actions ? "Deploy Worker" : null,
          errors: state === "failed" && actions ? ["Error: The operation was canceled."] : [],
          url: actions
            ? actionsUrl(runNumber)
            : `https://dash.cloudflare.com/sample/workers/services/view/${delivery.source?.worker ?? ""}/production/builds/${build.slice(0, 8)}`,
          version:
            state === "passed" && !actions
              ? `${build.slice(0, 8)}-${build.slice(8, 12)}-4${build.slice(13, 16)}-8${build.slice(17, 20)}-${build.slice(20, 32)}`
              : null,
        });
      };
      // The 90-day history: each older commit deployed by the deliveries that deploy, one of the
      // first project's failing, so the project page has a long range to show.
      const failedOlder = index === 0 ? older[3]?.sha : undefined;
      if (runtime !== undefined) {
        for (const commit of older) {
          statements.push(
            deploy(
              commit.sha === failedOlder ? "failed" : "passed",
              commit.sha,
              commit.ago - 2,
              commit.ago - 5,
            ),
          );
        }
      }
      statements.push(deploy("passed", previous, previousAgo, previousAgo - 1));
      if (actions) {
        statements.push(deploy("failed", head, actionsFailedAgo + 3, actionsFailedAgo));
      } else if (index === 0) {
        statements.push(deploy("running", head, 1, null));
      } else if (index === 1) {
        const middle = fakeSha(`${project.id}:middle`);
        statements.push(
          change(repository, middle, "Rebuild the search index", 392, "main"),
          deploy("passed", middle, 385, 378),
          deploy("failed", head, headAgo - 1, headAgo - 2),
        );
      } else {
        statements.push(deploy("passed", head, headAgo - 1, headAgo - 2));
      }

      // A reported runtime a Vercel delivery deploys: the version its deploy hook reported for each
      // commit that deployed.
      const reported = project.nodes.find((node) => node.id === runtime);
      if (vercel && reported?.kind === "runtime" && reported.reportedBy !== null) {
        const shipped = [
          { sha: previous, ago: previousAgo - 1 },
          ...(index > 1 ? [{ sha: head, ago: headAgo - 2 }] : []),
        ];
        statements.push(
          ...shipped.map(
            (commit, at) =>
              `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, sha, updated_at) VALUES (${[
                sql("report"),
                sql(`${reported.reportedBy ?? ""}:version-${reported.id}-${String(at)}`),
                sql(reported.id),
                sql(iso(commit.ago)),
                sql("report"),
                "NULL",
                sql(JSON.stringify([{ version: `v2.3.${String(at)}`, percent: 100 }])),
                sql(commit.sha),
                sql(iso(commit.ago)),
              ].join(", ")})`,
          ),
        );
      }

      // What Cloudflare would read for the runtime: a deployment for each passed deploy (a
      // Workers Builds version, or a GitHub Actions deploy matched by time), and a rebuild for a
      // delivery that declares them.
      const worker = project.nodes.find((node) => node.id === runtime);
      if (worker?.kind === "runtime" && worker.source !== null) {
        const versionOf = (sha: string) => {
          const build = fakeSha(`${delivery.id}:${sha}`);
          return `${build.slice(0, 8)}-${build.slice(8, 12)}-4${build.slice(13, 16)}-8${build.slice(17, 20)}-${build.slice(20, 32)}`;
        };
        const deployed = (
          id: string,
          ago: number,
          version: string,
          source = "wrangler",
          trigger = "deployment",
        ) =>
          `INSERT INTO deployments (connector, id, node, created_at, source, triggered_by, versions, updated_at) VALUES (${[
            sql("cloudflare"),
            sql(id),
            sql(worker.id),
            sql(iso(ago)),
            sql(source),
            sql(trigger),
            sql(JSON.stringify([{ version, percent: 100 }])),
            sql(iso(1)),
          ].join(", ")})`;
        statements.push(
          ...older
            .filter((commit) => commit.sha !== failedOlder)
            .map((commit) =>
              deployed(
                `seed-${delivery.id}-${commit.sha.slice(0, 8)}`,
                commit.ago - 5,
                versionOf(commit.sha),
              ),
            ),
          deployed(`seed-${delivery.id}-previous`, previousAgo - 1, versionOf(previous)),
        );
        if (!actions && index !== 0 && index !== 1) {
          statements.push(deployed(`seed-${delivery.id}-head`, headAgo - 2, versionOf(head)));
        }
        // On the third project, a dashboard rollback to the previous build during its open
        // incident, as its notes say.
        if (!actions && index === 2) {
          statements.push(
            deployed(
              `seed-${delivery.id}-rollback`,
              6,
              versionOf(previous),
              "dashboard",
              "rollback",
            ),
          );
        }
        // On the second, a deploy finishing 5 minutes before its incident six hours ago opened.
        if (!actions && index === 1) {
          statements.push(
            deployed(`seed-${delivery.id}-middle`, 378, versionOf(fakeSha(`${project.id}:middle`))),
          );
        }
        if (delivery.source?.rebuilds === true) {
          statements.push(
            deployed(`seed-${delivery.id}-rebuild`, 90, versionOf(`${previous}:rebuild`)),
          );
        }
        if (index === 0 && delivery === deliveries[0]) {
          statements.push(
            ...[
              ["d1", "SESSIONS_DB"],
              ["schedule", "17 1,14 * * *"],
              ["schedule", "17 3 * * *"],
            ].map(
              ([type, name]) =>
                `INSERT OR IGNORE INTO resources (node, type, name, first_seen_at) VALUES (${[
                  sql(worker.id),
                  sql(type ?? ""),
                  sql(name ?? ""),
                  sql(iso(previousAgo)),
                ].join(", ")})`,
            ),
          );
        }
      }
      // A Vercel delivery's open pull request has a preview build and its address, and another
      // branch's build failed.
      if (vercel && runtime !== undefined) {
        const previewSha = fakeSha(`${project.id}:vercel-preview`);
        const failedSha = fakeSha(`${project.id}:vercel-failed`);
        const preview = vercelRun(`${delivery.id}:${previewSha}`);
        statements.push(
          change(repository, previewSha, "Add a dark mode", 52, "feat/dark-mode"),
          run({
            ...preview,
            node: delivery.id,
            kind: "build",
            name: "Vercel",
            state: "passed",
            sha: previewSha,
            branch: "feat/dark-mode",
            startedAgo: 51,
            endedAgo: 50,
          }),
          `INSERT INTO previews (repository, branch, node, url, sha, origin, at) VALUES (${[
            sql(repository),
            sql("feat/dark-mode"),
            sql(runtime),
            sql(`https://${repository.split("/")[1] ?? ""}-k3j9x2m1q-example-team.vercel.app/`),
            sql(previewSha),
            sql("deployment"),
            sql(iso(50)),
          ].join(", ")})`,
          `INSERT INTO pull_requests (repository, number, title, author, draft, branch, sha, opened_at, source_updated_at) VALUES (${[
            sql(repository),
            "41",
            sql("Add a dark mode"),
            sql("Sample author"),
            "0",
            sql("feat/dark-mode"),
            sql(previewSha),
            sql(iso(52)),
            sql(iso(52)),
          ].join(", ")})`,
          change(repository, failedSha, "Resize the hero images", 31, "fix/image-sizes"),
          run({
            ...vercelRun(`${delivery.id}:${failedSha}`),
            node: delivery.id,
            kind: "build",
            name: "Vercel",
            state: "failed",
            sha: failedSha,
            branch: "fix/image-sizes",
            startedAgo: 30,
            endedAgo: 29,
          }),
        );
      }
      // The first project's open pull request has a preview on each runtime it deploys.
      if (index === 0 && runtime !== undefined) {
        statements.push(
          `INSERT INTO previews (repository, branch, node, url, sha, origin, at) VALUES (${[
            sql(repository),
            sql("feat/reading-time"),
            sql(runtime),
            sql(
              `https://feat-reading-time-${delivery.source?.worker ?? runtime}.example.workers.dev/`,
            ),
            sql(fakeSha(`${project.id}:branch`)),
            sql("build"),
            sql(iso(115)),
          ].join(", ")})`,
        );
      }
    }

    if (index === 0) {
      const branchSha = fakeSha(`${project.id}:branch`);
      runNumber += 1;
      statements.push(
        change(repository, branchSha, "Reading time on posts", 120, "feat/reading-time"),
        run({
          id: `actions:${String(runNumber)}:1`,
          node: repo.id,
          kind: "check",
          name: "Deployed version",
          state: "passed",
          sha: previous,
          branch: "main",
          startedAgo: previousAgo - 2,
          endedAgo: previousAgo - 3,
          number: runNumber,
          url: actionsUrl(runNumber),
        }),
        ci("CI", "passed", branchSha, 119, { branch: "feat/reading-time" }),
        `INSERT INTO pull_requests (repository, number, title, author, draft, branch, sha, opened_at, source_updated_at) VALUES (${[
          sql(repository),
          "125",
          sql("feat: reading time on posts"),
          sql("Sample author"),
          "1",
          sql("feat/reading-time"),
          sql(branchSha),
          sql(iso(120)),
          sql(iso(120)),
        ].join(", ")})`,
      );
    }
  });
  statements.push(
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("github_default_branches"),
      sql(JSON.stringify(branches)),
      sql(iso(1)),
    ].join(", ")})`,
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("cloudflare_connector"),
      sql(
        JSON.stringify({
          attemptedAt: iso(2),
          lastReadAt: iso(2),
          problem: null,
          guardCheckedAt: iso(120),
          workers: [],
        }),
      ),
      sql(iso(2)),
    ].join(", ")})`,
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("listings_connector"),
      sql(JSON.stringify({ attemptedAt: iso(2), lastReadAt: iso(2), listings: [] })),
      sql(iso(2)),
    ].join(", ")})`,
    ...listingRecords(topology, iso),
    ...domainRecords(topology, iso),
    ...certificateRecords(topology, iso),
    // A GitHub incident on Actions during the failed GitHub Actions deploy, resolved since.
    `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, url, started_at, ended_at, components, first_seen_at, updated_at) VALUES (${[
      sql("github"),
      sql("seed-actions"),
      sql("incident"),
      sql("Delayed and failing workflow runs"),
      sql("minor"),
      sql("resolved"),
      sql("https://www.githubstatus.com/"),
      sql(iso(actionsFailedAgo + 8)),
      sql(iso(actionsFailedAgo - 4)),
      sql(JSON.stringify(["Actions"])),
      sql(iso(actionsFailedAgo + 8)),
      sql(iso(actionsFailedAgo - 4)),
    ].join(", ")})`,
  );
  return statements;
}

/** Vercel's names for the data centres the sample topologies name. */
const PLACES: Record<string, string> = { SYD1: "SYD1 - Sydney, Australia" };

/**
 * Sample provider status: Cloudflare reports Workers degraded with an open incident and has
 * Sydney's data centre in maintenance, GitHub and Resend are operational, Google Cloud's feed
 * has timed out for 18 minutes, and every other provider the nodes depend on (such as Vercel) is
 * operational for the components its nodes name, as are the other data centres the topology names.
 */
function providerStatus(topology: CompiledTopology, latestRun: number): string[] {
  const iso = (minutesAgo: number) => new Date(latestRun - minutesAgo * MINUTE).toISOString();
  const services: [provider: string, name: string, state: string][] = [
    ["cloudflare", "Workers", "degraded"],
    ["cloudflare", "Workflows", "operational"],
    ["cloudflare", "D1", "operational"],
    ["cloudflare", "Workers KV", "operational"],
    ["cloudflare", "Workers Assets", "operational"],
    ["cloudflare", "Workers Builds", "operational"],
    ["cloudflare", "Access", "operational"],
    ["github", "Git Operations", "operational"],
    ["github", "Webhooks", "operational"],
    ["github", "Actions", "operational"],
    ["github", "Pull Requests", "operational"],
    ["resend", "Single Email", "operational"],
    ["resend", "Email Events", "operational"],
    ["cloudflare", "Sydney, Australia - (SYD)", "maintenance"],
    ["cloudflare", "Melbourne, Australia - (MEL)", "operational"],
    ["cloudflare", "Brisbane, Australia - (BNE)", "operational"],
  ];
  const SAMPLED = new Set(["cloudflare", "github", "resend", "google-cloud"]);
  const others = new Set<string>();
  for (const provider of topology.providers) {
    if (SAMPLED.has(provider.id)) continue;
    for (const code of provider.locations) {
      others.add(provider.id);
      services.push([provider.id, PLACES[code] ?? code, "operational"]);
    }
  }
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (!("providers" in node)) continue;
      for (const mapping of node.providers) {
        if (SAMPLED.has(mapping.provider)) continue;
        others.add(mapping.provider);
        for (const component of mapping.components) {
          if (!services.some(([p, n]) => p === mapping.provider && n === component)) {
            services.push([mapping.provider, component, "operational"]);
          }
        }
      }
    }
  }
  // Feeds read for the last 90 days, so seeded incidents can be compared with provider events.
  const fresh = {
    lastReadAt: iso(2),
    lastAttemptAt: iso(2),
    failures: 0,
    problem: null,
    httpStatus: null,
    firstReadAt: iso(90 * 1_440),
    gapSince: null,
  };
  return [
    `INSERT INTO provider_components (provider, component_id, name, group_name, state, changed_at) VALUES\n${services
      .map(
        ([provider, name, state], index) =>
          `(${[sql(provider), sql(`seed-${String(index)}`), sql(name), "NULL", sql(state), sql(iso(state === "operational" ? 3 * 1_440 : 48))].join(", ")})`,
      )
      .join(",\n")}`,
    `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, url, started_at, latest_update, latest_update_at, components, first_seen_at, updated_at) VALUES (${[
      sql("cloudflare"),
      sql("seed-workers"),
      sql("incident"),
      sql("Increased error rates for Workers in some locations"),
      sql("minor"),
      sql("identified"),
      sql("https://www.cloudflarestatus.com/"),
      sql(iso(48)),
      sql("We have identified the cause and are rolling out a fix."),
      sql(iso(16)),
      sql(JSON.stringify(["Workers"])),
      sql(iso(47)),
      sql(iso(16)),
    ].join(", ")})`,
    `INSERT INTO provider_events (provider, event_id, kind, title, impact, status, url, started_at, scheduled_until, components, first_seen_at, updated_at) VALUES (${[
      sql("cloudflare"),
      sql("seed-syd"),
      sql("maintenance"),
      sql("SYD (Sydney) maintenance"),
      sql("maintenance"),
      sql("in_progress"),
      sql("https://www.cloudflarestatus.com/"),
      sql(iso(30)),
      sql(iso(-90)),
      sql(JSON.stringify(["Sydney, Australia - (SYD)"])),
      sql(iso(30)),
      sql(iso(30)),
    ].join(", ")})`,
    `INSERT INTO system_state (key, value, updated_at) VALUES (${[
      sql("provider_feeds"),
      sql(
        JSON.stringify({
          cloudflare: fresh,
          github: fresh,
          resend: fresh,
          ...Object.fromEntries([...others].map((provider) => [provider, fresh])),
          "google-cloud": {
            lastReadAt: iso(18),
            lastAttemptAt: iso(2),
            failures: 4,
            problem: "timeout",
            httpStatus: null,
            firstReadAt: iso(90 * 1_440),
            gapSince: iso(18),
          },
        }),
      ),
      sql(iso(2)),
    ].join(", ")})`,
  ];
}

/**
 * Sample maintenance: a window in progress on the Relay, one upcoming across three sites, and
 * two completed, one ended early. Only windows for monitors in the topology are written.
 */
function maintenanceWindows(monitors: ReadonlySet<string>, latestRun: number): string[] {
  const hour = Math.floor(latestRun / (60 * MINUTE)) * 60 * MINUTE;
  const iso = (time: number) => new Date(time).toISOString();
  const windows = [
    {
      id: "sample-window-now",
      title: "Backend upgrade",
      note: "Moving the Cloud Run backend to a new revision.",
      starts: latestRun - 20 * MINUTE,
      ends: latestRun + 25 * MINUTE,
      planned: latestRun + 25 * MINUTE,
      monitors: [MAINTENANCE_MONITOR],
    },
    {
      id: "sample-window-next",
      title: "DNS provider change",
      note: "Moving the zone's nameservers. A few minutes of interruptions are expected.",
      starts: hour + 4 * DAY,
      ends: hour + 4 * DAY + 60 * MINUTE,
      planned: hour + 4 * DAY + 60 * MINUTE,
      monitors: ["atlas-site", "design-system", "compass-docs"],
    },
    {
      id: "sample-window-early",
      title: "Inkwell database migration",
      note: null,
      starts: hour - 3 * DAY,
      ends: hour - 3 * DAY + 25 * MINUTE,
      planned: hour - 3 * DAY + 30 * MINUTE,
      monitors: ["inkwell"],
    },
    {
      id: "sample-window-done",
      title: "Atlas site redeploy",
      note: null,
      starts: hour - 21 * DAY,
      ends: hour - 21 * DAY + 60 * MINUTE,
      planned: hour - 21 * DAY + 60 * MINUTE,
      monitors: ["atlas-site"],
    },
  ];
  return windows.flatMap((window) => {
    const covered = window.monitors.filter((id) => monitors.has(id));
    if (covered.length === 0) return [];
    return [
      `INSERT INTO maintenance_windows (id, title, note, starts_at, ends_at, planned_ends_at, open_ended, created_at, updated_at) VALUES (${[
        sql(window.id),
        sql(window.title),
        sql(window.note),
        sql(iso(window.starts)),
        sql(iso(window.ends)),
        sql(iso(window.planned)),
        "0",
        sql(iso(window.starts - DAY)),
        sql(iso(window.starts - DAY)),
      ].join(", ")})`,
      ...covered.map(
        (id) =>
          `INSERT INTO maintenance_window_monitors (window_id, monitor_id) VALUES (${sql(window.id)}, ${sql(id)})`,
      ),
    ];
  });
}

/** Minutes ago, update or note, status, and message. */
type SampleUpdate = [number, "update" | "note", string | null, string];

/** Written updates and notes on a sample incident, each with a fixed ID so seeding can repeat. */
function incidentUpdates(
  incidentId: string,
  updates: readonly SampleUpdate[],
  at: (ago: number, seconds?: number) => string,
): string[] {
  return updates.map(
    ([ago, kind, status, message], index) =>
      `INSERT INTO incident_updates (id, incident_id, kind, status, message, created_at, edited_at) VALUES (${[
        sql(`sample-update-${incidentId}-${String(index)}`),
        sql(incidentId),
        sql(kind),
        sql(status),
        sql(message),
        sql(at(ago, 20)),
        "NULL",
      ].join(", ")})`,
  );
}

function notification(
  incidentId: string,
  event: "opened" | "recovered",
  createdAt: string,
  sentAt: string,
): string {
  // Delivered a few seconds after sending; alerts are opened a couple of minutes later.
  const delivered = new Date(Date.parse(sentAt) + 4_000).toISOString();
  const opened = event === "opened" ? new Date(Date.parse(sentAt) + 150_000).toISOString() : null;
  return `INSERT INTO notification_log (id, incident_id, event_type, recipient_slot, recipient_label, status, attempts, created_at, attempted_at, sent_at, delivered_at, opened_at) VALUES (${[
    sql(`incident-${event}/${incidentId}/0`),
    sql(incidentId),
    sql(event),
    "0",
    sql("Personal inbox"),
    sql("sent"),
    "1",
    sql(createdAt),
    sql(sentAt),
    sql(sentAt),
    sql(delivered),
    sql(opened),
  ].join(", ")})`;
}
