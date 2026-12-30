import { useEffect, useRef } from "react";
import type {
  DataCentreView,
  NodeDetailResponse,
  NodeProviderView,
  ProviderEventView,
  TopologyNodeView,
  TopologyProjectView,
} from "../../shared/api";
import { COMPONENT_STATE_WORDS, type ShownComponentState } from "../../shared/providers";
import { useApi, useNow } from "../api";
import { connectorFoot, DeliveryDetails } from "./DeliveryDetails";
import { StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import {
  deliveryWords,
  heartbeatOf,
  heartbeatStatus,
  scheduleWords,
} from "../topology/delivery-words";
import { heartbeatLink } from "../topology/node-link";
import { HeartIcon } from "../components/HeartIcon";
import { Link } from "react-router";
import { KIND_LABELS, LineText, logoFor, PlatformMark, platformOf } from "../topology/parts";
import {
  chipWords,
  clockOrDay,
  eventStatusLine,
  IMPACT_WORDS,
  providerLogo,
  PROVIDER_TONES,
} from "../topology/provider-words";
import { usePanelFocus } from "./panel-focus";
import { OffsiteLink } from "../components/OffsiteLink";

/** The heartbeats beneath a node, each opening its own panel. */
function Heartbeats({ node, now }: { node: TopologyNodeView; now: number }) {
  const heartbeats = node.attached.flatMap((item) => {
    const line = heartbeatOf(item);
    return line === null ? [] : [line];
  });
  if (heartbeats.length === 0) return null;
  return (
    <section aria-labelledby="nd-heartbeats">
      <h3 id="nd-heartbeats" className="nd-h">
        Heartbeats
      </h3>
      <ul className="nd-list">
        {heartbeats.map((line) => {
          const status = heartbeatStatus(line, now);
          return (
            <li key={line.id}>
              <Link to={heartbeatLink(line.id)} className="nd-li nd-hb" data-tone={status.tone}>
                <span className="nd-run-text">{line.label}</span>
                <span className="nd-run-meta">
                  <HeartIcon state={line.state} className="state-icon heart" />
                  {status.text}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StateLabel({ state }: { state: ShownComponentState }) {
  const tone = PROVIDER_TONES[state];
  return (
    <span className="state-word" data-tone={tone}>
      <StateIcon tone={tone} />
      {COMPONENT_STATE_WORDS[state]}
    </span>
  );
}

function OutLink({ href, children }: { href: string; children: string }) {
  return (
    <OffsiteLink className="nd-out" href={href}>
      {children}
      <svg
        viewBox="0 0 12 12"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" />
      </svg>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </OffsiteLink>
  );
}

/** One provider event, in the provider's own words. */
function ProviderEvent({ event, now }: { event: ProviderEventView; now: number }) {
  const impact = IMPACT_WORDS[event.impact];
  return (
    <div className="nd-event">
      <span className="nd-event-top">
        {impact === null ? null : <span className="nd-pill">{impact}</span>}
        <span>{eventStatusLine(event, now)}</span>
      </span>
      <span className="nd-event-title">{event.title}</span>
      {event.latestUpdate === null || event.latestUpdateAt === null ? null : (
        <p className="nd-update">
          Latest update, {clockOrDay(event.latestUpdateAt, now)}: “{event.latestUpdate}”
        </p>
      )}
    </div>
  );
}

/** A provider with something to report: its headline, then each open event, then a link. */
function ProviderReport({ view, now }: { view: NodeProviderView; now: number }) {
  const words = chipWords(view, now);
  const mark = providerLogo(view.mark);
  // An unread feed's events may be out of date, so none are shown.
  const events = view.state === "unknown" ? [] : view.events.slice(0, 3);
  return (
    <section
      className="nd-report"
      data-tone={PROVIDER_TONES[view.state]}
      aria-label={words.headline}
    >
      <h3 className="nd-headline">
        <svg viewBox="0 0 24 24" aria-hidden="true" style={{ fill: mark.color }}>
          <path d={mark.path} />
        </svg>
        {words.headline}
      </h3>
      {events.length === 0 && words.when !== null ? (
        <span className="nd-when">{words.when}</span>
      ) : null}
      {events.map((event) => (
        <ProviderEvent key={`${event.startedAt}-${event.title}`} event={event} now={now} />
      ))}
      <OutLink
        href={view.events[0]?.url ?? `https://${view.host}/`}
      >{`Open on ${view.host}`}</OutLink>
    </section>
  );
}

/** The data centres the topology names, each with any event on it in the provider's words. */
function DataCentres({ centres, now }: { centres: readonly DataCentreView[]; now: number }) {
  return (
    <section aria-labelledby="nd-dc">
      <h3 id="nd-dc" className="nd-h">
        Data centres
      </h3>
      <ul className="nd-list">
        {centres.map((centre) => (
          <li key={`${centre.provider}-${centre.code}`} className="nd-li">
            <span className="nd-place">
              {centre.name}
              {centre.events.map((event) => (
                <small key={event.title}>
                  {event.title} · {eventStatusLine(event, now)}
                </small>
              ))}
            </span>
            <StateLabel state={centre.state} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A delivery's schedules as the topology declares them: nothing reads whether they ran. */
function DeclaredSchedules({ node }: { node: TopologyNodeView }) {
  const schedules = node.attached.flatMap((item) => (item.kind === "schedule" ? [item] : []));
  if (schedules.length === 0) return null;
  return (
    <section aria-labelledby="nd-schedules-h">
      <h3 id="nd-schedules-h" className="nd-h">
        Schedules
      </h3>
      <ul className="nd-list">
        {schedules.map((schedule) => (
          <li key={schedule.id} className="nd-li">
            <span>{schedule.name}</span>
            <span className="nd-run-meta">{scheduleWords(schedule.cron, schedule.timezone)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A node's details over the Control Room: a side panel on wide screens and a sheet from the bottom
 * on phones. Its own status first, then what each provider it runs on reports, the components it
 * depends on and, for runtimes, the data centres the topology names. Escape, the close button or
 * the backdrop closes it.
 */
export function NodeDetails({
  node,
  fallbackStatus,
  dataCentres,
  refresh,
  project,
  onClose,
}: {
  node: TopologyNodeView;
  /** The node's project, whose latest change a panel can open. */
  project?: TopologyProjectView | undefined;
  /** Changes whenever the connector stores something new, so the details reload. */
  refresh: string | null | undefined;
  /** What "This node" says when no connector reads it. */
  fallbackStatus: string;
  dataCentres: readonly DataCentreView[];
  onClose: () => void;
}) {
  const now = useNow();
  const close = useRef<HTMLButtonElement>(null);
  const detail = useApi<NodeDetailResponse>(`/api/nodes/${encodeURIComponent(node.id)}`);
  const { reload } = detail;
  const seen = useRef(refresh);
  useEffect(() => {
    if (seen.current !== refresh) reload();
    seen.current = refresh;
  }, [refresh, reload]);
  usePanelFocus(close, onClose);

  if (node.kind === "endpoint") return null;
  const own = node.delivery === null ? null : deliveryWords(node.delivery, now);
  const reports = node.providerStatus.filter((view) => view.state !== "operational");
  const providers = new Set(node.providerStatus.map((view) => view.provider));
  const centres =
    node.kind === "runtime" ? dataCentres.filter((centre) => providers.has(centre.provider)) : [];

  return (
    <div className="nd-layer">
      <button
        type="button"
        className="nd-scrim"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="nd-panel" role="dialog" aria-modal="true" aria-labelledby="nd-name">
        <span className="nd-grab" aria-hidden="true" />
        <header className="nd-head">
          <PlatformMark logo={logoFor(node)} />
          <span className="nd-title">
            <span className="nd-kind">
              {KIND_LABELS[node.kind]} · {platformOf(node)}
            </span>
            <h2 id="nd-name">{node.label}</h2>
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
          {detail.data !== undefined &&
          (detail.data.delivery?.runs.length ?? 0) +
            (detail.data.repository === null ? 0 : 1) +
            (detail.data.runtime?.deployments.length ?? 0) +
            (detail.data.listing === null ? 0 : 1) >
            0 ? (
            <DeliveryDetails detail={detail.data} line={own} project={project} now={now} />
          ) : (
            <div className="nd-li nd-own">
              <span>This node</span>
              {own === null ? (
                <span className="state-word" data-tone="none">
                  <StateIcon tone="none" />
                  {fallbackStatus}
                </span>
              ) : (
                <span className="state-word nd-line" data-tone={own.tone}>
                  <StateIcon tone={own.tone} />
                  <span>
                    <LineText words={own} />
                  </span>
                </span>
              )}
            </div>
          )}
          <DeclaredSchedules node={node} />
          <Heartbeats node={node} now={now} />
          {reports.map((view) => (
            <ProviderReport key={view.provider} view={view} now={now} />
          ))}
          {node.providerStatus.length === 0 ? null : (
            <section aria-labelledby="nd-runs-on">
              <h3 id="nd-runs-on" className="nd-h">
                What it runs on
              </h3>
              <ul className="nd-list">
                {node.providerStatus.flatMap((view) =>
                  view.components.map((component) => {
                    const mark = providerLogo(view.mark);
                    return (
                      <li key={`${view.provider}-${component.name}`} className="nd-li">
                        <span className="nd-component">
                          <svg viewBox="0 0 24 24" aria-hidden="true" style={{ fill: mark.color }}>
                            <path d={mark.path} />
                          </svg>
                          {component.name}
                          <span className="visually-hidden">, {view.name}</span>
                        </span>
                        <StateLabel state={component.state} />
                      </li>
                    );
                  }),
                )}
              </ul>
            </section>
          )}
          {centres.length === 0 ? null : <DataCentres centres={centres} now={now} />}
        </div>
        {node.providerStatus.length === 0 && detail.data?.connector == null ? null : (
          <footer className="nd-foot">
            {detail.data === undefined ? null : (
              <span>{connectorFoot(detail.data.connector, now)}</span>
            )}
            {node.providerStatus.map((view) => (
              <span key={view.provider}>
                From {view.host}
                {view.readAt === null ? (
                  ", not read yet"
                ) : (
                  <>
                    , read <RelativeTime iso={view.readAt} />
                  </>
                )}
              </span>
            ))}
          </footer>
        )}
      </div>
    </div>
  );
}
