import type { IncidentUpdateView, UpdateStatus } from "../../shared/api";

/** The four statuses, in the order an incident usually moves through them. */
export const UPDATE_STATUSES: readonly UpdateStatus[] = [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
];

export const STATUS_WORDS: Record<UpdateStatus, { label: string; hint: string }> = {
  investigating: { label: "Investigating", hint: "You’re looking into it." },
  identified: { label: "Identified", hint: "You know the cause and are working on a fix." },
  monitoring: { label: "Monitoring", hint: "A fix is out and you’re watching it." },
  resolved: { label: "Resolved", hint: "It’s fixed. Say what happened." },
};

export { linkify, type TextPart } from "../../shared/linkify";

/**
 * The status the composer starts on: Resolved once the incident has recovered, otherwise the last
 * update's status, or Investigating before there is one. Any status can still be picked.
 */
export function defaultStatus(
  updates: readonly IncidentUpdateView[],
  recovered: boolean,
): UpdateStatus {
  if (recovered) return "resolved";
  const last = updates.filter((update) => update.kind === "update").at(-1);
  return last?.status ?? "investigating";
}

/** "2 updates · 1 note", "1 update" or "No updates yet". */
export function updateCountText(updates: readonly IncidentUpdateView[], open: boolean): string {
  const written = updates.filter((update) => update.kind === "update").length;
  const notes = updates.length - written;
  const words = (count: number, one: string) => `${String(count)} ${one}${count === 1 ? "" : "s"}`;
  const head = written === 0 ? (open ? "No updates yet" : "No updates") : words(written, "update");
  return notes === 0 ? head : `${head} · ${words(notes, "note")}`;
}

export type TimelineEntry<M> =
  { kind: "moment"; moment: M } | { kind: "update"; update: IncidentUpdateView };

/**
 * Places written updates and notes, oldest first, among infrared's own moments by time, keeping the
 * moments' order. A moment that's still going on (at infinity) stays last.
 */
export function withUpdates<M extends { at: number }>(
  moments: readonly M[],
  updates: readonly IncidentUpdateView[],
): TimelineEntry<M>[] {
  const entries: TimelineEntry<M>[] = [];
  let next = 0;
  for (const moment of moments) {
    for (; next < updates.length; next += 1) {
      const update = updates[next];
      if (update === undefined || Date.parse(update.createdAt) >= moment.at) break;
      entries.push({ kind: "update", update });
    }
    entries.push({ kind: "moment", moment });
  }
  for (const update of updates.slice(next)) entries.push({ kind: "update", update });
  return entries;
}
