import "@xyflow/react/dist/base.css";
import "./canvas.css";
import { type EdgeTypes, type NodeTypes, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { TopologyProjectView, TopologyResponse } from "../../shared/api";
import { usePrefersReducedMotion } from "../preferences";
import { draftMode, relationshipLabels, wireMode } from "./describe";
import { Wire, type WireEdge } from "./edges";
import { MapEditor } from "./map-link";
import { COMPACT, DETAILED, layoutTopology } from "./layout";
import {
  AttachedNodeCard,
  type AttachedFlowNode,
  type NodeStyle,
  ProjectFrame,
  type ProjectFlowNode,
  TopologyNodeCard,
  type TopologyFlowNode,
} from "./nodes";

const nodeTypes: NodeTypes = {
  topology: TopologyNodeCard,
  project: ProjectFrame,
  attached: AttachedNodeCard,
};
const edgeTypes: EdgeTypes = { wire: Wire };

/** Below this zoom the canvas stops shrinking and scrolls sideways instead. */
const MIN_ZOOM = 0.55;

/**
 * The ecosystem as a map: each project in its own frame, its repository, delivery, runtime and
 * endpoints left to right, live state on every endpoint. It fits the available width and never
 * pans, zooms or drags; selecting a node opens its monitor or project.
 */
const NONE: ReadonlySet<string> = new Set();

const ALWAYS_FRESH: TopologyResponse["monitoring"] = { fresh: true, lastCheckedAt: null };

export default function TopologyCanvas({
  projects,
  monitoring = ALWAYS_FRESH,
  nodeStyle,
  dimmed = NONE,
  highlighted = NONE,
  minZoom = MIN_ZOOM,
  minColumns,
}: {
  projects: readonly TopologyProjectView[];
  /** Whether monitoring has checked recently, for the projects' states. */
  monitoring?: TopologyResponse["monitoring"] | undefined;
  nodeStyle: NodeStyle;
  /** Nodes faded back by a filter. */
  dimmed?: ReadonlySet<string>;
  /** Nodes a filter matched, in projects where only some match. */
  highlighted?: ReadonlySet<string>;
  /** Below this zoom the map scrolls sideways; the topology builder keeps its map larger. */
  minZoom?: number;
  /** Fewer columns than the dashboard's, for the builder's short drafts. */
  minColumns?: number;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const editor = useContext(MapEditor);
  const container = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  // Spread the columns to fill the space when there's more than the map needs, so frames span
  // the page; below that, the map shrinks to fit instead.
  const layout = useMemo(() => {
    const sizes = nodeStyle === "compact" ? COMPACT : DETAILED;
    return layoutTopology(
      projects,
      minColumns === undefined ? sizes : { ...sizes, minColumns },
      available,
    );
  }, [projects, nodeStyle, available, minColumns]);
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setAvailable(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  const zoom = available === 0 ? 1 : Math.max(minZoom, Math.min(1, available / layout.width));

  const { nodes, edges } = useMemo(() => {
    const placed = new Map(layout.nodes.map((node) => [node.id, node]));
    const sizes = nodeStyle === "compact" ? COMPACT : DETAILED;
    const frames = new Map(layout.frames.map((frame) => [frame.projectId, frame]));
    const flowNodes: (ProjectFlowNode | TopologyFlowNode | AttachedFlowNode)[] = [];
    const flowEdges: WireEdge[] = [];

    for (const project of projects) {
      const frame = frames.get(project.id);
      if (frame === undefined) continue;
      const frameId = `project:${project.id}`;
      flowNodes.push({
        id: frameId,
        type: "project",
        position: { x: frame.x, y: frame.y },
        width: frame.width,
        height: frame.height,
        data: { project, monitoring },
        draggable: false,
        selectable: false,
        focusable: false,
      });
      for (const node of project.nodes) {
        const box = placed.get(node.id);
        if (box === undefined) continue;
        // Children of the frame, so lines between them draw above it.
        flowNodes.push({
          id: node.id,
          type: "topology",
          parentId: frameId,
          position: { x: box.x - frame.x, y: box.y - frame.y },
          width: box.width,
          height: box.height,
          data: { node, project, nodeStyle, terminal: box.terminal, animate: !reducedMotion },
          className: dimmed.has(node.id) ? "dimmed" : highlighted.has(node.id) ? "highlighted" : "",
          draggable: false,
          selectable: false,
          focusable: false,
        });
      }
      const byId = new Map(project.nodes.map((node) => [node.id, node]));
      for (const box of layout.attachments) {
        const parent = byId.get(box.parent);
        const item = parent?.attached.find((candidate) => candidate.id === box.item);
        if (box.projectId !== project.id || parent === undefined || item === undefined) continue;
        flowNodes.push({
          id: `attached:${box.id}`,
          type: "attached",
          parentId: frameId,
          position: { x: box.x - frame.x, y: box.y - frame.y },
          width: box.width,
          height: box.height,
          data: { item, parent, nodeStyle, elbow: box.elbow, indent: sizes.attachIndent },
          className: dimmed.has(parent.id) ? "dimmed" : "",
          draggable: false,
          selectable: false,
          focusable: false,
        });
      }
      const labels = relationshipLabels(project.edges);
      for (const edge of project.edges) {
        const target = byId.get(edge.to);
        const source = placed.get(edge.from);
        const box = placed.get(edge.to);
        if (target === undefined || source === undefined) continue;
        const terminal = box?.terminal ?? true;
        const text = labels.get(`${edge.from}->${edge.to}`);
        flowEdges.push({
          id: `${edge.from}->${edge.to}`,
          source: edge.from,
          target: edge.to,
          type: "wire",
          focusable: false,
          selectable: false,
          data: {
            mode:
              draftMode(editor, target, terminal) ??
              wireMode(target, terminal, byId.get(edge.from)),
            column: source.column,
            animate: !reducedMotion,
            dim: dimmed.has(edge.from) || dimmed.has(edge.to),
            // Above the node the line leads to, in the gap between rows.
            ...(text === undefined || box === undefined
              ? {}
              : { label: { text, x: box.x + 2, y: box.y - 6 } }),
          },
        });
      }
    }
    return { nodes: flowNodes, edges: flowEdges };
  }, [layout, projects, monitoring, nodeStyle, reducedMotion, dimmed, highlighted, editor]);

  return (
    <div className="topology-scroll">
      <div
        ref={container}
        className="topology-canvas"
        data-motion={reducedMotion ? "reduced" : "full"}
        data-node-style={nodeStyle}
        role="group"
        aria-label="Map"
        style={{ height: layout.height * zoom, minWidth: layout.width * minZoom }}
      >
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            viewport={{ x: 0, y: 0, zoom }}
            minZoom={0.1}
            maxZoom={1}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnDrag={false}
            panOnScroll={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            proOptions={{ hideAttribution: true }}
          />
        </ReactFlowProvider>
      </div>
    </div>
  );
}
