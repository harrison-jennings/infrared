import { INCLUDED_SHARE_TARGET, projectDailyUsage } from "../../src/shared/budget.ts";
import { readsCertificates } from "../../src/shared/certificates.ts";
import type { CompiledTopology } from "../../src/shared/topology.ts";
import { readsDomains, readsGitHub, readsListings } from "../../src/shared/topology.ts";

/** What a compiled topology holds and what it's projected to use, for the compile output. */
export function summarizeTopology(topology: CompiledTopology): {
  lines: string[];
  warnings: string[];
} {
  const enabled = topology.monitors.filter((monitor) => monitor.enabled).length;
  const budget = projectDailyUsage(
    enabled,
    topology.dailyAlertEmailCap,
    readsGitHub(topology),
    readsListings(topology),
    readsDomains(topology) || readsCertificates(topology),
    topology.cloudflare.accountId !== null,
  );
  const nodeCount = topology.projects.reduce((total, project) => total + project.nodes.length, 0);
  const lines = [
    `  ${String(topology.projects.length)} projects, ${String(nodeCount)} nodes, ${String(enabled)}/${String(topology.maxEnabledMonitors)} monitors enabled, ${String(topology.heartbeats.length)} heartbeats`,
    `  Projected per day, against a day's share of what Workers Paid includes: ${String(budget.workflowStepsPerDay.projected)} Workflow steps (worst case ${String(budget.workflowStepsPerDay.worstCase)} of ${String(budget.workflowStepsPerDay.limit)}), ${String(budget.checksPerDay)} checks, ${String(budget.d1RowsWrittenPerDay.projected)} of ${String(budget.d1RowsWrittenPerDay.limit)} D1 rows written`,
    `  Worst-case check time per cycle: ${String(budget.worstCaseCheckSeconds.projected)} s of ${String(budget.worstCaseCheckSeconds.limit)} s`,
  ];
  // infrared aims to use under 30% of each included amount, leaving the rest to other Workers.
  const heavy = [
    ["Requests", budget.workflowInstancesPerDay.projected, budget.workflowInstancesPerDay.limit],
    ["Workflow steps", budget.workflowStepsPerDay.worstCase, budget.workflowStepsPerDay.limit],
    ["D1 rows written", budget.d1RowsWrittenPerDay.projected, budget.d1RowsWrittenPerDay.limit],
  ] as const;
  const warnings = heavy
    .filter(([, projected, limit]) => projected >= limit * INCLUDED_SHARE_TARGET)
    .map(
      ([name, projected, limit]) =>
        `  Warning: ${name} is projected at ${String(Math.round((projected / limit) * 100))}% of a day's included share, above infrared's target of ${String(INCLUDED_SHARE_TARGET * 100)}%.`,
    );
  return { lines, warnings };
}
