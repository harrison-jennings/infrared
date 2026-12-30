import { Link } from "react-router";
import type { IncidentsResponse, IncidentSummary, TopologyProjectView } from "../../shared/api";
import { useNow } from "../api";
import { SiteIcon } from "../components/SiteIcon";
import { DrillTag } from "../components/DrillTag";
import { HeartIcon } from "../components/HeartIcon";
import { StateIcon } from "../components/StateIcon";
import { incidentHeart } from "../incidents/heartbeat-incident";
import { MailIcon } from "../incidents/MailState";
import { formatDuration, formatRelative, REASON_LABELS } from "../format";
import { ALERT_PHRASES, monitorNames, stopwatch } from "./status";

const RECOVERIES_SHOWN = 3;
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function Arrow() {
  return (
    <svg
      className="incident-go"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

/**
 * An incident's tile: its project's site icon, or for a heartbeat's, a heart, missed or failed
 * while open.
 */
function IncidentIcon({ incident, icon }: { incident: IncidentSummary; icon: string | null }) {
  if (incident.kind === "monitor") return <SiteIcon icon={icon} />;
  const state = incidentHeart(incident);
  return (
    <span className="site-icon hb-tile" data-heart={state}>
      <HeartIcon state={state} />
    </span>
  );
}

/** Why an open incident opened: a monitor's reason, or a heartbeat's run, "Missed 3:17 am". */
function openReason(incident: IncidentSummary): string {
  if (incident.kind === "monitor") return REASON_LABELS[incident.openingReason];
  const due = CLOCK.format(new Date(Date.parse(incident.openingRunId)));
  return incident.openingReason === "reported_failure" ? `Failed ${due}` : `Missed ${due}`;
}

/** Looks up each monitor's endpoint name and its project's site icon from the topology. */
function useLookups(projects: readonly TopologyProjectView[]) {
  const names = monitorNames(projects);
  const icons = new Map<string, string | null>();
  for (const project of projects) {
    for (const node of project.nodes) {
      if (node.kind === "endpoint" && node.monitor !== undefined)
        icons.set(node.monitor, project.icon);
    }
  }
  return {
    name: (incident: IncidentSummary) => names.get(incident.monitorId) ?? incident.monitorLabel,
    icon: (incident: IncidentSummary) => icons.get(incident.monitorId) ?? null,
  };
}

/** Open incidents as cards with a running clock, beside the most recent recoveries. */
export function IncidentCards({
  data,
  projects,
}: {
  data: IncidentsResponse;
  projects: readonly TopologyProjectView[];
}) {
  const now = useNow(1000);
  const { name, icon } = useLookups(projects);
  const latest = data.recovered[0];

  return (
    <div className="incident-columns">
      <section aria-labelledby="open-heading">
        <div className="section-head">
          <h2 id="open-heading">Open incidents</h2>
          {data.open.length > 0 ? (
            <span className="section-count">{data.open.length} open</span>
          ) : null}
        </div>
        {data.open.length === 0 ? (
          <p className="incident-empty">
            <StateIcon tone="operational" />
            <span>
              <strong>No open incidents.</strong>{" "}
              {latest?.recoveredAt == null
                ? "None on record yet."
                : `The last one recovered ${formatRelative(latest.recoveredAt, now)}.`}
            </span>
          </p>
        ) : (
          <ul className="incident-cards">
            {data.open.map((incident) => (
              <li key={incident.id}>
                <Link to={`/incidents/${incident.id}`} className="incident-card" data-tone="outage">
                  <IncidentIcon incident={incident} icon={icon(incident)} />
                  <span className="incident-main">
                    <span className="incident-title" data-kind={incident.kind}>
                      {name(incident)}
                      {incident.drill ? <DrillTag /> : null}
                    </span>
                    <span className="incident-meta">
                      <span className="incident-reason">
                        <StateIcon tone="outage" />
                        {openReason(incident)}
                      </span>
                      <span>opened {CLOCK.format(new Date(incident.openedAt))}</span>
                      <span className="incident-alert" data-alert={incident.alert}>
                        <MailIcon state={incident.alert} />
                        {ALERT_PHRASES[incident.alert]}
                      </span>
                    </span>
                  </span>
                  <span className="incident-timer">
                    <span className="incident-clock">
                      {stopwatch(now - Date.parse(incident.openedAt))}
                    </span>
                    <span className="incident-timer-label">Open for</span>
                  </span>
                  <Arrow />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="recoveries-heading">
        <div className="section-head">
          <h2 id="recoveries-heading">Recent recoveries</h2>
          <Link to="/incidents" className="section-link">
            All incidents
          </Link>
        </div>
        {data.recovered.length === 0 ? (
          <p className="incident-empty">
            <span>No recoveries yet.</span>
          </p>
        ) : (
          <ul className="incident-cards">
            {data.recovered.slice(0, RECOVERIES_SHOWN).map((incident) => (
              <li key={incident.id}>
                <Link
                  to={`/incidents/${incident.id}`}
                  className="incident-card"
                  data-tone="recovered"
                >
                  <IncidentIcon incident={incident} icon={icon(incident)} />
                  <span className="incident-main">
                    <span className="incident-title" data-kind={incident.kind}>
                      {name(incident)}
                      {incident.drill ? <DrillTag /> : null}
                    </span>
                    <span className="incident-meta">
                      <span>{REASON_LABELS[incident.openingReason]}</span>
                      {incident.recoveredAt === null ? null : (
                        <span>
                          lasted {formatDuration(incident.openedAt, incident.recoveredAt)}
                        </span>
                      )}
                    </span>
                  </span>
                  {incident.recoveredAt === null ? null : (
                    <span className="incident-when">
                      recovered
                      <br />
                      {formatRelative(incident.recoveredAt, now)}
                    </span>
                  )}
                  <Arrow />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
