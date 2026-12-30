import type { TopologyNodeView, TopologyProjectView } from "../../shared/api";
import { useNow } from "../api";
import { topologyPaths } from "../paths";
import { deliveryWords } from "../topology/delivery-words";
import { platformOf } from "../topology/parts";
import { StateBadge } from "./StateBadge";
import { StateIcon } from "./StateIcon";

const KIND_LABELS = {
  repository: "Repository",
  delivery: "Delivery",
  runtime: "Runtime",
  endpoint: "Endpoint",
  listing: "Listing",
} as const;

function nodeDetail(node: TopologyNodeView): string | null {
  return node.kind === "repository" || node.kind === "endpoint" ? null : platformOf(node);
}

/** Each path through a project, such as repository → delivery → runtime → endpoint, as text. */
export function ProjectPaths({ project }: { project: TopologyProjectView }) {
  const now = useNow();
  const nodes = new Map(project.nodes.map((node) => [node.id, node]));
  const paths = topologyPaths(
    project.nodes.map((node) => node.id),
    project.edges,
  );

  return (
    <div className="paths">
      {paths.map((path) => (
        <ol
          key={path.join(">")}
          className="path"
          aria-label={`Path to ${nodes.get(path[path.length - 1] ?? "")?.label ?? ""}`}
        >
          {path.map((id) => {
            const node = nodes.get(id);
            if (node === undefined) return null;
            const detail = nodeDetail(node);
            const line = node.delivery === null ? null : deliveryWords(node.delivery, now);
            return (
              <li key={id} className={`path-node path-node-${node.kind}`}>
                <span className="path-kind">{KIND_LABELS[node.kind]}</span>
                <span className="path-label">{node.label}</span>
                {detail === null || detail === node.label ? null : (
                  <span className="path-detail">{detail}</span>
                )}
                {node.state === null ? null : (
                  <StateBadge state={node.state.runtimeState} recovering={node.state.recovering} />
                )}
                {line === null ? null : (
                  <span className="state-word path-line" data-tone={line.tone}>
                    <StateIcon tone={line.tone} />
                    {line.text}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      ))}
    </div>
  );
}
