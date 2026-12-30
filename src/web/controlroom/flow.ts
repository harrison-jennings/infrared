import type { TopologyNodeView, TopologyProjectView } from "../../shared/api";
import type { Relationship } from "../../shared/topology";
import { deployFailed, isDeploying, type WireMode, wireMode } from "../topology/describe";

/**
 * A project's graph as the phone layout draws it: a column of nodes from each root, splitting where
 * a node leads to more than one place. A node shared by several paths is drawn once, under the
 * first path that reaches it.
 */
export interface FlowChain {
  /** Nodes drawn as rows, top to bottom, each leading into the next. */
  rows: TopologyNodeView[];
  end: FlowEnd;
}

export type FlowEnd =
  /** A monitored endpoint, drawn as its card. */
  | { kind: "endpoint"; node: TopologyNodeView }
  /** Something infrared doesn't observe beyond: an unmonitored endpoint or a runtime at the end of a path. */
  | { kind: "unobserved"; node: TopologyNodeView }
  | { kind: "fork"; branches: FlowBranch[]; labelled: boolean }
  /** The last row leads nowhere, such as a delivery path with nothing after it. */
  | { kind: "none" };

export interface FlowBranch {
  relationship: Relationship;
  chain: FlowChain;
}

export function flowChains(project: Pick<TopologyProjectView, "nodes" | "edges">): FlowChain[] {
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, { to: string; relationship: Relationship }[]>();
  const hasIncoming = new Set<string>();
  for (const edge of project.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    outgoing.set(edge.from, [
      ...(outgoing.get(edge.from) ?? []),
      { to: edge.to, relationship: edge.relationship },
    ]);
    hasIncoming.add(edge.to);
  }
  const placed = new Set<string>();

  function chainFrom(start: TopologyNodeView): FlowChain {
    const rows: TopologyNodeView[] = [];
    let node = start;
    for (;;) {
      const leadsOut = outgoing.has(node.id);
      // A runtime at the end of a path is outlined as unobserved, unless a connector reads it.
      if (
        !leadsOut &&
        (node.kind === "endpoint" || (node.kind === "runtime" && node.delivery === null))
      ) {
        return {
          rows,
          end:
            node.kind === "endpoint" && node.checks !== null
              ? { kind: "endpoint", node }
              : { kind: "unobserved", node },
        };
      }
      rows.push(node);
      const next = (outgoing.get(node.id) ?? []).flatMap((edge) => {
        const target = byId.get(edge.to);
        if (target === undefined || placed.has(target.id)) return [];
        placed.add(target.id);
        return [{ target, relationship: edge.relationship }];
      });
      const [only] = next;
      if (only === undefined) return { rows, end: { kind: "none" } };
      if (next.length === 1) {
        node = only.target;
        continue;
      }
      const branches = next.map(({ target, relationship }) => ({
        relationship,
        chain: chainFrom(target),
      }));
      // Name each branch's relationship only when they differ, as in "serves" beside "proxies to".
      const labelled = new Set(branches.map((branch) => branch.relationship)).size > 1;
      return { rows, end: { kind: "fork", branches, labelled } };
    }
  }

  const chains: FlowChain[] = [];
  const roots = [
    ...project.nodes.filter((node) => !hasIncoming.has(node.id)),
    // Anything only reachable through a loop still gets drawn.
    ...project.nodes.filter((node) => hasIncoming.has(node.id)),
  ];
  for (const root of roots) {
    if (placed.has(root.id)) continue;
    placed.add(root.id);
    chains.push(chainFrom(root));
  }
  return chains;
}

/**
 * The look of the line into a chain's first item. Lines carry light towards a monitored endpoint;
 * the line straight into one shows its state; lines leading only to things infrared doesn't
 * observe stay quiet.
 */
export function chainMode(chain: FlowChain): WireMode {
  // A line into a delivery that's deploying runs.
  if (isDeploying(chain.rows[0])) return "run";
  // A line into a delivery whose deploy failed breaks, as on the canvas.
  if (deployFailed(chain.rows[0])) return "fail";
  // A chain ending in a listing ends in something observed, as an endpoint is: the line into the
  // listing takes its own mode, as on the canvas, and the lines before it carry light.
  const last = chain.rows.at(-1);
  if (chain.end.kind === "none" && last?.kind === "listing") {
    const into = wireMode(last, true);
    if (chain.rows.length === 1) return into;
    return into === "dim" ? "dim" : "ok";
  }
  const end = endMode(chain.end);
  if (chain.rows.length === 0) return end;
  return end === "dim" ? "dim" : "ok";
}

export function endMode(end: FlowEnd): WireMode {
  if (end.kind === "endpoint") return wireMode(end.node, true);
  if (end.kind === "fork") {
    // Into a fork with a deploy running below, the line runs, as the trunk does.
    const modes = end.branches.map((branch) => chainMode(branch.chain));
    if (modes.includes("run")) return "run";
    return modes.some((mode) => mode !== "dim") ? "ok" : "dim";
  }
  return "dim";
}

/** The line out of a chain's row at `index`, into whatever comes next. */
export function rowMode(chain: FlowChain, index: number): WireMode {
  // Out of a delivery that's deploying, into the runtime it deploys, the line runs too.
  const next = chain.rows[index + 1];
  if (isDeploying(chain.rows[index]) && next?.kind === "runtime") return "run";
  // Out of a failed deploy into its runtime, the line goes quiet: nothing new reached it.
  if (deployFailed(chain.rows[index]) && next?.kind === "runtime") return "dim";
  return chainMode({ rows: chain.rows.slice(index + 1), end: chain.end });
}

/**
 * The fork's trunk between one branch and the next: lit while any branch still below carries
 * light, running while any of them is deploying, and into the last branch, that branch's own line.
 * Every stretch of trunk a deploy travels down runs alike, so none reads as a second line.
 */
export function laneMode(branches: readonly FlowBranch[], index: number): WireMode {
  const branch = branches[index];
  if (branch === undefined) return "dim";
  if (index === branches.length - 1) return chainMode(branch.chain);
  const below = branches.slice(index).map((candidate) => chainMode(candidate.chain));
  if (below.includes("run")) return "run";
  return below.some((mode) => mode !== "dim") ? "ok" : "dim";
}
