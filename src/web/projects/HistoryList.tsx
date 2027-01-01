import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import type { HistoryRange, ProjectHistoryResponse } from "../../shared/api";
import { HeartIcon } from "../components/HeartIcon";
import { StateIcon } from "../components/StateIcon";
import { REASON_LABELS } from "../format";
import { deployTitle, previousText } from "../incidents/deploy-overlap";
import { durationText } from "../incidents/format";
import { heartbeatReason } from "../incidents/heartbeat-incident";
import { STATUS_WORDS } from "../incidents/updates";
import { shortSha, shortVersion, stageList, STAGE_WORDS } from "../topology/delivery-words";
import { brandStyle, LOGOS, MARKETPLACE_LOGOS } from "../topology/logos";
import { changeLink, heartbeatLink } from "../topology/node-link";
import { LogoSvg } from "../topology/parts";
import { IMPACT_WORDS, providerLogo } from "../topology/provider-words";
import {
  dayHeading,
  entryKinds,
  groupByDay,
  HEARTBEAT_CONTEXT,
  heartbeatDid,
  heartbeatIncidentTitle,
  HISTORY_KINDS,
  type HistoryEntry,
  type HistoryKind,
  KIND_WORDS,
  kindCounts,
  secondsText,
} from "./history";
import { OffsiteLink } from "../components/OffsiteLink";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY_CLOCK = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "commits", "commits or deploys", "commits, deploys or incidents". */
function listText(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1) ?? ""}`;
}

/** Days shown before "Show earlier days". */
const DAYS_SHOWN = 30;

const STAGE_TONES = {
  passed: "operational",
  failed: "failed",
  running: "running",
  waiting: "queued",
  skipped: "cancelled",
  "not-run": "none",
} as const;

const RANGE_DAYS: Record<HistoryRange, number> = { "7d": 7, "30d": 30, "90d": 90 };

/** "6:21 AM to 6:59 AM", naming the end's day when it's another day; "since 6:21 AM" while open. */
function spanText(from: string, to: string | null): string {
  if (to === null) return `since ${CLOCK.format(Date.parse(from))}`;
  const start = new Date(from);
  const end = new Date(to);
  const sameDay = start.toDateString() === end.toDateString();
  return `${CLOCK.format(start)} to ${sameDay ? CLOCK.format(end) : DAY_CLOCK.format(end)}`;
}

function Glyph({ name }: { name: "commit" | "tag" | "rollback" | "wrench" | "outage" }) {
  const paths: Record<typeof name, ReactNode> = {
    commit: (
      <>
        <circle cx="8" cy="8" r="2.6" />
        <path d="M1.5 8h3.9M10.6 8h3.9" />
      </>
    ),
    tag: (
      <>
        <path d="M2.2 2.2h5.3l6.3 6.3-5.3 5.3-6.3-6.3z" />
        <circle cx="5.4" cy="5.4" r="1" />
      </>
    ),
    rollback: (
      <>
        <path d="M5.5 3.5L2.5 6.5l3 3" />
        <path d="M2.5 6.5h7a4 4 0 0 1 0 8H7" />
      </>
    ),
    wrench: (
      <path d="M10.2 2.1a3.4 3.4 0 0 0-3.9 4.6L2 11a1.4 1.4 0 0 0 2 2l4.3-4.3a3.4 3.4 0 0 0 4.6-3.9l-2 2-1.9-.4-.4-1.9z" />
    ),
    outage: (
      <>
        <path d="M8 2.1l6.3 11.2H1.7z" />
        <path d="M8 6.6v3.1M8 11.5v.05" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

/** One row's frame: when it began, its mark, what happened, and its figure and link. */
function Row({
  at,
  tone,
  mark,
  title,
  meta,
  extra,
  side,
}: {
  at: string;
  tone?: string | undefined;
  mark: ReactNode;
  title: ReactNode;
  meta: ReactNode;
  extra?: ReactNode;
  side?: ReactNode;
}) {
  return (
    <li className="hrow" data-tone={tone}>
      <span className="hrow-time">{CLOCK.format(Date.parse(at))}</span>
      <span className="hrow-mark" data-tone={tone}>
        {mark}
      </span>
      <div className="hrow-main">
        <p className="hrow-title">{title}</p>
        <p className="hrow-meta">{meta}</p>
        {extra}
      </div>
      {side === undefined ? null : <div className="hrow-side">{side}</div>}
    </li>
  );
}

function EntryRow({ entry, project, now }: { entry: HistoryEntry; project: string; now: number }) {
  switch (entry.type) {
    case "commit": {
      const { commit } = entry;
      const failed = commit.failed;
      return (
        <Row
          at={entry.at}
          tone={failed === null ? undefined : "failed"}
          mark={<Glyph name="commit" />}
          title={
            <>
              {commit.message ?? shortSha(commit.sha)}
              {commit.message === null ? null : <span className="sha">{shortSha(commit.sha)}</span>}
            </>
          }
          meta={
            <>
              {commit.author === null ? null : <span>{commit.author}</span>}
              {failed?.keptServing == null ? null : (
                <span>
                  Kept serving <span className="sha">{shortSha(failed.keptServing)}</span>
                </span>
              )}
            </>
          }
          extra={
            <ul className="hrow-stages" aria-label="Stages">
              {stageList(commit.stages).map((stage) => (
                <li key={stage.name} data-state={stage.state}>
                  <StateIcon tone={STAGE_TONES[stage.state]} />
                  {stage.name}
                  {stage.state === "failed" ? (
                    " failed"
                  ) : (
                    <span className="visually-hidden">
                      : {STAGE_WORDS[stage.state].toLowerCase()}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          }
          side={
            <>
              {commit.liveAt !== null ? (
                <span className="hrow-value" data-tone="operational">
                  Live in{" "}
                  {secondsText((Date.parse(commit.liveAt) - Date.parse(commit.committedAt)) / 1000)}
                </span>
              ) : failed !== null ? (
                <span className="hrow-value" data-tone="failed">
                  {failed.run.reference === null
                    ? `${failed.label} failed`
                    : `${failed.run.reference.kind === "build" ? "Build" : "Run"} ${failed.run.reference.id} failed`}
                </span>
              ) : null}
              <Link
                className="nd-btn"
                to={changeLink(project, commit.sha)}
                preventScrollReset
                aria-label={`Details of commit ${shortSha(commit.sha)}`}
              >
                Details
              </Link>
            </>
          }
        />
      );
    }
    case "outside": {
      const deploy = { kind: "deployment" as const, ...entry.outside };
      const title = deployTitle(deploy);
      const previous = previousText(deploy, now);
      const version = entry.outside.deployment.versions[0];
      return (
        <Row
          at={entry.at}
          tone="deploy"
          mark={<Glyph name="rollback" />}
          title={
            <>
              {title.lead}
              {title.ref === "" ? null : <span className="sha">{title.ref}</span>}
            </>
          }
          meta={
            <>
              <span>Cloudflare Workers</span>
              {version === undefined ? null : (
                <span>
                  Version <span className="sha">{shortVersion(version.version)}</span>
                </span>
              )}
              {previous === null ? null : <span>{previous}</span>}
            </>
          }
        />
      );
    }
    case "incident": {
      const { incident } = entry;
      const name = incident.host ?? incident.monitorLabel;
      const heartbeat = incident.kind === "heartbeat";
      const minutes =
        ((incident.recoveredAt === null ? now : Date.parse(incident.recoveredAt)) -
          Date.parse(incident.openedAt)) /
        60_000;
      const deploys = incident.deploysOnPath;
      return (
        <Row
          at={entry.at}
          tone="outage"
          mark={
            heartbeat ? (
              <HeartIcon
                state={incident.openingReason === "reported_failure" ? "failed" : "missed"}
              />
            ) : (
              <Glyph name="outage" />
            )
          }
          title={
            heartbeat
              ? heartbeatIncidentTitle(incident, minutes)
              : incident.recoveredAt === null
                ? `${name} is down`
                : `${name} was down for ${durationText(minutes)}`
          }
          meta={
            <>
              <span>
                {heartbeat ? heartbeatReason(incident) : REASON_LABELS[incident.openingReason]}
              </span>
              <span className="mono">{spanText(incident.openedAt, incident.recoveredAt)}</span>
              <span>
                {deploys === 0
                  ? "No deploys on its path at the time"
                  : `${String(deploys)} ${deploys === 1 ? "deploy" : "deploys"} on its path at the time`}
              </span>
            </>
          }
          extra={
            incident.latestUpdate === null ? null : (
              <p className="hrow-quote">
                <strong data-tone={incident.latestUpdate.status}>
                  {STATUS_WORDS[incident.latestUpdate.status].label}
                </strong>{" "}
                {incident.latestUpdate.message}
              </p>
            )
          }
          side={
            <Link className="nd-btn" to={`/incidents/${incident.id}`}>
              Open incident
            </Link>
          }
        />
      );
    }
    case "release": {
      const { release } = entry;
      const listed = release.listings.filter((listing) => listing.listed).length;
      return (
        <Row
          at={entry.at}
          mark={<Glyph name="tag" />}
          title={`Released ${release.tag}`}
          meta={
            release.run === null ? null : (
              <span>
                By {release.run.name}
                {release.run.reference === null
                  ? ""
                  : ` · ${release.run.reference.kind === "build" ? "Build" : "Run"} ${release.run.reference.id}`}
              </span>
            )
          }
          extra={
            release.listings.length === 0 ? null : (
              <ul className="hrow-listings">
                {release.listings.map((listing) => {
                  const logo = LOGOS[MARKETPLACE_LOGOS[listing.marketplace]];
                  return (
                    <li key={listing.node}>
                      <span className="hrow-logo" style={brandStyle(logo)}>
                        <LogoSvg mark={logo} />
                      </span>
                      {logo.title}
                      <span data-tone={listing.listed ? "operational" : undefined}>
                        {listing.listed
                          ? listing.at === null
                            ? "Listed"
                            : `Live at ${CLOCK.format(Date.parse(listing.at))}`
                          : "Not listed yet"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )
          }
          side={
            <>
              {release.listings.length === 0 ? null : (
                <span
                  className="hrow-value"
                  data-tone={listed === release.listings.length ? "operational" : undefined}
                >
                  On {listed} of {release.listings.length} listings
                </span>
              )}
              {release.url === null ? null : (
                <OffsiteLink className="nd-btn" href={release.url}>
                  Release notes
                  <span className="visually-hidden"> (opens in a new tab)</span>
                </OffsiteLink>
              )}
            </>
          }
        />
      );
    }
    case "provider": {
      const { event } = entry;
      const logo = providerLogo(event.mark);
      const impact = IMPACT_WORDS[event.impact];
      return (
        <Row
          at={entry.at}
          mark={
            <span className="hrow-logo" style={brandStyle(logo)}>
              <LogoSvg mark={logo} />
            </span>
          }
          title={`${event.name} reported “${event.title}”`}
          meta={
            <>
              {impact === null ? null : <span data-tone={event.impact}>{impact}</span>}
              <span className="mono">{spanText(event.startedAt, event.endedAt)}</span>
              <span>{event.pathComponents.join(", ")}, on this project’s path</span>
            </>
          }
          side={
            event.url === null ? null : (
              <OffsiteLink className="nd-btn" href={event.url}>
                {event.host}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </OffsiteLink>
            )
          }
        />
      );
    }
    case "scheduled": {
      const { run } = entry.scheduled;
      return (
        <Row
          at={entry.at}
          tone="failed"
          mark={
            <span className="hrow-logo" style={brandStyle(LOGOS.actions)}>
              <LogoSvg mark={LOGOS.actions} />
            </span>
          }
          title={`${run.name} failed`}
          meta={
            <>
              <span>
                {run.byHand === true ? "Scheduled workflow, by hand" : "Scheduled workflow"}
              </span>
              {run.reference === null ? null : <span>Run {run.reference.id}</span>}
              {run.failedStep === null ? null : <span>Failed at {run.failedStep}</span>}
            </>
          }
          side={
            run.url === null ? null : (
              <OffsiteLink className="nd-btn" href={run.url}>
                Open run
                <span className="visually-hidden"> (opens in a new tab)</span>
              </OffsiteLink>
            )
          }
        />
      );
    }
    case "heartbeat": {
      const { heartbeat } = entry;
      const failed = heartbeat.state === "failed";
      return (
        <Row
          at={entry.at}
          tone="failed"
          mark={<HeartIcon state={heartbeat.state} />}
          title={heartbeatDid(heartbeat.label, failed)}
          meta={
            <>
              <span>Due {CLOCK.format(Date.parse(heartbeat.due))}</span>
              {heartbeat.reportedAt === null ? null : (
                <span>Reported {CLOCK.format(Date.parse(heartbeat.reportedAt))}</span>
              )}
              <span>{HEARTBEAT_CONTEXT[heartbeat.context]}</span>
            </>
          }
          extra={
            heartbeat.error === null ? null : (
              <pre className="nd-log hb-errors hrow-log">{heartbeat.error}</pre>
            )
          }
          side={
            heartbeat.incidentId === null ? (
              <Link className="nd-btn" to={heartbeatLink(heartbeat.heartbeat)}>
                Open the heartbeat
              </Link>
            ) : (
              <Link className="nd-btn" to={`/incidents/${heartbeat.incidentId}`}>
                Open incident
              </Link>
            )
          }
        />
      );
    }
    case "maintenance": {
      const { window } = entry;
      return (
        <Row
          at={entry.at}
          tone="maintenance"
          mark={<Glyph name="wrench" />}
          title={`Maintenance: ${window.title}`}
          meta={
            <>
              <span className="mono">{spanText(window.startsAt, window.endsAt)}</span>
              <span>No incidents or alerts</span>
            </>
          }
        />
      );
    }
  }
}

/**
 * The project's history as one timeline, newest first, grouped into the viewer's days, with a
 * filter for each kind of record. Days are headings a strip day can jump to.
 */
export function HistoryList({
  view,
  entries,
  project,
  now,
  incidentsLink,
}: {
  view: ProjectHistoryResponse;
  entries: readonly HistoryEntry[];
  project: string;
  now: number;
  incidentsLink: string;
}) {
  // Filters combine: nothing chosen shows everything.
  const [kinds, setKinds] = useState<ReadonlySet<HistoryKind>>(new Set());
  const [allDays, setAllDays] = useState(false);
  const counts = kindCounts(entries);
  const shown =
    kinds.size === 0
      ? entries
      : entries.filter((entry) => entryKinds(entry).some((kind) => kinds.has(kind)));
  const chosen = HISTORY_KINDS.filter((kind) => kinds.has(kind));
  const days = groupByDay(shown);
  const visible = allDays ? days : days.slice(0, DAYS_SHOWN);
  const span = RANGE_DAYS[view.range];

  return (
    <section className="history" aria-labelledby="history-heading">
      <div className="history-head">
        <h2 id="history-heading">History</h2>
        <span className="card-note">Newest first. Times are when each began.</span>
        <div className="history-chips" role="group" aria-label="Show">
          <button
            type="button"
            aria-pressed={kinds.size === 0}
            onClick={() => {
              setKinds(new Set());
            }}
          >
            Everything <span className="history-count">{entries.length}</span>
          </button>
          {HISTORY_KINDS.filter(
            (option) => option !== "heartbeats" || view.figures.heartbeats !== null,
          ).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={kinds.has(option)}
              onClick={() => {
                const next = new Set(kinds);
                if (next.has(option)) next.delete(option);
                else next.add(option);
                setKinds(next);
              }}
            >
              {KIND_WORDS[option]} <span className="history-count">{counts[option]}</span>
            </button>
          ))}
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="history-empty">
          <StateIcon
            tone={chosen.length === 1 && chosen[0] === "incidents" ? "operational" : "none"}
          />
          <span>
            {chosen.length === 0
              ? `Nothing recorded on this project in the last ${String(span)} days.`
              : `No ${listText(chosen.map((kind) => KIND_WORDS[kind].toLowerCase()))} in the last ${String(span)} days.`}
          </span>
        </p>
      ) : (
        <div className="history-days">
          {visible.map((day) => {
            const heading = dayHeading(day.start, now);
            return (
              <section
                key={day.start}
                id={`day-${String(day.start)}`}
                className="history-day"
                tabIndex={-1}
                aria-labelledby={`day-${String(day.start)}-h`}
              >
                <h3 className="history-day-head" id={`day-${String(day.start)}-h`}>
                  <span>{heading.title}</span>
                  <span className="history-day-detail">{heading.detail}</span>
                </h3>
                <ol className="history-rows">
                  {day.entries.map((entry) => (
                    <EntryRow
                      key={`${entry.type}-${entry.at}-${entry.type === "commit" ? entry.commit.sha : entry.type === "heartbeat" ? entry.heartbeat.heartbeat : ""}`}
                      entry={entry}
                      project={project}
                      now={now}
                    />
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}
      {!allDays && days.length > DAYS_SHOWN ? (
        <button
          type="button"
          className="history-more"
          onClick={() => {
            setAllDays(true);
          }}
        >
          Show {days.length - DAYS_SHOWN} earlier days
        </button>
      ) : null}
      <p className="history-foot">
        {view.range === "90d" ? (
          <>
            Commits, runs and deployments are kept for 90 days, so this is everything infrared has.
            Older incidents are on the <Link to={incidentsLink}>Incidents page</Link>.
          </>
        ) : (
          `Showing the last ${String(span)} days. Pick 90 days for everything infrared keeps.`
        )}
      </p>
    </section>
  );
}
