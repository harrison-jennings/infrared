import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import type {
  ChangeDetailResponse,
  TopologyNodeView,
  TopologyProjectView,
  TopologyResponse,
} from "../../shared/api";
import { useApi } from "../api";
import { parseChange } from "../topology/node-link";
import { ChangeDetails } from "./ChangeDetails";
import type { ChangeTrace } from "./filter";

/**
 * A change's panel: reads the change when it opens and whenever runs change, and tells the map
 * which nodes it touched, where there is one.
 */
export function ChangePanel({
  project,
  sha,
  projects,
  refresh,
  nodePathname,
  onTrace,
  onClose,
}: {
  project: string;
  sha: string;
  projects: readonly TopologyProjectView[];
  refresh: string | null | undefined;
  nodePathname?: string | undefined;
  onTrace?: (trace: ChangeTrace | null) => void;
  onClose: () => void;
}) {
  const change = useApi<ChangeDetailResponse>(`/api/changes/${encodeURIComponent(project)}/${sha}`);
  const { reload, data } = change;
  const seen = useRef(refresh);
  useEffect(() => {
    if (seen.current !== refresh) reload();
    seen.current = refresh;
  }, [refresh, reload]);
  useEffect(() => {
    if (data === undefined || onTrace === undefined) return;
    // The nodes it reached: the repository, deliveries that ran, runtimes it deployed and their
    // endpoints' first checks.
    const nodes = data.nodes.flatMap((part) =>
      part.kind === "delivery" && part.run === null
        ? []
        : part.kind === "runtime" && part.deployedAt === null
          ? []
          : [part.node],
    );
    onTrace({ project, nodes: new Set(nodes) });
    return () => {
      onTrace(null);
    };
  }, [data, project, onTrace]);
  return (
    <ChangeDetails
      change={change}
      project={projects.find((candidate) => candidate.id === project)}
      nodePathname={nodePathname}
      onClose={onClose}
    />
  );
}

/** Opening and closing a commit's panel from `?commit=<project>:<sha>` on the current page. */
export function useChangeParam() {
  const [params, setParams] = useSearchParams();
  const change = parseChange(params.get("commit"));
  const close = useCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("commit");
        return next;
      },
      { preventScrollReset: true },
    );
  }, [setParams]);
  return { change, close };
}

/**
 * A change's panel over a page other than the Control Room, such as an incident: it reads the
 * topology itself for its nodes' kinds and platforms, and their names open their panels on the
 * Control Room.
 */
export function ChangePanelOverPage({
  project,
  sha,
  onClose,
}: {
  project: string;
  sha: string;
  onClose: () => void;
}) {
  const topology = useApi<TopologyResponse>("/api/topology");
  return (
    <ChangePanel
      project={project}
      sha={sha}
      projects={topology.data?.projects ?? []}
      refresh={undefined}
      nodePathname="/"
      onClose={onClose}
    />
  );
}

/**
 * The node whose details open from `?node=` on the current page, with what its panel says when no
 * connector reads it, and closing it.
 */
export function useNodeParam(projects: readonly TopologyProjectView[] | null) {
  const [params, setParams] = useSearchParams();
  const id = params.get("node");
  const close = useCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("node");
        return next;
      },
      { preventScrollReset: true },
    );
  }, [setParams]);
  let selected: {
    node: TopologyNodeView;
    project: TopologyProjectView;
    fallbackStatus: string;
  } | null = null;
  if (id !== null && projects !== null) {
    for (const project of projects) {
      const node = project.nodes.find((candidate) => candidate.id === id);
      if (node === undefined || node.kind === "endpoint") continue;
      const terminal = !project.edges.some((edge) => edge.from === node.id);
      const fallbackStatus =
        terminal && node.kind !== "delivery" ? "Not monitored" : "Not integrated";
      selected = { node, project, fallbackStatus };
      break;
    }
  }
  return { selected, close };
}

/** The heartbeat whose panel opens from `?heartbeat=` on the current page, and closing it. */
export function useHeartbeatParam() {
  const [params, setParams] = useSearchParams();
  const close = useCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("heartbeat");
        return next;
      },
      { preventScrollReset: true },
    );
  }, [setParams]);
  return { heartbeat: params.get("heartbeat"), close };
}
