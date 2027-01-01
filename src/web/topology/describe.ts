import type { TopologyNodeView, TopologyProjectView, TopologyResponse } from "../../shared/api";
import type { Relationship, TopologyEdge } from "../../shared/topology";
import type { RuntimeState } from "../../shared/state";
import { formatDuration, formatRelative, REASON_LABELS, STATE_LABELS } from "../format";
import { clockOrDay } from "./provider-words";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * How a node or line reads at a glance. Degraded counts as suspect; unknown as none. Attention is a
 * project's only: a heartbeat missed or failed while its monitors pass.
 */
export type Tone = "operational" | "suspect" | "attention" | "outage" | "maintenance" | "none";

export function toneOf(state: RuntimeState | null | undefined): Tone {
  if (state === "operational") return "operational";
  if (state === "suspect" || state === "degraded") return "suspect";
  if (state === "outage") return "outage";
  if (state === "maintenance") return "maintenance";
  return "none";
}

/** How a project's summary words each state its monitors can be in, worst first. */
const SUMMARY_WORDS: readonly [RuntimeState, string][] = [
  ["outage", "outage"],
  ["suspect", "suspect"],
  ["degraded", "suspect"],
  ["maintenance", "in maintenance"],
  ["unknown", "not checked yet"],
];

/**
 * A project's summary: what isn't fine among its monitored endpoints, counted in the words the
 * monitors themselves use ("1 suspect", "1 outage · 1 suspect"), with the worst one's tone. It never
 * introduces a word of its own, so the summary and the endpoint beside it always agree. When
 * monitoring has paused or stalled, it says when the project was last checked instead, so
 * "All operational" always means recent checks passed. Where they all pass but a heartbeat's newest
 * run was missed or failed, it reads "Needs attention": never an outage, since no endpoint is down.
 */
export function projectSummary(
  project: Pick<TopologyProjectView, "nodes"> & Partial<Pick<TopologyProjectView, "items">>,
  monitoring?: TopologyResponse["monitoring"],
  now = Date.now(),
): {
  tone: Tone;
  text: string;
} {
  const states = project.nodes
    .filter((node) => node.kind === "endpoint" && node.checks !== null)
    .map((node) => node.state?.runtimeState ?? "unknown");
  if (states.length === 0) return { tone: "none", text: "Not monitored" };
  if (monitoring !== undefined && !monitoring.fresh) {
    return {
      tone: "none",
      text:
        monitoring.lastCheckedAt === null
          ? "Not checked yet"
          : `Not checked since ${clockOrDay(monitoring.lastCheckedAt, now)}`,
    };
  }
  const counts = new Map<string, number>();
  for (const [state, word] of SUMMARY_WORDS) {
    const count = states.filter((candidate) => candidate === state).length;
    if (count > 0) counts.set(word, (counts.get(word) ?? 0) + count);
  }
  if (counts.size === 0) {
    const heartbeat = (project.items ?? []).some(
      (item) => item.kind === "heartbeat-missed" || item.kind === "heartbeat-failed",
    );
    return heartbeat
      ? { tone: "attention", text: "Needs attention" }
      : { tone: "operational", text: "All operational" };
  }
  const worst = states.reduce<RuntimeState>(
    (current, state) => (SEVERITY[state] > SEVERITY[current] ? state : current),
    "operational",
  );
  return {
    tone: toneOf(worst),
    text: [...counts].map(([word, count]) => `${String(count)} ${word}`).join(" · "),
  };
}

const SEVERITY: Record<RuntimeState, number> = {
  operational: 0,
  unknown: 1,
  maintenance: 2,
  degraded: 3,
  suspect: 3,
  outage: 4,
};

export const RELATIONSHIP_LABELS: Record<Relationship, string> = {
  "deploys-through": "Deploys through",
  deploys: "Deploys",
  serves: "Serves",
  "proxies-to": "Proxies to",
  publishes: "Publishes",
  "writes-to": "Writes to",
};

/**
 * Where a node leads to several places by different relationships, such as a Worker that serves a
 * site and proxies to another service, each of those lines is named. Lines are named only then, on
 * the map and on phones alike. Keys are `from->to`.
 */
export function relationshipLabels(edges: readonly TopologyEdge[]): Map<string, string> {
  const bySource = new Map<string, TopologyEdge[]>();
  for (const edge of edges) bySource.set(edge.from, [...(bySource.get(edge.from) ?? []), edge]);
  const labels = new Map<string, string>();
  for (const out of bySource.values()) {
    if (new Set(out.map((edge) => edge.relationship)).size < 2) continue;
    for (const edge of out)
      labels.set(`${edge.from}->${edge.to}`, RELATIONSHIP_LABELS[edge.relationship]);
  }
  return labels;
}

/** A line's look: flowing, stuttering, broken, or quiet into something infrared doesn't observe. */
export type WireMode = "ok" | "suspect" | "fail" | "dim" | "run";

/** A delivery deploying now, or queued to. */
export function isDeploying(node: TopologyNodeView | undefined): boolean {
  const line = node?.delivery;
  return line?.line === "deploy" && (line.state === "running" || line.state === "queued");
}

/** A delivery whose newest deploy failed. */
export function deployFailed(node: TopologyNodeView | undefined): boolean {
  const line = node?.delivery;
  return line?.line === "deploy" && line.state === "failed";
}

/**
 * A line's mode. Into a delivery that's deploying, and from it into the runtime it deploys, the
 * line runs: a change is on its way along it. Into a delivery whose deploy failed the line breaks,
 * and out of it into the runtime it goes quiet, since nothing new reached it. Into the last node on
 * a path, it's quiet unless a connector or report currently reads that node.
 */
export function wireMode(
  target: TopologyNodeView,
  targetIsTerminal: boolean,
  source?: TopologyNodeView,
): WireMode {
  if (isDeploying(target) || (isDeploying(source) && target.kind === "runtime")) return "run";
  if (deployFailed(target)) return "fail";
  if (deployFailed(source) && target.kind === "runtime") return "dim";
  if (target.kind === "listing") {
    const line = target.delivery;
    if (line?.line !== "listing") return "dim";
    if (line.state === "behind") return "suspect";
    if (line.state === "publishing") return "run";
    return line.version === null ? "dim" : "ok";
  }
  if (target.kind === "endpoint") {
    if (target.checks === null) return "dim";
    const tone = toneOf(target.state?.runtimeState);
    if (tone === "outage") return "fail";
    if (tone === "suspect") return "suspect";
    if (tone === "none") return "dim";
    // Checks still run in maintenance, so light still flows.
    return "ok";
  }
  const read = target.delivery !== null && target.delivery.line !== "stale";
  return targetIsTerminal && !read ? "dim" : "ok";
}

/**
 * In the topology builder, a line into an endpoint, a listing or the last node on a path, which
 * wireMode draws from what infrared has read: flowing when the draft sets up its checks or its
 * reading, dotted when it doesn't. Null on the dashboard, which has no draft, and for every other
 * line.
 */
export function draftMode(
  draft: { line: (id: string) => { state: string } | null } | null,
  target: TopologyNodeView,
  targetIsTerminal: boolean,
): WireMode | null {
  if (draft === null) return null;
  if (target.kind !== "endpoint" && target.kind !== "listing" && !targetIsTerminal) return null;
  return draft.line(target.id)?.state === "ready" ? "ok" : "dim";
}

/** The one line under an endpoint that explains its state. */
export function endpointFoot(node: TopologyNodeView, now: number): string {
  const checks = node.checks;
  const state = node.state;
  if (checks === null) return "Not monitored";
  const latest = checks.latestCheck;
  if (state?.runtimeState === "maintenance" && state.maintenance !== null) {
    return state.maintenance.openEnded
      ? `${state.maintenance.title} · until it’s ended`
      : `${state.maintenance.title} · until ${CLOCK.format(Date.parse(state.maintenance.endsAt))}`;
  }
  if (state === null || latest === null) return "Waiting for the first check";
  const reason =
    state.lastFailureReason === null ? "Check failed" : REASON_LABELS[state.lastFailureReason];
  // The status code helps only when the status itself was the problem.
  const withStatus =
    state.lastFailureReason === "unexpected_status" && latest.statusCode !== null
      ? `${reason} (${String(latest.statusCode)})`
      : reason;

  if (state.runtimeState === "outage") {
    if (state.recovering) {
      return `Recovering · ${String(state.consecutiveSuccesses)} of ${String(checks.successesToRecover)} passing checks`;
    }
    const open =
      state.since === null ? "" : ` ${formatDuration(state.since, new Date(now).toISOString())}`;
    return `Incident open${open} · ${withStatus}`;
  }
  if (state.runtimeState === "suspect" || state.runtimeState === "degraded") {
    const remaining = Math.max(1, checks.failuresToOpen - state.consecutiveFailures);
    return `${withStatus} · ${String(remaining)} more opens an incident`;
  }
  if (latest.outcome === "success") {
    return latest.statusCode === null
      ? "Check passed"
      : `HTTP ${String(latest.statusCode)} · check passed`;
  }
  return withStatus;
}

/** What an endpoint card shows, on the canvas and on phones. */
export interface EndpointFacts {
  tone: Tone;
  stateLabel: string;
  /** Milliseconds as text, "failed", or a dash. */
  latency: string;
  lastCheck: string;
  since: string;
  foot: string;
  /** The latest check landed within the last two and a half intervals, so the card is live. */
  fresh: boolean;
}

export function endpointFacts(node: TopologyNodeView, now: number): EndpointFacts {
  const tone = node.checks === null ? "none" : toneOf(node.state?.runtimeState);
  const latest = node.checks?.latestCheck ?? null;
  return {
    tone,
    stateLabel:
      node.checks === null
        ? "Not monitored"
        : tone === "maintenance"
          ? "In maintenance"
          : STATE_LABELS[node.state?.runtimeState ?? "unknown"],
    latency:
      latest === null
        ? "—"
        : latest.outcome === "failure"
          ? "failed"
          : latest.latencyMs === null
            ? "—"
            : String(latest.latencyMs),
    lastCheck: latest === null ? "—" : formatRelative(latest.checkedAt, now),
    // In maintenance the figure is how long until the window ends; otherwise time in the state.
    since:
      tone === "maintenance" && node.state?.maintenance != null
        ? formatDuration(new Date(now).toISOString(), node.state.maintenance.endsAt)
        : node.state?.since === null || node.state?.since === undefined
          ? "—"
          : formatDuration(node.state.since, new Date(now).toISOString()),
    foot: endpointFoot(node, now),
    fresh:
      latest !== null &&
      now - Date.parse(latest.checkedAt) <= (node.checks?.intervalSeconds ?? 60) * 2500,
  };
}

/** Labels the time-in-state figure for an endpoint. */
export function sinceLabel(tone: Tone, windowKnown = true): string {
  if (tone === "operational") return "Up for";
  if (tone === "outage") return "Down for";
  if (tone === "suspect") return "Suspect for";
  // Without its window (it ended moments before the next check), the figure is time in the state.
  if (tone === "maintenance") return windowKnown ? "Ends in" : "In maintenance for";
  return "State";
}

export interface CurveGeometry {
  d: string;
  length: number;
  /** The point a given fraction of the way along the curve. */
  pointAt: (fraction: number) => { x: number; y: number };
}

/**
 * The S-curve between two node handles, with its length and a way to find points along it, worked
 * out from the curve itself rather than measured in the DOM.
 */
export function curve(fromX: number, fromY: number, toX: number, toY: number): CurveGeometry {
  const midX = (fromX + toX) / 2;
  const at = (t: number) => {
    const u = 1 - t;
    return {
      x: u * u * u * fromX + 3 * u * u * t * midX + 3 * u * t * t * midX + t * t * t * toX,
      y: u * u * u * fromY + 3 * u * u * t * fromY + 3 * u * t * t * toY + t * t * t * toY,
    };
  };
  const SAMPLES = 48;
  const points = Array.from({ length: SAMPLES + 1 }, (_, index) => at(index / SAMPLES));
  const cumulative = [0];
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1] ?? points[0];
    const b = points[index] ?? a;
    cumulative.push(
      (cumulative[index - 1] ?? 0) +
        Math.hypot((b?.x ?? 0) - (a?.x ?? 0), (b?.y ?? 0) - (a?.y ?? 0)),
    );
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  return {
    d: `M${String(fromX)} ${String(fromY)} C${String(midX)} ${String(fromY)} ${String(midX)} ${String(toY)} ${String(toX)} ${String(toY)}`,
    length,
    pointAt(fraction) {
      const target = Math.min(1, Math.max(0, fraction)) * length;
      const index = Math.max(
        1,
        cumulative.findIndex((value) => value >= target),
      );
      const before = cumulative[index - 1] ?? 0;
      const span = (cumulative[index] ?? before) - before || 1;
      return at((index - 1 + (target - before) / span) / SAMPLES);
    },
  };
}
