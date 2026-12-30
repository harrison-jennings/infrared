import { describe, expect, it } from "vitest";
import type { IncidentProviderEvent, IncidentProvidersView } from "../../shared/api";
import {
  checkedText,
  eventRelation,
  eventSpan,
  eventWhere,
  gapTexts,
  nothingReported,
  overlapBars,
  summaryLines,
} from "./provider-overlap";

const NOW = new Date(2026, 10, 28, 23, 50).getTime();
const at = (hours: number, minutes: number) => new Date(2026, 10, 28, hours, minutes).toISOString();
const clock = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    Date.parse(iso),
  );

const event: IncidentProviderEvent = {
  kind: "incident",
  title: "Increased error rates for Workers in some locations",
  impact: "minor",
  status: "resolved",
  url: null,
  startedAt: at(22, 40),
  scheduledUntil: null,
  latestUpdate: null,
  latestUpdateAt: null,
  components: ["Workers", "Queues"],
  provider: "cloudflare",
  name: "Cloudflare",
  host: "www.cloudflarestatus.com",
  mark: "cloudflare",
  endedAt: at(23, 31),
  pathComponents: ["Workers"],
};

const view = (overrides: Partial<IncidentProvidersView> = {}): IncidentProvidersView => ({
  from: at(22, 13),
  to: at(23, 14),
  events: [],
  checked: [
    { provider: "cloudflare", name: "Cloudflare", components: ["Workers", "D1"] },
    { provider: "github", name: "GitHub", components: ["Webhooks"] },
  ],
  unread: [],
  readingSince: null,
  expired: false,
  ...overrides,
});

describe("incident provider wording", () => {
  it("describes an event by the provider, what it touched on the path, and its span", () => {
    expect(eventWhere(event)).toBe("Cloudflare · Workers");
    expect(eventSpan(event, NOW)).toBe(`${clock(at(22, 40))} to ${clock(at(23, 31))}`);
    expect(eventSpan({ ...event, endedAt: null }, NOW)).toBe(`since ${clock(at(22, 40))}`);
  });

  it("relates the event's start to the incident's, without suggesting a cause", () => {
    expect(eventRelation(event, at(22, 43))).toBe("Began 3 min before this incident opened");
    expect(eventRelation(event, at(22, 30))).toBe("Began 10 min after this incident opened");
    expect(eventRelation(event, at(22, 40))).toBe("Began as this incident opened");
  });

  it("says what was checked", () => {
    expect(checkedText(view())).toBe("Checked Cloudflare (Workers and D1) and GitHub (Webhooks).");
    expect(checkedText(view({ checked: [] }))).toBeNull();
  });

  it("says nothing was reported only when every checked feed was read throughout", () => {
    expect(nothingReported(view())).toBe(true);
    expect(nothingReported(view({ events: [event] }))).toBe(false);
    expect(
      nothingReported(
        view({ unread: [{ provider: "github", name: "GitHub", from: at(22, 45), to: at(23, 0) }] }),
      ),
    ).toBe(false);
    expect(nothingReported(view({ readingSince: at(23, 0) }))).toBe(false);
    expect(nothingReported(view({ expired: true }))).toBe(false);
  });

  it("explains each gap in the check", () => {
    expect(
      gapTexts(
        view({
          expired: true,
          readingSince: at(23, 0),
          unread: [
            { provider: "github", name: "GitHub", from: at(22, 45), to: at(23, 0) },
            { provider: "google-cloud", name: "Google Cloud", from: at(23, 5), to: null },
          ],
        }),
        NOW,
      ),
    ).toEqual([
      "Provider events are kept for 90 days, so any from then are gone.",
      `Provider status was first read at ${clock(at(23, 0))}, after this began.`,
      `GitHub’s status couldn’t be read from ${clock(at(22, 45))} to ${clock(at(23, 0))}.`,
      `Google Cloud’s status couldn’t be read from ${clock(at(23, 5))}.`,
    ]);
  });

  it("adds each event to the copied summary", () => {
    expect(summaryLines(view({ events: [event] }), NOW)).toEqual([
      `Happening at the same time: Cloudflare reported “Increased error rates for Workers in some locations” (${clock(at(22, 40))} to ${clock(at(23, 31))}).`,
    ]);
    expect(summaryLines(null, NOW)).toEqual([]);
  });

  it("places the two spans on one axis", () => {
    const bars = overlapBars(event, { openedAt: at(22, 43), recoveredAt: at(23, 14) }, NOW);
    expect(bars.provider.left).toBe(0);
    expect(bars.provider.width).toBeCloseTo(100);
    expect(bars.incident.left).toBeCloseTo((3 / 51) * 100);
    expect(bars.incident.width).toBeCloseTo((31 / 51) * 100);
  });
});
