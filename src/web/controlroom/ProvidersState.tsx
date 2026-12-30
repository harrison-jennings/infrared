import type { NodeProviderView, TopologyProjectView } from "../../shared/api";
import { useNow } from "../api";
import { StateIcon } from "../components/StateIcon";
import { chipsFor, chipWords, PROVIDER_TONES } from "../topology/provider-words";

/**
 * What the providers a project's nodes run on report, one headline per provider, or Operational.
 * Context only: it never changes the project's own state.
 */
export function ProvidersState({ project }: { project: Pick<TopologyProjectView, "nodes"> }) {
  const now = useNow();
  const reports = new Map<string, NodeProviderView>();
  for (const node of project.nodes) {
    for (const view of chipsFor(node))
      if (!reports.has(view.provider)) reports.set(view.provider, view);
  }
  if (reports.size === 0) {
    return (
      <span className="state-word" data-tone="operational">
        <StateIcon tone="operational" />
        Operational
      </span>
    );
  }
  return (
    <>
      {[...reports.values()].map((view) => (
        <span key={view.provider} className="state-word" data-tone={PROVIDER_TONES[view.state]}>
          <StateIcon tone={PROVIDER_TONES[view.state]} />
          {chipWords(view, now).headline}
        </span>
      ))}
    </>
  );
}
