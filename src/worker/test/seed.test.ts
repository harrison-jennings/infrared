import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { failingHeartbeat, generateSeedSql } from "../../../scripts/seed/generate";
import type {
  IncidentDetail,
  IncidentsResponse,
  MonitorStatsResponse,
  MonitorSummary,
  SummaryResponse,
  SystemResponse,
} from "../../shared/api";
import { topology } from "../topology";

const origin = "http://localhost";

async function get<T>(path: string): Promise<T> {
  return (await exports.default.fetch(`${origin}${path}`)).json<T>();
}

beforeAll(async () => {
  const statements = generateSeedSql(topology, Date.now())
    .split(";\n")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
  await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
});

describe("sample data", () => {
  it("gives every repository and delivery the connector reads some delivery records", async () => {
    const nodes = topology.projects.flatMap((project) =>
      project.nodes.filter(
        (node) => (node.kind === "repository" || node.kind === "delivery") && node.source !== null,
      ),
    );
    const { results } = await env.DB.prepare(
      "SELECT node, state FROM runs ORDER BY started_at DESC",
    ).all<{ node: string; state: string }>();
    for (const node of nodes) {
      if (node.kind === "delivery") expect(results.some((row) => row.node === node.id)).toBe(true);
    }
    expect(new Set(results.map((row) => row.state))).toEqual(
      new Set(["running", "passed", "failed"]),
    );
    const branches = await env.DB.prepare(
      "SELECT value FROM system_state WHERE key = 'github_default_branches'",
    ).first<{ value: string }>();
    expect(Object.keys(JSON.parse(branches?.value ?? "{}") as object).length).toBeGreaterThan(0);
  });

  it("covers 24 hours of checks for every enabled monitor", async () => {
    const monitors = await get<MonitorSummary[]>("/api/monitors");
    for (const monitor of monitors.filter((candidate) => candidate.enabled)) {
      const { checks } = await get<{ checks: unknown[] }>(
        `/api/monitors/${monitor.id}/checks?window=24h`,
      );
      expect(checks.length).toBeGreaterThanOrEqual(24 * 60 - 1);
    }
  });

  it("summarises that history into rollups for the 24-hour and 7-day views", async () => {
    const day = await get<MonitorStatsResponse>("/api/monitors/stats?window=24h");
    for (const entry of day.monitors) {
      expect(entry.checks).toBeGreaterThan(24 * 60 - 20);
      expect(entry.medianMs).not.toBeNull();
    }
    const week = await get<MonitorStatsResponse>("/api/monitors/stats?window=7d");
    expect(week.monitors.every((entry) => entry.checks >= 24 * 60 - 1)).toBe(true);
  });

  it("goes back 90 days in summaries, with older incidents reflected in availability", async () => {
    const quarter = await get<MonitorStatsResponse>("/api/monitors/stats?window=90d");
    for (const entry of quarter.monitors) {
      expect(entry.checks).toBeGreaterThan(88 * 24 * 60);
      expect(entry.buckets.filter((bucket) => bucket.checks > 0).length).toBeGreaterThanOrEqual(89);
    }
    const inkwell = quarter.monitors.find((entry) => entry.monitorId === "inkwell");
    expect(inkwell?.incidents).toBe(3);
    expect(inkwell?.availability).toBeLessThan(1);
  });

  it("tells a consistent story: one outage, one suspect monitor, the rest operational", async () => {
    const monitors = await get<MonitorSummary[]>("/api/monitors");
    const states = Object.fromEntries(
      monitors.map((monitor) => [monitor.id, monitor.state.runtimeState]),
    );
    expect(states).toMatchObject({
      inkwell: "outage",
      "design-system": "suspect",
      "compass-docs": "operational",
    });

    const summary = await get<SummaryResponse>("/api/summary");
    expect(summary.monitors.byState).toMatchObject({ outage: 1, suspect: 1, unknown: 0 });
    // The inkwell outage, and the failing heartbeat's newest run.
    expect(summary.openIncidents).toBe(failingHeartbeat(topology) === null ? 1 : 2);
    expect(summary.lastCycle?.failed).toBe(2);
  });

  it("includes an open incident and recovered ones with timelines and notifications", async () => {
    const incidents = await get<IncidentsResponse>("/api/incidents");
    expect(
      incidents.open
        .filter((incident) => incident.kind === "monitor")
        .map((incident) => incident.monitorId),
    ).toEqual(["inkwell"]);
    // Today's, then older ones going back 90 days, newest first.
    const monitorsRecovered = incidents.recovered.filter((incident) => incident.kind === "monitor");
    expect(monitorsRecovered[0]?.monitorId).toBe("compass-docs");
    expect(incidents.recovered.length).toBeGreaterThan(1);

    const recovered = await get<IncidentDetail>(`/api/incidents/${monitorsRecovered[0]?.id ?? ""}`);
    expect(recovered.events.map((event) => event.type)).toEqual(["opened", "recovered"]);
    expect(recovered.notifications.map((notification) => notification.status)).toEqual([
      "sent",
      "sent",
    ]);
    expect(recovered.checks.filter((check) => check.outcome === "failure")).toHaveLength(14);
  });

  it("matches the open incident to the monitor's state", async () => {
    const monitors = await get<MonitorSummary[]>("/api/monitors");
    const inkwell = monitors.find((monitor) => monitor.id === "inkwell");
    const incidents = await get<IncidentsResponse>("/api/incidents");
    expect(inkwell?.state.openIncidentId).toBe(
      incidents.open.find((incident) => incident.monitorId === "inkwell")?.id,
    );
  });

  it("gives heartbeats incidents that match their runs and state", async () => {
    const incidents = await get<IncidentsResponse>("/api/incidents");
    const [first, ...others] = topology.heartbeats;
    if (first === undefined) return;
    const failingId = failingHeartbeat(topology);
    // The first heartbeat's missed and failed runs both recovered.
    expect(
      incidents.recovered
        .filter((incident) => incident.monitorId === first.id)
        .map((incident) => incident.openingReason)
        .sort(),
    ).toEqual(["missed", "reported_failure"]);
    for (const heartbeat of others) {
      const open = incidents.open.find((incident) => incident.monitorId === heartbeat.id);
      if (heartbeat.id !== failingId) {
        // A missed run two back, recovered, and passing now.
        expect(open).toBeUndefined();
        expect(
          incidents.recovered
            .filter((incident) => incident.monitorId === heartbeat.id)
            .map((incident) => incident.openingReason),
        ).toEqual(["missed"]);
        continue;
      }
      expect(open).toMatchObject({
        kind: "heartbeat",
        openingReason: "reported_failure",
        alert: "opened",
      });
      const state = await env.DB.prepare(
        "SELECT runtime_state, open_incident_id FROM monitor_state WHERE monitor_id = ?",
      )
        .bind(heartbeat.id)
        .first();
      expect(state).toEqual({ runtime_state: "outage", open_incident_id: open?.id });
      const detail = await get<IncidentDetail>(`/api/incidents/${open?.id ?? ""}`);
      expect(detail.events.map((event) => event.type)).toEqual(["opened"]);
    }
  });

  it("has today's usage and the last hour of cycles for the System page", async () => {
    const system = await get<SystemResponse>("/api/system");
    // 60 cycles, or 59 if the clock moved into a new minute since seeding.
    expect(system.cycles.length).toBeGreaterThanOrEqual(59);
    expect(system.cycles.some((cycle) => cycle.durationMs > 5_000)).toBe(true);
    expect(system.lastCleanup?.checkResultsDeleted).toBeGreaterThan(0);
    expect(system.usage.cycles).toBeGreaterThan(0);
    expect(system.usage.cycles).toBeGreaterThanOrEqual(system.usage.expectedCycles);
    expect(system.usage.workflowSteps.status).toBe("on_track");
    expect(system.usage.d1RowsWritten.status).toBe("on_track");
  });
});

describe("the sample's Vercel delivery", () => {
  it("is read from GitHub: deploys, a failed branch build and a pull request's preview", async () => {
    const statements = generateSeedSql(topology, Date.now())
      .split(";\n")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
    const runs = await env.DB.prepare(
      "SELECT kind, state, branch FROM runs WHERE node = 'sandbox-build' AND id LIKE 'vercel:%'",
    ).all<{ kind: string; state: string; branch: string }>();
    expect(runs.results).toContainEqual({ kind: "deploy", state: "passed", branch: "main" });
    expect(runs.results).toContainEqual({
      kind: "build",
      state: "failed",
      branch: "fix/image-sizes",
    });
    const preview = await env.DB.prepare(
      "SELECT branch, origin FROM previews WHERE node = 'sandbox-app'",
    ).first();
    expect(preview).toEqual({ branch: "feat/dark-mode", origin: "deployment" });
  });
});

describe("sample reports", () => {
  it("gives each node a reporter writes its runs or versions, and the reporter its day", async () => {
    const statements = generateSeedSql(topology, Date.now())
      .split(";\n")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));

    const runs = await env.DB.prepare(
      "SELECT node, kind, state FROM runs WHERE connector = 'report'",
    ).all<{ node: string; kind: string; state: string }>();
    expect(new Set(runs.results.map((row) => `${row.node} ${row.kind}`))).toEqual(
      new Set(["pantry-api-repo ci", "pantry-api-deploy deploy", "compass-docs-build deploy"]),
    );
    expect(runs.results.some((row) => row.state === "failed")).toBe(true);
    const versions = await env.DB.prepare(
      "SELECT node, sha FROM deployments WHERE connector = 'report'",
    ).all<{ node: string; sha: string | null }>();
    // Two versions for each runtime a reporter writes; the database isn't one.
    expect(new Set(versions.results.map((row) => row.node))).toEqual(
      new Set(["pantry-api-app", "compass-docs-site", "sandbox-app"]),
    );
    expect(versions.results.length).toBe(6);
    expect(versions.results.every((row) => row.sha !== null)).toBe(true);
    const days = await env.DB.prepare(
      "SELECT outcome, count FROM report_days WHERE reporter = 'gitlab-ci'",
    ).all<{ outcome: string; count: number }>();
    expect(days.results.length).toBe(3);
  });

  it("gives each heartbeat thirty days of judged runs in its story's states", async () => {
    const { results } = await env.DB.prepare(
      `SELECT heartbeat_id, state, COUNT(*) AS runs, SUM(judged_run_id = due_run_id) AS judged
       FROM heartbeat_runs GROUP BY heartbeat_id, state`,
    ).all<{ heartbeat_id: string; state: string; runs: number; judged: number }>();
    for (const heartbeat of topology.heartbeats) {
      const rows = results.filter((row) => row.heartbeat_id === heartbeat.id);
      expect(new Set(rows.map((row) => row.state))).toEqual(
        new Set(
          heartbeat === topology.heartbeats[0]
            ? ["passed", "late", "missed", "failed"]
            : heartbeat.id === failingHeartbeat(topology)
              ? ["passed", "missed", "failed"]
              : ["passed", "missed"],
        ),
      );
      expect(rows.every((row) => row.judged === row.runs)).toBe(true);
    }
  });
});
