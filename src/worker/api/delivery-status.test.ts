import { describe, expect, it } from "vitest";
import type { Project } from "../../shared/topology";
import type { DeliveryRead, HeadRead } from "../db/delivery";
import {
  CONNECTOR_STALE_MS,
  ciState,
  connectorFreshness,
  deliveryLines,
  deliveryTargets,
} from "./delivery-status";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const SHA = "4d7e2b9".padEnd(40, "0");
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
      id: "build",
      kind: "delivery",
      reportedBy: null,
      tool: null,
      label: "Deploy main",
      pipeline: "workers-builds",
      schedules: [],
      providers: [],
      source: source("site"),
    },
    {
      id: "worker",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "site",
      platform: "cloudflare-workers",
      source: null,
      providers: [],
    },
    {
      id: "run",
      kind: "runtime",
      reportedBy: null,
      tool: null,
      label: "Cloud Run",
      platform: "google-cloud-run",
      source: null,
      providers: [],
    },
    { id: "www", kind: "endpoint", label: "www.example.com", monitor: "www" },
  ],
  edges: [
    { from: "repo", to: "build", relationship: "deploys-through" },
    { from: "build", to: "worker", relationship: "deploys" },
    { from: "worker", to: "www", relationship: "serves" },
  ],
};

const head = (ci: HeadRead["ci"]): HeadRead => ({
  node: "repo",
  sha: SHA,
  branch: "main",
  committedAt: "2026-11-29T11:50:00Z",
  ci,
});
const ci = (name: string, state: HeadRead["ci"][number]["state"]) => ({
  name,
  state,
  startedAt: null,
  endedAt: null,
});
const fresh = connectorFreshness("GitHub", "2026-11-29T11:55:00Z", NOW, false);
const empty: DeliveryRead = {
  heads: new Map(),
  failedChecks: new Map(),
  latest: new Map(),
  passed: new Map(),
};

describe("connectorFreshness", () => {
  it("is fresh within three missed reads, and always in a Preview", () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    expect(connectorFreshness("GitHub", at(CONNECTOR_STALE_MS), NOW, false).fresh).toBe(true);
    expect(connectorFreshness("GitHub", at(CONNECTOR_STALE_MS + 1), NOW, false).fresh).toBe(false);
    expect(connectorFreshness("GitHub", null, NOW, false).fresh).toBe(false);
    expect(connectorFreshness("GitHub", null, NOW, true).fresh).toBe(true);
  });
});

describe("deliveryTargets", () => {
  it("reads heads only for repositories whose default branch is known", () => {
    expect(deliveryTargets([project], new Map([["example/site", "main"]]))).toEqual({
      heads: [{ node: "repo", repository: "example/site", branch: "main" }],
      deliveries: ["build"],
    });
    expect(deliveryTargets([project], new Map()).heads).toEqual([]);
  });
});

describe("ciState", () => {
  it("takes each workflow's latest run, and the worst across workflows", () => {
    expect(ciState(head([ci("CI", "failed"), ci("CI", "passed")]))).toBe("passed");
    expect(ciState(head([ci("CI", "passed"), ci("Docs", "running")]))).toBe("running");
    expect(ciState(head([ci("CI", "failed"), ci("Docs", "running")]))).toBe("failed");
    expect(ciState(head([ci("CI", "queued")]))).toBe("running");
  });

  it("gives no verdict for cancelled, skipped or no runs", () => {
    expect(ciState(head([ci("CI", "cancelled"), ci("Docs", "skipped")]))).toBeNull();
    expect(ciState(head([]))).toBeNull();
  });
});

describe("deliveryLines", () => {
  it("says what each node's own system last did", () => {
    const lines = deliveryLines(
      [project],
      {
        heads: new Map([["repo", head([ci("CI", "passed")])]]),
        failedChecks: new Map(),
        latest: new Map([
          [
            "build",
            {
              node: "build",
              state: "running",
              sha: SHA,
              startedAt: "2026-11-29T11:59:00Z",
              endedAt: null,
            },
          ],
        ]),
        passed: new Map([
          [
            "build",
            {
              node: "build",
              state: "passed",
              sha: "ac39280".padEnd(40, "0"),
              startedAt: "2026-11-22T10:00:00Z",
              endedAt: "2026-11-22T10:01:00Z",
            },
          ],
        ]),
      },
      fresh,
    );
    expect(lines.get("repo")).toEqual({ line: "ci", state: "passed", branch: "main", sha: SHA });
    expect(lines.get("build")).toEqual({
      line: "deploy",
      state: "running",
      sha: SHA,
      at: "2026-11-29T11:59:00Z",
    });
    expect(lines.get("worker")).toEqual({
      line: "version",
      sha: "ac39280".padEnd(40, "0"),
      version: null,
      at: "2026-11-22T10:01:00Z",
    });
    // Nothing reads Cloud Run or endpoints.
    expect(lines.has("run")).toBe(false);
    expect(lines.has("www")).toBe(false);
  });

  it("shows the commit when no CI gave a verdict, and says when nothing is stored", () => {
    const lines = deliveryLines(
      [project],
      { ...empty, heads: new Map([["repo", head([])]]) },
      fresh,
    );
    expect(lines.get("repo")).toEqual({
      line: "commit",
      branch: "main",
      sha: SHA,
      at: "2026-11-29T11:50:00Z",
    });
    expect(lines.get("build")).toEqual({ line: "none", what: "deploys" });
    expect(lines.get("worker")).toEqual({ line: "none", what: "deploys" });
    expect(deliveryLines([project], empty, fresh).get("repo")).toEqual({
      line: "none",
      what: "runs",
    });
  });

  it("shows a failing post-deploy check unless CI is failing too", () => {
    const deployed = "ac39280".padEnd(40, "0");
    const failed = new Map([
      ["repo", [{ node: "repo", name: "Deployed version", sha: deployed, endedAt: null }]],
    ]);
    const passing = { ...empty, heads: new Map([["repo", head([ci("CI", "passed")])]]) };
    expect(
      deliveryLines([project], { ...passing, failedChecks: failed }, fresh).get("repo"),
    ).toEqual({
      line: "check",
      state: "failed",
      branch: "main",
      sha: deployed,
    });
    const failing = { ...empty, heads: new Map([["repo", head([ci("CI", "failed")])]]) };
    expect(
      deliveryLines([project], { ...failing, failedChecks: failed }, fresh).get("repo"),
    ).toMatchObject({ line: "ci", state: "failed" });
    // With no commit stored on the branch, the check still shows, on the known default branch.
    expect(
      deliveryLines(
        [project],
        { ...empty, failedChecks: failed },
        fresh,
        new Map([["example/site", "main"]]),
      ).get("repo"),
    ).toMatchObject({ line: "check", branch: "main" });
  });

  it("shows no state at all while the connector is stale", () => {
    const stale = connectorFreshness("GitHub", "2026-11-29T10:00:00Z", NOW, false);
    const lines = deliveryLines(
      [project],
      { ...empty, heads: new Map([["repo", head([ci("CI", "passed")])]]) },
      stale,
    );
    const expected = { line: "stale", connector: "GitHub", since: "2026-11-29T10:00:00Z" };
    expect(lines.get("repo")).toEqual(expected);
    expect(lines.get("build")).toEqual(expected);
    expect(lines.get("worker")).toEqual(expected);
  });
});
