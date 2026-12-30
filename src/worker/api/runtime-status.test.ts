import { describe, expect, it } from "vitest";
import type { DeploymentRecord, RunRecord } from "../../shared/records";
import { DEPLOY_MATCH_MS, resolveVersion, type ServingContext } from "./runtime-status";

const SHA = "1e66d0f".padEnd(40, "0");
const OLDER = "ac39280".padEnd(40, "0");
const VERSION = "985284f5-1111-4000-8000-000000000000";

function run(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: "workers-builds:985284f5",
    node: "site-build",
    kind: "deploy",
    name: "Workers Builds: site",
    number: null,
    state: "passed",
    branch: "main",
    startedAt: "2026-11-29T09:16:14Z",
    endedAt: "2026-11-29T09:17:10Z",
    sha: SHA,
    steps: [],
    failedStep: null,
    errors: [],
    url: null,
    version: VERSION,
    ...overrides,
  };
}

const deployment = (overrides: Partial<DeploymentRecord>): DeploymentRecord => ({
  id: "dep",
  node: "site-worker",
  createdAt: "2026-11-29T09:17:04Z",
  source: "wrangler",
  triggeredBy: "deployment",
  versions: [{ version: VERSION, percent: 100 }],
  ...overrides,
});

function context(overrides: Partial<ServingContext> = {}): ServingContext {
  return {
    deliveries: [
      { node: "site-build", label: "Deploy main", rebuilds: false, repository: "o/site" },
    ],
    runsByVersion: new Map([[VERSION, run({})]]),
    unversionedRuns: [],
    branchCommits: new Map([
      [
        "o/site",
        [
          { sha: OLDER, committedAt: "2026-11-21T07:15:36Z" },
          { sha: SHA, committedAt: "2026-11-29T09:16:07Z" },
        ],
      ],
    ]),
    ...overrides,
  };
}

const entry = (version: string) => ({ version, percent: 100 });

describe("resolveVersion", () => {
  it("gives a version a GitHub build produced its commit, even when a rollback re-serves it", () => {
    expect(resolveVersion(deployment({}), entry(VERSION), context())).toMatchObject({
      origin: "pipeline",
      sha: SHA,
      delivery: { node: "site-build" },
    });
    expect(
      resolveVersion(
        deployment({ triggeredBy: "rollback", source: "dashboard" }),
        entry(VERSION),
        context(),
      ),
    ).toMatchObject({ origin: "pipeline", sha: SHA });
  });

  it("matches a GitHub Actions deploy, which records no version, by when its deployment landed", () => {
    const actions = run({ id: "actions:26:1", version: null, sha: OLDER });
    const ctx = context({ runsByVersion: new Map(), unversionedRuns: [actions] });
    expect(resolveVersion(deployment({}), entry("other-version-id"), ctx)).toMatchObject({
      origin: "pipeline",
      sha: OLDER,
    });
    const late = new Date(Date.parse("2026-11-29T09:17:10Z") + DEPLOY_MATCH_MS + 1).toISOString();
    expect(resolveVersion(deployment({ createdAt: late }), entry("other"), ctx).origin).toBe(
      "unknown",
    );
  });

  it("says outside the pipeline only for the dashboard or a rollback of an unknown version", () => {
    const none = context({ runsByVersion: new Map() });
    expect(
      resolveVersion(deployment({ source: "dashboard" }), entry("x-version-id"), none).origin,
    ).toBe("outside");
    expect(
      resolveVersion(deployment({ triggeredBy: "rollback" }), entry("x-version-id"), none).origin,
    ).toBe("outside");
    // A wrangler deployment with no GitHub record could be anything: infrared doesn't say.
    expect(resolveVersion(deployment({}), entry("x-version-id"), none)).toMatchObject({
      origin: "unknown",
      sha: null,
    });
  });

  it("counts a declared rebuild as the newest commit on its branch at that moment", () => {
    const rebuilding = context({
      runsByVersion: new Map(),
      deliveries: [
        { node: "site-build", label: "Deploy main", rebuilds: true, repository: "o/site" },
      ],
    });
    expect(
      resolveVersion(
        deployment({ createdAt: "2026-11-28T14:19:38Z" }),
        entry("hook-version-id"),
        rebuilding,
      ),
    ).toMatchObject({ origin: "rebuild", sha: OLDER, delivery: { label: "Deploy main" } });
    expect(
      resolveVersion(
        deployment({ createdAt: "2026-11-29T14:19:00Z" }),
        entry("hook-version-id"),
        rebuilding,
      ).sha,
    ).toBe(SHA);
    // Only wrangler deployments: a dashboard one is still outside the pipeline.
    expect(
      resolveVersion(deployment({ source: "dashboard" }), entry("hook-version-id"), rebuilding)
        .origin,
    ).toBe("outside");
  });
});
