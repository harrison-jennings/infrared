import { Fragment, type ReactNode, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { ChangePanelOverPage, useChangeParam } from "../controlroom/ChangePanel";
import type {
  AlertDelivery,
  HeartbeatIncidentView,
  IncidentDetail as IncidentDetailData,
  IncidentLink,
  IncidentScope,
  NotificationRecord,
} from "../../shared/api";
import { useApi, useNow } from "../api";
import { BrandMark } from "../components/BrandMark";
import { DrillTag } from "../components/DrillTag";
import { HeartIcon } from "../components/HeartIcon";
import { Loadable } from "../components/Loadable";
import { SiteIcon } from "../components/SiteIcon";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { dayAndClock, runsSummary, scheduleText } from "../controlroom/heartbeat-words";
import { HeartbeatPanelOverPage } from "../controlroom/HeartbeatDetails";
import { HeartbeatRuns } from "../controlroom/HeartbeatRuns";
import { certificateSawFact, domainSawFacts } from "../topology/delivery-words";
import { heartbeatLink } from "../topology/node-link";
import { stopwatch } from "../controlroom/status";
import { describeCheck, describeResponse, REASON_LABELS } from "../format";
import { ChecksChart } from "../incidents/ChecksChart";
import { CheckResultRow, useManualCheck } from "../monitors/CheckNow";
import { durationParts, durationText, incidentMinutes } from "../incidents/format";
import { UpdateComposer, UpdateIcon, UpdateMoment } from "../incidents/IncidentUpdates";
import { ProviderOverlap } from "../incidents/ProviderOverlap";
import { deployMoment, deploySummaryLines } from "../incidents/deploy-overlap";
import {
  badRuns,
  dueOf,
  failedRunFact,
  heartbeatReason,
  incidentHeart,
  openedNote,
  recoveredWhy,
  recoversWhen,
  reportBefore,
  reportedNote,
  reporterSince,
  scheduleFact,
  stillOpen,
  summaryReason,
} from "../incidents/heartbeat-incident";
import { summaryLines } from "../incidents/provider-overlap";
import { STATUS_WORDS, updateCountText, withUpdates } from "../incidents/updates";
import { MAIL_WORDS, MailIcon } from "../incidents/MailState";
import { dayLabel } from "../monitors/format";
import { incidentPollMs } from "../incidents/refresh";
import { OffsiteLink } from "../components/OffsiteLink";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function at(iso: string): string {
  return CLOCK.format(Date.parse(iso));
}

function when(iso: string): string {
  return `${dayLabel(Date.parse(iso))}, ${at(iso)}`;
}

function Tile({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: ReactNode;
  note: string;
  tone?: "bad" | undefined;
}) {
  return (
    <div className="stat-tile" data-tone={tone}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

function Duration({ minutes }: { minutes: number }) {
  return (
    <>
      {durationParts(minutes).map(([value, unit], index) => (
        <span key={unit} className="duration-part">
          {index > 0 ? " " : ""}
          {value}
          <small>{unit}</small>
        </span>
      ))}
    </>
  );
}

function scopeText(scope: IncidentScope): string {
  const { repository, platform, domain } = scope.shared;
  if (repository !== null)
    return `They're all deployed from ${repository}, so a recent commit or deploy is the first thing to check.`;
  if (platform !== null && domain !== null)
    return `They all run on ${platform} under ${domain}. Check the platform's status first, then DNS and the certificate.`;
  if (platform !== null)
    return `They all run on ${platform}, so its status is worth checking first.`;
  if (domain !== null)
    return `They all sit under ${domain}, so DNS or the certificate is worth checking first.`;
  return "They have no repository, platform or domain in common.";
}

function Scope({ scope }: { scope: IncidentScope | null }) {
  if (scope === null) return null;
  if (scope.kind === "alone") return null;
  const everything = scope.kind === "everything";
  return (
    <div className="finding" data-tone={everything ? "info" : "suspect"}>
      <StateIcon tone={everything ? "none" : "suspect"} />
      <span>
        <strong>
          {everything
            ? `All ${String(scope.others.length + 1)} monitors failed together`
            : `${String(scope.others.length + 1)} endpoints failed together`}
        </strong>
        {everything
          ? "That usually means infrared or the network it checks from, not your sites."
          : scopeText(scope)}
        {everything ? null : (
          <span className="chips">
            {scope.others.map((other) => (
              <Link key={other.incidentId} to={`/incidents/${other.incidentId}`} className="chip">
                <SiteIcon icon={other.icon} />
                {other.host ?? other.monitorId}
              </Link>
            ))}
          </span>
        )}
        {everything ? (
          <Link to="/system" className="finding-link">
            Open System
          </Link>
        ) : null}
      </span>
    </div>
  );
}

function LookLink({ link, icon }: { link: IncidentLink; icon: string | null }) {
  return (
    <OffsiteLink className="look-link" href={link.url}>
      {link.mark === "site" ? <SiteIcon icon={icon} /> : <BrandMark logo={link.mark} />}
      <span className="look-text">
        <span className="look-label">{link.label}</span>
        <span className="look-detail">{link.detail}</span>
      </span>
      <svg
        className="look-out"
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

interface Moment {
  /** When it happened, for placing written updates among the moments. */
  at: number;
  tone: IconTone | "mail";
  mail?: AlertDelivery;
  live?: boolean;
  /** A deploy on the endpoint's path, drawn in the flow colour with its run's state. */
  deploy?: boolean;
  what: string;
  why: string;
  time: string;
}

/** Best state first, as the Incidents list combines them. */
const BEST_FIRST: readonly AlertDelivery[] = [
  "opened",
  "delivered",
  "sent",
  "pending",
  "bounced",
  "failed",
  "suppressed",
];

function bestDelivery(records: readonly NotificationRecord[]): AlertDelivery {
  return BEST_FIRST.find((state) => records.some((record) => record.delivery === state)) ?? "none";
}

/** A recipient by label, or by position when it has none. Never an address. */
export function recipientName(record: NotificationRecord): string {
  return record.recipientLabel ?? `Recipient ${String(record.recipientSlot + 1)}`;
}

/** When Resend last reported on an email: its bounce, first open or delivery. */
function eventTime(record: NotificationRecord): string | null {
  return record.bouncedAt ?? record.openedAt ?? record.deliveredAt;
}

const SENT_STATES = new Set<AlertDelivery>(["sent", "delivered", "opened", "bounced"]);

/** How one email got on, combined across recipients, for the timeline. */
function emailMoment(name: string, records: readonly NotificationRecord[]): Moment | null {
  if (records.length === 0) return null;
  const state = bestDelivery(records);
  const sent = records.filter((record) => SENT_STATES.has(record.delivery));
  const first = sent[0] ?? records[0];
  const time = first?.sentAt ?? first?.attemptedAt ?? first?.createdAt;
  const only = records.length === 1 ? records[0] : undefined;
  let to: string;
  if (only !== undefined) to = `Sent to ${recipientName(only)}`;
  else if (sent.length === records.length) to = `Sent to all ${String(records.length)} recipients`;
  else to = `Sent to ${String(sent.length)} of ${String(records.length)} recipients`;

  let why: string;
  if (state === "opened" || state === "delivered" || state === "sent") {
    const retried = first !== undefined && first.attempts > 1;
    const attempt = retried ? `, on attempt ${String(first.attempts)}` : "";
    const opened = records.filter((record) => record.openedAt !== null);
    let followUp = "";
    if (only?.openedAt != null) followUp = `, opened ${at(only.openedAt)}`;
    else if (only?.deliveredAt != null) followUp = `, delivered ${at(only.deliveredAt)}`;
    else if (only === undefined && opened.length > 0)
      followUp = `; opened by ${String(opened.length)}`;
    why = `${to}${attempt}${followUp}.`;
  } else if (state === "bounced") {
    why = `${to}, but it bounced, so you may not have been told.`;
  } else if (state === "failed") {
    const code = records.find((record) => record.status === "failed")?.failureCode;
    why =
      code == null
        ? "Couldn't be sent, so you may not have been told."
        : `Couldn't be sent (${code}), so you may not have been told.`;
  } else if (state === "pending") {
    why = "Waiting to be sent.";
  } else {
    const code = records[0]?.failureCode;
    why = code == null ? "Held back." : `Held back (${code}).`;
  }
  return {
    at: time === undefined ? 0 : Date.parse(time),
    tone: "mail",
    mail: state,
    what: `${name} email ${MAIL_WORDS[state].toLowerCase()}`,
    why,
    time: time === undefined ? "" : at(time),
  };
}

/**
 * The incident's moments, with each deploy on its path placed among them by when it finished: the
 * checks' own order is kept, and a deploy goes before the first moment after it.
 */
function timeline(
  incident: IncidentDetailData,
  failuresToOpen: number,
  successesToRecover: number,
  now: number,
): Moment[] {
  const moments =
    incident.heartbeat === null
      ? checkMoments(incident, failuresToOpen, successesToRecover)
      : runMoments(incident, incident.heartbeat, now);
  for (const deploy of incident.deploys?.deploys ?? []) {
    const moment = deployMoment(deploy, now);
    const time = Date.parse(moment.at);
    const index = moments.findIndex((candidate) => candidate.at > time);
    moments.splice(index === -1 ? moments.length : index, 0, {
      at: time,
      tone: moment.tone,
      deploy: true,
      what: moment.what,
      why: moment.why,
      time: at(moment.at),
    });
  }
  return moments;
}

/** Alert and recovery emails, as both kinds of incident show them. */
function alertMoment(incident: IncidentDetailData): Moment {
  return (
    emailMoment(
      "Alert",
      incident.notifications.filter((record) => record.event === "opened"),
    ) ?? {
      at: Date.parse(incident.openedAt),
      tone: "none",
      what: "No alert email",
      why: "No recipients are set up, so no email was sent.",
      time: at(incident.openedAt),
    }
  );
}

function recoveryMoment(incident: IncidentDetailData): Moment | null {
  return emailMoment(
    "Recovery",
    incident.notifications.filter((record) => record.event === "recovered"),
  );
}

/** A heartbeat's incident's moments: its runs stand in for checks. */
function runMoments(
  incident: IncidentDetailData,
  heartbeat: HeartbeatIncidentView,
  now: number,
): Moment[] {
  const moments: Moment[] = [];
  const first = heartbeat.runs.find((run) => run.due === incident.firstFailureRunId);
  if (first !== undefined && heartbeat.failuresToOpen > 1) {
    const due = new Date(Date.parse(first.due)).toISOString();
    moments.push({
      at: Date.parse(due),
      tone: "outage",
      what: first.state === "failed" ? "Failed" : "Missed",
      why: `It opens an incident after missing or failing ${String(heartbeat.failuresToOpen)} times in a row.`,
      time: at(due),
    });
  }
  const due = dueOf(incident);
  moments.push(
    {
      at: Date.parse(due),
      tone: "suspect",
      what: "Due",
      why: `${heartbeat.label} · ${scheduleText(heartbeat)}. ${String(heartbeat.graceMinutes)} min allowed to report.`,
      time: at(due),
    },
    {
      at: Date.parse(incident.openedAt),
      tone: "outage",
      what: "Incident opened",
      why: `${openedNote(incident, heartbeat)}.`,
      time: at(incident.openedAt),
    },
    alertMoment(incident),
  );
  if (incident.recoveredAt === null) {
    const live = stillOpen(incident, heartbeat, now);
    moments.push({
      at: Number.POSITIVE_INFINITY,
      tone: "outage",
      live: true,
      what: live.what,
      why: live.why,
      time: "now",
    });
    return moments;
  }
  moments.push({
    at: Date.parse(incident.recoveredAt),
    tone: "operational",
    what: "Recovered",
    why: recoveredWhy(
      incident,
      heartbeat,
      durationText(incidentMinutes(incident, Date.now())),
      now,
    ),
    time: at(incident.recoveredAt),
  });
  const recovery = recoveryMoment(incident);
  if (recovery !== null) moments.push(recovery);
  return moments;
}

function checkMoments(
  incident: IncidentDetailData,
  failuresToOpen: number,
  successesToRecover: number,
): Moment[] {
  const firstFailure = incident.checks.find((check) => check.outcome === "failure");
  const moments: Moment[] = [];
  if (firstFailure !== undefined && failuresToOpen > 1) {
    moments.push({
      at: Date.parse(firstFailure.checkedAt),
      tone: "outage",
      what: "Check failed",
      why: `${describeCheck(firstFailure)}. 1 of the ${String(failuresToOpen)} failures in a row needed to open an incident.`,
      time: at(firstFailure.checkedAt),
    });
  }
  moments.push({
    at: Date.parse(incident.openedAt),
    tone: "outage",
    what: "Incident opened",
    why:
      failuresToOpen === 1
        ? `${firstFailure === undefined ? REASON_LABELS[incident.openingReason] : describeCheck(firstFailure)}.`
        : `${String(failuresToOpen)} failed checks in a row.`,
    time: at(incident.openedAt),
  });
  moments.push(alertMoment(incident));
  if (incident.recoveredAt === null) {
    moments.push({
      at: Number.POSITIVE_INFINITY,
      tone: "outage",
      live: true,
      what: "Still failing",
      why: `Checked every minute. ${String(successesToRecover)} passing checks in a row will recover it.`,
      time: "now",
    });
    return moments;
  }
  const lastFailureIndex = incident.checks.map((check) => check.outcome).lastIndexOf("failure");
  const firstPass = incident.checks
    .slice(lastFailureIndex + 1)
    .find((check) => check.outcome === "success");
  if (firstPass !== undefined && successesToRecover > 1) {
    moments.push({
      at: Date.parse(firstPass.checkedAt),
      tone: "operational",
      what: "First passing check",
      why: `1 of the ${String(successesToRecover)} needed to recover.`,
      time: at(firstPass.checkedAt),
    });
  }
  moments.push({
    at: Date.parse(incident.recoveredAt),
    tone: "operational",
    what: "Recovered",
    why: `${String(successesToRecover)} passing checks in a row, ${durationText(incidentMinutes(incident, Date.now()))} after it opened.`,
    time: at(incident.recoveredAt),
  });
  const recovery = recoveryMoment(incident);
  if (recovery !== null) moments.push(recovery);
  return moments;
}

function summaryText(incident: IncidentDetailData, now: number): string {
  if (incident.heartbeat !== null) return heartbeatSummaryText(incident, incident.heartbeat, now);
  const name = incident.host ?? incident.monitorLabel;
  const reason = incident.checks.find((check) => check.outcome === "failure");
  const lines = [
    incident.recoveredAt === null
      ? `${name} has been down since ${when(incident.openedAt)} (${durationText(incidentMinutes(incident, now))}).`
      : `${name} was down for ${durationText(incidentMinutes(incident, now))}, from ${when(incident.openedAt)}.`,
    `Reason: ${reason === undefined ? REASON_LABELS[incident.openingReason] : describeCheck(reason)}.`,
    incident.scope === null
      ? null
      : incident.scope.kind === "alone"
        ? "Only this endpoint failed."
        : `${String(incident.scope.others.length + 1)} endpoints failed together.`,
    ...incidentDomainFacts(incident, now).map((fact) => `${fact.label}: ${fact.text}.`),
    ...deploySummaryLines(incident.deploys, now),
    ...summaryLines(incident.providers, now),
    incident.latestUpdate === null
      ? null
      : `Latest update (${STATUS_WORDS[incident.latestUpdate.status].label}): ${incident.latestUpdate.message}`,
    `Incident: ${window.location.origin}/incidents/${incident.id}`,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

/**
 * What the endpoint's certificate and DNS last said, while an incident that failed without a
 * response is open: an expired certificate or a name that doesn't resolve tells a TLS or DNS fault
 * from the server's. Their reads are current, so a recovered incident doesn't show them.
 */
function incidentDomainFacts(incident: IncidentDetailData, now: number) {
  if (incident.recoveredAt !== null || incident.openingReason !== "network_error") return [];
  const certificate =
    incident.certificate === null ? null : certificateSawFact(incident.certificate, now);
  return [
    ...(certificate === null ? [] : [certificate]),
    ...(incident.domain === null ? [] : domainSawFacts(incident.domain, now)),
  ];
}

function heartbeatSummaryText(
  incident: IncidentDetailData,
  heartbeat: HeartbeatIncidentView,
  now: number,
): string {
  const lasted = durationText(incidentMinutes(incident, now));
  const lines = [
    incident.recoveredAt === null
      ? `${heartbeat.label} has had an open incident since ${when(incident.openedAt)} (${lasted}).`
      : `${heartbeat.label} had an incident for ${lasted}, from ${when(incident.openedAt)}.`,
    summaryReason(incident, heartbeat, now),
    `Schedule: ${scheduleFact(heartbeat)}.`,
    heartbeat.runs.length === 0 ? null : `History: ${runsSummary(heartbeat.runs)}.`,
    ...deploySummaryLines(incident.deploys, now),
    ...summaryLines(incident.providers, now),
    incident.latestUpdate === null
      ? null
      : `Latest update (${STATUS_WORDS[incident.latestUpdate.status].label}): ${incident.latestUpdate.message}`,
    `Incident: ${window.location.origin}/incidents/${incident.id}`,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

export function IncidentDetail() {
  const { id = "" } = useParams();
  const now = useNow(1000);
  const incident = useApi<IncidentDetailData>(`/api/incidents/${id}`, {
    pollMs: (data) => incidentPollMs(data, now),
  });
  const [copied, setCopied] = useState<"idle" | "copied" | "blocked">("idle");
  // The update just written, highlighted as it arrives; and whether a recovered incident's folded
  // composer has been opened.
  const [freshId, setFreshId] = useState<string | null>(null);
  const [composing, setComposing] = useState<string | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const policy = incident.data?.policy;
  // A deploy's commit opens its panel over the incident, from ?commit=, so Back closes it.
  const { change, close: closeChange } = useChangeParam();
  const checkNow = useManualCheck(incident.data?.monitorId ?? "", {
    timeoutMs: policy?.timeoutMs ?? 10_000,
    incidentOpen: incident.data?.recoveredAt === null,
    failuresToOpen: policy?.failuresToOpen ?? 2,
    successesToRecover: policy?.successesToRecover ?? 2,
  });

  return (
    <Loadable state={incident}>
      {(data) => {
        const open = data.recoveredAt === null;
        const name = data.host ?? data.monitorLabel;
        const minutes = incidentMinutes(data, now);
        const firstFailure = data.checks.find((check) => check.outcome === "failure");
        const failed = data.checks.filter((check) => check.outcome === "failure").length;
        const lastPassed = [...data.before].reverse().find((check) => check.outcome === "success");
        const domainFacts = incidentDomainFacts(data, now);
        const failuresToOpen = data.policy?.failuresToOpen ?? 2;
        const successesToRecover = data.policy?.successesToRecover ?? 2;
        const timeoutSeconds = Math.round((data.policy?.timeoutMs ?? 10_000) / 1000);
        // Checks start at the first failure, so these are the checks since it.
        const allFailed = failed === data.checks.length;
        const around = [...data.before, ...data.checks, ...data.after];
        const passing = data.scope?.passing ?? 0;
        // A heartbeat's incident shows its runs where a monitor's shows checks.
        const hb = data.heartbeat;
        const due = dueOf(data);
        const bad = hb === null ? null : badRuns(data, hb.runs);

        return (
          <div className="page-wide incident-page">
            <nav className="crumbs" aria-label="Breadcrumb">
              <Link to="/incidents">Incidents</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{when(data.openedAt)}</span>
            </nav>
            <header className="page-head">
              <div className="page-head-row">
                <h1 className="detail-title">
                  {hb === null ? (
                    <SiteIcon icon={data.icon} />
                  ) : (
                    <span className="site-icon hb-tile" data-heart={incidentHeart(data)}>
                      <HeartIcon state={incidentHeart(data)} />
                    </span>
                  )}
                  <span className={hb === null ? "mono-title" : "hb-page-title"}>{name}</span>
                  {data.drill ? <DrillTag /> : null}
                  {open ? (
                    <span className="state-pill" data-tone="outage">
                      <StateIcon tone="outage" />
                      Open{" "}
                      <span className="mono">{stopwatch(now - Date.parse(data.openedAt))}</span>
                    </span>
                  ) : (
                    <span className="state-pill" data-tone="operational">
                      <StateIcon tone="operational" />
                      Recovered after {durationText(minutes)}
                    </span>
                  )}
                  {data.latestUpdate === null ? null : (
                    <span className="state-pill" data-tone={data.latestUpdate.status}>
                      <UpdateIcon of={data.latestUpdate.status} className="state-icon" />
                      {STATUS_WORDS[data.latestUpdate.status].label}
                      <span className="state-pill-note">
                        · updated {CLOCK.format(Date.parse(data.latestUpdate.createdAt))}
                      </span>
                    </span>
                  )}
                </h1>
                {data.drill ? null : (
                  <button
                    type="button"
                    className="button write-update"
                    onClick={() => {
                      setComposing(data.id);
                      // Wait for a folded composer to open before moving to it.
                      window.requestAnimationFrame(() => {
                        const field = messageRef.current;
                        if (field === null) return;
                        field.scrollIntoView({ block: "center" });
                        field.focus({ preventScroll: true });
                      });
                    }}
                  >
                    <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2.5 13.5l.6-2.9 7.6-7.6a1.6 1.6 0 0 1 2.3 2.3l-7.6 7.6zM9.6 4.1l2.3 2.3" />
                    </svg>
                    Write an update
                  </button>
                )}
              </div>
              <p className="page-sub">
                <span>
                  {hb !== null
                    ? heartbeatReason(data)
                    : firstFailure === undefined
                      ? REASON_LABELS[data.openingReason]
                      : describeCheck(firstFailure)}
                </span>
                {data.projectLabel === null ? null : data.project === null ? (
                  <span>{data.projectLabel}</span>
                ) : (
                  <Link to={`/projects/${data.project}`}>{data.projectLabel}</Link>
                )}
                {data.kind === "monitor" ? (
                  <Link to={`/monitors/${data.monitorId}`}>Open the monitor</Link>
                ) : hb === null ? null : (
                  <Link to={heartbeatLink(hb.id)}>Open the heartbeat</Link>
                )}
              </p>
            </header>

            {hb === null ? null : (
              <div className="stat-tiles">
                <Tile label="Due" value={at(due)} note={dayLabel(Date.parse(due))} />
                <Tile label="Opened" value={at(data.openedAt)} note={openedNote(data, hb)} />
                <Tile
                  label="Recovered"
                  value={data.recoveredAt === null ? "—" : at(data.recoveredAt)}
                  note={
                    open
                      ? recoversWhen(hb, true)
                      : hb.successesToRecover === 1
                        ? "Passed when next due"
                        : `After passing ${String(hb.successesToRecover)} times in a row`
                  }
                />
                <Tile
                  label="Duration"
                  tone={open ? "bad" : undefined}
                  value={
                    open ? (
                      stopwatch(now - Date.parse(data.openedAt))
                    ) : (
                      <Duration minutes={minutes} />
                    )
                  }
                  note={open ? "So far" : "From opening to recovery"}
                />
                <Tile
                  label={bad?.label ?? ""}
                  value={(bad?.count ?? 0).toLocaleString()}
                  note={reportedNote(hb.runs)}
                />
              </div>
            )}
            {hb !== null ? null : (
              <div className="stat-tiles">
                <Tile
                  label="First failed check"
                  value={firstFailure === undefined ? "—" : at(firstFailure.checkedAt)}
                  note={
                    firstFailure === undefined
                      ? "Not recorded"
                      : dayLabel(Date.parse(firstFailure.checkedAt))
                  }
                />
                <Tile
                  label="Opened"
                  value={at(data.openedAt)}
                  note={`After ${String(failuresToOpen)} failed checks in a row`}
                />
                <Tile
                  label="Recovered"
                  value={data.recoveredAt === null ? "—" : at(data.recoveredAt)}
                  note={
                    open ? "Still failing" : `After ${String(successesToRecover)} passing checks`
                  }
                />
                <Tile
                  label="Duration"
                  tone={open ? "bad" : undefined}
                  value={
                    open ? (
                      stopwatch(now - Date.parse(data.openedAt))
                    ) : (
                      <Duration minutes={minutes} />
                    )
                  }
                  note={open ? "So far" : "From opening to recovery"}
                />
                <Tile
                  label="Failed checks"
                  value={failed.toLocaleString()}
                  note={
                    data.checksTruncated
                      ? "The most recent 1,440 shown"
                      : REASON_LABELS[data.openingReason]
                  }
                />
              </div>
            )}

            <section className="card section-gap" aria-labelledby="look-heading">
              <div className="card-head">
                <h2 id="look-heading">Where to look</h2>
                <span className="card-note">What infrared saw and where to go next</span>
                <span className="card-actions">
                  {data.policy === null ? null : checkNow.button}
                  <button
                    type="button"
                    className="button button-small"
                    aria-live="polite"
                    onClick={() => {
                      const settle = (state: "copied" | "blocked") => {
                        setCopied(state);
                        window.setTimeout(() => {
                          setCopied("idle");
                        }, 1600);
                      };
                      navigator.clipboard.writeText(summaryText(data, now)).then(
                        () => {
                          settle("copied");
                        },
                        () => {
                          settle("blocked");
                        },
                      );
                    }}
                  >
                    {copied === "idle"
                      ? "Copy summary"
                      : copied === "copied"
                        ? "Copied"
                        : "Couldn't copy"}
                  </button>
                </span>
                {checkNow.announcement}
              </div>
              <div className="card-body look-grid">
                <div>
                  <h3 className="look-heading">What infrared saw</h3>
                  {hb === null ? null : (
                    <dl className="facts">
                      <dt>Last report</dt>
                      <dd>{reportBefore(data, hb.runs, now)}</dd>
                      <dt>Due</dt>
                      <dd>
                        {dayAndClock(due, now)} · {scheduleFact(hb)}
                      </dd>
                      {data.openingReason === "reported_failure" ? (
                        <>
                          <dt>Reported</dt>
                          <dd>{failedRunFact(data, hb.runs, now) ?? "A failure"}</dd>
                        </>
                      ) : (
                        <>
                          <dt>Allowed until</dt>
                          <dd>
                            {at(new Date(Date.parse(due) + hb.graceMinutes * 60_000).toISOString())}{" "}
                            · {String(hb.graceMinutes)} min to report
                          </dd>
                        </>
                      )}
                      {/* Whether the reporter is still sending tells a missed report from a silent reporter. */}
                      {open && data.openingReason === "missed" ? (
                        <>
                          <dt>Reporter</dt>
                          <dd>{reporterSince(hb, due, now)}</dd>
                        </>
                      ) : (
                        <>
                          <dt>Reported by</dt>
                          <dd>{hb.reporter.label}</dd>
                        </>
                      )}
                      {hb.runsOn === null ? null : (
                        <>
                          <dt>Runs on</dt>
                          <dd>{hb.runsOn}</dd>
                        </>
                      )}
                    </dl>
                  )}
                  {hb !== null ? null : (
                    <dl className="facts">
                      <dt>Last passed</dt>
                      <dd>
                        {lastPassed === undefined
                          ? "No earlier passing check on record"
                          : `${at(lastPassed.checkedAt)} · ${lastPassed.latencyMs === null ? "passed" : `${String(lastPassed.latencyMs)} ms`}`}
                      </dd>
                      <dt>First failed</dt>
                      <dd>
                        {firstFailure === undefined
                          ? "—"
                          : `${at(firstFailure.checkedAt)} · ${describeCheck(firstFailure)}`}
                      </dd>
                      <dt>Response</dt>
                      <dd>
                        {firstFailure === undefined
                          ? "—"
                          : describeResponse(firstFailure, timeoutSeconds)}
                      </dd>
                      <dt>{open ? "Since then" : "Failed checks"}</dt>
                      <dd>
                        {open
                          ? allFailed
                            ? "Every check has failed"
                            : `${String(failed)} of ${String(data.checks.length)} checks failed`
                          : `${String(failed)} in total`}
                      </dd>
                      <CheckResultRow outcome={checkNow.outcome} />
                      {domainFacts.map((fact) => (
                        <Fragment key={fact.label}>
                          <dt>{fact.label}</dt>
                          <dd data-tone={fact.tone}>{fact.text}</dd>
                        </Fragment>
                      ))}
                      {data.scope?.kind === "alone" ? (
                        <>
                          <dt>Scope</dt>
                          <dd>
                            Only this endpoint failed.
                            {passing > 0 ? ` The other ${String(passing)} passed every check.` : ""}
                          </dd>
                        </>
                      ) : null}
                    </dl>
                  )}
                  <Scope scope={data.scope} />
                </div>
                <div>
                  <h3 className="look-heading">Investigate</h3>
                  {data.links.length === 0 ? (
                    <p className="muted-note">
                      {data.drill
                        ? "This is a failure drill, so there's nothing to investigate."
                        : hb !== null
                          ? "This heartbeat is no longer in the topology."
                          : "This monitor is no longer in the topology."}
                    </p>
                  ) : (
                    <ul className="look-links">
                      {data.links.map((link) => (
                        <li key={link.kind}>
                          <LookLink link={link} icon={data.icon} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              {data.providers === null && data.deploys === null ? null : (
                <ProviderOverlap
                  view={data.providers}
                  deploys={data.deploys}
                  incident={data}
                  where={hb === null ? "this endpoint’s path" : "what this heartbeat runs on"}
                  now={now}
                />
              )}
            </section>

            <div className="detail-grid">
              <div className="detail-col">
                {hb === null ? null : (
                  <section className="card" aria-labelledby="history-heading">
                    <div className="card-head">
                      <h2 id="history-heading">History</h2>
                      <span className="card-note">
                        {hb.label} ·{" "}
                        {hb.runs.length === 1
                          ? "the one time it was due"
                          : open
                            ? `the last ${String(hb.runs.length)} times it was due`
                            : `the ${String(hb.runs.length)} times it was due, up to its recovery`}
                      </span>
                    </div>
                    <div className="card-body">
                      <HeartbeatRuns runs={hb.runs} now={now} shown={6} />
                    </div>
                  </section>
                )}
                {hb !== null ? null : (
                  <section className="card" aria-labelledby="around-heading">
                    <div className="card-head">
                      <h2 id="around-heading">Checks around the incident</h2>
                      <ul className="chart-key" aria-label="Chart key">
                        <li>
                          <i className="key-pass" />
                          Passed, by response time
                        </li>
                        <li>
                          <i className="key-fail" />
                          Failed
                        </li>
                      </ul>
                    </div>
                    <div className="card-body">
                      <ChecksChart
                        checks={around}
                        label={`Checks around the incident: ${String(failed)} failed out of ${String(around.length)} shown. Use the arrow keys to step through them.`}
                      />
                    </div>
                  </section>
                )}

                <section className="card" aria-labelledby="emails-heading">
                  <div className="card-head">
                    <h2 id="emails-heading">Email alerts</h2>
                    <span className="card-note">Sent through Resend</span>
                  </div>
                  {data.notifications.length === 0 ? (
                    <p className="empty-cell">No email was queued. No recipients are set up yet.</p>
                  ) : (
                    <div className="table-scroll">
                      <table className="plain-table stack">
                        <thead>
                          <tr>
                            <th scope="col">Email</th>
                            <th scope="col">To</th>
                            <th scope="col">Status</th>
                            <th scope="col" className="num">
                              Time
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.notifications.map((record) => {
                            const time = record.sentAt ?? record.attemptedAt ?? record.createdAt;
                            return (
                              <tr key={`${record.event}-${String(record.recipientSlot)}`}>
                                <td>{record.event === "opened" ? "Incident alert" : "Recovery"}</td>
                                <td className="muted-cell">{recipientName(record)}</td>
                                <td>
                                  <span className="mail-state" data-state={record.delivery}>
                                    <MailIcon state={record.delivery} />
                                    {MAIL_WORDS[record.delivery]}
                                    {eventTime(record) === null
                                      ? ""
                                      : ` ${at(eventTime(record) ?? "")}`}
                                    {record.attempts > 1
                                      ? ` · attempt ${String(record.attempts)}`
                                      : ""}
                                    {record.failureCode === null ? "" : ` · ${record.failureCode}`}
                                  </span>
                                </td>
                                <td className="num mono muted-cell">{at(time)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>

              <div className="detail-col">
                <section className="card" aria-labelledby="timeline-heading">
                  <div className="card-head">
                    <h2 id="timeline-heading">Timeline</h2>
                    <span className="card-note">{updateCountText(data.updates, open)}</span>
                  </div>
                  <ol className="moments card-body">
                    {withUpdates(
                      timeline(data, failuresToOpen, successesToRecover, now),
                      data.updates,
                    ).map((entry, index) =>
                      entry.kind === "update" ? (
                        <UpdateMoment
                          key={entry.update.id}
                          incidentId={data.id}
                          update={entry.update}
                          onStatusPage={data.onStatusPage}
                          fresh={entry.update.id === freshId}
                          onChanged={incident.reload}
                        />
                      ) : (
                        <li
                          key={`${entry.moment.what}-${String(index)}`}
                          className="moment"
                          data-tone={
                            entry.moment.deploy === true
                              ? "deploy"
                              : entry.moment.tone === "mail"
                                ? entry.moment.mail === "failed" || entry.moment.mail === "bounced"
                                  ? "outage"
                                  : "mail"
                                : entry.moment.tone
                          }
                        >
                          <span
                            className={
                              entry.moment.live === true ? "moment-dot live" : "moment-dot"
                            }
                          >
                            {entry.moment.tone === "mail" ? (
                              <MailIcon state={entry.moment.mail ?? "sent"} />
                            ) : (
                              <StateIcon tone={entry.moment.tone} />
                            )}
                          </span>
                          <span className="moment-text">
                            <span className="moment-what">{entry.moment.what}</span>
                            <span className="moment-why">{entry.moment.why}</span>
                          </span>
                          <span className="moment-time mono">{entry.moment.time}</span>
                        </li>
                      ),
                    )}
                  </ol>
                  {data.drill ? (
                    <p className="update-fold">
                      <span>Drills don’t take updates or notes, so they leave nothing behind.</span>
                    </p>
                  ) : (
                    <UpdateComposer
                      // A new incident starts a fresh composer.
                      key={data.id}
                      incidentId={data.id}
                      open={open}
                      updates={data.updates}
                      onStatusPage={data.onStatusPage}
                      monitorName={data.monitorLabel}
                      recoversWhen={
                        hb === null
                          ? `after ${String(successesToRecover)} passing ${successesToRecover === 1 ? "check" : "checks in a row"}`
                          : recoversWhen(hb)
                      }
                      expanded={composing === data.id}
                      onExpand={() => {
                        setComposing(data.id);
                      }}
                      onPosted={(created) => {
                        setFreshId(created);
                        incident.reload();
                      }}
                      messageRef={messageRef}
                    />
                  )}
                </section>
              </div>
            </div>
            {hb === null ? null : <HeartbeatPanelOverPage />}
            {change === null ? null : (
              <ChangePanelOverPage
                key={`${change.project}:${change.sha}`}
                project={change.project}
                sha={change.sha}
                onClose={closeChange}
              />
            )}
          </div>
        );
      }}
    </Loadable>
  );
}
