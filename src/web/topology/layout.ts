import type { NodeKind, TopologyEdge } from "../../shared/topology";
import { topologyPaths } from "../paths";

/** Box sizes and spacing for one node style, in canvas pixels at 100% zoom. */
export interface LayoutSizes {
  infraWidth: number;
  endpointWidth: number;
  columnGap: number;
  infraHeight: number;
  endpointHeight: number;
  rowGap: number;
  /** Space above the first row inside a project's frame, for its heading. */
  header: number;
  framePadding: number;
  projectGap: number;
  /** The canvas never has fewer columns than this, so short projects still line up. */
  minColumns: number;
  /** An attached item's height, the gap between stacked items, and the space above the stack. */
  attachHeight: number;
  attachGap: number;
  attachTop: number;
  /** How far a stack sits in from its parent's left edge, leaving room for the elbow. */
  attachIndent: number;
}

export const DETAILED: LayoutSizes = {
  infraWidth: 284,
  endpointWidth: 348,
  columnGap: 64,
  // Room for the footer row: the node's own status and any provider chips.
  infraHeight: 100,
  endpointHeight: 178,
  rowGap: 18,
  header: 58,
  framePadding: 20,
  projectGap: 18,
  minColumns: 4,
  attachHeight: 46,
  attachGap: 8,
  attachTop: 12,
  attachIndent: 28,
};

export const COMPACT: LayoutSizes = {
  infraWidth: 292,
  endpointWidth: 340,
  columnGap: 48,
  infraHeight: 48,
  endpointHeight: 66,
  rowGap: 14,
  header: 50,
  framePadding: 18,
  projectGap: 16,
  minColumns: 4,
  attachHeight: 34,
  attachGap: 6,
  attachTop: 10,
  attachIndent: 24,
};

export interface LayoutProject {
  id: string;
  /** A node's attached items hang beneath it, outside the flow. */
  nodes: readonly { id: string; kind: NodeKind; attached?: readonly { id: string }[] }[];
  edges: readonly TopologyEdge[];
}

export interface PlacedNode {
  id: string;
  projectId: string;
  kind: NodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  column: number;
  /** True when nothing flows out of the node: an endpoint, or a runtime at the end of a path. */
  terminal: boolean;
}

/** An item attached to a node, stacked beneath it. */
export interface PlacedAttachment {
  /** The parent's id and the item's, joined: unique across the canvas. */
  id: string;
  item: string;
  parent: string;
  projectId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** From the parent's bottom edge down to the item's middle, for the elbow joining them. */
  elbow: number;
}

export interface PlacedFrame {
  projectId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyLayout {
  width: number;
  height: number;
  columns: number;
  frames: PlacedFrame[];
  nodes: PlacedNode[];
  attachments: PlacedAttachment[];
}

/**
 * Lays the topology out left to right. A node's column is its position along its path, except that
 * endpoints always take the last column, so everything people reach lines up for scanning. Each path
 * gets its own row, a node shared by several paths is centred across them, and each project sits in
 * its own frame, stacked top to bottom. Longer chains add columns for every project. A node's
 * attached items stack beneath it, indented, and the row below its last path grows to fit them.
 */
export function layoutTopology(
  projects: readonly LayoutProject[],
  sizes: LayoutSizes,
  /** Widen the gaps between columns so the layout fills this width, when it's wider than needed. */
  fillWidth = 0,
): TopologyLayout {
  const analysed = projects.map((project) => {
    const ids = project.nodes.map((node) => node.id);
    const paths = topologyPaths(ids, project.edges);
    const depth = new Map<string, number>();
    const rows = new Map<string, number[]>();
    paths.forEach((path, row) => {
      path.forEach((id, index) => {
        depth.set(id, Math.max(depth.get(id) ?? 0, index));
        rows.set(id, [...(rows.get(id) ?? []), row]);
      });
    });
    const hasOutgoing = new Set(project.edges.map((edge) => edge.from));
    return { project, paths, depth, rows, hasOutgoing };
  });

  const deepest = Math.max(0, ...analysed.flatMap(({ depth }) => [...depth.values()]));
  const columns = Math.max(sizes.minColumns, deepest + 1);
  const last = columns - 1;
  const natural =
    2 * sizes.framePadding + last * (sizes.infraWidth + sizes.columnGap) + sizes.endpointWidth;
  const gap =
    last > 0 && fillWidth > natural
      ? sizes.columnGap + (fillWidth - natural) / last
      : sizes.columnGap;
  const columnX = (column: number) => sizes.framePadding + column * (sizes.infraWidth + gap);
  const width = columnX(last) + sizes.endpointWidth + sizes.framePadding;

  const frames: PlacedFrame[] = [];
  const nodes: PlacedNode[] = [];
  const attachments: PlacedAttachment[] = [];
  let y = 0;
  const stackHeight = (count: number) =>
    count === 0 ? 0 : sizes.attachTop + count * sizes.attachHeight + (count - 1) * sizes.attachGap;

  for (const { project, paths, depth, rows, hasOutgoing } of analysed) {
    const byId = new Map(project.nodes.map((node) => [node.id, node]));
    const heightOf = (kind: NodeKind) =>
      kind === "endpoint" ? sizes.endpointHeight : sizes.infraHeight;

    // Each row is as tall as its tallest node, and deep enough below for the stacks of the nodes
    // whose last path it is.
    const rowCentres: number[] = [];
    let cursor = y + sizes.header;
    paths.forEach((path, row) => {
      let above = 0;
      let below = 0;
      for (const id of path) {
        const node = byId.get(id);
        const half = heightOf(node?.kind ?? "runtime") / 2;
        const last = (rows.get(id) ?? []).at(-1) === row;
        above = Math.max(above, half);
        below = Math.max(below, half + (last ? stackHeight(node?.attached?.length ?? 0) : 0));
      }
      rowCentres.push(cursor + above);
      cursor += above + below + sizes.rowGap;
    });
    const bottom = cursor - sizes.rowGap + sizes.framePadding;

    for (const node of project.nodes) {
      const nodeRows = rows.get(node.id) ?? [];
      const centre =
        nodeRows.reduce((sum, row) => sum + (rowCentres[row] ?? 0), 0) /
        Math.max(1, nodeRows.length);
      // Endpoints and listings, what people reach, line up in the last column.
      const column =
        node.kind === "endpoint" || node.kind === "listing" ? last : (depth.get(node.id) ?? 0);
      const height = heightOf(node.kind);
      const placed: PlacedNode = {
        id: node.id,
        projectId: project.id,
        kind: node.kind,
        x: columnX(column),
        y: Math.round(centre - height / 2),
        width: column === last ? sizes.endpointWidth : sizes.infraWidth,
        height,
        column,
        terminal: !hasOutgoing.has(node.id),
      };
      nodes.push(placed);
      (node.attached ?? []).forEach((item, index) => {
        const offset = sizes.attachTop + index * (sizes.attachHeight + sizes.attachGap);
        attachments.push({
          id: `${node.id}:${item.id}`,
          item: item.id,
          parent: node.id,
          projectId: project.id,
          x: placed.x + sizes.attachIndent,
          y: placed.y + placed.height + offset,
          width: placed.width - sizes.attachIndent,
          height: sizes.attachHeight,
          elbow: offset + sizes.attachHeight / 2,
        });
      });
    }

    frames.push({ projectId: project.id, x: 0, y, width, height: bottom - y });
    y = bottom + sizes.projectGap;
  }

  return {
    width,
    height: Math.max(0, y - sizes.projectGap),
    columns,
    frames,
    nodes,
    attachments,
  };
}
