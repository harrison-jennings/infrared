import { type ReactNode, useRef } from "react";
import { Link } from "react-router";
import type {
  ChangeDetailResponse,
  ChangeNodeView,
  ChangeStages,
  RunView,
  TopologyProjectView,
} from "../../shared/api";
import type { ApiState } from "../api";
import { useNow } from "../api";
import { StateIcon } from "../components/StateIcon";
import {
  firstCheckWords,
  listingPartWords,
  liveWords,
  publishedWords,
  runStage,
  runTone,
  shortSha,
  STAGE_WORDS,
  ciStageWord,
  stageList,
  versionMeta,
  versionStageWord,
} from "../topology/delivery-words";
import { nodeLink } from "../topology/node-link";
import { KIND_LABELS, logoFor, PlatformMark, platformOf } from "../topology/parts";
import { clockOrDay } from "../topology/provider-words";
import { connectorFoot } from "./DeliveryDetails";
import { usePanelFocus } from "./panel-focus";
import { OffsiteLink } from "../components/OffsiteLink";

const STAGE_TONES = {
  passed: "operational",
  failed: "failed",
  running: "running",
  waiting: "queued",
  skipped: "cancelled",
  "not-run": "none",
} as const;

/** A run as a row: its icon, name and stage. */
function Row({ tone, name, stage }: { tone: string; name: ReactNode; stage: string }) {
  return (
    <li className="nd-row" data-tone={tone}>
      <StateIcon tone={tone as Parameters<typeof StateIcon>[0]["tone"]} />
      <span className="nd-row-name">{name}</span>
      <span className="nd-row-stage">{stage}</span>
    </li>
  );
}

/** A delivery's run by its reference, "Build 17f71da7" or "Run #182"; else its name. */
function referenceName(run: RunView): string {
  if (run.reference === null) return run.name;
  return `${run.reference.kind === "build" ? "Build" : "Run"} ${run.reference.id}`;
}

/** One node's part, under its kind, platform and name; its name opens its own panel. */
function NodeGroup({
  part,
  project,
  stages,
  branch,
  now,
  nodePathname,
}: {
  part: ChangeNodeView;
  project: TopologyProjectView | undefined;
  stages: ChangeStages;
  /** The commit's branch, for "Not run on main". */
  branch: string | null;
  now: number;
  nodePathname: string | undefined;
}) {
  const node = project?.nodes.find((candidate) => candidate.id === part.node);
  // A delivery that publishes listings belongs to the release stage, not the deploy stage.
  const publishes =
    project?.edges.some((edge) => edge.from === part.node && edge.relationship === "publishes") ??
    false;
  const kind =
    node === undefined
      ? null
      : `${KIND_LABELS[node.kind]} · ${node.kind === "endpoint" ? "infrared" : platformOf(node)}`;
  return (
    <section className="ch-group" aria-label={part.label}>
      <div className="ch-group-head">
        {node === undefined || node.kind === "endpoint" ? null : (
          <PlatformMark logo={logoFor(node)} />
        )}
        <span className="ch-group-title">
          {kind === null ? null : <span className="nd-kind">{kind}</span>}
          {node === undefined || node.kind === "endpoint" ? (
            <span className="ch-group-name">{part.label}</span>
          ) : (
            <Link
              to={
                nodePathname === undefined
                  ? nodeLink(node.id)
                  : { pathname: nodePathname, ...nodeLink(node.id) }
              }
              className="ch-group-name"
            >
              {part.label}
            </Link>
          )}
        </span>
      </div>
      <ul className="nd-rows">
        {part.kind === "repository" ? (
          part.runs.length === 0 ? (
            <Row tone="none" name="CI" stage={ciStageWord("not-run", branch)} />
          ) : (
            part.runs.map((run) => (
              <Row
                key={run.id}
                tone={runTone(run.state)}
                name={run.name}
                stage={runStage(run, now)}
              />
            ))
          )
        ) : part.kind === "delivery" ? (
          part.run === null ? (
            (publishes ? stages.release : stages.deploy) === "waiting" ||
            (publishes ? stages.release : stages.deploy) === "running" ? (
              <Row tone="queued" name={publishes ? "Release" : "Deploy"} stage="Waiting" />
            ) : (
              <Row tone="cancelled" name={publishes ? "Release" : "Deploy"} stage="Skipped" />
            )
          ) : (
            <Row
              tone={runTone(part.run.state)}
              name={referenceName(part.run)}
              stage={
                part.run.endedAt === null
                  ? runStage(part.run, now)
                  : `${runStage(part.run, now)} · ${clockOrDay(part.run.endedAt, now)}`
              }
            />
          )
        ) : part.kind === "runtime" ? (
          <Row
            tone={part.deployedAt !== null ? "operational" : part.waiting ? "queued" : "cancelled"}
            name={part.version === null ? "Version" : `Version ${versionMeta(part.version, null)}`}
            stage={
              part.deployedAt !== null
                ? `Deployed ${clockOrDay(part.deployedAt, now)}`
                : part.waiting
                  ? "Waiting"
                  : "No new version"
            }
          />
        ) : part.kind === "listing" ? (
          <Row
            tone={part.listed ? "operational" : part.waiting ? "queued" : "attention"}
            name={part.version ?? "Release"}
            stage={listingPartWords(part)}
          />
        ) : (
          <Row
            tone={
              part.firstCheck === null
                ? part.waiting
                  ? "queued"
                  : "cancelled"
                : part.firstCheck.outcome === "success"
                  ? "operational"
                  : "failed"
            }
            name="First check after deploy"
            stage={firstCheckWords(part.firstCheck, part.waiting)}
          />
        )}
      </ul>
    </section>
  );
}

/**
 * A change's panel over a page: one commit's journey across its project's systems, grouped by
 * node, from what the connector stored and infrared's own checks. Escape, the close button or the
 * backdrop closes it. A node's name opens its panel on the page at `nodePathname` (this page when
 * unset), since only the Control Room shows node panels.
 */
export function ChangeDetails({
  change,
  project,
  nodePathname,
  onClose,
}: {
  change: ApiState<ChangeDetailResponse>;
  project: TopologyProjectView | undefined;
  nodePathname?: string | undefined;
  onClose: () => void;
}) {
  const now = useNow();
  const close = useRef<HTMLButtonElement>(null);
  usePanelFocus(close, onClose);

  const data = change.data;
  const foot = data === undefined ? null : connectorFoot(data.connector, now);
  return (
    <div className="nd-layer">
      <button
        type="button"
        className="nd-scrim"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="nd-panel" role="dialog" aria-modal="true" aria-labelledby="ch-name">
        <span className="nd-grab" aria-hidden="true" />
        <header className="nd-head">
          <span className="nd-title">
            <span className="nd-kind">Commit · {project?.label ?? data?.project.label ?? ""}</span>
            <h2 id="ch-name" className="sha">
              {data === undefined ? "" : shortSha(data.sha)}
            </h2>
          </span>
          <button
            ref={close}
            type="button"
            className="nd-close"
            aria-label="Close"
            onClick={onClose}
          >
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </header>
        <div className="nd-body">
          {data === undefined ? (
            change.status === "error" ? (
              <p className="muted">This commit couldn’t be loaded.</p>
            ) : null
          ) : (
            <>
              <section className="ch-summary" aria-label="Summary">
                {data.live.of === 0 ? null : (
                  <p
                    className="ch-live"
                    data-live={data.live.serving === data.live.of || undefined}
                  >
                    {liveWords(data.live)}
                  </p>
                )}
                {data.published.of === 0 ? null : (
                  <p
                    className="ch-live"
                    data-live={data.published.listed === data.published.of || undefined}
                    data-tone={
                      data.published.listed === data.published.of ? undefined : "attention"
                    }
                  >
                    {publishedWords(data.published)}
                  </p>
                )}
                {data.message === null ? null : <p className="nd-msg">{data.message}</p>}
                <p className="ch-meta">
                  {[
                    data.author,
                    data.branch,
                    data.committedAt === null ? null : clockOrDay(data.committedAt, now),
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </p>
                <ul className="ch-stages" aria-label="Stages">
                  {stageList(data.stages).map((stage) => (
                    <li key={stage.name} data-tone={STAGE_TONES[stage.state]}>
                      <StateIcon tone={STAGE_TONES[stage.state]} />
                      <span>{stage.name}</span>
                      <b>
                        {stage.name === "Version"
                          ? versionStageWord(data.stages)
                          : stage.name === "CI"
                            ? ciStageWord(stage.state, data.branch)
                            : STAGE_WORDS[stage.state]}
                      </b>
                    </li>
                  ))}
                </ul>
              </section>
              {data.nodes.length === 0 ? null : (
                <section aria-labelledby="ch-nodes-h">
                  <h3 id="ch-nodes-h" className="nd-h">
                    By node
                  </h3>
                  <div className="nd-stack">
                    {data.nodes.map((part) => (
                      <NodeGroup
                        key={`${part.kind}-${part.node}`}
                        part={part}
                        project={project}
                        stages={data.stages}
                        branch={data.branch}
                        now={now}
                        nodePathname={nodePathname}
                      />
                    ))}
                  </div>
                </section>
              )}
              <OffsiteLink className="nd-btn ch-commit" href={data.url}>
                View commit on GitHub
                <span className="visually-hidden"> (opens in a new tab)</span>
              </OffsiteLink>
            </>
          )}
        </div>
        {foot === null ? null : (
          <footer className="nd-foot">
            <span>
              {data?.nodes.some((part) => part.kind === "listing") === true
                ? "Joined by commit and release"
                : "Joined by commit"}{" "}
              · {foot}
            </span>
          </footer>
        )}
      </div>
    </div>
  );
}
