import type {
  NodeProviderView,
  ProviderEventView,
  ProviderTileView,
  TopologyNodeView,
} from "../../shared/api";
import {
  COMPONENT_STATE_WORDS,
  type ProviderMark,
  type ShownComponentState,
} from "../../shared/providers";
import { durationText } from "../incidents/format";
import { type Logo, LOGOS } from "./logos";

/*
 * Every sentence about a provider is built here from the provider's own words (component names,
 * incident titles), infrared's own data and calculated times, through a few fixed templates.
 * Nothing is written for a particular provider, project or situation.
 */

/** A provider's company mark, which its chip and notices show; a declared one's is generic. */
export function providerLogo(mark: ProviderMark | null): Logo {
  return LOGOS[mark ?? "statusPage"];
}

/** The state icons a provider state uses (see StateIcon). */
export type ProviderTone = "operational" | "attention" | "outage" | "maintenance" | "none";

/** Green, amber and red stay the only severity colours; the icon says which kind. */
export const PROVIDER_TONES: Record<ShownComponentState, ProviderTone> = {
  operational: "operational",
  degraded: "attention",
  partial_outage: "attention",
  major_outage: "outage",
  maintenance: "maintenance",
  unknown: "none",
};

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** A time today as a clock time, or an earlier one as a date. */
export function clockOrDay(iso: string, now: number): string {
  const at = Date.parse(iso);
  return sameDay(at, now) ? CLOCK.format(at) : DAY.format(at);
}

/** The components a provider reports a problem on: neither operational nor unknown. */
function affected(view: Pick<NodeProviderView, "components">): string[] {
  return view.components
    .filter((component) => component.state !== "operational" && component.state !== "unknown")
    .map((component) => component.name);
}

/** "reports Workers degraded", "maintenance on Actions", "status couldn’t be read". */
function predicate(state: ShownComponentState, components: readonly string[]): string {
  if (state === "unknown") return "status couldn’t be read";
  const list = LIST.format(components);
  if (state === "maintenance") return `maintenance on ${list}`;
  return `reports ${list} ${COMPONENT_STATE_WORDS[state].toLowerCase()}`;
}

/** "Cloudflare reports Workers degraded", "Google Cloud’s status couldn’t be read". */
export function providerHeadline(
  name: string,
  state: ShownComponentState,
  components: readonly string[],
): string {
  return state === "unknown"
    ? `${name}’s status couldn’t be read`
    : `${name} ${predicate(state, components)}`;
}

/** When: until a maintenance's planned end, since the problem began, or how long unread. */
export function providerWhen(
  state: ShownComponentState,
  event: ProviderEventView | null,
  since: string | null,
  readAt: string | null,
  now: number,
): string | null {
  if (state === "unknown") {
    if (readAt === null) return "Not read yet";
    return `Not read for ${durationText(Math.max(1, Math.round((now - Date.parse(readAt)) / 60_000)))}`;
  }
  if (state === "maintenance" && event?.scheduledUntil != null) {
    return `Until ${clockOrDay(event.scheduledUntil, now)}`;
  }
  const start = event?.startedAt ?? since;
  return start === null ? null : `Since ${clockOrDay(start, now)}`;
}

/** What a node's chip says, in its tooltip and to screen readers. */
export interface ChipWords {
  headline: string;
  /** The provider's own title for its newest event on these components. */
  detail: string | null;
  when: string | null;
}

export function chipWords(view: NodeProviderView, now: number): ChipWords {
  const components = affected(view);
  const event = view.events[0] ?? null;
  const since =
    view.components
      .filter((component) => components.includes(component.name))
      .map((component) => component.since)
      .filter((value): value is string => value !== null)
      .sort()[0] ?? null;
  return {
    headline: providerHeadline(view.name, view.state, components),
    detail: event?.title ?? null,
    when: providerWhen(view.state, event, since, view.readAt, now),
  };
}

/** The chips a node shows: one per provider with anything other than Operational to say. */
export function chipsFor(node: Pick<TopologyNodeView, "providerStatus">): NodeProviderView[] {
  return node.providerStatus.filter((view) => view.state !== "operational");
}

/** What a provider's tile in the providers block says. */
export interface TileWords {
  /**
   * Under its name, the provider's state in one word or two ("Degraded", "Major outage",
   * "Status unavailable"), so it never needs truncating; the open tile names the components.
   */
  summary: string;
  /** "11 nodes", "1 node". */
  used: string;
  /** When it began and how many nodes it touches, when it has something to report. */
  where: string | null;
}

/**
 * "on 2 of your nodes", or "on 2 of your nodes, 1 failing" when some of them have failed by their
 * own status (a deploy or CI), never inferred from the provider.
 */
export function onNodes(tile: ProviderTileView, failing: ReadonlySet<string>): string {
  const failed = tile.affected.filter((node) => failing.has(node)).length;
  const on = `on ${String(tile.affected.length)} of your nodes`;
  return failed === 0 ? on : `${on}, ${String(failed)} failing`;
}

export function tileWords(
  tile: ProviderTileView,
  now: number,
  failing: ReadonlySet<string> = new Set(),
): TileWords {
  const count = tile.nodes.length;
  const when = providerWhen(tile.state, tile.events[0] ?? null, tile.since, tile.readAt, now);
  const on = onNodes(tile, failing);
  return {
    summary: tile.state === "unknown" ? "Status unavailable" : COMPONENT_STATE_WORDS[tile.state],
    used: `${String(count)} ${count === 1 ? "node" : "nodes"}`,
    where: tile.state === "operational" ? null : when === null ? on : `${when} · ${on}`,
  };
}

/** The provider's own impact rating, as a word; "none" says nothing. */
export const IMPACT_WORDS: Record<ProviderEventView["impact"], string | null> = {
  none: null,
  minor: "Minor",
  major: "Major",
  critical: "Critical",
  maintenance: "Maintenance",
};

const EVENT_STATUS_WORDS: Record<string, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
  scheduled: "Scheduled",
  in_progress: "In progress",
  verifying: "Verifying",
  completed: "Completed",
  ongoing: "Ongoing",
};

/** "Identified · since 10:40 PM", "In progress · until 4 AM". */
export function eventStatusLine(event: ProviderEventView, now: number): string {
  const status = EVENT_STATUS_WORDS[event.status];
  const when =
    event.kind === "maintenance" && event.scheduledUntil !== null
      ? `until ${clockOrDay(event.scheduledUntil, now)}`
      : `since ${clockOrDay(event.startedAt, now)}`;
  return status === undefined ? when : `${status} · ${when}`;
}
