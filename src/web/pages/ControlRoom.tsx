import { useCallback, useEffect, useRef, useState } from "react";
import {
  type IncidentsResponse,
  TOPOLOGY_CHANGED_POLL_MS,
  type TopologyChangedResponse,
  type TopologyResponse,
} from "../../shared/api";
import { useApi } from "../api";
import { Loadable } from "../components/Loadable";
import { Ecosystem } from "../controlroom/Ecosystem";
import { type EcosystemFilter, NO_FILTER, type StatusFilter } from "../controlroom/filter";
import { IncidentCards } from "../controlroom/IncidentCards";
import { NodeDetails } from "../controlroom/NodeDetails";
import {
  ChangePanel,
  useChangeParam,
  useHeartbeatParam,
  useNodeParam,
} from "../controlroom/ChangePanel";
import { HeartbeatDetails } from "../controlroom/HeartbeatDetails";
import type { ChangeTrace } from "../controlroom/filter";
import { StatusStrip } from "../controlroom/StatusStrip";
import { usePrefersReducedMotion } from "../preferences";
import { SUMMARY_POLL_MS, useSummary } from "../summary";

/**
 * The Control Room: the overall verdict with the last hour of cycles, open incidents and recent
 * recoveries, then the ecosystem. The map refreshes whenever a new monitoring cycle completes.
 */
export function ControlRoom() {
  const summary = useSummary();
  const topology = useApi<TopologyResponse>("/api/topology");
  const incidents = useApi<IncidentsResponse>("/api/incidents", { pollMs: SUMMARY_POLL_MS });

  const cycle = summary.data?.lastCycle?.runId;
  const { reload } = topology;
  const seenCycle = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (cycle === undefined) return;
    if (seenCycle.current !== undefined && seenCycle.current !== cycle) reload();
    seenCycle.current = cycle;
  }, [cycle, reload]);

  // The map also reloads when a connector stores something new, such as a build a webhook reported.
  const changed = useApi<TopologyChangedResponse>("/api/topology/changed", {
    pollMs: TOPOLOGY_CHANGED_POLL_MS,
  });
  const runsChangedAt = changed.data?.runsChangedAt;
  const seenRuns = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (runsChangedAt === undefined) return;
    if (seenRuns.current !== undefined && seenRuns.current !== runsChangedAt) reload();
    seenRuns.current = runsChangedAt;
  }, [runsChangedAt, reload]);

  const [filter, setFilter] = useState<EcosystemFilter>(NO_FILTER);
  const ecosystem = useRef<HTMLElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  // A status tile filters the ecosystem to that state, or clears it if already chosen, and brings
  // the ecosystem into view.
  const chooseStatus = useCallback(
    (status: StatusFilter) => {
      const next = filter.status === status ? "any" : status;
      setFilter({ ...filter, status: next });
      const section = ecosystem.current;
      if (next === "any" || section === null) return;
      const top = section.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.6) {
        section.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      }
    },
    [filter, reducedMotion],
  );

  const projects = topology.data?.projects ?? null;

  // A node's details open over the page from ?node=, so they can be linked to and closed with Back.
  const { selected, close: closeDetails } = useNodeParam(projects);
  // A commit's panel opens from ?commit=<project>:<sha>; its nodes light up on the map.
  const { change: changeParam, close: closeChange } = useChangeParam();
  const [trace, setTrace] = useState<ChangeTrace | null>(null);
  // A heartbeat's panel opens from ?heartbeat=, from its row on the map or its project's header.
  const { heartbeat, close: closeHeartbeat } = useHeartbeatParam();

  // The verdict names open incidents and draws each project's cycles, and the map sits below it, so
  // the page waits for all three answers rather than building up in pieces as each one arrives.
  const settled =
    summary.status !== "loading" && incidents.status !== "loading" && topology.status !== "loading";

  return (
    <div className="page-wide control-room">
      {settled ? (
        <>
          <Loadable state={summary}>
            {(data) => (
              <StatusStrip
                summary={data}
                open={incidents.data?.open ?? []}
                projects={projects}
                status={filter.status}
                onStatus={chooseStatus}
              />
            )}
          </Loadable>
          <Loadable state={incidents}>
            {(data) => <IncidentCards data={data} projects={projects ?? []} />}
          </Loadable>
          <Ecosystem
            topology={topology}
            filter={filter}
            onFilterChange={setFilter}
            sectionRef={ecosystem}
            trace={changeParam === null ? null : trace}
          />
        </>
      ) : (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {changeParam === null ? null : (
        <ChangePanel
          key={`${changeParam.project}:${changeParam.sha}`}
          project={changeParam.project}
          sha={changeParam.sha}
          projects={projects ?? []}
          refresh={runsChangedAt}
          onTrace={setTrace}
          onClose={closeChange}
        />
      )}
      {heartbeat === null ? null : (
        <HeartbeatDetails
          key={heartbeat}
          id={heartbeat}
          projects={projects ?? []}
          refresh={cycle}
          onClose={closeHeartbeat}
        />
      )}
      {selected === null || topology.data === undefined ? null : (
        <NodeDetails
          node={selected.node}
          fallbackStatus={selected.fallbackStatus}
          refresh={runsChangedAt}
          project={selected.project}
          dataCentres={topology.data.providers.dataCentres}
          onClose={closeDetails}
        />
      )}
    </div>
  );
}
