import { describe, expect, it } from "vitest";
import type { NodeProviderView, ProviderEventView, ProviderTileView } from "../../shared/api";
import { chipsFor, chipWords, eventStatusLine, providerWhen, tileWords } from "./provider-words";

const NOW = new Date(2026, 10, 28, 23, 0).getTime();
const at = (hours: number, minutes = 0) => new Date(2026, 10, 28, hours, minutes).toISOString();
const clock = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    Date.parse(iso),
  );

const incident: ProviderEventView = {
  kind: "incident",
  title: "Increased error rates for Workers in some locations",
  impact: "minor",
  status: "identified",
  url: null,
  startedAt: at(22, 40),
  scheduledUntil: null,
  latestUpdate: null,
  latestUpdateAt: null,
  components: ["Workers"],
};

function view(overrides: Partial<NodeProviderView>): NodeProviderView {
  return {
    provider: "cloudflare",
    name: "Cloudflare",
    host: "www.cloudflarestatus.com",
    mark: "cloudflare",
    state: "degraded",
    components: [
      { name: "Workers", state: "degraded", since: at(22, 40) },
      { name: "D1", state: "operational", since: null },
    ],
    events: [incident],
    readAt: at(22, 58),
    ...overrides,
  };
}

describe("chipWords", () => {
  it("names the provider, the affected components and their state, in the provider's words", () => {
    expect(chipWords(view({}), NOW)).toEqual({
      headline: "Cloudflare reports Workers degraded",
      detail: "Increased error rates for Workers in some locations",
      when: `Since ${clock(at(22, 40))}`,
    });
  });

  it("lists several components and uses the worst state's word", () => {
    const words = chipWords(
      view({
        state: "partial_outage",
        components: [
          { name: "Workers", state: "partial_outage", since: at(22) },
          { name: "Workers KV", state: "degraded", since: at(22, 30) },
        ],
        events: [],
      }),
      NOW,
    );
    expect(words.headline).toBe("Cloudflare reports Workers and Workers KV partial outage");
    expect(words.detail).toBeNull();
    expect(words.when).toBe(`Since ${clock(at(22))}`);
  });

  it("says when a maintenance ends", () => {
    const words = chipWords(
      view({
        provider: "github",
        name: "GitHub",
        state: "maintenance",
        components: [{ name: "Actions", state: "maintenance", since: at(21) }],
        events: [
          {
            ...incident,
            kind: "maintenance",
            title: "Actions upgrade",
            scheduledUntil: at(23, 30),
          },
        ],
      }),
      NOW,
    );
    expect(words.headline).toBe("GitHub maintenance on Actions");
    expect(words.when).toBe(`Until ${clock(at(23, 30))}`);
  });

  it("says how long a feed has gone unread", () => {
    expect(
      chipWords(view({ state: "unknown", events: [], readAt: at(22, 42) }), NOW),
    ).toMatchObject({
      headline: "Cloudflare’s status couldn’t be read",
      when: "Not read for 18 min",
    });
    expect(providerWhen("unknown", null, null, null, NOW)).toBe("Not read yet");
  });
});

describe("chipsFor", () => {
  it("shows a chip only for providers with something other than Operational to say", () => {
    const fine = view({ provider: "github", state: "operational" });
    expect(chipsFor({ providerStatus: [view({}), fine] }).map((item) => item.provider)).toEqual([
      "cloudflare",
    ]);
  });
});

describe("tileWords", () => {
  const tile: ProviderTileView = {
    provider: "cloudflare",
    name: "Cloudflare",
    host: "www.cloudflarestatus.com",
    mark: "cloudflare",
    state: "degraded",
    components: [
      { name: "Workers", state: "degraded", since: incident.startedAt },
      { name: "D1", state: "operational", since: null },
    ],
    events: [incident],
    since: incident.startedAt,
    nodes: ["a", "b", "c"],
    affected: ["a", "b"],
    readAt: at(22, 58),
  };

  it("gives the state, when it began and on how many nodes", () => {
    expect(tileWords(tile, NOW)).toEqual({
      summary: "Degraded",
      used: "3 nodes",
      where: `Since ${clock(at(22, 40))} · on 2 of your nodes`,
    });
  });

  it("says Operational and nothing more when there's nothing to report", () => {
    const fine: ProviderTileView = {
      ...tile,
      state: "operational",
      components: [{ name: "Workers", state: "operational", since: null }],
      events: [],
      since: null,
      nodes: ["a"],
      affected: [],
    };
    expect(tileWords(fine, NOW)).toEqual({ summary: "Operational", used: "1 node", where: null });
  });

  it("says how long a feed hasn't been read, and stays short whatever the state", () => {
    expect(
      tileWords({ ...tile, state: "unknown", events: [], readAt: at(22, 40) }, NOW),
    ).toMatchObject({
      summary: "Status unavailable",
      where: "Not read for 20 min · on 2 of your nodes",
    });
    expect(
      tileWords(
        {
          ...tile,
          state: "maintenance",
          components: [{ name: "Workers", state: "maintenance", since: null }],
          events: [],
        },
        NOW,
      ).summary,
    ).toBe("Maintenance");
    expect(tileWords({ ...tile, state: "major_outage" }, NOW).summary).toBe("Major outage");
  });
});

describe("eventStatusLine", () => {
  it("gives the provider's status word and when", () => {
    expect(eventStatusLine(incident, NOW)).toBe(`Identified · since ${clock(at(22, 40))}`);
    expect(eventStatusLine({ ...incident, status: "something-new" }, NOW)).toBe(
      `since ${clock(at(22, 40))}`,
    );
  });

  it("shows an earlier day as a date", () => {
    const line = eventStatusLine(
      { ...incident, startedAt: new Date(2026, 10, 26, 9).toISOString() },
      NOW,
    );
    expect(line).toMatch(/^Identified · since \S/);
    expect(line).not.toContain(":");
  });
});
