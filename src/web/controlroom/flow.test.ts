import { describe, expect, it } from "vitest";
import type { TopologyNodeView } from "../../shared/api";
import type { RuntimeState } from "../../shared/state";
import type { TopologyEdge } from "../../shared/topology";
import { wireMode } from "../topology/describe";
import { chainMode, type FlowChain, flowChains, laneMode, rowMode } from "./flow";

function infra(id: string, kind: "repository" | "delivery" | "runtime"): TopologyNodeView {
  const base = {
    id,
    label: id,
    state: null,
    providerStatus: [],
    delivery: null,
    attached: [],
    checks: null,
    providers: [],
    reportedBy: null,
    tool: null,
  };
  if (kind === "delivery")
    return { ...base, kind, pipeline: "workers-builds", schedules: [], source: null };
  if (kind === "runtime") return { ...base, kind, platform: "cloudflare-workers", source: null };
  return { ...base, kind, source: null };
}

function endpoint(id: string, state: RuntimeState | null): TopologyNodeView {
  return {
    id,
    kind: "endpoint",
    label: id,
    ...(state === null ? {} : { monitor: id }),
    state:
      state === null
        ? null
        : {
            runtimeState: state,
            consecutiveFailures: 0,
            consecutiveSuccesses: 0,
            since: null,
            recovering: false,
            lastFailureReason: null,
            openIncidentId: null,
            maintenance: null,
          },
    providerStatus: [],
    delivery: null,
    attached: [],
    checks:
      state === null
        ? null
        : {
            latestCheck: null,
            recent: [],
            intervalSeconds: 60,
            failuresToOpen: 2,
            successesToRecover: 2,
          },
  };
}

function edge(from: string, to: string, relationship: TopologyEdge["relationship"]) {
  return { from, to, relationship };
}

const ids = (chain: FlowChain) => chain.rows.map((node) => node.id);

describe("flowChains", () => {
  it("draws a straight path as rows ending in its endpoint's card", () => {
    const [chain, ...rest] = flowChains({
      nodes: [
        infra("repo", "repository"),
        infra("build", "delivery"),
        infra("worker", "runtime"),
        endpoint("site", "operational"),
      ],
      edges: [
        edge("repo", "build", "deploys-through"),
        edge("build", "worker", "deploys"),
        edge("worker", "site", "serves"),
      ],
    });
    expect(rest).toEqual([]);
    expect(chain && ids(chain)).toEqual(["repo", "build", "worker"]);
    expect(chain?.end).toMatchObject({ kind: "endpoint", node: { id: "site" } });
  });

  it("splits where a node leads to several places, naming branches only when they differ", () => {
    const [same] = flowChains({
      nodes: [
        infra("repo", "repository"),
        infra("a", "delivery"),
        infra("b", "delivery"),
        infra("wa", "runtime"),
        infra("wb", "runtime"),
      ],
      edges: [
        edge("repo", "a", "deploys-through"),
        edge("repo", "b", "deploys-through"),
        edge("a", "wa", "deploys"),
        edge("b", "wb", "deploys"),
      ],
    });
    expect(same?.end).toMatchObject({ kind: "fork", labelled: false });

    const [mixed] = flowChains({
      nodes: [infra("proxy", "runtime"), endpoint("site", "operational"), infra("run", "runtime")],
      edges: [edge("proxy", "site", "serves"), edge("proxy", "run", "proxies-to")],
    });
    if (mixed?.end.kind !== "fork") throw new Error("expected a fork");
    expect(mixed.end.labelled).toBe(true);
    expect(mixed.end.branches.map((branch) => branch.chain.end.kind)).toEqual([
      "endpoint",
      "unobserved",
    ]);
  });

  it("ends a path at a delivery with nothing after it, and treats an unmonitored endpoint as unobserved", () => {
    const [validate, site] = flowChains({
      nodes: [infra("ci", "delivery"), endpoint("site", null)],
      edges: [],
    });
    expect(validate?.end).toEqual({ kind: "none" });
    expect(site).toMatchObject({ rows: [], end: { kind: "unobserved" } });
  });

  it("draws a shared node once, under the first path that reaches it", () => {
    const chains = flowChains({
      nodes: [infra("a", "repository"), infra("b", "repository"), infra("w", "runtime")],
      edges: [edge("a", "w", "deploys-through"), edge("b", "w", "deploys-through")],
    });
    expect(chains.map((chain) => chain.end.kind)).toEqual(["unobserved", "none"]);
    expect(chains[1] && ids(chains[1])).toEqual(["b"]);
  });

  it("still draws nodes only reachable through a loop", () => {
    const chains = flowChains({
      nodes: [infra("a", "runtime"), infra("b", "runtime")],
      edges: [edge("a", "b", "proxies-to"), edge("b", "a", "proxies-to")],
    });
    expect(chains.flatMap(ids)).toEqual(["a", "b"]);
  });
});

describe("line modes", () => {
  const [chain] = flowChains({
    nodes: [
      infra("worker", "runtime"),
      endpoint("down", "outage"),
      endpoint("odd", "suspect"),
      infra("run", "runtime"),
    ],
    edges: [
      edge("worker", "down", "serves"),
      edge("worker", "odd", "serves"),
      edge("worker", "run", "proxies-to"),
    ],
  });
  if (chain?.end.kind !== "fork") throw new Error("expected a fork");
  const { branches } = chain.end;

  it("carries light towards anything monitored, and shows an endpoint's state on the line into it", () => {
    expect(chainMode(chain)).toBe("ok");
    expect(rowMode(chain, 0)).toBe("ok");
    expect(branches.map((branch) => chainMode(branch.chain))).toEqual(["fail", "suspect", "dim"]);
  });

  it("keeps a fork's trunk lit while a branch below still carries light", () => {
    expect([0, 1, 2].map((index) => laneMode(branches, index))).toEqual(["ok", "ok", "dim"]);
  });
});

describe("a path ending in a node a connector reads", () => {
  const build: TopologyNodeView = {
    ...infra("build", "delivery"),
    delivery: { line: "deploy", state: "passed", sha: "f4f1b72", at: null },
  };
  const worker: TopologyNodeView = {
    ...infra("worker", "runtime"),
    delivery: { line: "version", sha: "f4f1b72", version: null, at: null },
  };
  const path = (...nodes: TopologyNodeView[]) => {
    const [chain] = flowChains({
      nodes: [infra("repo", "repository"), ...nodes],
      edges: nodes.map((node, index) =>
        edge(nodes[index - 1]?.id ?? "repo", node.id, index === 0 ? "deploys-through" : "deploys"),
      ),
    });
    if (chain === undefined) throw new Error("expected a chain");
    return chain;
  };

  it("carries light all the way into a runtime that's read", () => {
    const chain = path(build, worker);
    expect([0, 1].map((index) => rowMode(chain, index))).toEqual(["ok", "ok"]);
    // The canvas draws the same lines.
    expect(wireMode(build, false)).toBe("ok");
    expect(wireMode(worker, true, build)).toBe("ok");
  });

  it("carries light as far as the last node that's read, and no further", () => {
    const unread = path(build, infra("tables", "runtime"));
    expect([0, 1].map((index) => rowMode(unread, index))).toEqual(["ok", "dim"]);
    const unmonitored = path(build, worker, endpoint("site", null));
    expect([0, 1, 2].map((index) => rowMode(unmonitored, index))).toEqual(["ok", "ok", "dim"]);
  });

  it("stays quiet where nothing on the path is read", () => {
    const chain = path(infra("dataform", "delivery"), infra("tables", "runtime"));
    expect([0, 1].map((index) => rowMode(chain, index))).toEqual(["dim", "dim"]);
  });
});

describe("listings", () => {
  function listing(id: string, state: "matches" | "behind"): TopologyNodeView {
    return {
      id,
      kind: "listing",
      label: id,
      marketplace: "open-vsx",
      extension: "acme.notes",
      state: null,
      providerStatus: [],
      delivery: { line: "listing", state, version: "1.1.8", release: "v1.1.8", at: null },
      attached: [],
      checks: null,
    };
  }

  it("carries light down a Release into its listings, stuttering into one behind", () => {
    const [chain] = flowChains({
      nodes: [
        infra("repo", "repository"),
        { ...infra("release", "delivery"), label: "Release" },
        listing("vscode", "matches"),
        listing("openvsx", "behind"),
      ],
      edges: [
        edge("repo", "release", "deploys-through"),
        edge("release", "vscode", "publishes"),
        edge("release", "openvsx", "publishes"),
      ],
    });
    if (chain?.end.kind !== "fork") throw new Error("expected a fork into the listings");
    expect(ids(chain)).toEqual(["repo", "release"]);
    expect(chainMode(chain)).toBe("ok");
    expect(rowMode(chain, 0)).toBe("ok");
    expect(chain.end.branches.map((branch) => chainMode(branch.chain))).toEqual(["ok", "suspect"]);
    expect(
      [0, 1].map((index) => laneMode(chain.end.kind === "fork" ? chain.end.branches : [], index)),
    ).toEqual(["ok", "suspect"]);
  });
});

describe("a change on its way", () => {
  it("runs the lines into a deploying delivery and on into the runtime it deploys", () => {
    const deploying = {
      ...infra("build", "delivery"),
      delivery: { line: "deploy" as const, state: "running" as const, sha: null, at: null },
      attached: [],
    };
    const [chain] = flowChains({
      nodes: [
        infra("repo", "repository"),
        deploying,
        infra("worker", "runtime"),
        endpoint("site", "operational"),
      ],
      edges: [
        edge("repo", "build", "deploys-through"),
        edge("build", "worker", "deploys"),
        edge("worker", "site", "serves"),
      ],
    });
    if (chain === undefined) throw new Error("expected a chain");
    expect([0, 1, 2].map((index) => rowMode(chain, index))).toEqual(["run", "run", "ok"]);
  });

  it("breaks the line into a failed deploy and quiets the line on into its runtime", () => {
    const failed = {
      ...infra("build", "delivery"),
      delivery: { line: "deploy" as const, state: "failed" as const, sha: null, at: null },
      attached: [],
    };
    const [chain] = flowChains({
      nodes: [
        infra("repo", "repository"),
        failed,
        infra("worker", "runtime"),
        endpoint("site", "operational"),
      ],
      edges: [
        edge("repo", "build", "deploys-through"),
        edge("build", "worker", "deploys"),
        edge("worker", "site", "serves"),
      ],
    });
    if (chain === undefined) throw new Error("expected a chain");
    expect([0, 1, 2].map((index) => rowMode(chain, index))).toEqual(["fail", "dim", "ok"]);
    // The canvas draws the same lines.
    expect(wireMode(failed, false)).toBe("fail");
    expect(wireMode(infra("worker", "runtime"), false, failed)).toBe("dim");
  });

  it("runs every stretch of a fork's trunk that leads to a deploying delivery", () => {
    const deploying = (id: string) => ({
      ...infra(id, "delivery"),
      delivery: { line: "deploy" as const, state: "running" as const, sha: null, at: null },
      attached: [],
    });
    const [chain] = flowChains({
      nodes: [
        infra("repo", "repository"),
        deploying("site-build"),
        infra("site-worker", "runtime"),
        endpoint("site", "operational"),
        deploying("design-build"),
        infra("design-worker", "runtime"),
        endpoint("design", "operational"),
      ],
      edges: [
        edge("repo", "site-build", "deploys-through"),
        edge("site-build", "site-worker", "deploys"),
        edge("site-worker", "site", "serves"),
        edge("repo", "design-build", "deploys-through"),
        edge("design-build", "design-worker", "deploys"),
        edge("design-worker", "design", "serves"),
      ],
    });
    if (chain === undefined) throw new Error("expected a chain");
    const branches = chain.end.kind === "fork" ? chain.end.branches : [];
    expect(branches).toHaveLength(2);
    // The repository's line into the fork, and both stretches of trunk, all run.
    expect(rowMode(chain, 0)).toBe("run");
    expect([0, 1].map((index) => laneMode(branches, index))).toEqual(["run", "run"]);
  });
});
