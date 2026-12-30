import type { IncidentDeploysView, IncidentProvidersView, IncidentSummary } from "../../shared/api";
import { DeployOverlap } from "./DeployOverlap";
import { StateIcon } from "../components/StateIcon";
import { brandStyle } from "../topology/logos";
import { IMPACT_WORDS, providerLogo } from "../topology/provider-words";
import {
  checkedText,
  eventRelation,
  eventSpan,
  eventWhere,
  gapTexts,
  nothingReported,
  overlapBars,
} from "./provider-overlap";
import { OffsiteLink } from "../components/OffsiteLink";

const pct = (value: number) => `${value.toFixed(2)}%`;

/**
 * "Happening at the same time": provider events on something the endpoint runs on that overlapped
 * the incident, each with a small chart of the two spans. Overlap, not proof: the page says what
 * happened when and leaves the conclusion to the reader. It also says what it checked, and why that
 * check is incomplete when it is.
 */
export function ProviderOverlap({
  view,
  deploys,
  incident,
  where = "this endpoint’s path",
  now,
}: {
  view: IncidentProvidersView | null;
  deploys: IncidentDeploysView | null;
  incident: Pick<IncidentSummary, "openedAt" | "recoveredAt">;
  /** What was looked at: "this endpoint’s path", "what this heartbeat runs on". */
  where?: string;
  now: number;
}) {
  const checked = view === null ? null : checkedText(view);
  const gaps = view === null ? [] : gapTexts(view, now);
  const nothing = view !== null && nothingReported(view);
  return (
    <section className="overlap" aria-labelledby="overlap-heading">
      <div className="overlap-head">
        <h3 id="overlap-heading">Happening at the same time</h3>
        <span className="card-note">
          {deploys === null
            ? `Provider events on ${where}`
            : `Deploys and provider events on ${where}`}
        </span>
      </div>
      {deploys === null ? null : (
        <DeployOverlap view={deploys} incident={incident} where={where} now={now} />
      )}
      {nothing ? (
        <p className="overlap-none">
          <StateIcon tone="operational" />
          <span>
            No provider reported a problem on {where} at the time.
            {checked === null ? null : ` ${checked}`}
          </span>
        </p>
      ) : null}
      {view === null || view.events.length === 0 ? null : (
        <ul className="overlap-list" aria-label="Provider events">
          {view.events.map((event) => {
            const mark = providerLogo(event.mark);
            const bars = overlapBars(event, incident, now);
            const impact = IMPACT_WORDS[event.impact];
            return (
              <li
                key={`${event.provider}-${event.startedAt}-${event.title}`}
                className="overlap-event"
                data-kind={event.kind}
                style={brandStyle(mark)}
              >
                <span className="overlap-logo" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d={mark.path} />
                  </svg>
                </span>
                <span className="overlap-text">
                  <strong>{event.title}</strong>
                  <span className="overlap-meta">
                    <span>{eventWhere(event)}</span>
                    {impact === null ? null : <span className="overlap-impact">{impact}</span>}
                    <span className="mono">{eventSpan(event, now)}</span>
                    {event.url === null ? null : (
                      <OffsiteLink href={event.url}>
                        {event.host}
                        <span className="visually-hidden"> (opens in a new tab)</span>
                      </OffsiteLink>
                    )}
                  </span>
                </span>
                <span className="overlap-when">
                  <span className="overlap-bars" aria-hidden="true">
                    <i
                      className="bar-provider"
                      style={{ left: pct(bars.provider.left), width: pct(bars.provider.width) }}
                    />
                    <i
                      className="bar-incident"
                      style={{ left: pct(bars.incident.left), width: pct(bars.incident.width) }}
                    />
                  </span>
                  <span className="overlap-key" aria-hidden="true">
                    <span>
                      <i className="key-provider" />
                      {event.name}
                    </span>
                    <span>
                      <i className="key-incident" />
                      This incident
                    </span>
                  </span>
                  <span className="overlap-relation">
                    {eventRelation(event, incident.openedAt)}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {gaps.map((text) => (
        <p key={text} className="overlap-note">
          {text}
        </p>
      ))}
      {nothing || checked === null ? null : <p className="overlap-note">{checked}</p>}
    </section>
  );
}
