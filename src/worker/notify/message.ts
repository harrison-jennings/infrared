import type { FailureReason } from "../../shared/api";
import type { NoticePayload } from "../db/notices";
import { usableTimeZone } from "../../shared/time-zone";

export interface AlertMessage {
  subject: string;
  /** The plain-text version, sent alongside the HTML for mail apps that don't show it. */
  text: string;
  html: string;
}

export interface AlertContext {
  event: "opened" | "recovered";
  /** A failure drill's email: labelled as one, so no one mistakes it for a real outage. */
  drill?: boolean;
  incidentId: string;
  monitorLabel: string;
  projectLabel: string | null;
  url: string | null;
  failuresToOpen: number | null;
  successesToRecover: number | null;
  openedAt: string;
  recoveredAt: string | null;
  openingReason: FailureReason;
  openingStatus: number | null;
  dashboardOrigin: string;
  /** The IANA time zone the email gives times in (the topology's alertEmail.timeZone). */
  timeZone: string;
}

const REASON_LABELS: Record<FailureReason, string> = {
  timeout: "Timed out",
  network_error: "Network error",
  unexpected_status: "Unexpected status",
  assertion_failed: "Content check failed",
  redirect_limit: "Too many redirects",
  unsafe_redirect: "Unsafe redirect",
  internal_error: "Internal infrared error",
  missed: "Didn't report",
  reported_failure: "Reported a failure",
};

/**
 * English locales to take a zone's short name from. Each knows its own region's names ("AEDT" in
 * en-AU, "EST" in en-US, "BST" and "CET" in en-GB, "IST" in en-IN) and gives an offset such as
 * "GMT-5" for the rest.
 */
const ZONE_NAME_LOCALES = [
  "en-AU",
  "en-US",
  "en-GB",
  "en-NZ",
  "en-IN",
  "en-IE",
  "en-CA",
  "en-ZA",
  "en-SG",
  "en-HK",
] as const;

const OFFSET_NAME = /^(?:GMT|UTC)[+\-\u2212]/;

/** An email's formatters for one time zone. */
interface Clock {
  /** "21 Nov 2026, 7:15 pm". */
  dateTime: Intl.DateTimeFormat;
  /** "7:15 pm". */
  time: Intl.DateTimeFormat;
  names: Intl.DateTimeFormat[];
}

const clocks = new Map<string, Clock>();

function clockFor(zone: string): Clock {
  let clock = clocks.get(zone);
  if (clock === undefined) {
    const timeZone = usableTimeZone(zone);
    clock = {
      dateTime: new Intl.DateTimeFormat("en-AU", {
        timeZone,
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      time: new Intl.DateTimeFormat("en-AU", { timeZone, hour: "numeric", minute: "2-digit" }),
      names: ZONE_NAME_LOCALES.map(
        (locale) => new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" }),
      ),
    };
    clocks.set(zone, clock);
  }
  return clock;
}

/**
 * The zone's short name at that moment, such as "AEDT" or "BST", or its offset, such as "GMT+9",
 * where English has no name for it.
 */
export function zoneName(date: Date, timeZone: string): string {
  const names = clockFor(timeZone).names.map(
    (format) =>
      format.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "",
  );
  const name = names.find((candidate) => candidate !== "" && !OFFSET_NAME.test(candidate));
  // A zone at UTC+0 with no name of its own, such as London's in winter in some ICU data, is GMT.
  return name ?? (names[0] ?? timeZone).replace(/^GMT[+\-\u2212]0(?::00)?$/, "GMT");
}

/** For example "7:15 pm AEDT". */
export function formatClock(date: Date, timeZone: string): string {
  return `${clockFor(timeZone).time.format(date)} ${zoneName(date, timeZone)}`;
}

/** For example "21 Nov 2026, 7:15 pm AEDT · 08:15 UTC", or "21 Nov 2026, 8:15 am UTC" in UTC. */
export function formatTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  const name = zoneName(date, timeZone);
  const local = `${clockFor(timeZone).dateTime.format(date)} ${name}`;
  return name === "UTC" ? local : `${local} · ${date.toISOString().slice(11, 16)} UTC`;
}

/** For example "45 sec", "12 min", "3 h 5 min" or "2 d 4 h". */
export function formatDuration(fromIso: string, toIso: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return `${String(seconds)} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ${String(minutes % 60)} min`;
  return `${String(Math.floor(hours / 24))} d ${String(hours % 24)} h`;
}

/** The URL without its query string or fragment. */
function displayUrl(url: string): string {
  const parsed = new URL(url);
  parsed.search = "";
  parsed.hash = "";
  return parsed.href;
}

function reasonText(reason: FailureReason, status: number | null): string {
  const label = REASON_LABELS[reason];
  return status === null || reason === "timeout" || reason === "network_error"
    ? label
    : `${label} (${String(status)})`;
}

function checksInARow(count: number | null, verb: "failed" | "passed"): string {
  return count === null ? `${verb} its checks` : `${verb} ${String(count)} checks in a row`;
}

interface Fact {
  label: string;
  value: string;
  mono?: boolean;
}

interface Parts {
  /** A line before the title explaining that this is a drill, for a drill's emails. */
  drillNote?: string;
  /** The pill above the title, such as "Down" or "Missed". */
  badge: string;
  subject: string;
  preheader: string;
  title: string;
  lead: string;
  facts: Fact[];
  foot: string;
  link: string;
  /** The button's words; "Open the incident" unless set. */
  action?: string;
}

function partsOf(context: AlertContext): Parts {
  const link = `${context.dashboardOrigin}/incidents/${encodeURIComponent(context.incidentId)}`;
  const reason = reasonText(context.openingReason, context.openingStatus);
  const project =
    context.projectLabel === null || context.projectLabel === context.monitorLabel
      ? []
      : [{ label: "Project", value: context.projectLabel }];
  const address =
    context.url === null ? [] : [{ label: "Address", value: displayUrl(context.url), mono: true }];

  if (context.event === "opened") {
    const failed = checksInARow(context.failuresToOpen, "failed");
    return {
      badge: "Down",
      subject: `Down: ${context.monitorLabel} (${reason})`,
      preheader: `${failed.charAt(0).toUpperCase()}${failed.slice(1)}. Opened ${formatClock(new Date(context.openedAt), context.timeZone)}.`,
      title: `${context.monitorLabel} is down`,
      lead: `It ${failed}, so infrared opened an incident.`,
      facts: [
        ...project,
        ...address,
        { label: "Reason", value: reason },
        { label: "Opened", value: formatTime(context.openedAt, context.timeZone) },
      ],
      foot: "You'll get one more email when it recovers, and nothing in between.",
      link,
    };
  }

  const recoveredAt = context.recoveredAt ?? context.openedAt;
  const duration = formatDuration(context.openedAt, recoveredAt);
  const passed = checksInARow(context.successesToRecover, "passed");
  return {
    badge: "Recovered",
    subject: `Recovered: ${context.monitorLabel}, after ${duration}`,
    preheader: `${passed.charAt(0).toUpperCase()}${passed.slice(1)}. Down for ${duration}.`,
    title: `${context.monitorLabel} is back up`,
    lead: `It ${passed}, ${duration} after the incident opened.`,
    facts: [
      ...project,
      ...address,
      { label: "Was failing with", value: reason },
      { label: "Recovered", value: formatTime(recoveredAt, context.timeZone) },
      { label: "Down for", value: duration },
    ],
    foot: "This incident is closed. Its timeline and checks stay in infrared.",
    link,
  };
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const FONT =
  "font-family:Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const MONO = "font-family:'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;";

/** The light palette inline; mail apps that support it switch to the dark one through the classes. */
const LIGHT = {
  bg: "#f2f4f7",
  card: "#ffffff",
  fg: "#0c131a",
  muted: "#5d6976",
  line: "#e4e8ed",
  button: "#0c131a",
  buttonText: "#ffffff",
  dot: "#c9d0d8",
};
const TONES = {
  down: {
    light: "#c8243b",
    lightTint: "#fdecee",
    dark: "#ff6b7d",
    darkTint: "rgba(255,84,104,0.14)",
  },
  up: {
    light: "#0f8a5a",
    lightTint: "#e7f7ef",
    dark: "#4ee3a3",
    darkTint: "rgba(61,220,151,0.14)",
  },
  notice: {
    light: "#9a5b00",
    lightTint: "#fff4e0",
    dark: "#f5b041",
    darkTint: "rgba(245,176,65,0.14)",
  },
};

type Tone = keyof typeof TONES;

/**
 * The hot-spot mark as a 3 × 3 table of cells, which every mail app draws (inline SVG is stripped
 * by Gmail, and images on the dashboard sit behind Access).
 */
function mark(): string {
  const hot: Record<number, string> = { 4: "#e0379a", 5: "#ff6b5a", 1: "#f39ab0" };
  const cells = Array.from({ length: 9 }, (_, index) => {
    const colour = hot[index];
    const style = `width:6px;height:6px;border-radius:3px;font-size:0;line-height:0;background:${colour ?? LIGHT.dot};`;
    return `<td class="${colour === undefined ? "dot" : ""}" style="${style}">&nbsp;</td>`;
  });
  const rows = [0, 3, 6].map((start) => `<tr>${cells.slice(start, start + 3).join("")}</tr>`);
  return `<table role="presentation" cellpadding="0" cellspacing="2" style="border-collapse:separate;">${rows.join("")}</table>`;
}

function html(parts: Parts, toneName: Tone): string {
  const tone = TONES[toneName];
  const action = parts.action ?? "Open the incident";
  const facts = parts.facts
    .map(
      (fact) =>
        `<tr><td class="k line muted" style="padding:10px 0;border-bottom:1px solid ${LIGHT.line};font-size:13px;color:${LIGHT.muted};width:130px;vertical-align:top;">${escape(fact.label)}</td>` +
        `<td class="line fg" style="padding:10px 0;border-bottom:1px solid ${LIGHT.line};font-size:${fact.mono === true ? "13px;" + MONO : "14px;"}color:${LIGHT.fg};word-break:break-word;">${escape(fact.value)}</td></tr>`,
    )
    .join("");
  // Non-breaking hyphens keep hostnames such as compass-docs.example.com on one line where they fit.
  const title = escape(parts.title).replaceAll("-", "‑");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escape(parts.subject)}</title>
<style>
@media (max-width:480px){.pad{padding-left:20px!important;padding-right:20px!important}.h1{font-size:19px!important}.k{width:92px!important}}
@media (prefers-color-scheme:dark){
.bg{background:#0b0f14!important}.card{background:#11171e!important;border-color:#1f2a35!important}
.fg{color:#e9eef3!important}.muted{color:#93a0ad!important}.line{border-color:#1f2a35!important}
.dot{background:#2a3440!important}.button{background:#7af4ff!important}.button a{color:#04070a!important}
.drill-note{background:rgba(245,176,65,0.14)!important;color:#f5b041!important}
.tone{color:${tone.dark}!important}.tint{background:${tone.darkTint}!important}.bar{background:${tone.dark}!important}
}
</style></head>
<body class="bg" style="margin:0;padding:0;background:${LIGHT.bg};">
<div style="display:none;max-height:0;overflow:hidden;">${escape(parts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${LIGHT.bg};"><tr><td align="center" style="padding:28px 14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;${FONT}">
<tr><td style="padding:0 4px 16px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle;">${mark()}</td><td class="fg" style="vertical-align:middle;padding-left:9px;font-size:17px;font-weight:500;letter-spacing:-0.03em;color:${LIGHT.fg};">infrared</td></tr></table></td></tr>
<tr><td class="card" style="background:${LIGHT.card};border:1px solid ${LIGHT.line};border-radius:14px;overflow:hidden;">
<div class="bar" style="height:4px;background:${tone.light};border-radius:14px 14px 0 0;"></div>
<div class="pad" style="padding:26px 28px 8px;">
${
  parts.drillNote === undefined
    ? ""
    : `<p class="drill-note" style="margin:0 0 14px;padding:10px 12px;border-radius:9px;background:#fff4e0;color:#8a5300;font-size:13px;line-height:1.5;">${escape(parts.drillNote)}</p>\n`
}<span class="tint tone" style="display:inline-block;padding:4px 10px;border-radius:999px;background:${tone.lightTint};color:${tone.light};font-size:12px;font-weight:600;">&#9679; ${escape(parts.badge)}</span>
<h1 class="h1 fg" style="margin:14px 0 8px;font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.02em;color:${LIGHT.fg};overflow-wrap:anywhere;">${title}</h1>
<p class="muted" style="margin:0 0 18px;font-size:15px;line-height:1.55;color:${LIGHT.muted};">${escape(parts.lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="line" style="border-top:1px solid ${LIGHT.line};">${facts}</table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 20px;"><tr><td class="button" style="border-radius:9px;background:${LIGHT.button};"><a href="${escape(parts.link)}" style="display:inline-block;padding:12px 18px;font-size:14px;font-weight:600;color:${LIGHT.buttonText};text-decoration:none;">${escape(action)}</a></td></tr></table>
</div>
<div class="pad line muted" style="padding:14px 28px 20px;border-top:1px solid ${LIGHT.line};font-size:13px;line-height:1.55;color:${LIGHT.muted};">${escape(parts.foot)}</div>
</td></tr>
<tr><td class="muted" style="padding:16px 4px 0;font-size:12px;line-height:1.5;color:${LIGHT.muted};">Sent by infrared, ground control for your stack. You get these because you're on its alert list.</td></tr>
</table></td></tr></table>
</body></html>
`;
}

function text(parts: Parts): string {
  return [
    ...(parts.drillNote === undefined ? [] : [parts.drillNote, ""]),
    `${parts.title}.`,
    "",
    parts.lead,
    "",
    ...parts.facts.map((fact) => `${`${fact.label}:`.padEnd(18)}${fact.value}`),
    "",
    `${parts.action ?? "Open the incident"}: ${parts.link}`,
    "",
    parts.foot,
    "",
    "infrared · ground control for your stack",
    "",
  ].join("\n");
}

/**
 * Builds the alert as a designed HTML email with a plain-text version. The message depends only on
 * stored incident data, never on the current time, so a retried send is identical and Resend's
 * idempotency key deduplicates it.
 */
export function buildAlertMessage(context: AlertContext): AlertMessage {
  const parts = partsOf(context);
  if (context.drill === true) {
    parts.subject = `Drill: ${parts.subject}`;
    parts.preheader = `A failure drill, not a real outage. ${parts.preheader}`;
    parts.drillNote =
      "This is a failure drill, started from infrared's System page. None of your monitors are affected.";
  }
  return {
    subject: parts.subject,
    text: text(parts),
    html: html(parts, context.event === "opened" ? "down" : "up"),
  };
}

/** What a heartbeat's alert says, all from stored data so a retried send is identical. */
export interface HeartbeatAlertContext {
  event: "opened" | "recovered";
  incidentId: string;
  heartbeatLabel: string;
  projectLabel: string | null;
  /** The node it hangs beneath and what that runs on, such as "site · Cloudflare Worker". */
  runsOn: string | null;
  /** Its cron and time zone, or its period, such as "17 3 * * * UTC". */
  schedule: string;
  graceMinutes: number;
  /** When the run that opened the incident was due, as a run ID. */
  dueRunId: string;
  reason: "missed" | "reported_failure";
  /** A failed run's error lines. */
  errors: readonly string[];
  /** The last run that passed before the one that opened it. */
  lastPass: { at: string; durationMs: number | null } | null;
  /** The last deploy of the node it hangs beneath before the run was due. */
  lastDeploy: { label: string; at: string } | null;
  openedAt: string;
  recoveredAt: string | null;
  /** When the run that recovered it was due. */
  recoveryDueRunId: string | null;
  dashboardOrigin: string;
  /** The IANA time zone the email gives times in (the topology's alertEmail.timeZone). */
  timeZone: string;
}

function seconds(durationMs: number): string {
  return durationMs < 10_000
    ? `${(durationMs / 1000).toFixed(1)} s`
    : formatDuration(new Date(0).toISOString(), new Date(durationMs).toISOString());
}

function heartbeatParts(context: HeartbeatAlertContext): Parts {
  const link = `${context.dashboardOrigin}/incidents/${encodeURIComponent(context.incidentId)}`;
  const label = context.heartbeatLabel;
  const due = Date.parse(context.dueRunId);
  const zone = context.timeZone;
  const dueTime = formatClock(new Date(due), zone);
  const missed = context.reason === "missed";
  const where: Fact[] = [
    ...(context.projectLabel === null ? [] : [{ label: "Project", value: context.projectLabel }]),
    ...(context.runsOn === null ? [] : [{ label: "Runs on", value: context.runsOn }]),
  ];

  if (context.event === "opened") {
    const lastPass = context.lastPass;
    const lastDeploy = context.lastDeploy;
    return {
      badge: missed ? "Missed" : "Failed",
      subject: `${missed ? "Missed" : "Failed"}: ${label} (due ${dueTime})`,
      preheader: `${
        missed
          ? `No report ${String(context.graceMinutes)} minutes after it was due.`
          : "It reported a failure."
      } Opened ${formatClock(new Date(context.openedAt), zone)}.`,
      title: missed ? `${label} didn't report` : `${label} reported a failure`,
      lead: missed
        ? `It was due at ${dueTime} and still hadn't reported ${String(context.graceMinutes)} minutes later, so infrared opened an incident.`
        : `It was due at ${dueTime} and reported a failure, so infrared opened an incident.`,
      facts: [
        ...where,
        { label: "Schedule", value: context.schedule, mono: true },
        { label: "Due", value: formatTime(new Date(due).toISOString(), zone) },
        ...(context.errors.length === 0
          ? []
          : [{ label: "Error", value: context.errors.join(" · "), mono: true }]),
        ...(lastPass === null
          ? []
          : [
              {
                label: "Last report",
                value: `${formatTime(lastPass.at, zone)}${lastPass.durationMs === null ? "" : ` · took ${seconds(lastPass.durationMs)}`}`,
              },
            ]),
        ...(lastDeploy === null
          ? []
          : [
              {
                label: "Last deploy",
                value: `${lastDeploy.label}, ${formatDuration(lastDeploy.at, new Date(due).toISOString())} before it was due`,
              },
            ]),
      ],
      foot: "You'll get one more email when it next reports a pass, and nothing in between.",
      link,
    };
  }

  const recoveredAt = context.recoveredAt ?? context.openedAt;
  const duration = formatDuration(context.openedAt, recoveredAt);
  const recoveryDue = formatClock(
    new Date(Date.parse(context.recoveryDueRunId ?? context.dueRunId)),
    zone,
  );
  return {
    badge: "Recovered",
    subject: `Recovered: ${label}, after ${duration}`,
    preheader: `It passed when due at ${recoveryDue}. Open for ${duration}.`,
    title: `${label} is reporting again`,
    lead: `It passed when due at ${recoveryDue}, ${duration} after the incident opened.`,
    facts: [
      ...where,
      { label: "Was failing with", value: REASON_LABELS[context.reason] },
      { label: "Recovered", value: formatTime(recoveredAt, zone) },
      { label: "Open for", value: duration },
    ],
    foot: "This incident is closed. Its timeline and history stay in infrared.",
    link,
  };
}

/** A heartbeat's alert, in the same design as a monitor's. */
export function buildHeartbeatMessage(context: HeartbeatAlertContext): AlertMessage {
  const parts = heartbeatParts(context);
  return {
    subject: parts.subject,
    text: text(parts),
    html: html(parts, context.event === "opened" ? "down" : "up"),
  };
}

const DAY_MS = 86_400_000;

const DAY = new Intl.DateTimeFormat("en-AU", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "9 days", "1 day". */
const days = (count: number) => `${String(count)} ${count === 1 ? "day" : "days"}`;

/**
 * How far an expiry is from when the notice was raised: "expires in 9 days", "expires today" or
 * "expired 2 days ago".
 */
function expiryWords(expiresAt: string, at: string): { expired: boolean; text: string } {
  const left = Date.parse(expiresAt) - Date.parse(at);
  if (left <= 0) {
    const ago = Math.floor(-left / DAY_MS);
    return { expired: true, text: ago === 0 ? "expired today" : `expired ${days(ago)} ago` };
  }
  const count = Math.floor(left / DAY_MS);
  return { expired: false, text: count === 0 ? "expires today" : `expires in ${days(count)}` };
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

function noticeParts(payload: NoticePayload, origin: string, timeZone: string): Parts {
  const domains = `${origin}/monitors#domains`;
  switch (payload.kind) {
    case "certificate": {
      const expiry = expiryWords(payload.notAfter, payload.at);
      const title = expiry.expired
        ? `${payload.host}'s certificate has expired`
        : `${payload.host}'s certificate hasn't renewed`;
      return {
        badge: "Notice",
        subject: `Notice: ${title}`,
        preheader: sentence(`It ${expiry.text}`),
        title,
        lead: expiry.expired
          ? sentence(`It ${expiry.text}`)
          : `${sentence(`It ${expiry.text}`)} Nothing is down yet.`,
        facts: [
          { label: "Host", value: payload.host, mono: true },
          { label: "Expires", value: formatTime(payload.notAfter, timeZone) },
          { label: "Issued by", value: payload.issuer },
          { label: "Issued", value: formatTime(payload.notBefore, timeZone) },
          { label: "Source", value: "Certificate Transparency logs" },
        ],
        foot:
          payload.stage === "overdue"
            ? "One more notice 3 days before it expires."
            : "This is the last notice for this certificate.",
        link:
          payload.monitor === null
            ? `${origin}/monitors`
            : `${origin}/monitors/${encodeURIComponent(payload.monitor)}`,
        action: "Open the monitor",
      };
    }
    case "domain_expiring": {
      const expiry = expiryWords(payload.expiresAt, payload.at);
      const title = expiry.expired
        ? `${payload.domain} has expired`
        : `${payload.domain} ${expiry.text}`;
      return {
        badge: "Notice",
        subject: `Notice: ${title}`,
        preheader: `Expires ${DAY.format(new Date(payload.expiresAt))}.`,
        title,
        lead:
          payload.registrar === null
            ? "Renew it with its registrar."
            : `Renew it with ${payload.registrar.replace(/\.$/, "")}.`,
        facts: [
          { label: "Domain", value: payload.domain, mono: true },
          {
            label: "Expires",
            value: `${DAY.format(new Date(payload.expiresAt))} · ${
              payload.source === "registry" ? "from the registry" : "declared in the topology"
            }`,
          },
          ...(payload.registrar === null ? [] : [{ label: "Registrar", value: payload.registrar }]),
        ],
        foot:
          payload.stage === 30
            ? "One more notice 7 days before it expires."
            : "This is the last notice for this date.",
        link: domains,
        action: "Open Domains",
      };
    }
    case "name_servers": {
      const title = `${payload.domain}'s name servers changed`;
      return {
        badge: "Notice",
        subject: `Notice: ${title}`,
        preheader: `Seen in DNS ${formatTime(payload.changedAt, timeZone)}.`,
        title,
        lead: `Seen in DNS ${formatTime(payload.changedAt, timeZone)}.`,
        facts: [
          { label: "Domain", value: payload.domain, mono: true },
          { label: "Before", value: payload.before.join(", "), mono: true },
          { label: "Now", value: payload.after.join(", "), mono: true },
        ],
        foot: "One notice per change.",
        link: domains,
        action: "Open Domains",
      };
    }
    case "dnssec": {
      const title = `${payload.domain}'s DNSSEC is broken`;
      return {
        badge: "Notice",
        subject: `Notice: ${title}`,
        preheader: "Resolvers that validate DNSSEC can't look it up.",
        title,
        lead: "Resolvers that validate DNSSEC can't look it up.",
        facts: [
          { label: "Domain", value: payload.domain, mono: true },
          { label: "Since", value: formatTime(payload.since, timeZone) },
          ...(payload.nameServers.length === 0
            ? []
            : [{ label: "Name servers", value: payload.nameServers.join(", "), mono: true }]),
        ],
        foot: "One notice each time it breaks.",
        link: domains,
        action: "Open Domains",
      };
    }
  }
}

/**
 * A notice's email, in the alerts' design in amber. Built only from what was stored when it was
 * raised, so a retried send is identical.
 */
export function buildNoticeMessage(
  payload: NoticePayload,
  dashboardOrigin: string,
  timeZone: string,
): AlertMessage {
  const parts = noticeParts(payload, dashboardOrigin, timeZone);
  return { subject: parts.subject, text: text(parts), html: html(parts, "notice") };
}
