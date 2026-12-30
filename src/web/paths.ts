import type { TopologyEdge } from "../shared/topology";

/**
 * Every path through a project's graph, from nodes with no incoming edge to nodes with no outgoing
 * edge, for example repository → delivery → runtime → endpoint. Nodes not on any edge form a path
 * of their own. Cycles are not followed.
 */
export function topologyPaths(
  nodeIds: readonly string[],
  edges: readonly TopologyEdge[],
): string[][] {
  const known = new Set(nodeIds);
  const outgoing = new Map<string, string[]>();
  const hasIncoming = new Set<string>();
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    hasIncoming.add(edge.to);
  }

  const paths: string[][] = [];
  const walk = (path: string[]) => {
    const last = path[path.length - 1] ?? "";
    const next = (outgoing.get(last) ?? []).filter((id) => !path.includes(id));
    if (next.length === 0) {
      paths.push(path);
      return;
    }
    for (const id of next) walk([...path, id]);
  };
  for (const id of nodeIds) {
    if (!hasIncoming.has(id)) walk([id]);
  }
  return paths;
}
