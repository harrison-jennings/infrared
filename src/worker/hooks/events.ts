import { SAFEGUARDS } from "../../shared/budget";
import type { RunRecord } from "../../shared/records";
import type { CompiledTopology, Heartbeat, Reporter, TopologyNode } from "../../shared/topology";
import { upsertRun } from "../db/delivery";
import { heartbeatReportWrite } from "../db/heartbeats";
import {
  REPORT_CONNECTOR,
  countReport,
  insertReportedVersion,
  reportsToday,
  updateReporterState,
} from "../db/reports";
import type { ReportRefusal } from "../../shared/api";
import { parseReport, type Report } from "../reports/parse";
import { SIGNATURE_HEADER, parseSignature, signedRecently, signedWith } from "../reports/signature";
import { firstDelivery, forgetDelivery, readWebhookBody } from "./webhook";

/*
 * POST /hooks/events/{reporter}: a signed report of a run, a version or a heartbeat's run, from
 * something outside infrared such as a CI job or a cron. In order:
 *
 * 1. A reporter the topology doesn't name, or whose key isn't set, doesn't exist (404).
 * 2. The body is capped (413) and its signature checked in constant time (401) before anything is
 *    parsed or the database touched, so junk costs only a request.
 * 3. A signed time outside the window is refused (401) and counted: it was signed with the key.
 * 4. The Rate Limiting binding's per-minute limit, then the reporter's daily cap (429).
 * 5. The body is validated strictly (400 with a fixed code), and may only write the nodes whose
 *    source names this reporter, or the heartbeats that name it (400, out_of_scope).
 * 6. The same report again changes nothing (200); a new one is written (202).
 *
 * Runs and versions are context only, like every connector's records: they never open incidents,
 * send email or change a project's state. A heartbeat's runs are judged in the minute cycle.
 */

export interface ReportDependencies {
  db: D1Database;
  topology: Pick<CompiledTopology, "reporters" | "projects" | "privacy" | "heartbeats">;
  /** A Worker secret's value, or "" when it isn't set. */
  secret: (name: string) => string;
  /** The per-minute limiter, or null where there's no binding (local tests). */
  limiter: RateLimit | null;
  now: number;
}

const PATH = /^\/hooks\/events\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** The reporter a path names, or null for any other path. */
export function reporterInPath(path: string): string | null {
  return PATH.exec(path)?.[1] ?? null;
}

function json(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** The node or heartbeat a report may write, or null when it's out of the reporter's scope. */
function inScope(
  topology: ReportDependencies["topology"],
  reporter: Reporter,
  report: Report,
): TopologyNode | Heartbeat | null {
  if (report.type === "heartbeat") {
    const heartbeat = topology.heartbeats.find((candidate) => candidate.id === report.heartbeat);
    return heartbeat?.reporter === reporter.id ? heartbeat : null;
  }
  for (const project of topology.projects) {
    for (const node of project.nodes) {
      if (node.id !== report.node) continue;
      if (node.kind === "endpoint" || node.kind === "listing") return null;
      if (node.reportedBy !== reporter.id) return null;
      const fits =
        report.type === "run"
          ? node.kind === "repository" || node.kind === "delivery"
          : node.kind === "runtime";
      return fits ? node : null;
    }
  }
  return null;
}

export async function handleReport(
  request: Request,
  reporterId: string,
  deps: ReportDependencies,
): Promise<Response> {
  const reporter = deps.topology.reporters.find((candidate) => candidate.id === reporterId);
  const key = reporter === undefined ? "" : deps.secret(reporter.secret);
  if (reporter === undefined || key === "") return new Response(null, { status: 404 });

  const read = await readWebhookBody(request, SAFEGUARDS.maxReportBytes);
  if ("response" in read) return read.response;

  const signature = parseSignature(request.headers.get(SIGNATURE_HEADER));
  const signer =
    signature === null
      ? null
      : await signedWith(signature, read.body, key, deps.secret(`${reporter.secret}_PREVIOUS`));
  if (signature === null || signer === null) return new Response(null, { status: 401 });

  const { db, now } = deps;
  const at = new Date(now).toISOString();
  const refuse = async (
    status: number,
    outcome: ReportRefusal,
    error?: string,
  ): Promise<Response> => {
    await db.batch([
      countReport(db, reporter.id, now, outcome),
      updateReporterState(db, reporter.id, { lastRefusal: { reason: outcome, at } }, at),
    ]);
    return error === undefined ? new Response(null, { status }) : json(status, { error });
  };

  if (!signedRecently(signature, now)) return refuse(401, "stale");
  if (deps.limiter !== null) {
    const { success } = await deps.limiter.limit({ key: reporter.id });
    if (!success) return refuse(429, "rate", "rate_limited");
  }
  if ((await reportsToday(db, reporter.id, now)) >= reporter.dailyCap) {
    return refuse(429, "cap", "daily_cap");
  }

  const parsed = parseReport(read.body);
  if ("problem" in parsed) return refuse(400, "invalid", parsed.problem);
  const { report } = parsed;
  const target = inScope(deps.topology, reporter, report);
  if (target === null) {
    return refuse(400, "out_of_scope", "out_of_scope");
  }

  // A run reports its start and its finish under one ID, so its state is part of what's unique.
  const deliveryId =
    report.type === "version"
      ? report.id
      : `${report.type === "heartbeat" ? "heartbeat:" : ""}${report.id}:${report.state}`;
  if (!(await firstDelivery(db, `report:${reporter.id}`, deliveryId, at))) {
    await countReport(db, reporter.id, now, "duplicate").run();
    return json(200, { status: "duplicate" });
  }

  const signedAt = new Date(signature.t * 1000).toISOString();
  const id = `${reporter.id}:${report.id}`;
  const write =
    report.type === "heartbeat"
      ? await heartbeatReportWrite(
          db,
          { id: report.heartbeat, schedule: target as Heartbeat },
          {
            id: report.id,
            state: report.state,
            errors: deps.topology.privacy === "minimal" ? [] : report.errors,
          },
          now,
        )
      : report.type === "run"
        ? upsertRun(
            db,
            {
              connector: REPORT_CONNECTOR,
              run: runRecord(id, report, deps.topology.privacy),
              sourceUpdatedAt: signedAt,
            },
            at,
          )
        : insertReportedVersion(
            db,
            {
              id,
              node: report.node,
              version: report.version,
              sha: report.sha,
              deployedAt: report.deployedAt ?? signedAt,
            },
            at,
          );
  try {
    await db.batch([
      // Null for another run in a due time that has already passed: accepted, but nothing to write.
      ...(write === null ? [] : [write]),
      countReport(db, reporter.id, now, "accepted"),
      updateReporterState(
        db,
        reporter.id,
        signer === "previous"
          ? { lastAcceptedAt: at, previousKeyUsedAt: at }
          : { lastAcceptedAt: at },
        at,
      ),
    ]);
  } catch (error) {
    // Nothing reads a reporter back, so a report lost here would stay lost: forget its ID, so the
    // reporter's retry is written rather than taken for a duplicate.
    await forgetDelivery(db, `report:${reporter.id}`, deliveryId).catch(() => undefined);
    throw error;
  }
  return json(202, { status: "accepted" });
}

function runRecord(
  id: string,
  report: Extract<Report, { type: "run" }>,
  privacy: CompiledTopology["privacy"],
): RunRecord {
  return {
    id,
    node: report.node,
    kind: report.kind,
    name: report.name,
    number: report.number,
    state: report.state,
    branch: report.branch,
    startedAt: report.startedAt,
    endedAt: report.endedAt,
    sha: report.sha,
    steps: [],
    failedStep: null,
    errors: privacy === "minimal" ? [] : report.errors,
    url: report.url,
    version: report.version,
  };
}
