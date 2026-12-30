import "./flow.css";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { TopologyNodeView, TopologyProjectView, TopologyResponse } from "../../shared/api";
import { useNow } from "../api";
import { Chevron } from "../components/Chevron";
import { ProjectState } from "../components/ProjectState";
import { SiteIcon } from "../components/SiteIcon";
import { usePrefersReducedMotion } from "../preferences";
import {
  endpointFacts,
  projectSummary,
  RELATIONSHIP_LABELS,
  sinceLabel,
  type WireMode,
} from "../topology/describe";
import { brandStyle, LOGOS } from "../topology/logos";
import { nodeLink } from "../topology/node-link";
import {
  attachedWords,
  heartbeatOf,
  type DeliveryWords,
  deliveryWords,
  isNotable,
  isRunning,
} from "../topology/delivery-words";
import {
  GlobeSvg,
  LockSvg,
  HistoryBars,
  KIND_LABELS,
  LineText,
  LogoSvg,
  logoFor,
  platformOf,
} from "../topology/parts";
import { HeartIcon } from "../components/HeartIcon";
import { StateIcon } from "../components/StateIcon";
import { chipLabel, ProviderChip } from "../topology/ProviderChip";
import { ProjectExtras } from "../topology/ProjectExtras";
import { chipsFor } from "../topology/provider-words";
import { chainMode, type FlowBranch, type FlowChain, flowChains, laneMode, rowMode } from "./flow";
import { layoutForks, startLight } from "./flowLight";

const NONE: ReadonlySet<string> = new Set();

interface Context {
  project: TopologyProjectView;
  monitoring: TopologyResponse["monitoring"] | undefined;
  dimmed: ReadonlySet<string>;
  highlighted: ReadonlySet<string>;
  animate: boolean;
}

/** A line between two items, with the light that runs along it. */
function Line({
  mode,
  id,
  parent,
  tile,
  across = false,
  className,
  broken = false,
}: {
  mode: WireMode;
  id: string;
  parent: string | null;
  tile: boolean;
  across?: boolean;
  className: string;
  broken?: boolean;
}) {
  return (
    <span
      className={`${className} vf-seg${across ? " h" : ""}`}
      data-mode={mode}
      data-key={id}
      data-parent={parent ?? ""}
      data-tile={tile ? "1" : "0"}
      aria-hidden="true"
    >
      {mode === "dim" ? null : (
        <span className="vf-clip">
          <span className="vf-comet">
            <i />
          </span>
        </span>
      )}
      {broken && !across ? (
        <span className="vf-break">
          <span className="vf-flash" />
          <svg viewBox="0 0 10 10">
            <path d="m2 2 6 6M8 2 2 8" />
          </svg>
        </span>
      ) : null}
    </span>
  );
}

function Tile({
  node,
  unobserved,
  badge = null,
}: {
  node: TopologyNodeView;
  unobserved: boolean;
  /** The tone of the node's own line, as a dot on the tile's corner. */
  badge?: DeliveryWords["tone"] | null;
}) {
  const logo = LOGOS[logoFor(node)];
  const shown =
    badge === "operational" || badge === "failed" || badge === "running" || badge === "attention";
  return (
    <span
      className={`vf-tile${unobserved ? " dashed" : ""}`}
      style={brandStyle(logo)}
      data-anchor=""
    >
      <LogoSvg mark={logo} />
      {shown ? <span className="vf-badge" data-tone={badge} aria-hidden="true" /> : null}
    </span>
  );
}

function stateOf(ctx: Context, node: TopologyNodeView): string | undefined {
  return ctx.dimmed.has(node.id)
    ? "dimmed"
    : ctx.highlighted.has(node.id)
      ? "highlighted"
      : undefined;
}

/**
 * A node's own status and any provider chips, on the line under its name. Shown only when its own
 * line has failed or is in progress, or a provider has something to report; the status is always
 * in the label for screen readers, and the tile's badge carries the rest.
 */
function StatusLine({
  status,
  line = null,
  node,
}: {
  status: string;
  line?: DeliveryWords | null;
  node: TopologyNodeView;
}) {
  const chips = chipsFor(node);
  const notable = line !== null && isNotable(line.tone);
  if (chips.length === 0 && !notable) return null;
  return (
    <span className="vf-status">
      {line === null ? (
        <span className="vf-own">{status}</span>
      ) : (
        <span className="vf-own" data-tone={line.tone}>
          <StateIcon tone={line.tone} className="vf-own-icon" />
          <span className="vf-own-text">
            <LineText words={line} />
          </span>
        </span>
      )}
      {chips.map((view) => (
        <ProviderChip key={view.provider} view={view} />
      ))}
    </span>
  );
}

/** What a node's attached items say, for its row's label: " Domain example.com, Renews in 9 d." */
function attachedLabel(node: TopologyNodeView, now: number): string {
  return node.attached
    .map((item) => {
      const words = attachedWords(item, now);
      return heartbeatOf(item) === null
        ? ` ${words.detail} ${words.name}, ${words.status.text}.`
        : ` Heartbeat ${words.name}, ${words.status.text}.`;
    })
    .join("");
}

function rowLabel(node: TopologyNodeView, status: string, now: number): string {
  const chips = chipsFor(node);
  const notices = chips.length === 0 ? "" : ` ${chipLabel(chips, now)}.`;
  const platform = node.kind === "endpoint" ? "" : `, ${platformOf(node)}`;
  return `${KIND_LABELS[node.kind]} ${node.label}${platform}, ${status}.${notices}${attachedLabel(node, now)} Open its details.`;
}

/** A node's attached items, listed under it: each one's icon, name and what it is. */
function Attached({ node }: { node: TopologyNodeView }) {
  const now = useNow();
  if (node.attached.length === 0) return null;
  return (
    <span className="vf-attached" aria-hidden="true">
      {node.attached.map((item) => {
        const words = attachedWords(item, now);
        const heartbeat = heartbeatOf(item);
        // The platform's mark, as on the canvas. Only a workflow, heartbeat or domain has a state of
        // its own, so only they get a state icon, beside the newest run or the warning.
        const logo =
          LOGOS[
            item.kind === "workflow"
              ? "actions"
              : item.kind === "schedule" || item.kind === "heartbeat"
                ? logoFor(node)
                : "cloudflare"
          ];
        return (
          <span key={item.id} className="vf-att" data-tone={words.status.tone}>
            {item.kind === "domain" || item.kind === "certificate" ? (
              <span className="vf-att-logo vf-att-domain">
                {item.kind === "domain" ? <GlobeSvg /> : <LockSvg />}
              </span>
            ) : (
              <span className="vf-att-logo" style={brandStyle(logo)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={logo.path} />
                </svg>
              </span>
            )}
            <span
              className={
                item.kind === "cron" && heartbeat === null ? "vf-att-name mono" : "vf-att-name"
              }
            >
              {words.name}
            </span>
            {heartbeat !== null ? (
              <span className="vf-att-detail vf-att-run">
                <HeartIcon state={heartbeat.state} className="vf-own-icon heart" />
                {words.status.text}
              </span>
            ) : item.kind === "workflow" ||
              item.kind === "domain" ||
              item.kind === "certificate" ? (
              <span className="vf-att-detail vf-att-run">
                <StateIcon tone={words.status.tone} className="vf-own-icon" />
                {words.status.text}
              </span>
            ) : (
              <span className="vf-att-detail">{words.detail}</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/**
 * A node as a row: its tile and the line out of it on the left, then Kind · Platform and its Name.
 * Its status shows as text only when a provider has something to report; it's always there for
 * screen readers. Opens its details.
 */
function Row({
  node,
  ctx,
  line,
}: {
  node: TopologyNodeView;
  ctx: Context;
  line: { id: string; parent: string | null; mode: WireMode } | null;
}) {
  const now = useNow(isRunning(node.delivery) ? 1000 : 15_000);
  const own = node.delivery === null ? null : deliveryWords(node.delivery, now);
  const unobserved = own === null && line === null && node.kind !== "delivery";
  const status = own?.text ?? (unobserved ? "Not monitored" : "Not integrated");
  return (
    <Link
      to={nodeLink(node.id)}
      className="vf-row"
      data-filter={stateOf(ctx, node)}
      aria-label={rowLabel(node, status, now)}
    >
      <span className="vf-gutter">
        <Tile node={node} unobserved={unobserved} badge={own?.tone ?? null} />
        {line === null ? null : (
          <Line
            className="vf-wire"
            mode={line.mode}
            id={line.id}
            parent={line.parent}
            tile={line.parent !== null}
            broken={line.mode === "fail"}
          />
        )}
      </span>
      <span className="vf-text">
        <span className="vf-l1">
          <span className="vf-kind">{KIND_LABELS[node.kind]}</span>
          <span aria-hidden="true">·</span>
          <span className="vf-platform">{platformOf(node)}</span>
        </span>
        <span className={node.kind === "listing" ? "vf-name mono" : "vf-name"}>{node.label}</span>
        <StatusLine status={status} line={own} node={node} />
        <Attached node={node} />
      </span>
    </Link>
  );
}

/** Something infrared doesn't observe beyond, in a dashed outline. */
function Unobserved({ node, ctx }: { node: TopologyNodeView; ctx: Context }) {
  const now = useNow();
  const platform = node.kind === "endpoint" ? null : platformOf(node);
  return (
    <Link
      to={node.kind === "endpoint" ? `/projects/${ctx.project.id}` : nodeLink(node.id)}
      className="vf-term"
      data-filter={stateOf(ctx, node)}
      aria-label={
        node.kind === "endpoint"
          ? `Endpoint ${node.label}, Not monitored. Open the project.`
          : rowLabel(node, "Not monitored", now)
      }
    >
      {node.kind === "endpoint" ? (
        <span className="vf-tile dashed vf-globe" data-anchor="">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
          </svg>
        </span>
      ) : (
        <Tile node={node} unobserved />
      )}
      <span className="vf-text">
        <span className="vf-l1">
          <span className="vf-kind">{KIND_LABELS[node.kind]}</span>
          {platform === null ? null : (
            <>
              <span aria-hidden="true">·</span>
              <span className="vf-platform">{platform}</span>
            </>
          )}
        </span>
        <span className={node.kind === "listing" ? "vf-name mono" : "vf-name"}>{node.label}</span>
        <StatusLine status="Not monitored" node={node} />
        <Attached node={node} />
      </span>
    </Link>
  );
}

/** A monitored endpoint's card: the same figures as on the canvas. Opens its monitor. */
function EndpointCard({ node, ctx }: { node: TopologyNodeView; ctx: Context }) {
  const now = useNow(1000);
  const { tone, stateLabel, latency, lastCheck, since, foot, fresh } = endpointFacts(node, now);
  const failedOrNone = latency === "failed" || latency === "—";

  // A new check result sweeps the border once, as on the canvas.
  const runId = node.checks?.latestCheck?.runId;
  const [seenRunId, setSeenRunId] = useState(runId);
  const [sweep, setSweep] = useState(0);
  if (runId !== seenRunId) {
    setSeenRunId(runId);
    if (seenRunId !== undefined && ctx.animate) setSweep((value) => value + 1);
  }

  return (
    <Link
      to={
        node.kind === "endpoint" && node.monitor !== undefined
          ? `/monitors/${node.monitor}`
          : `/projects/${ctx.project.id}`
      }
      className="vf-endpoint"
      data-tone={tone}
      data-filter={stateOf(ctx, node)}
      aria-label={`${node.label}: ${stateLabel}. ${foot}.${attachedLabel(node, now)} Open the monitor.`}
    >
      <span className="vf-ep-head">
        <span data-anchor="">
          <SiteIcon icon={ctx.project.icon} />
        </span>
        <span className="vf-ep-title">
          <span className="vf-host">{node.label}</span>
          <span className="vf-ep-meta">
            <span className="vf-ep-state">{stateLabel}</span>
            <span>· GET · every {String(node.checks?.intervalSeconds ?? 60)} s</span>
          </span>
        </span>
      </span>
      <span className="vf-stats">
        <span className="vf-stat">
          <span className="vf-stat-label">Latency</span>
          <span className="vf-stat-value" data-failed={latency === "failed" || undefined}>
            {latency}
            {failedOrNone ? null : <small>ms</small>}
          </span>
        </span>
        <span className="vf-stat">
          <span className="vf-stat-label">Last check</span>
          <span className="vf-stat-value">{lastCheck}</span>
        </span>
        <span className="vf-stat">
          <span className="vf-stat-label">{sinceLabel(tone, node.state?.maintenance != null)}</span>
          <span className="vf-stat-value">{since}</span>
        </span>
      </span>
      <HistoryBars recent={node.checks?.recent ?? []} className="vf-bars" />
      <span className="vf-foot">
        <span className="vf-live" data-live={fresh || undefined} aria-hidden="true" />
        {foot}
      </span>
      <Attached node={node} />
      {sweep > 0 ? <span key={sweep} className="vf-sweep" aria-hidden="true" /> : null}
    </Link>
  );
}

/**
 * One chain: its rows, then whatever it ends in. `inbound` is the line that feeds its first item, if
 * any, so the light carries on from it.
 */
function Chain({
  chain,
  ctx,
  inbound,
}: {
  chain: FlowChain;
  ctx: Context;
  inbound: string | null;
}) {
  const { rows, end } = chain;
  const last = rows[rows.length - 1];
  const outbound = last === undefined ? inbound : `w:${last.id}`;
  return (
    <>
      {rows.map((node, index) => {
        const leadsOn = index < rows.length - 1 || end.kind !== "none";
        const previous = rows[index - 1];
        return (
          <Row
            key={node.id}
            node={node}
            ctx={ctx}
            line={
              leadsOn
                ? {
                    id: `w:${node.id}`,
                    parent: previous === undefined ? inbound : `w:${previous.id}`,
                    mode: rowMode(chain, index),
                  }
                : null
            }
          />
        );
      })}
      {end.kind === "endpoint" ? (
        <EndpointCard node={end.node} ctx={ctx} />
      ) : end.kind === "unobserved" ? (
        <Unobserved node={end.node} ctx={ctx} />
      ) : end.kind === "fork" ? (
        <Fork
          id={last?.id ?? "root"}
          branches={end.branches}
          labelled={end.labelled}
          ctx={ctx}
          inbound={outbound}
        />
      ) : null}
    </>
  );
}

/**
 * Where a path splits: a trunk down the left, with an elbow into each branch. The trunk and elbows
 * are placed from the rendered layout by `layoutForks`.
 */
function Fork({
  id,
  branches,
  labelled,
  ctx,
  inbound,
}: {
  id: string;
  branches: readonly FlowBranch[];
  labelled: boolean;
  ctx: Context;
  inbound: string | null;
}) {
  return (
    <div className="vf-fork">
      {branches.map((_, index) => (
        <Line
          key={`lane-${String(index)}`}
          className="vf-lane"
          mode={laneMode(branches, index)}
          id={`${id}:l${String(index)}`}
          parent={index === 0 ? inbound : `${id}:l${String(index - 1)}`}
          tile={false}
        />
      ))}
      {branches.map((branch, index) => (
        <div key={`branch-${String(index)}`} className={`vf-branch${labelled ? " labelled" : ""}`}>
          <Line
            className="vf-elbow"
            across
            mode={chainMode(branch.chain)}
            id={`${id}:e${String(index)}`}
            parent={`${id}:l${String(index)}`}
            tile={false}
          />
          {labelled ? (
            <span className="vf-rel">{RELATIONSHIP_LABELS[branch.relationship]}</span>
          ) : null}
          <Chain chain={branch.chain} ctx={ctx} inbound={`${id}:e${String(index)}`} />
        </div>
      ))}
    </div>
  );
}

function FlowProject({ ctx }: { ctx: Context }) {
  const { project } = ctx;
  const chains = flowChains(project);
  return (
    <li className="vf-project" data-tone={projectSummary(project, ctx.monitoring).tone}>
      <div className="vf-head">
        <Link to={`/projects/${project.id}`} className="vf-title-link">
          <SiteIcon icon={project.icon} />
          <span className="vf-title">
            <span className="vf-project-name">
              <span className="vf-project-label">{project.label}</span>
              <Chevron />
            </span>
            <span className="vf-repo">{project.repository}</span>
          </span>
        </Link>
        <ProjectState project={project} monitoring={ctx.monitoring} />
        {project.items.length === 0 && project.latestChange === null ? null : (
          <span className="vf-extras">
            <ProjectExtras project={project} />
          </span>
        )}
      </div>
      <div className="vf-tree">
        {chains.map((chain, index) => (
          <div key={chain.rows[0]?.id ?? `chain-${String(index)}`} className="vf-chain">
            <Chain chain={chain} ctx={ctx} inbound={null} />
          </div>
        ))}
      </div>
    </li>
  );
}

/**
 * The ecosystem on phones: each project as a column from its repository down to its endpoints,
 * splitting where a path does, with light running down the lines as on the canvas.
 */
export function FlowMap({
  projects,
  monitoring,
  dimmed = NONE,
  highlighted = NONE,
}: {
  projects: readonly TopologyProjectView[];
  /** Whether monitoring has checked recently, for the projects' states. */
  monitoring?: TopologyResponse["monitoring"] | undefined;
  dimmed?: ReadonlySet<string>;
  highlighted?: ReadonlySet<string>;
}) {
  const root = useRef<HTMLUListElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    let animations: Animation[] = [];
    let width = -1;
    let height = -1;
    const run = () => {
      layoutForks(element);
      for (const animation of animations) animation.cancel();
      animations = reducedMotion ? [] : startLight(element);
    };
    run();
    // Text reflowing moves the elbows, so lay out again whenever the map changes size.
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const box = entry.contentRect;
      if (box.width === width && box.height === height) return;
      width = box.width;
      height = box.height;
      run();
    });
    observer.observe(element);
    let mounted = true;
    void document.fonts.ready.then(() => {
      if (mounted) run();
    });
    return () => {
      mounted = false;
      observer.disconnect();
      for (const animation of animations) animation.cancel();
    };
  }, [projects, reducedMotion]);

  return (
    <ul ref={root} className="vf-projects" data-motion={reducedMotion ? "reduced" : "full"}>
      {projects.map((project) => (
        <FlowProject
          key={project.id}
          ctx={{ project, monitoring, dimmed, highlighted, animate: !reducedMotion }}
        />
      ))}
    </ul>
  );
}
