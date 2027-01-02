import { describe, expect, it } from "vitest";
import type { DeliveryLineView } from "../../shared/api";
import type { ReleaseRecord, RunRecord } from "../../shared/records";
import type { Project } from "../../shared/topology";
import {
  listingItems,
  listingLines,
  listingState,
  plainVersion,
  releaseOfRun,
  runOfRelease,
  unsettledPublishers,
} from "./listings";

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

/** A Release run that started and ended so many minutes before NOW; still going with no end. */
const run = (over: Partial<RunRecord> & { from: number; to: number | null }): RunRecord => {
  const { from, to, ...rest } = over;
  return {
    id: `run-${String(from)}`,
    node: "notes-release",
    kind: "deploy",
    name: "Release",
    number: null,
    state: to === null ? "running" : "passed",
    branch: "main",
    startedAt: ago(from),
    endedAt: to === null ? null : ago(to),
    sha: null,
    steps: [],
    failedStep: null,
    errors: [],
    url: null,
    version: null,
    ...rest,
  };
};

const STEP = "publish to Open VSX";
/** A run that published to one marketplace and failed at Open VSX. */
const failedAtOpenVsx = (from: number, to: number) =>
  run({
    from,
    to,
    state: "failed",
    steps: [
      { name: "publish to the Visual Studio Marketplace", state: "passed" },
      { name: STEP, state: "failed" },
    ],
    failedStep: `${STEP} · Publish`,
  });

describe("runOfRelease", () => {
  it("finds the run that was going when the release was published", () => {
    const made = run({ from: 12, to: 8 });
    const runs = [run({ from: 2, to: null }), made, run({ from: 600, to: 590 })];
    expect(runOfRelease(release("v1.1.8", 10), runs)).toBe(made);
    expect(runOfRelease(release("v1.1.8", 300), runs)).toBeUndefined();
  });

  it("takes the first of two that overlap: the other was queued behind it", () => {
    const made = run({ from: 12, to: 8 });
    expect(runOfRelease(release("v1.1.8", 10), [run({ from: 11, to: null }), made])).toBe(made);
  });

  it("takes the run that ended just before a release, or that the release started", () => {
    const before = run({ from: 20, to: 12 });
    expect(runOfRelease(release("v1.1.8", 10), [before])).toBe(before);
    const after = run({ from: 9, to: 5 });
    expect(runOfRelease(release("v1.1.8", 10), [after])).toBe(after);
  });

  it("gives a re-run's newest attempt", () => {
    const again = run({ from: 100, to: null, number: 12 });
    const runs = [
      run({ from: 50, to: null, number: 13 }),
      again,
      run({ from: 602, to: 598, number: 12, state: "failed" }),
    ];
    expect(runOfRelease(release("v1.1.8", 600), runs)).toBe(again);
  });
});

describe("listingState", () => {
  const state = (
    listing: Parameters<typeof listingState>[0],
    newest: ReleaseRecord | undefined,
    made?: RunRecord,
    step?: string,
  ) => listingState(listing, newest, made, step, NOW);

  it("matches a version to a tag without its v, and says behind once a release has settled", () => {
    expect(plainVersion("v1.1.8")).toBe("1.1.8");
    expect(state(live("1.1.8"), release("v1.1.8", 600))).toBe("matches");
    expect(state(live("1.1.7"), release("v1.1.8", 600))).toBe("behind");
    expect(state(live("1.1.7"), undefined)).toBe("unknown");
  });

  it("says publishing only while the release's run is going", () => {
    const old = release("v1.1.8", 600);
    const fresh = release("v1.1.8", 10);
    expect(state(live("1.1.7"), old, run({ from: 605, to: null }))).toBe("publishing");
    for (const ended of ["passed", "failed", "cancelled"] as const) {
      expect(state(live("1.1.7"), fresh, run({ from: 12, to: 8, state: ended }))).toBe("pending");
    }
    expect(state(live("1.1.7"), fresh, run({ from: 9, to: null, state: "queued" }))).toBe(
      "pending",
    );
    expect(state(live("1.1.7"), fresh)).toBe("pending");
  });

  it("says behind at once when the listing's own step didn't publish it, and only then", () => {
    const fresh = release("v1.1.8", 10);
    const failed = failedAtOpenVsx(12, 8);
    expect(state(live("1.1.7"), fresh, failed, STEP)).toBe("behind");
    expect(state(live("1.1.7"), fresh, failed, "publish to the Visual Studio Marketplace")).toBe(
      "pending",
    );
    // No step named, or one the run doesn't have: nothing says which listing failed.
    expect(state(live("1.1.7"), fresh, failed)).toBe("pending");
    expect(state(live("1.1.7"), fresh, failed, "publish")).toBe("pending");
    // A step an earlier one's failure skipped never ran either.
    const skipped = { ...failed, steps: [{ name: STEP, state: "skipped" as const }] };
    expect(state(live("1.1.7"), fresh, skipped, STEP)).toBe("behind");
    // Its steps haven't been read since it failed, so they're from while it was going.
    expect(state(live("1.1.7"), fresh, { ...failed, failedStep: null }, STEP)).toBe("pending");
  });

  it("gives the marketplace its few minutes again after a later re-run passes", () => {
    const old = release("v1.1.8", 600);
    expect(state(live("1.1.7"), old, run({ from: 12, to: 8 }), STEP)).toBe("pending");
    expect(state(live("1.1.7"), old, run({ from: 50, to: 45 }), STEP)).toBe("behind");
  });

  it("never calls a listing behind when it was published after the newest release read", () => {
    // The marketplace shows 1.1.8 before the 15-minute GitHub read has seen its release.
    expect(state(live("1.1.8", 5), release("v1.1.7", 20_000))).toBe("unknown");
    // Without a publish time, it can't tell, and compares as before.
    expect(state({ version: "1.1.6", publishedAt: null }, release("v1.1.7", 20_000))).toBe(
      "behind",
    );
  });
});

describe("listingLines", () => {
  const stored = (version: string) =>
    new Map([
      [
        "notes-openvsx",
        {
          node: "notes-openvsx",
          version,
          publishedAt: ago(20_000),
          versions: [version],
          url: "https://open-vsx.org/extension/acme/notes",
          changedAt: ago(20_000),
        },
      ],
    ]);
  const releases = new Map([["acme/notes", [release("v1.1.8", 600), release("v1.1.7", 20_000)]]]);
  const lines = (runs: RunRecord[], fresh = true) =>
    listingLines(
      [project],
      stored("1.1.7"),
      releases,
      new Map([["notes-release", runs]]),
      { fresh, readAt: ago(fresh ? 2 : 90) },
      NOW,
    );

  it("says stale while the connector is, and otherwise compares with the newest release", () => {
    const fresh = lines([]);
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
    expect(lines([], false).get("notes-openvsx")).toEqual({
      line: "stale",
      connector: "Listings",
      since: ago(90),
    });
  });

  it("never credits a later release's run with publishing this one", () => {
    const made = run({ from: 605, to: 595, state: "failed" });
    expect(lines([run({ from: 1, to: null }), made]).get("notes-openvsx")).toMatchObject({
      state: "behind",
    });
    expect(lines([run({ from: 605, to: null })]).get("notes-openvsx")).toMatchObject({
      state: "publishing",
    });
  });

  it("asks for a delivery's runs only while a listing hasn't the newest release", () => {
    expect(unsettledPublishers([project], stored("1.1.7"), releases)).toEqual(["notes-release"]);
    expect(unsettledPublishers([project], stored("1.1.8"), releases)).toEqual([]);
    expect(unsettledPublishers([project], new Map(), releases)).toEqual([]);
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
