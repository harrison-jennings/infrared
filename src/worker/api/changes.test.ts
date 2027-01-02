import { describe, expect, it } from "vitest";
import type { DeliveryLineView } from "../../shared/api";
import type { RunRecord } from "../../shared/records";
import type { Project } from "../../shared/topology";
import {
  changeNodes,
  changeStages,
  type ChangeInput,
  DEPLOY_WAIT_MS,
  FIRST_CHECK_WAIT_MS,
  firstCheckTargets,
  projectItems,
} from "./changes";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const SHA = "4d7e2b9".padEnd(40, "0");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const source = (worker: string | null) => ({
  connector: "github" as const,
  repository: "example/site",
  worker,
  workflow: null,
  project: null,
  checks: [],
  ignore: [],
  rebuilds: false,
});

const project: Project = {
  id: "site",
  label: "Site",
  repository: "example/site",
  icon: null,
  nodes: [
    {
      id: "repo",
      kind: "repository",
      reportedBy: null,
      tool: null,
      label: "site",
      providers: [],
      source: source(null),
    },
    {
      id: "a-build",
      kind: "delivery",
      reportedBy: null,
      tool: null,
      label: "Deploy main",
      pipeline: "workers-builds",
      schedules: [],
      providers: [],
      source: source("a"),
    },
    {
      id: "a-worker",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "a",
      platform: "cloudflare-workers",
      source: null,
      providers: [],
    },
    { id: "a-site", kind: "endpoint", label: "a.example.com", monitor: "a" },
    {
      id: "b-build",
      kind: "delivery",
      reportedBy: null,
      tool: null,
      label: "Deploy main",
      pipeline: "workers-builds",
      schedules: [],
      providers: [],
      source: source("b"),
    },
    {
      id: "b-worker",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "b",
      platform: "cloudflare-workers",
      source: null,
      providers: [],
    },
    { id: "b-site", kind: "endpoint", label: "b.example.com", monitor: "b" },
  ],
  edges: [
    { from: "repo", to: "a-build", relationship: "deploys-through" },
    { from: "a-build", to: "a-worker", relationship: "deploys" },
    { from: "a-worker", to: "a-site", relationship: "serves" },
    { from: "repo", to: "b-build", relationship: "deploys-through" },
    { from: "b-build", to: "b-worker", relationship: "deploys" },
    { from: "b-worker", to: "b-site", relationship: "serves" },
  ],
};

function run(overrides: Partial<RunRecord>): RunRecord {
  return {
    id: "r",
    node: "repo",
    kind: "ci",
    name: "CI",
    number: null,
    state: "passed",
    branch: "main",
    startedAt: at(20),
    endedAt: at(15),
    sha: SHA,
    steps: [],
    failedStep: null,
    errors: [],
    url: null,
    version: null,
    ...overrides,
  };
}

const deploy = (node: string, state: RunRecord["state"], endedAgo: number | null = 10) =>
  run({
    id: `${node}-${state}`,
    node,
    kind: "deploy",
    name: "Workers Builds",
    state,
    startedAt: at(12),
    endedAt: endedAgo === null ? null : at(endedAgo),
    version: state === "passed" ? `${node}-version` : null,
  });

function input(overrides: Partial<ChangeInput>): ChangeInput {
  return {
    project,
    sha: SHA,
    committedAt: at(25),
    branch: "main",
    runs: [],
    firstChecks: new Map(),
    monitors: new Set(["a", "b"]),
    now: NOW,
    ...overrides,
  };
}

describe("changeStages", () => {
  it("passes every stage once CI, both deploys and each endpoint's first check passed", () => {
    const runs = [run({}), deploy("a-build", "passed"), deploy("b-build", "passed")];
    const targets = firstCheckTargets(input({ runs }));
    expect(targets).toEqual([
      { monitor: "a", after: "2026-11-29T11:50Z" },
      { monitor: "b", after: "2026-11-29T11:50Z" },
    ]);
    const firstChecks = new Map(
      targets.map((target) => [
        `${target.monitor}|${target.after}`,
        { outcome: "success" as const, checkedAt: at(9) },
      ]),
    );
    expect(changeStages(input({ runs, firstChecks }))).toEqual({
      ci: "passed",
      deploy: "passed",
      version: "passed",
      check: "passed",
      release: null,
    });
    // Before the first checks land, the check stage waits.
    expect(changeStages(input({ runs })).check).toBe("waiting");
    // Long after the deploy, a first check that never came is skipped, never waiting forever.
    expect(changeStages(input({ runs, now: NOW + FIRST_CHECK_WAIT_MS })).check).toBe("skipped");
  });

  it("takes the worst deploy, and no new version after a failure", () => {
    const runs = [run({}), deploy("a-build", "passed"), deploy("b-build", "failed")];
    expect(changeStages(input({ runs }))).toMatchObject({
      deploy: "failed",
      version: "skipped",
      check: "skipped",
    });
    const running = [run({}), deploy("a-build", "passed"), deploy("b-build", "running", null)];
    expect(changeStages(input({ runs: running }))).toMatchObject({
      deploy: "running",
      version: "waiting",
      check: "waiting",
    });
  });

  it("waits for a deploy while CI runs and just after it ends, and calls it skipped after", () => {
    expect(changeStages(input({ runs: [run({ state: "running", endedAt: null })] }))).toMatchObject(
      {
        ci: "running",
        deploy: "waiting",
      },
    );
    const justEnded = new Date(NOW - DEPLOY_WAIT_MS + 60_000).toISOString();
    expect(changeStages(input({ runs: [run({ endedAt: justEnded })] })).deploy).toBe("waiting");
    const ended = new Date(NOW - DEPLOY_WAIT_MS - 60_000).toISOString();
    // A young commit doesn't keep it waiting once CI has ended.
    expect(
      changeStages(input({ runs: [run({ endedAt: ended })], committedAt: ended })),
    ).toMatchObject({ deploy: "skipped", version: "skipped" });
  });

  it("waits from the commit where no CI runs", () => {
    const young = new Date(NOW - DEPLOY_WAIT_MS + 60_000).toISOString();
    expect(changeStages(input({ runs: [], committedAt: young })).deploy).toBe("waiting");
    const old = new Date(NOW - DEPLOY_WAIT_MS - 60_000).toISOString();
    expect(changeStages(input({ runs: [], committedAt: old })).deploy).toBe("skipped");
  });

  it("doesn't let a delivery that never ran hold the others' passed deploys", () => {
    // b-build's watch paths skipped this commit; a-build deployed it.
    const runs = [run({ endedAt: at(8) }), deploy("a-build", "passed", 4)];
    expect(changeStages(input({ runs, committedAt: at(12) }))).toMatchObject({
      ci: "passed",
      deploy: "passed",
      version: "passed",
    });
  });

  it("says CI didn't run where no run is on the commit, ignoring CI on other branches", () => {
    // A pull request's CI ran on its own branch; the merge commit on main has none.
    expect(changeStages(input({ runs: [run({ branch: "feature", state: "failed" })] })).ci).toBe(
      "not-run",
    );
    expect(changeStages(input({ runs: [] })).ci).toBe("not-run");
  });

  it("calls CI skipped only where its runs were skipped or cancelled", () => {
    expect(
      changeStages(input({ runs: [run({ state: "skipped" }), run({ state: "cancelled" })] })).ci,
    ).toBe("skipped");
  });
});

describe("applicable stages", () => {
  it("gives no dot to a stage the project's topology can't produce", () => {
    const runs = [run({}), deploy("a-build", "passed")];
    // No enabled monitor on the endpoints: no first check to wait for.
    expect(changeStages(input({ runs, monitors: new Set() }))).toMatchObject({
      ci: "passed",
      check: null,
    });
    // A project whose delivery nothing reads has no deploy or version either.
    const unread: Project = {
      ...project,
      nodes: project.nodes.map((node) =>
        node.kind === "delivery" ? { ...node, source: null } : node,
      ),
    };
    expect(changeStages(input({ project: unread, runs: [run({})] }))).toEqual({
      ci: "passed",
      deploy: null,
      version: null,
      check: null,
      release: null,
    });
  });
});

describe("publishing deliveries", () => {
  it("leaves a delivery that only publishes listings out of the deploy stage", () => {
    const withRelease: Project = {
      ...project,
      nodes: [
        ...project.nodes,
        {
          id: "release",
          kind: "delivery",
          reportedBy: null,
          tool: null,
          label: "Release",
          pipeline: "github-actions",
          schedules: [],
          providers: [],
          source: { ...source(null), workflow: "release.yml" },
        },
        {
          id: "listing",
          kind: "listing",
          label: "acme.site",
          marketplace: "open-vsx",
          extension: "acme.site",
        },
      ],
      edges: [
        ...project.edges,
        { from: "repo", to: "release", relationship: "deploys-through" },
        { from: "release", to: "listing", relationship: "publishes" },
      ],
    };
    const runs = [run({}), deploy("a-build", "passed"), deploy("b-build", "passed")];
    // No Release run for this commit, which didn't change what it publishes: deploy still passes.
    expect(changeStages(input({ project: withRelease, runs })).deploy).toBe("passed");
  });
});

describe("the release stage", () => {
  const withRelease: Project = {
    ...project,
    nodes: [
      ...project.nodes,
      {
        id: "release",
        kind: "delivery",
        reportedBy: null,
        tool: null,
        label: "Release",
        pipeline: "github-actions",
        schedules: [],
        providers: [],
        source: { ...source(null), workflow: "release.yml" },
      },
      {
        id: "vscode",
        kind: "listing",
        label: "acme.site",
        marketplace: "vscode-marketplace",
        extension: "acme.site",
      },
      {
        id: "openvsx",
        kind: "listing",
        label: "acme/site",
        marketplace: "open-vsx",
        extension: "acme.site",
      },
    ],
    edges: [
      ...project.edges,
      { from: "repo", to: "release", relationship: "deploys-through" },
      { from: "release", to: "vscode", relationship: "publishes" },
      { from: "release", to: "openvsx", relationship: "publishes" },
    ],
  };
  const releaseRun = (state: RunRecord["state"], endedAgo: number | null) =>
    run({
      id: `release-${state}`,
      node: "release",
      kind: "deploy",
      name: "Release",
      state,
      startedAt: at(endedAgo === null ? 2 : endedAgo + 2),
      endedAt: endedAgo === null ? null : at(endedAgo),
    });
  const v118 = {
    repository: "example/site",
    tag: "v1.1.8",
    name: "1.1.8",
    publishedAt: at(61),
    url: null,
  };
  const listings = (openVsx: string[]) =>
    new Map([
      ["vscode", { version: "1.1.8", versions: ["1.1.8", "1.1.7"] }],
      ["openvsx", { version: openVsx[0] ?? null, versions: openVsx }],
    ]);
  const stage = (overrides: Partial<ChangeInput>) =>
    changeStages(input({ project: withRelease, ...overrides })).release;

  it("applies only to a project that publishes listings", () => {
    expect(changeStages(input({ runs: [run({})] })).release).toBeNull();
  });

  it("waits briefly for a Release run, then calls a change that didn't start one skipped", () => {
    expect(stage({ runs: [run({})], committedAt: at(2) })).toBe("waiting");
    expect(stage({ runs: [run({})] })).toBe("skipped");
  });

  it("follows the run, then each listing reaching the release it made", () => {
    expect(stage({ runs: [run({}), releaseRun("running", null)] })).toBe("running");
    expect(stage({ runs: [run({}), releaseRun("failed", 60)] })).toBe("failed");
    const passed = [run({}), releaseRun("passed", 60)];
    expect(stage({ runs: passed, releases: [v118], listings: listings(["1.1.8", "1.1.7"]) })).toBe(
      "passed",
    );
    // Open VSX never got it: failed once the marketplaces have had half an hour.
    expect(stage({ runs: passed, releases: [v118], listings: listings(["1.1.7"]) })).toBe("failed");
    const recent = [run({}), releaseRun("passed", 10)];
    expect(
      stage({
        runs: recent,
        releases: [{ ...v118, publishedAt: at(11) }],
        listings: listings(["1.1.7"]),
      }),
    ).toBe("waiting");
    // No release readable (a private repository): the run's own result stands.
    expect(stage({ runs: passed, releases: [], listings: listings(["1.1.7"]) })).toBe("passed");
  });

  it("gives the change panel the Release run and each listing's part", () => {
    const nodes = changeNodes(
      input({
        project: withRelease,
        runs: [run({}), releaseRun("passed", 60)],
        releases: [v118],
        listings: listings(["1.1.7"]),
      }),
      () => null,
      (record) => ({ ...record, reference: null, message: null, commitUrl: null }),
    );
    expect(nodes.filter((node) => node.node === "release")).toMatchObject([
      { kind: "delivery", run: { name: "Release", state: "passed" } },
    ]);
    expect(nodes.filter((node) => node.kind === "listing")).toEqual([
      {
        kind: "listing",
        node: "vscode",
        label: "acme.site",
        version: "1.1.8",
        listed: true,
        live: "1.1.8",
        waiting: false,
      },
      {
        kind: "listing",
        node: "openvsx",
        label: "acme/site",
        version: "1.1.8",
        listed: false,
        live: "1.1.7",
        waiting: false,
      },
    ]);
  });

  it("waits for a listing only while its release may still reach it", () => {
    const failed: RunRecord = {
      ...releaseRun("failed", 10),
      steps: [{ name: "publish to Open VSX", state: "failed" }],
      failedStep: "publish to Open VSX · Publish",
    };
    const named: Project = {
      ...withRelease,
      nodes: withRelease.nodes.map((node) =>
        node.id === "openvsx" && node.kind === "listing"
          ? { ...node, step: "publish to Open VSX" }
          : node,
      ),
    };
    const waiting = (inProject: Project) =>
      changeNodes(
        input({
          project: inProject,
          runs: [run({}), failed],
          releases: [{ ...v118, publishedAt: at(11) }],
          listings: new Map(),
        }),
        () => null,
        (record) => ({ ...record, reference: null, message: null, commitUrl: null }),
      ).flatMap((node) => (node.kind === "listing" ? [[node.node, node.waiting]] : []));
    expect(waiting(named)).toEqual([
      ["vscode", true],
      ["openvsx", false],
    ]);
    expect(waiting(withRelease)).toEqual([
      ["vscode", true],
      ["openvsx", true],
    ]);
  });
});

describe("changeNodes", () => {
  it("groups the change by node, with versions, liveness and first checks", () => {
    const runs = [
      run({}),
      run({ id: "chk", kind: "check", name: "Deployed version" }),
      deploy("a-build", "passed"),
      deploy("b-build", "failed"),
    ];
    const firstChecks = new Map([
      ["a|2026-11-29T11:50Z", { outcome: "success" as const, checkedAt: at(9.5) }],
    ]);
    const nodes = changeNodes(
      input({ runs, firstChecks }),
      (runtime) => (runtime === "a-worker" ? true : null),
      (record) => ({ ...record, reference: null, message: null, commitUrl: null }),
    );
    expect(nodes.map((node) => [node.kind, node.node])).toEqual([
      ["repository", "repo"],
      ["delivery", "a-build"],
      ["delivery", "b-build"],
      ["runtime", "a-worker"],
      ["endpoint", "a-site"],
      ["runtime", "b-worker"],
    ]);
    const repository = nodes[0];
    expect(repository?.kind === "repository" ? repository.runs.map((r) => r.name) : []).toEqual([
      "CI",
      "Deployed version",
    ]);
    expect(nodes[3]).toMatchObject({ version: "a-build-version", live: true });
    expect(nodes[4]).toMatchObject({ firstCheck: { outcome: "success", secondsAfter: 30 } });
    expect(nodes[5]).toMatchObject({ version: null, live: false, waiting: false });
  });
});

describe("changeNodes while deploying", () => {
  it("marks a runtime waiting while its deploy runs or is still to come", () => {
    const runs = [run({}), deploy("a-build", "running", null)];
    const nodes = changeNodes(
      input({ runs, committedAt: at(5) }),
      () => null,
      (record) => ({
        ...record,
        reference: null,
        message: null,
        commitUrl: null,
      }),
    );
    expect(nodes.filter((node) => node.kind === "runtime")).toEqual([
      expect.objectContaining({ node: "a-worker", waiting: true, deployedAt: null }),
      expect.objectContaining({ node: "b-worker", waiting: true, deployedAt: null }),
    ]);
  });
});

describe("projectItems", () => {
  it("lists a failed deploy, and CI or a check failing, never anything passing", () => {
    const lines = new Map<string, DeliveryLineView>([
      ["repo", { line: "ci", state: "failed", branch: "main", sha: SHA }],
      ["a-build", { line: "deploy", state: "failed", sha: SHA, at: at(10) }],
      ["b-build", { line: "deploy", state: "passed", sha: SHA, at: at(10) }],
    ]);
    const heads = new Map([
      [
        "repo",
        {
          node: "repo",
          sha: SHA,
          branch: "main",
          committedAt: at(25),
          ci: [{ name: "CI", state: "failed" as const, startedAt: at(20), endedAt: at(14) }],
        },
      ],
    ]);
    expect(projectItems(project, lines, heads, new Map())).toEqual([
      { kind: "ci-failing", node: "repo", branch: "main", at: at(14) },
      { kind: "deploy-failed", node: "a-build", label: "Deploy main", at: at(10) },
    ]);
    const check = new Map<string, DeliveryLineView>([
      ["repo", { line: "check", state: "failed", branch: "main", sha: SHA }],
    ]);
    expect(projectItems(project, check, new Map(), new Map([["repo", at(3)]]))).toEqual([
      { kind: "check-failing", node: "repo", branch: "main", at: at(3) },
    ]);
  });
});
