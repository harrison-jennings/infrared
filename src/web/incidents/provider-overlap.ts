import type { IncidentProviderEvent, IncidentProvidersView } from "../../shared/api";
import { clockOrDay } from "../topology/provider-words";
import { durationText } from "./format";

/*
 * What an incident page says about provider events, built from the provider's own words, infrared's
 * data and calculated times. It reports overlap and leaves the conclusion to the reader.
 */

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** "10:40 PM to 11:31 PM", or "since 10:40 PM" while it's still open. */
export function eventSpan(event: IncidentProviderEvent, now: number): string {
  const start = clockOrDay(event.startedAt, now);
  return event.endedAt === null
    ? `since ${start}`
    : `${start} to ${clockOrDay(event.endedAt, now)}`;
}

/** "Cloudflare · Workers", the provider and what it affected on this endpoint's path. */
export function eventWhere(event: IncidentProviderEvent): string {
  return `${event.name} · ${LIST.format(event.pathComponents)}`;
}

/** How the event's start relates to the incident's: before, after, or as it opened. */
export function eventRelation(event: IncidentProviderEvent, openedAt: string): string {
  const minutes = Math.round((Date.parse(event.startedAt) - Date.parse(openedAt)) / 60_000);
  if (minutes === 0) return "Began as this incident opened";
  const span = durationText(Math.abs(minutes));
  return minutes < 0
    ? `Began ${span} before this incident opened`
    : `Began ${span} after this incident opened`;
}

/** "Checked Cloudflare (Workers, D1) and GitHub (Webhooks)." */
export function checkedText(view: IncidentProvidersView): string | null {
  if (view.checked.length === 0) return null;
  return `Checked ${LIST.format(
    view.checked.map((item) => `${item.name} (${LIST.format(item.components)})`),
  )}.`;
}

/** Why the check is incomplete, if it is, one sentence each. */
export function gapTexts(view: IncidentProvidersView, now: number): string[] {
  const texts: string[] = [];
  if (view.expired) texts.push("Provider events are kept for 90 days, so any from then are gone.");
  if (view.readingSince !== null) {
    texts.push(
      `Provider status was first read at ${clockOrDay(view.readingSince, now)}, after this began.`,
    );
  }
  for (const gap of view.unread) {
    texts.push(
      gap.to === null
        ? `${gap.name}’s status couldn’t be read from ${clockOrDay(gap.from, now)}.`
        : `${gap.name}’s status couldn’t be read from ${clockOrDay(gap.from, now)} to ${clockOrDay(gap.to, now)}.`,
    );
  }
  return texts;
}

/** True when nothing was reported and every checked feed was read throughout. */
export function nothingReported(view: IncidentProvidersView): boolean {
  return (
    view.events.length === 0 &&
    view.checked.length > 0 &&
    view.unread.length === 0 &&
    view.readingSince === null &&
    !view.expired
  );
}

/** Lines for the copied summary: one per overlapping event. */
export function summaryLines(view: IncidentProvidersView | null, now: number): string[] {
  if (view === null) return [];
  return view.events.map(
    (event) =>
      `Happening at the same time: ${event.name} reported “${event.title}” (${eventSpan(event, now)}).`,
  );
}

/**
 * Where an event and the incident sit on one shared axis, as percentages, for a small overlap
 * chart: the provider's span and the incident's.
 */
export function overlapBars(
  event: IncidentProviderEvent,
  incident: { openedAt: string; recoveredAt: string | null },
  now: number,
): { provider: { left: number; width: number }; incident: { left: number; width: number } } {
  const eventStart = Date.parse(event.startedAt);
  const eventEnd = event.endedAt === null ? now : Date.parse(event.endedAt);
  const incidentStart = Date.parse(incident.openedAt);
  const incidentEnd = incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt);
  const start = Math.min(eventStart, incidentStart);
  const span = Math.max(1, Math.max(eventEnd, incidentEnd) - start);
  const bar = (from: number, to: number) => ({
    left: ((from - start) / span) * 100,
    width: Math.max(2, ((to - from) / span) * 100),
  });
  return { provider: bar(eventStart, eventEnd), incident: bar(incidentStart, incidentEnd) };
}
