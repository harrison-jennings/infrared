import { describe, expect, it } from "vitest";
import type { DeliveryLineView } from "../../shared/api";
import type { ReleaseRecord } from "../../shared/records";
import type { Project } from "../../shared/topology";
import { listingItems, listingLines, listingState, plainVersion, releaseOfRun } from "./listings";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const release = (tag: string, minutesAgo: number): ReleaseRecord => ({
  repository: "acme/notes",
  tag,
  name: tag,
  publishedAt: ago(minutesAgo),
  url: `https://github.com/acme/notes/releases/tag/${tag}`,
});

const project: Project = {
  id: "notes",
  label: "Notes",
  repository: "acme/notes",
  icon: null,
  nodes: [
    {
      id: "notes-release",
      kind: "delivery",
      reportedBy: null,
      tool: null,
      label: "Release",
      pipeline: "github-actions",
      schedules: [],
      providers: [],
      source: null,
    },
    {
      id: "notes-openvsx",
      kind: "listing",
      label: "acme/notes",
      marketplace: "open-vsx",
      extension: "acme.notes",
    },
  ],
  edges: [{ from: "notes-release", to: "notes-openvsx", relationship: "publishes" }],
};

/** A listing's live version, published `minutesAgo` before NOW. */
const live = (version: string, minutesAgo = 20_000) => ({ version, publishedAt: ago(minutesAgo) });

describe("listingState", () => {
  it("matches a version to a tag without its v, and says behind only once a release has settled", () => {
    expect(plainVersion("v1.1.8")).toBe("1.1.8");
    expect(listingState(live("1.1.8"), release("v1.1.8", 600), false, NOW)).toBe("matches");
    expect(listingState(live("1.1.7"), release("v1.1.8", 600), false, NOW)).toBe("behind");
    // Still running, or released under half an hour ago: the marketplace may not show it yet.
    expect(listingState(live("1.1.7"), release("v1.1.8", 600), true, NOW)).toBe("publishing");
    expect(listingState(live("1.1.7"), release("v1.1.8", 10), false, NOW)).toBe("publishing");
    expect(listingState(live("1.1.7"), undefined, false, NOW)).toBe("unknown");
  });

  it("never calls a listing behind when it was published after the newest release read", () => {
    // The marketplace shows 1.1.8 before the 15-minute GitHub read has seen its release.
    expect(listingState(live("1.1.8", 5), release("v1.1.7", 20_000), false, NOW)).toBe("unknown");
    // Without a publish time, it can't tell, and compares as before.
    expect(
      listingState({ version: "1.1.6", publishedAt: null }, release("v1.1.7", 20_000), false, NOW),
    ).toBe("behind");
  });
});

describe("listingLines", () => {
  it("says stale while the connector is, and otherwise compares with the newest release", () => {
    const listings = new Map([
      [
        "notes-openvsx",
        {
          node: "notes-openvsx",
          version: "1.1.7",
          publishedAt: ago(20_000),
          versions: ["1.1.7"],
          url: "https://open-vsx.org/extension/acme/notes",
          changedAt: ago(20_000),
        },
      ],
    ]);
    const releases = new Map([["acme/notes", [release("v1.1.8", 600), release("v1.1.7", 20_000)]]]);
    const fresh = listingLines(
      [project],
      listings,
      releases,
      new Map(),
      { fresh: true, readAt: ago(2) },
      NOW,
    );
    expect(fresh.get("notes-openvsx")).toEqual({
      line: "listing",
      state: "behind",
      version: "1.1.7",
      release: "v1.1.8",
      at: ago(20_000),
    });
    expect(listingItems(project, fresh)).toEqual([
      { kind: "listing-behind", node: "notes-openvsx", label: "Open VSX", release: "v1.1.8" },
    ]);
    const running = new Map<string, DeliveryLineView>([
      ["notes-release", { line: "deploy", state: "running", sha: null, at: ago(1) }],
    ]);
    expect(
      listingLines(
        [project],
        listings,
        releases,
        running,
        { fresh: true, readAt: ago(2) },
        NOW,
      ).get("notes-openvsx"),
    ).toMatchObject({ state: "publishing" });
    expect(
      listingLines(
        [project],
        listings,
        releases,
        new Map(),
        { fresh: false, readAt: ago(90) },
        NOW,
      ).get("notes-openvsx"),
    ).toEqual({ line: "stale", connector: "Listings", since: ago(90) });
  });
});

describe("releaseOfRun", () => {
  it("names the release a passed run made, published while it ran", () => {
    const passed: DeliveryLineView = { line: "deploy", state: "passed", sha: null, at: ago(590) };
    expect(releaseOfRun(passed, [release("v1.1.8", 600), release("v1.1.7", 20_000)])).toBe(
      "v1.1.8",
    );
    expect(releaseOfRun(passed, [release("v1.1.7", 20_000)])).toBeNull();
    expect(releaseOfRun({ ...passed, state: "failed" }, [release("v1.1.8", 600)])).toBeNull();
  });
});
