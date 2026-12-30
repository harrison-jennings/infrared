import type { TopologyProjectView, TopologyResponse } from "../../shared/api";
import { projectSummary } from "../topology/describe";
import { StateIcon } from "./StateIcon";

/** A project's state, counted in its monitors' own words, such as "1 suspect" or "All operational". */
export function ProjectState({
  project,
  monitoring,
}: {
  project: Pick<TopologyProjectView, "nodes"> & Partial<Pick<TopologyProjectView, "items">>;
  monitoring?: TopologyResponse["monitoring"] | undefined;
}) {
  const { tone, text } = projectSummary(project, monitoring);
  return (
    <span className="state-word" data-tone={tone}>
      <StateIcon tone={tone} />
      {text}
    </span>
  );
}
