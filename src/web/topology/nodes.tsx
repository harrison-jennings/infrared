import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { Chevron } from "../components/Chevron";
import { useState } from "react";
import { MapLink, useAfter, useDraftLine, useMapLinks } from "./map-link";
import type { CSSProperties } from "react";
import type {
  AttachedItemView,
  TopologyNodeView,
  TopologyProjectView,
  TopologyResponse,
} from "../../shared/api";
import { HeartIcon } from "../components/HeartIcon";
import { StateIcon } from "../components/StateIcon";
import { useNow } from "../api";
import { endpointFacts, projectSummary, sinceLabel, type Tone } from "./describe";
import {
  CertificateMark,
  DomainMark,
  HistoryBars,
  KIND_LABELS,
  LineText,
  logoFor,
  PlatformMark,
  platformOf,
  SiteMark,
} from "./parts";
import { chipLabel, ProviderChip } from "./ProviderChip";
import { heartbeatLink, nodeLink } from "./node-link";
import { ProjectExtras } from "./ProjectExtras";
import { chipsFor } from "./provider-words";
import {
  attachedWords,
  heartbeatOf,
  deliveryWords,
  type DeliveryWords,
  isNotable,
  isRunning,
} from "./delivery-words";

export type NodeStyle = "detailed" | "compact";

export interface TopologyNodeData extends Record<string, unknown> {
  node: TopologyNodeView;
  project: TopologyProjectView;
  nodeStyle: NodeStyle;
  terminal: boolean;
  animate: boolean;
}

export interface ProjectFrameData extends Record<string, unknown> {
  project: TopologyProjectView;
  monitoring: TopologyResponse["monitoring"];
}

export interface AttachedNodeData extends Record<string, unknown> {
  item: AttachedItemView;
  parent: TopologyNodeView;
  nodeStyle: NodeStyle;
  /** From the parent's bottom edge to this item's middle, and the stack's indent. */
  elbow: number;
  indent: number;
}

export type TopologyFlowNode = Node<TopologyNodeData, "topology">;
export type AttachedFlowNode = Node<AttachedNodeData, "attached">;
export type ProjectFlowNode = Node<ProjectFrameData, "project">;

function StatusIcon({ tone }: { tone: Tone }) {
  return <StateIcon tone={tone} className="tn-icon" />;
}

/** A node's own line from its connector: the run's icon, then its words. */
function DeliveryStatus({ words }: { words: DeliveryWords }) {
  return (
    <span className="tn-status" data-tone={words.tone}>
      <StateIcon tone={words.tone} className="tn-icon" />
      <span className="tn-status-text">
        <LineText words={words} />
      </span>
    </span>
  );
}

function Status({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className="tn-status" data-tone={tone}>
      <StatusIcon tone={tone} />
      <span className="tn-status-text">{children}</span>
    </span>
  );
}

/**
 * A filled status disc, in the style of a CI run graph: a tick, a cross, or for suspect a half-filled
 * disc, the same shape as its icon everywhere else.
 */
function Glyph({ tone }: { tone: Tone }) {
  return (
    <span className="tn-glyph" data-tone={tone} aria-hidden="true">
      {tone === "operational" ? (
        <svg viewBox="0 0 12 12">
          <path d="M2.5 6.2l2.3 2.3 4.7-4.9" />
        </svg>
      ) : tone === "outage" ? (
        <svg viewBox="0 0 12 12">
          <path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6" />
        </svg>
      ) : tone === "maintenance" ? (
        <svg viewBox="0 0 12 12">
          <path d="M4.6 3.4v5.2M7.4 3.4v5.2" />
        </svg>
      ) : null}
    </span>
  );
}

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}

function EndpointNode({ data }: { data: TopologyNodeData }) {
  const { node, project, nodeStyle, animate } = data;
  const now = useNow(1000);
  const facts = endpointFacts(node, now);
  // In the topology builder, the endpoint says what its draft sets up rather than a state.
  const draft = useDraftLine(node.id);
  const { latency, lastCheck, since, foot, fresh } = facts;
  const tone = draft === null ? facts.tone : "none";
  const stateLabel = draft?.text ?? facts.stateLabel;
  const latest = node.checks?.latestCheck ?? null;
  const target =
    node.kind === "endpoint" && node.monitor !== undefined
      ? `/monitors/${node.monitor}`
      : `/projects/${project.id}`;

  // A new check result sweeps the border once. State from the previous render tells us it changed.
  const runId = latest?.runId;
  const [seenRunId, setSeenRunId] = useState(runId);
  const [sweep, setSweep] = useState(0);
  if (runId !== seenRunId) {
    setSeenRunId(runId);
    if (seenRunId !== undefined && animate) setSweep((value) => value + 1);
  }

  const footText =
    draft === null
      ? foot
      : node.kind === "endpoint" && node.monitor !== undefined
        ? "No checks yet"
        : "No monitor";
  const label = `${node.label}: ${stateLabel}. ${footText}. Open the monitor.`;
  const sweepRing = sweep > 0 ? <span key={sweep} className="tn-sweep" aria-hidden="true" /> : null;

  if (nodeStyle === "compact") {
    return (
      <MapLink
        to={target}
        edit={node.id}
        className="tn tn-endpoint compact"
        data-tone={tone}
        aria-label={label}
      >
        <Handles />
        <span className="tn-row">
          <Glyph tone={tone} />
          <SiteMark icon={project.icon} small />
          <span className="tn-host">{node.label}</span>
        </span>
        <span className="tn-row">
          <HistoryBars recent={node.checks?.recent ?? []} />
          <span className="tn-figure">
            {latency === "failed" || latency === "—" ? latency : `${latency} ms`}
          </span>
          <span className="tn-ago">{lastCheck}</span>
        </span>
        {sweepRing}
      </MapLink>
    );
  }

  return (
    <MapLink
      to={target}
      edit={node.id}
      className="tn tn-endpoint detailed"
      data-tone={tone}
      aria-label={label}
    >
      <Handles />
      <span className="tn-head">
        <SiteMark icon={project.icon} />
        <span className="tn-title">
          <span className="tn-host">{node.label}</span>
          <span className="tn-metaline">
            <span className="tn-meta">
              GET · every {String(node.checks?.intervalSeconds ?? 60)} s
            </span>
            <Status tone={draft?.tone ?? tone}>{stateLabel}</Status>
          </span>
        </span>
      </span>
      <span className="tn-stats">
        <span className="tn-stat">
          <span className="tn-stat-label">Latency</span>
          <span className="tn-stat-value">
            {latency}
            {latency === "failed" || latency === "—" ? null : <small>ms</small>}
          </span>
        </span>
        <span className="tn-stat">
          <span className="tn-stat-label">Last check</span>
          <span className="tn-stat-value">{lastCheck}</span>
        </span>
        <span className="tn-stat">
          <span className="tn-stat-label">{sinceLabel(tone, node.state?.maintenance != null)}</span>
          <span className="tn-stat-value">{since}</span>
        </span>
      </span>
      <HistoryBars recent={node.checks?.recent ?? []} />
      <span className="tn-foot">
        <span className="tn-live" data-live={fresh || undefined} aria-hidden="true" />
        <span className="tn-foot-text">{footText}</span>
      </span>
      {sweepRing}
    </MapLink>
  );
}

/**
 * An infrastructure node: Kind and Platform on the first line, then the Name, and a footer with its
 * own status and, on the right, a chip for each provider reporting something about what it runs on.
 * Its own status comes from its connector: CI on a repository, the newest deploy on a delivery,
 * the version a runtime serves. Nodes nothing reads say "Not integrated", or "Not monitored" when
 * nothing beyond them is checked. Opens its details.
 */
function InfraNode({ data }: { data: TopologyNodeData }) {
  const { node, nodeStyle, terminal } = data;
  const now = useNow(isRunning(node.delivery) ? 1000 : 15_000);
  const line = node.delivery === null ? null : deliveryWords(node.delivery, now);
  // In the topology builder, the node says what its draft sets up rather than what was read, and
  // draws as unobserved only when the draft doesn't set up its reading.
  const draft = useDraftLine(node.id);
  const unobserved =
    (draft === null ? line === null : draft.state !== "ready") &&
    terminal &&
    node.kind !== "delivery";
  const status = draft?.text ?? line?.text ?? (unobserved ? "Not monitored" : "Not integrated");
  const chips = chipsFor(node);
  const notices = chips.length === 0 ? "" : ` ${chipLabel(chips, now)}.`;
  const label = `${KIND_LABELS[node.kind]} ${node.label}, ${platformOf(node)}, ${status}.${notices} Open its details.`;
  const className = `tn tn-infra ${nodeStyle}${unobserved ? " unobserved" : ""}`;
  const run = line === null ? undefined : line.tone;

  if (nodeStyle === "compact") {
    // Compact nodes stay terse: a failed or running line, else a note on unintegrated and
    // unmonitored nodes, unless a provider has something to report.
    const note =
      draft !== null
        ? draft.text
        : line !== null
          ? isNotable(line.tone)
            ? line.text
            : null
          : node.kind === "delivery"
            ? "not integrated"
            : unobserved
              ? "not monitored"
              : null;
    return (
      <MapLink
        to={nodeLink(node.id)}
        edit={node.id}
        className={className}
        data-tone="none"
        data-run={run}
        aria-label={label}
      >
        <Handles />
        <Glyph
          tone={
            line?.tone === "operational"
              ? "operational"
              : line?.tone === "failed"
                ? "outage"
                : "none"
          }
        />
        <PlatformMark logo={logoFor(node)} />
        <span className={node.kind === "listing" ? "tn-name tn-mono" : "tn-name"}>
          {node.label}
        </span>
        {chips.length > 0 ? (
          <span className="tn-chips">
            {chips.map((view) => (
              <ProviderChip key={view.provider} view={view} />
            ))}
          </span>
        ) : note === null ? null : (
          <span className="tn-right">{note}</span>
        )}
      </MapLink>
    );
  }

  return (
    <MapLink
      to={nodeLink(node.id)}
      edit={node.id}
      className={className}
      data-tone="none"
      data-run={run}
      aria-label={label}
    >
      <Handles />
      <span className="tn-main">
        <PlatformMark logo={logoFor(node)} />
        <span className="tn-text">
          <span className="tn-top">
            <span className="tn-kind">{KIND_LABELS[node.kind]}</span>
            <span className="tn-platform">{platformOf(node)}</span>
          </span>
          <span className={node.kind === "listing" ? "tn-name tn-mono" : "tn-name"}>
            {node.label}
          </span>
        </span>
      </span>
      <span className="tn-infra-foot">
        {draft !== null ? (
          <Status tone={draft.tone}>{status}</Status>
        ) : line === null ? (
          <Status tone="none">{status}</Status>
        ) : (
          <DeliveryStatus words={line} />
        )}
        {chips.map((view) => (
          <ProviderChip key={view.provider} view={view} />
        ))}
      </span>
    </MapLink>
  );
}

/**
 * A resource, cron trigger, scheduled workflow or heartbeat hanging beneath what binds or runs it,
 * joined by an elbow: its name and what it is, then its own status or provider chip. It opens its
 * parent's panel, which lists it, or a heartbeat's own panel.
 */
export function AttachedNodeCard({ data }: NodeProps<AttachedFlowNode>) {
  const { item, parent, nodeStyle, elbow, indent } = data;
  const heartbeat = heartbeatOf(item);
  const ticking =
    (item.kind === "workflow" && item.state === "running") || heartbeat?.state === "running";
  const now = useNow(ticking ? 1000 : 15_000);
  const words = attachedWords(item, now);
  // A domain's or certificate's warning: its own mark and state, opening its endpoint's monitor.
  const domain = item.kind === "domain" || item.kind === "certificate";
  const chips =
    item.kind === "cron" || item.kind === "schedule" || item.kind === "heartbeat" || domain
      ? []
      : chipsFor(item);
  const notices = chips.length === 0 ? "" : ` ${chipLabel(chips, now)}.`;
  // Its row opens its endpoint's monitor page, as the endpoint does.
  const monitorPage =
    domain && parent.kind === "endpoint" && parent.monitor !== undefined
      ? `/monitors/${parent.monitor}`
      : null;
  const label =
    heartbeat !== null
      ? `Heartbeat ${words.name}, ${words.detail}, on ${parent.label}: ${words.status.text}. Open its details.`
      : domain
        ? `${words.detail} ${words.name} of ${parent.label}: ${words.status.text}. Open its monitor.`
        : `${words.detail} ${words.name} on ${parent.label}, ${words.status.text}.${notices} Open ${parent.label}’s details.`;
  // A declared schedule or heartbeat of its own runs on its node's platform, so it takes the node's
  // mark; a cron trigger is Cloudflare's.
  const logo =
    item.kind === "workflow"
      ? "actions"
      : item.kind === "schedule" || item.kind === "heartbeat"
        ? logoFor(parent)
        : "cloudflare";
  // A workflow's second line is its newest run, a heartbeat's its newest report and a domain's its
  // warning; a binding's or cron trigger's is what it is, since infrared doesn't check them itself
  // (its label says so).
  const second = domain ? (
    <span className="tn-status" data-tone={words.status.tone}>
      <StateIcon tone={words.status.tone} className="tn-icon" />
      <span className="tn-status-text">{words.status.text}</span>
    </span>
  ) : heartbeat !== null ? (
    <span className="tn-status" data-tone={words.status.tone}>
      <HeartIcon state={heartbeat.state} className="tn-icon heart" />
      <span className="tn-status-text">{words.status.text}</span>
    </span>
  ) : item.kind === "workflow" ? (
    <span className="tn-status" data-tone={words.status.tone}>
      <StateIcon tone={words.status.tone} className="tn-icon" />
      <span className="tn-status-text">{words.status.text}</span>
    </span>
  ) : (
    <span className="tn-platform">{words.detail}</span>
  );
  return (
    <MapLink
      to={heartbeat !== null ? heartbeatLink(heartbeat.id) : (monitorPage ?? nodeLink(parent.id))}
      edit={heartbeat !== null ? `heartbeat:${heartbeat.id}` : parent.id}
      className={`tn tn-attached ${nodeStyle}`}
      data-kind={item.kind}
      data-run={
        item.kind === "workflow" || heartbeat !== null || domain ? words.status.tone : undefined
      }
      data-heartbeat={heartbeat?.state}
      aria-label={label}
      style={
        { "--elbow": `${String(elbow)}px`, "--indent": `${String(indent)}px` } as CSSProperties
      }
    >
      {item.kind === "certificate" ? (
        <CertificateMark />
      ) : domain ? (
        <DomainMark />
      ) : (
        <PlatformMark logo={logo} />
      )}
      {nodeStyle === "detailed" ? (
        <span className="tn-text">
          {heartbeat === null ? (
            <span className={item.kind === "cron" ? "tn-name tn-cron" : "tn-name"}>
              {words.name}
            </span>
          ) : (
            <span className="tn-hb-head">
              <span className="tn-name">{words.name}</span>
              <span className="tn-hb-cron">{words.detail}</span>
            </span>
          )}
          {second}
        </span>
      ) : (
        <>
          <span
            className={item.kind === "cron" && heartbeat === null ? "tn-name tn-cron" : "tn-name"}
          >
            {words.name}
          </span>
          <span className="tn-attached-right">{second}</span>
        </>
      )}
      {chips.length > 0 ? (
        <span className="tn-chips">
          {chips.map((view) => (
            <ProviderChip key={view.provider} view={view} />
          ))}
        </span>
      ) : null}
    </MapLink>
  );
}

export function TopologyNodeCard({ data }: NodeProps<TopologyFlowNode>) {
  // The topology builder puts its add button after a node; the dashboard puts nothing.
  const after = useAfter(data.node.id);
  const card =
    data.node.kind === "endpoint" ? <EndpointNode data={data} /> : <InfraNode data={data} />;
  return after === null ? (
    card
  ) : (
    <>
      {card}
      {after}
    </>
  );
}

export function ProjectFrame({ data }: NodeProps<ProjectFlowNode>) {
  const { project, monitoring } = data;
  // In the topology builder, the frame says what's left to set up rather than the projects' state.
  const draft = useDraftLine(`project:${project.id}`);
  const read = projectSummary(project, monitoring);
  const summary = draft ?? read;
  const tone = draft === null ? read.tone : "none";
  const links = useMapLinks();
  return (
    <div className="tframe" data-tone={tone}>
      <div className="tframe-head">
        <SiteMark icon={project.icon} small />
        <MapLink
          to={`/projects/${project.id}`}
          edit={`project:${project.id}`}
          className="tframe-name"
        >
          {project.label}
          {links && <Chevron />}
        </MapLink>
        <Status tone={draft?.tone ?? tone}>{summary.text}</Status>
        <ProjectExtras project={project} />
        {/* A project's history is a page of its own, where there are pages. */}
        {links && (
          <MapLink
            to={`/projects/${project.id}`}
            className="tframe-history"
            aria-label={`${project.label}: history`}
          >
            History
            <Chevron />
          </MapLink>
        )}
      </div>
    </div>
  );
}
