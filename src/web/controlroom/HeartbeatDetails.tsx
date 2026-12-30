import { useEffect, useRef } from "react";
import { Link } from "react-router";
import type {
  HeartbeatDetailResponse,
  TopologyProjectView,
  TopologyResponse,
} from "../../shared/api";
import { useApi, useNow } from "../api";
import { HeartIcon } from "../components/HeartIcon";
import { heartbeatStatus } from "../topology/delivery-words";
import { logoFor, PlatformMark } from "../topology/parts";
import { dayAndClock, lastReport, scheduleText } from "./heartbeat-words";
import { HeartbeatRuns } from "./HeartbeatRuns";
import { useHeartbeatParam } from "./ChangePanel";
import { ALERT_PHRASES } from "./status";
import { usePanelFocus } from "./panel-focus";

/**
 * A heartbeat's details over the Control Room: its newest run and any open incident, its schedule,
 * its last runs and who reports them. It reads again whenever a cycle completes.
 */
export function HeartbeatDetails({
  id,
  projects,
  refresh,
  onClose,
}: {
  id: string;
  projects: readonly TopologyProjectView[];
  /** Changes whenever a cycle completes, so the details reload. */
  refresh: string | null | undefined;
  onClose: () => void;
}) {
  const now = useNow();
  const close = useRef<HTMLButtonElement>(null);
  const detail = useApi<HeartbeatDetailResponse>(`/api/heartbeats/${encodeURIComponent(id)}`);
  const { reload, data } = detail;
  const seen = useRef(refresh);
  useEffect(() => {
    if (seen.current !== refresh) reload();
    seen.current = refresh;
  }, [refresh, reload]);
  usePanelFocus(close, onClose);

  const node = projects
    .flatMap((project) => project.nodes)
    .find((candidate) => candidate.id === data?.node);
  const line = data === undefined ? null : heartbeatStatus(data.line, now);
  const why =
    data?.line.state === "missed"
      ? `nothing reported in ${String(data.graceMinutes)} min`
      : data?.line.state === "failed"
        ? "reported a failure"
        : null;

  return (
    <div className="nd-layer">
      <button
        type="button"
        className="nd-scrim"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="nd-panel" role="dialog" aria-modal="true" aria-labelledby="hb-name">
        <span className="nd-grab" aria-hidden="true" />
        <header className="nd-head">
          {node === undefined ? (
            <span className="tn-logo" aria-hidden="true" />
          ) : (
            <PlatformMark logo={logoFor(node)} />
          )}
          <span className="nd-title">
            <span className="nd-kind">
              Heartbeat{data === undefined ? "" : ` · ${node?.label ?? data.projectLabel}`}
            </span>
            <h2 id="hb-name">{data?.label ?? id}</h2>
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
          {detail.status === "error" ? (
            <p className="hb-summary">
              {detail.error === "not_found"
                ? "This heartbeat is no longer in the topology."
                : "Couldn’t load this heartbeat."}
            </p>
          ) : null}
          {data === undefined || line === null ? null : (
            <>
              <div className="nd-li nd-own hb-own">
                <span>This heartbeat</span>
                <span className="state-word nd-line" data-tone={line.tone}>
                  <HeartIcon state={data.line.state} className="state-icon heart" />
                  <span>{why === null ? line.text : `${line.text} · ${why}`}</span>
                </span>
              </div>
              {data.incident === null ? null : (
                <Link to={`/incidents/${data.incident.id}`} className="hb-incident">
                  <span className="hb-incident-dot" aria-hidden="true" />
                  <span>
                    <strong>Incident open</strong> · {ALERT_PHRASES[data.incident.alert]}
                  </span>
                  <span className="hb-incident-go" aria-hidden="true">
                    →
                  </span>
                </Link>
              )}

              <section aria-labelledby="hb-schedule-h">
                <h3 id="hb-schedule-h" className="nd-h">
                  Schedule
                </h3>
                <ul className="nd-list">
                  <li className="nd-li">
                    {data.cron === null ? (
                      <span>{scheduleText(data)}</span>
                    ) : (
                      <>
                        <span className="hb-cron">{data.cron}</span>
                        <span className="nd-run-meta">{scheduleText(data)}</span>
                      </>
                    )}
                  </li>
                  {data.nextDue === null ? null : (
                    <li className="nd-li">
                      <span>Next due</span>
                      <span className="nd-run-meta">{dayAndClock(data.nextDue, now)}</span>
                    </li>
                  )}
                  <li className="nd-li">
                    <span>Allowed to report</span>
                    <span className="nd-run-meta">
                      {String(data.graceMinutes)} min after it’s due
                    </span>
                  </li>
                </ul>
              </section>

              <section aria-labelledby="hb-runs-h">
                <h3 id="hb-runs-h" className="nd-h">
                  History
                </h3>
                <HeartbeatRuns runs={data.runs} now={now} />
              </section>

              <section aria-labelledby="hb-reporter-h">
                <h3 id="hb-reporter-h" className="nd-h">
                  Reported by
                </h3>
                <ul className="nd-list">
                  <li className="nd-li">
                    <span className="hb-cron">{data.reporter.id}</span>
                    <span className="nd-run-meta">{data.reporter.label}</span>
                  </li>
                  <li className="nd-li">
                    <span>Last report</span>
                    <span className="nd-run-meta">{lastReport(data.runs, now)}</span>
                  </li>
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A heartbeat's panel over any page, from `?heartbeat=`, so it opens where it was clicked. Pages
 * without the topology to hand read it for the node's mark and name.
 */
export function HeartbeatPanelOverPage({
  projects,
}: {
  /** The page's topology, when it has one. */
  projects?: readonly TopologyProjectView[];
}) {
  const { heartbeat, close } = useHeartbeatParam();
  if (heartbeat === null) return null;
  return projects === undefined ? (
    <WithTopology key={heartbeat} id={heartbeat} onClose={close} />
  ) : (
    <HeartbeatDetails
      key={heartbeat}
      id={heartbeat}
      projects={projects}
      refresh={undefined}
      onClose={close}
    />
  );
}

function WithTopology({ id, onClose }: { id: string; onClose: () => void }) {
  const topology = useApi<TopologyResponse>("/api/topology");
  return (
    <HeartbeatDetails
      id={id}
      projects={topology.data?.projects ?? []}
      refresh={undefined}
      onClose={onClose}
    />
  );
}
