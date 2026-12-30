import { MapLink } from "./map-link";
import type { ChangeStages, TopologyProjectView } from "../../shared/api";
import { useNow } from "../api";
import { StateIcon } from "../components/StateIcon";
import { ageText, itemWords, shortSha, stageList, stagesLabel } from "./delivery-words";
import { changeLink, heartbeatLink, nodeLink } from "./node-link";

/** A change's stages as dots: commit, CI, deploy, version and first check. */
export function StageDots({ stages }: { stages: ChangeStages }) {
  return (
    <span className="stage-dots" role="img" aria-label={stagesLabel(stages)}>
      {stageList(stages).map((stage) => (
        <i key={stage.name} data-state={stage.state} />
      ))}
    </span>
  );
}

/**
 * What a project's header shows beside its unchanged state: an item for each failed delivery and
 * for CI or a check failing, each opening its node, and for each heartbeat missed or failed,
 * opening its panel; then the latest change, opening its panel.
 */
export function ProjectExtras({ project }: { project: TopologyProjectView }) {
  const now = useNow();
  const change = project.latestChange;
  if (project.items.length === 0 && change === null) return null;
  return (
    <>
      {project.items.map((item) => {
        // A missed run, a listing behind its release or a domain's or certificate's warning needs
        // attention; the rest have failed.
        const tone =
          item.kind === "scheduled-missed" ||
          item.kind === "listing-behind" ||
          item.kind === "domain-warning" ||
          item.kind === "certificate-warning"
            ? "attention"
            : "failed";
        const words = itemWords(item, now);
        const heartbeat =
          item.kind === "heartbeat-missed" || item.kind === "heartbeat-failed"
            ? item.heartbeat
            : null;
        return (
          <MapLink
            key={`${item.kind}-${item.node}-${words}`}
            to={
              heartbeat !== null
                ? heartbeatLink(heartbeat)
                : item.kind === "domain-warning" || item.kind === "certificate-warning"
                  ? `/monitors/${item.monitor}`
                  : nodeLink(item.node)
            }
            className="pitem"
            data-tone={tone}
          >
            <StateIcon tone={tone} />
            {words}
          </MapLink>
        );
      })}
      {change === null ? null : (
        <MapLink
          to={changeLink(project.id, change.sha)}
          className="pchange"
          aria-label={`Latest commit ${shortSha(change.sha)}: ${stagesLabel(change.stages)}. Open its details.`}
        >
          <span className="pchange-label">Latest commit</span>
          <span className="sha">{shortSha(change.sha)}</span>
          <StageDots stages={change.stages} />
          <span className="pchange-age">{ageText(change.committedAt, now)}</span>
        </MapLink>
      )}
    </>
  );
}
