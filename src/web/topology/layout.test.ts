import { describe, expect, it } from "vitest";
import type { NodeKind, TopologyEdge } from "../../shared/topology";
import { DETAILED, layoutTopology, type LayoutProject } from "./layout";

function project(
  id: string,
  nodes: [string, NodeKind][],
  edges: [string, string][],
): LayoutProject {
  return {
    id,
    nodes: nodes.map(([nodeId, kind]) => ({ id: nodeId, kind })),
    edges: edges.map(([from, to]): TopologyEdge => ({ from, to, relationship: "serves" })),
  };
}

const chain = project(
  "site",
  [
    ["repo", "repository"],
    ["build", "delivery"],
    ["worker", "runtime"],
    ["endpoint", "endpoint"],
  ],
  [
    ["repo", "build"],
    ["build", "worker"],
    ["worker", "endpoint"],
  ],
);

function byId(layout: ReturnType<typeof layoutTopology>, id: string) {
  const node = layout.nodes.find((candidate) => candidate.id === id);
  if (node === undefined) throw new Error(`No node ${id}`);
  return node;
}

describe("layoutTopology", () => {
  it("spreads its columns to fill a wider space, ending flush with the right edge", () => {
    const natural = layoutTopology([chain], DETAILED);
    const wide = layoutTopology([chain], DETAILED, natural.width + 300);
    expect(wide.width).toBeCloseTo(natural.width + 300);
    const endpoint = wide.nodes.find((node) => node.id === "endpoint");
    expect((endpoint?.x ?? 0) + (endpoint?.width ?? 0) + DETAILED.framePadding).toBeCloseTo(
      wide.width,
    );
    expect(wide.frames[0]?.width).toBeCloseTo(wide.width);
  });

  it("keeps its natural width when the space is narrower", () => {
    const natural = layoutTopology([chain], DETAILED);
    expect(layoutTopology([chain], DETAILED, natural.width - 200).width).toBe(natural.width);
  });

  it("places a chain left to right on one row", () => {
    const layout = layoutTopology([chain], DETAILED);
    const placed = ["repo", "build", "worker", "endpoint"].map((id) => byId(layout, id));

    expect(placed.map((node) => node.column)).toEqual([0, 1, 2, 3]);
    expect(placed.map((node) => node.x)).toEqual(
      [...placed.map((node) => node.x)].sort((a, b) => a - b),
    );
    const centres = placed.map((node) => node.y + node.height / 2);
    expect(new Set(centres).size).toBe(1);
    expect(byId(layout, "endpoint").width).toBe(DETAILED.endpointWidth);
    expect(layout.width).toBe(
      byId(layout, "endpoint").x + DETAILED.endpointWidth + DETAILED.framePadding,
    );
  });

  it("puts endpoints in the last column even on a short path", () => {
    const short = project(
      "short",
      [
        ["repo", "repository"],
        ["endpoint", "endpoint"],
      ],
      [["repo", "endpoint"]],
    );
    const layout = layoutTopology([chain, short], DETAILED);

    expect(byId(layout, "endpoint").column).toBe(3);
    const shortEndpoint = layout.nodes.find(
      (node) => node.projectId === "short" && node.kind === "endpoint",
    );
    expect(shortEndpoint?.column).toBe(3);
    expect(shortEndpoint?.x).toBe(byId(layout, "endpoint").x);
  });

  it("adds columns for every project when one chain is longer", () => {
    const long = project(
      "long",
      [
        ["l-repo", "repository"],
        ["l-ci", "delivery"],
        ["l-build", "delivery"],
        ["l-worker", "runtime"],
        ["l-endpoint", "endpoint"],
      ],
      [
        ["l-repo", "l-ci"],
        ["l-ci", "l-build"],
        ["l-build", "l-worker"],
        ["l-worker", "l-endpoint"],
      ],
    );
    const layout = layoutTopology([chain, long], DETAILED);

    expect(layout.columns).toBe(5);
    expect(byId(layout, "endpoint").column).toBe(4);
    expect(byId(layout, "l-endpoint").column).toBe(4);
    expect(byId(layout, "worker").column).toBe(2);
  });

  it("centres a shared node across the rows of its paths", () => {
    const fan = project(
      "fan",
      [
        ["repo", "repository"],
        ["a", "endpoint"],
        ["b", "endpoint"],
      ],
      [
        ["repo", "a"],
        ["repo", "b"],
      ],
    );
    const layout = layoutTopology([fan], DETAILED);
    const centre = (id: string) => byId(layout, id).y + byId(layout, id).height / 2;

    expect(centre("a")).toBeLessThan(centre("b"));
    expect(centre("repo")).toBe((centre("a") + centre("b")) / 2);
  });

  it("marks nodes with nothing flowing out of them as terminal", () => {
    const layout = layoutTopology([chain], DETAILED);
    expect(layout.nodes.filter((node) => node.terminal).map((node) => node.id)).toEqual([
      "endpoint",
    ]);
  });

  it("hangs a node's attached items beneath it, indented, and grows its row to fit them", () => {
    const fan = project(
      "fan",
      [
        ["repo", "repository"],
        ["a", "runtime"],
        ["b", "runtime"],
        ["endpoint", "endpoint"],
      ],
      [
        ["repo", "a"],
        ["repo", "b"],
        ["a", "endpoint"],
        ["b", "endpoint"],
      ],
    );
    const plain = layoutTopology([fan], DETAILED);
    const attached: LayoutProject = {
      ...fan,
      nodes: fan.nodes.map((node) =>
        node.id === "a" ? { ...node, attached: [{ id: "db" }, { id: "cron" }] } : node,
      ),
    };
    const layout = layoutTopology([attached], DETAILED);
    const a = byId(layout, "a");
    const b = byId(layout, "b");
    const stack = layout.attachments;

    expect(stack.map((item) => [item.parent, item.item])).toEqual([
      ["a", "db"],
      ["a", "cron"],
    ]);
    expect(stack[0]).toMatchObject({
      x: a.x + DETAILED.attachIndent,
      y: a.y + a.height + DETAILED.attachTop,
      width: a.width - DETAILED.attachIndent,
      height: DETAILED.attachHeight,
      elbow: DETAILED.attachTop + DETAILED.attachHeight / 2,
    });
    expect(stack[1]?.y).toBe((stack[0]?.y ?? 0) + DETAILED.attachHeight + DETAILED.attachGap);
    // The next row starts below the stack. The row grows only by what the stack adds beyond its
    // deepest node, here the endpoint centred across both rows.
    const last = stack[1];
    expect(b.y).toBeGreaterThanOrEqual((last?.y ?? 0) + DETAILED.attachHeight + DETAILED.rowGap);
    const stackHeight = DETAILED.attachTop + 2 * DETAILED.attachHeight + DETAILED.attachGap;
    const below = DETAILED.infraHeight / 2 + stackHeight;
    expect(layout.height).toBe(plain.height + below - DETAILED.endpointHeight / 2);
  });

  it("stacks one frame per project, each containing its nodes", () => {
    const other = {
      ...chain,
      id: "other",
      nodes: chain.nodes.map((node) => ({ ...node, id: `o-${node.id}` })),
      edges: chain.edges.map((edge) => ({ ...edge, from: `o-${edge.from}`, to: `o-${edge.to}` })),
    };
    const layout = layoutTopology([chain, other], DETAILED);
    const [first, second] = layout.frames;

    expect(second?.y).toBe((first?.y ?? 0) + (first?.height ?? 0) + DETAILED.projectGap);
    expect(layout.height).toBe((second?.y ?? 0) + (second?.height ?? 0));
    for (const node of layout.nodes) {
      const frame = layout.frames.find((candidate) => candidate.projectId === node.projectId);
      expect(node.y).toBeGreaterThanOrEqual((frame?.y ?? 0) + DETAILED.header);
      expect(node.y + node.height).toBeLessThanOrEqual((frame?.y ?? 0) + (frame?.height ?? 0));
    }
  });
});
