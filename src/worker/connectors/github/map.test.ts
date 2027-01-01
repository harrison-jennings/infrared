import { describe, expect, it } from "vitest";
import {
  BRANCH_SHA,
  BUILD_ID,
  checkRun,
  deployment,
  deploymentStatus,
  githubTopology,
  jobs,
  pullRequest,
  SITE_SHA,
  VERSION_ID,
  workflowRun,
} from "../../test/github";
import {
  mapAnnotations,
  mapCheckRun,
  mapDeploymentStatus,
  mapJobs,
  mapPullRequest,
  mapWorkflowRun,
  previewFromBuild,
  runState,
  mapRelease,
} from "./map";
import { githubTargets } from "./targets";

const targets = githubTargets(githubTopology());
const site = targets.get("example-org/site");
const api = targets.get("example-org/api");
if (site === undefined || api === undefined) throw new Error("fixture topology changed");
const now = "2026-11-29T00:00:00.000Z";

describe("githubTargets", () => {
  it("collects each repository's repository node, Workers and workflows", () => {
    expect(site.node).toBe("site-repo");
    expect([...site.workers.values()]).toEqual([
      { worker: "site", delivery: "site-build", runtime: "site-worker" },
      { worker: "site-docs", delivery: "docs-build", runtime: "docs-worker" },
    ]);
    expect(api.node).toBeNull();
    expect([...api.workflows]).toEqual([["deploy.yml", "api-deploy"]]);
    expect([...site.checks]).toEqual([]);
    expect([...site.ignore]).toEqual([]);
  });

  it("finds a repository whatever its case", () => {
    expect(targets.has("example-org/site")).toBe(true);
    expect(githubTargets(githubTopology()).get("Example-Org/Site".toLowerCase())).toBeDefined();
  });
});

describe("runState", () => {
  it.each([
    ["completed", "success", "passed"],
    ["completed", "failure", "failed"],
    ["completed", "timed_out", "failed"],
    ["completed", "cancelled", "cancelled"],
    ["completed", "skipped", "skipped"],
    ["in_progress", null, "running"],
    ["queued", null, "queued"],
    ["waiting", null, "queued"],
    ["completed", "something new", null],
  ])("reads %s/%s as %s", (status, conclusion, state) => {
    expect(runState(status, conclusion)).toBe(state);
  });
});

describe("mapCheckRun", () => {
  it("reads a successful production build as the delivery's deploy, with its version", () => {
    const build = mapCheckRun(checkRun(), site, "main", now);
    expect(build?.write).toEqual({
      connector: "github",
      sourceUpdatedAt: "2026-11-16T09:39:17.000Z",
      run: {
        id: `workers-builds:${BUILD_ID}`,
        node: "site-build",
        kind: "deploy",
        name: "Workers Builds: site",
        number: null,
        state: "passed",
        branch: "main",
        startedAt: "2026-11-16T09:38:53.000Z",
        endedAt: "2026-11-16T09:39:17.000Z",
        sha: SITE_SHA,
        steps: [],
        failedStep: null,
        errors: [],
        url: `https://dash.cloudflare.com/0123456789abcdef0123456789abcdef/workers/services/view/site/production/builds/${BUILD_ID}`,
        version: VERSION_ID,
      },
    });
  });

  it("keys both of a build's check runs by its build ID", () => {
    const started = mapCheckRun(checkRun({ id: 1, status: "in_progress" }), site, "main", now);
    const ended = mapCheckRun(checkRun({ id: 2, conclusion: "failure" }), site, "main", now);
    expect(started?.write.run).toMatchObject({ state: "running", endedAt: null, version: null });
    expect(ended?.write.run).toMatchObject({ state: "failed", version: null });
    expect(started?.write.run.id).toBe(ended?.write.run.id);
  });

  it("reads a preview build as a build of its delivery, on the branch the payload gives", () => {
    const build = mapCheckRun(
      checkRun({ alias: "dependabot-bun", headBranch: "dependabot/bun" }),
      site,
      null,
      now,
    );
    expect(build?.alias).toBe("dependabot-bun");
    expect(build?.write.run).toMatchObject({ kind: "build", branch: "dependabot/bun" });
  });

  it("reads a build of another branch as a build, even when its link names production", () => {
    const build = mapCheckRun(
      checkRun({ status: "in_progress", headBranch: "dependabot/npm_and_yarn/cross-spawn-7.1.2" }),
      site,
      null,
      now,
      "main",
    );
    expect(build?.write.run).toMatchObject({
      kind: "build",
      state: "running",
      branch: "dependabot/npm_and_yarn/cross-spawn-7.1.2",
    });
    expect(mapCheckRun(checkRun(), site, "main", now, "main")?.write.run.kind).toBe("deploy");
  });

  it("maps each Worker to its own delivery", () => {
    expect(mapCheckRun(checkRun({ worker: "site-docs" }), site, "main", now)?.write.run.node).toBe(
      "docs-build",
    );
  });

  it("ignores other check runs, Workers the topology doesn't read and lookalikes from other apps", () => {
    expect(mapCheckRun({ ...checkRun(), name: "Analyze (actions)" }, site, "main", now)).toBeNull();
    expect(mapCheckRun(checkRun({ worker: "elsewhere" }), site, "main", now)).toBeNull();
    expect(mapCheckRun(checkRun({ app: "someone-else" }), site, "main", now)).toBeNull();
    expect(mapCheckRun(null, site, "main", now)).toBeNull();
  });
});

describe("previewFromBuild", () => {
  it("gives a successful preview build the address Cloudflare documents for its alias", () => {
    const build = mapCheckRun(
      checkRun({ alias: "dependabot-bun", headBranch: "dependabot/bun", headSha: BRANCH_SHA }),
      site,
      null,
      now,
    );
    if (build === null) throw new Error("not a build");
    expect(previewFromBuild(build, site, "example-org/site", "example")).toEqual({
      repository: "example-org/site",
      branch: "dependabot/bun",
      node: "site-worker",
      url: "https://dependabot-bun-site.example.workers.dev/",
      sha: BRANCH_SHA,
      origin: "build",
      at: "2026-11-16T09:39:17.000Z",
    });
    // Without the account's subdomain, the build itself.
    expect(previewFromBuild(build, site, "example-org/site", null)?.url).toBe(build.write.run.url);
  });

  it("gives none for a production or failed build", () => {
    const production = mapCheckRun(checkRun(), site, "main", now);
    const failed = mapCheckRun(
      checkRun({ alias: "x", headBranch: "x", conclusion: "failure" }),
      site,
      null,
      now,
    );
    if (production === null || failed === null) throw new Error("not builds");
    expect(previewFromBuild(production, site, "example-org/site", "example")).toBeNull();
    expect(previewFromBuild(failed, site, "example-org/site", "example")).toBeNull();
  });
});

describe("mapWorkflowRun", () => {
  it("reads a push run on the repository as CI, with its commit as a change", () => {
    const read = mapWorkflowRun(workflowRun(), site, "full");
    expect(read?.write?.run).toMatchObject({
      id: "actions:43842923081:1",
      node: "site-repo",
      kind: "ci",
      name: "CI",
      number: 28,
      state: "passed",
      branch: "main",
      sha: SITE_SHA,
      startedAt: "2026-11-16T09:38:54.000Z",
      endedAt: "2026-11-16T09:39:43.000Z",
    });
    expect(read?.change).toEqual({
      repository: "example-org/site",
      sha: SITE_SHA,
      message: "Merge pull request #35 from example-org/dependabot/bun",
      author: "Example Author",
      committedAt: "2026-11-16T09:38:48.000Z",
      branch: "main",
    });
    expect(read?.delivery).toBe(false);
  });

  it("reads a mapped workflow as its delivery's deploy", () => {
    const read = mapWorkflowRun(
      workflowRun({ path: ".github/workflows/deploy.yml", name: "Deploy" }),
      api,
      "full",
    );
    expect(read?.write?.run).toMatchObject({ node: "api-deploy", kind: "deploy", name: "Deploy" });
    expect(read?.delivery).toBe(true);
  });

  it("treats a workflow the topology names as a check, whatever starts it, with its own commit", () => {
    const named = { ...site, checks: new Set(["smoke.yml"]) };
    const read = mapWorkflowRun(
      workflowRun({ path: ".github/workflows/smoke.yml", name: "Smoke test", event: "push" }),
      named,
      "full",
    );
    expect(read?.write?.run).toMatchObject({
      node: "site-repo",
      kind: "check",
      branch: "main",
      sha: SITE_SHA,
    });
  });

  it("never stores a workflow the topology ignores, and says so", () => {
    const ignoring = { ...site, ignore: new Set(["ci.yml"]) };
    const read = mapWorkflowRun(workflowRun(), ignoring, "full");
    expect(read?.write).toBeNull();
    expect(read?.ignored).toBe(true);
    // Its head commit is still a change.
    expect(read?.change?.sha).toBe(SITE_SHA);
  });

  it("keeps each attempt of a re-run apart", () => {
    expect(mapWorkflowRun(workflowRun({ attempt: 2 }), site, "full")?.write?.run.id).toBe(
      "actions:43842923081:2",
    );
  });

  it("leaves a post-deploy check's commit and branch to its deployment, and drops a skipped one", () => {
    const check = mapWorkflowRun(
      workflowRun({ event: "check_run", path: ".github/workflows/deployed.yml" }),
      site,
      "full",
    );
    expect(check?.write?.run).toMatchObject({ kind: "check", sha: null, branch: null });
    const skipped = mapWorkflowRun(
      workflowRun({ event: "check_run", conclusion: "skipped" }),
      site,
      "full",
    );
    expect(skipped?.write).toBeNull();
  });

  it("reads scheduled runs as scheduled work", () => {
    const run = mapWorkflowRun(workflowRun({ event: "schedule" }), site, "full")?.write?.run;
    expect(run?.kind).toBe("scheduled");
    expect(run?.byHand).toBeUndefined();
  });

  describe("a scheduled workflow run by hand", () => {
    const audit = { name: "Audit", path: ".github/workflows/audit.yml" };
    const schedules = { defaultBranch: "main", names: new Set(["Audit"]) };

    it("is scheduled work by hand on the default branch, not CI", () => {
      const run = mapWorkflowRun(
        workflowRun({ ...audit, event: "workflow_dispatch" }),
        site,
        "full",
        schedules,
      )?.write?.run;
      expect(run).toMatchObject({ kind: "scheduled", byHand: true, branch: "main" });
    });

    it("stays CI on another branch, or for a workflow with no schedule", () => {
      const elsewhere = mapWorkflowRun(
        workflowRun({ ...audit, event: "workflow_dispatch", headBranch: "fix/audit" }),
        site,
        "full",
        schedules,
      )?.write?.run;
      expect(elsewhere?.kind).toBe("ci");
      expect(elsewhere?.byHand).toBeUndefined();
      const unscheduled = mapWorkflowRun(
        workflowRun({ event: "workflow_dispatch" }),
        site,
        "full",
        schedules,
      )?.write?.run;
      expect(unscheduled?.kind).toBe("ci");
    });

    it("counts a re-run of a scheduled run as by hand", () => {
      const run = mapWorkflowRun(
        workflowRun({ ...audit, event: "schedule", attempt: 2 }),
        site,
        "full",
      )?.write?.run;
      expect(run).toMatchObject({ kind: "scheduled", byHand: true, id: "actions:43842923081:2" });
    });

    it("never counts a fork's run, whatever it names its branch", () => {
      const run = mapWorkflowRun(
        workflowRun({ ...audit, event: "workflow_dispatch", headRepository: "someone/site" }),
        site,
        "full",
        schedules,
      )?.write?.run;
      expect(run?.kind).toBe("ci");
      expect(run?.byHand).toBeUndefined();
    });

    it("leaves a delivery's deploy and a named check as they are", () => {
      const deploy = mapWorkflowRun(
        workflowRun({
          path: ".github/workflows/deploy.yml",
          name: "Deploy",
          event: "schedule",
          attempt: 2,
        }),
        api,
        "full",
      )?.write?.run;
      expect(deploy?.kind).toBe("deploy");
      expect(deploy?.byHand).toBeUndefined();
      const check = mapWorkflowRun(
        workflowRun({
          path: ".github/workflows/smoke.yml",
          name: "Smoke test",
          event: "workflow_dispatch",
        }),
        { ...site, checks: new Set(["smoke.yml"]) },
        "full",
        { defaultBranch: "main", names: new Set(["Smoke test"]) },
      )?.write?.run;
      expect(check?.kind).toBe("check");
    });
  });

  it("never makes a run of GitHub's own, but keeps its commit", () => {
    const read = mapWorkflowRun(
      workflowRun({ event: "dynamic", path: "dynamic/dependabot/dependabot-updates" }),
      site,
      "full",
    );
    expect(read?.write).toBeNull();
    expect(read?.change?.sha).toBe(SITE_SHA);
  });

  it("makes no repository run where the topology reads no repository node", () => {
    expect(mapWorkflowRun(workflowRun(), api, "full")?.write).toBeNull();
  });

  it("drops commit messages under privacy: minimal", () => {
    expect(mapWorkflowRun(workflowRun(), site, "minimal")?.change?.message).toBe("");
  });

  it("caps a long first line", () => {
    const message = mapWorkflowRun(workflowRun({ message: "x".repeat(500) }), site, "full")?.change
      ?.message;
    expect(message).toHaveLength(200);
  });

  it("reads a run whose head repository is this one, named in any case, as its own", () => {
    const read = mapWorkflowRun(workflowRun({ headRepository: "Example-Org/Site" }), site, "full");
    expect(read?.write?.run).toMatchObject({ kind: "ci", branch: "main" });
    expect(read?.change).not.toBeNull();
  });

  it("reads a fork's run as CI on the fork's branch, never the default branch, with no change", () => {
    const read = mapWorkflowRun(
      workflowRun({ event: "pull_request", headRepository: "someone/site" }),
      site,
      "full",
    );
    expect(read?.write?.run).toMatchObject({
      node: "site-repo",
      kind: "ci",
      branch: "someone:main",
      sha: SITE_SHA,
    });
    expect(read?.change).toBeNull();
    expect(read?.delivery).toBe(false);
  });

  it("never reads a fork's run as a deploy or a named check", () => {
    const deploy = mapWorkflowRun(
      workflowRun({ path: ".github/workflows/deploy.yml", headRepository: "someone/api" }),
      api,
      "full",
    );
    // The API has no repository node for CI to go on, so a fork's run there is nothing.
    expect(deploy?.write).toBeNull();
    expect(deploy?.delivery).toBe(false);
    const named = { ...site, checks: new Set(["smoke.yml"]) };
    const check = mapWorkflowRun(
      workflowRun({ path: ".github/workflows/smoke.yml", headRepository: "someone/site" }),
      named,
      "full",
    );
    expect(check?.write?.run).toMatchObject({ kind: "ci", branch: "someone:main" });
  });

  it("names a deleted fork's branch as a fork's", () => {
    const read = mapWorkflowRun(workflowRun({ headRepository: null }), site, "full");
    expect(read?.write?.run.branch).toBe("fork:main");
    expect(read?.change).toBeNull();
  });
});

describe("mapJobs and mapAnnotations", () => {
  it("lists a job's own steps, without GitHub's bookkeeping, and where it failed", () => {
    expect(mapJobs(jobs())).toEqual({
      steps: [
        { name: "Run tests", state: "passed" },
        { name: "Deploy Worker", state: "passed" },
        { name: "Smoke test", state: "passed" },
      ],
      failedStep: null,
      failedJob: null,
    });
    expect(mapJobs(jobs("Deploy Worker"))).toMatchObject({
      failedStep: "Deploy Worker",
      failedJob: 133215812496,
    });
  });

  it("lists each job as a step when there are several", () => {
    const several = {
      jobs: [
        { id: 1, name: "test", status: "completed", conclusion: "success", steps: [] },
        { id: 2, name: "deploy", status: "completed", conclusion: "failure", steps: [] },
      ],
    };
    expect(mapJobs(several)).toEqual({
      steps: [
        { name: "test", state: "passed" },
        { name: "deploy", state: "failed" },
      ],
      failedStep: "deploy",
      failedJob: 2,
    });
  });

  it("names the failed job and its failed step when there are several jobs", () => {
    const step = (name: string, conclusion: string) => ({ name, status: "completed", conclusion });
    const several = {
      jobs: [
        { id: 1, name: "lint", status: "completed", conclusion: "success", steps: [] },
        {
          id: 2,
          name: "test / unit",
          status: "completed",
          conclusion: "failure",
          steps: [
            step("Set up job", "success"),
            step("Run tests", "failure"),
            step("Complete job", "success"),
          ],
        },
      ],
    };
    expect(mapJobs(several)).toMatchObject({ failedStep: "test / unit · Run tests", failedJob: 2 });
  });

  it("keeps up to three failure lines as written, and none under privacy: minimal", () => {
    const annotations = [
      { annotation_level: "warning", message: "Node 20 is deprecated" },
      {
        annotation_level: "failure",
        message: "Error: scheduled Workflows require a paid plan\nat x",
      },
      { annotation_level: "failure", message: "Process completed with exit code 1." },
      { annotation_level: "failure", message: "Third" },
      { annotation_level: "failure", message: "Fourth" },
    ];
    expect(mapAnnotations(annotations, "full")).toEqual([
      "Error: scheduled Workflows require a paid plan",
      "Process completed with exit code 1.",
      "Third",
    ]);
    expect(mapAnnotations(annotations, "minimal")).toEqual([]);
  });
});

describe("mapPullRequest", () => {
  it("reads an open pull request", () => {
    expect(mapPullRequest(pullRequest({ draft: true }), "example-org/site")).toEqual({
      pull: {
        repository: "example-org/site",
        number: 36,
        title: "Bump the minor-and-patch group",
        author: "dependabot[bot]",
        draft: true,
        branch: "dependabot/bun/engine-0.19.3",
        sha: BRANCH_SHA,
        openedAt: "2026-11-22T21:04:00.000Z",
      },
      updatedAt: "2026-11-22T21:05:00.000Z",
    });
  });

  it("reads nothing from a closed one", () => {
    expect(mapPullRequest(pullRequest({ state: "closed" }), "example-org/site")).toBeNull();
  });

  it("names a fork's branch after its owner, as the fork's runs are", () => {
    const fork = pullRequest({ branch: "main", headRepository: "someone/site" });
    expect(mapPullRequest(fork, "example-org/site")?.pull.branch).toBe("someone:main");
    const own = pullRequest({ branch: "fix/cart", headRepository: "example-org/site" });
    expect(mapPullRequest(own, "example-org/site")?.pull.branch).toBe("fix/cart");
  });
});

describe("mapDeploymentStatus", () => {
  it("links the run that recorded it, and keeps a branch's recorded preview address", () => {
    expect(mapDeploymentStatus(deployment(), deploymentStatus(), site, "main")).toEqual({
      link: { runId: 45070127303, sha: BRANCH_SHA, branch: "dependabot/bun/engine-0.19.3" },
      preview: {
        repository: "example-org/site",
        branch: "dependabot/bun/engine-0.19.3",
        node: "site-worker",
        url: "https://dependabot-bun-engine-0-19-3-site.example.workers.dev/",
        sha: BRANCH_SHA,
        origin: "deployment",
        at: "2026-11-22T21:05:47.000Z",
      },
    });
  });

  it("matches the longest Worker name, so site-docs isn't taken for site", () => {
    const status = deploymentStatus({ url: "https://branch-site-docs.example.workers.dev/" });
    expect(mapDeploymentStatus(deployment(), status, site, "main").preview?.node).toBe(
      "docs-worker",
    );
  });

  it("keeps no preview for the default branch, an empty address or another host", () => {
    expect(
      mapDeploymentStatus(deployment({ ref: "main" }), deploymentStatus(), site, "main").preview,
    ).toBeNull();
    expect(
      mapDeploymentStatus(deployment(), deploymentStatus({ url: "" }), site, "main").preview,
    ).toBeNull();
    expect(
      mapDeploymentStatus(
        deployment(),
        deploymentStatus({ url: "https://preview.example.com/" }),
        site,
        "main",
      ).preview,
    ).toBeNull();
    expect(
      mapDeploymentStatus(deployment(), deploymentStatus({ state: "in_progress" }), site, "main")
        .preview,
    ).toBeNull();
  });
});

describe("mapRelease", () => {
  it("keeps a published release's tag, time and link, never a draft, pre-release or its notes", () => {
    const raw = {
      tag_name: "v1.1.8",
      name: "1.1.8",
      draft: false,
      prerelease: false,
      published_at: "2026-11-27T09:44:00Z",
      html_url: "https://github.com/acme/notes/releases/tag/v1.1.8",
      body: "Release notes",
      author: { login: "someone" },
    };
    expect(mapRelease(raw, "acme/notes")).toEqual({
      repository: "acme/notes",
      tag: "v1.1.8",
      name: "1.1.8",
      publishedAt: "2026-11-27T09:44:00.000Z",
      url: "https://github.com/acme/notes/releases/tag/v1.1.8",
    });
    expect(mapRelease({ ...raw, draft: true }, "acme/notes")).toBeNull();
    expect(mapRelease({ ...raw, prerelease: true }, "acme/notes")).toBeNull();
    expect(
      mapRelease({ ...raw, html_url: "https://evil.example/x" }, "acme/notes")?.url,
    ).toBeNull();
  });
});
