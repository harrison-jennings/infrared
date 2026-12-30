import type { UpdateStatus } from "../../src/shared/api";
import { linkify } from "../../src/shared/linkify";
import { usableTimeZone } from "../../src/shared/time-zone";
import {
  PUBLIC_HISTORY_DAYS,
  PUBLIC_INCIDENT_DAYS,
  type PublicComponent,
  type PublicDay,
  type PublicIncident,
  type PublicMaintenance,
  type PublicSnapshot,
  SNAPSHOT_STALE_MS,
} from "../../src/shared/status";
import type { ProfilePlatform } from "../../src/shared/topology";

/**
 * Renders the public status page from a snapshot, as one HTML document. Pure: the same snapshot
 * and time give the same page. Every piece of text is escaped; the only links made are the page's
 * configured ones and web or email addresses in written updates.
 */

/** Where "Powered by infrared" links, once infrared has a site of its own. */
const INFRARED_SITE: string | null = null;

const MINUTE_MS = 60_000;

const PATHS = {
  operational: "M1.75 8a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0 -12.5 0M5.3 8.2l1.8 1.8 3.6-3.9",
  outage: "M8 2.1l6.3 11.2H1.7zM8 6.6v3.1M8 11.5v.05",
  maintenance: "M1.75 8a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0 -12.5 0M6.4 5.6v4.8M9.6 5.6v4.8",
  none: "M1.75 8a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0 -12.5 0",
  investigating: "M2.25 7a4.75 4.75 0 1 0 9.5 0a4.75 4.75 0 1 0 -9.5 0M10.5 10.5l3.25 3.25",
  identified:
    "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0M8 1v3.2M8 11.8V15M1 8h3.2M11.8 8H15M8 7.95v.1",
  monitoring: "M1.5 8.5h2.8l1.6-4.2 3.2 8 1.7-3.8h3.7",
  resolved: "M1.75 8a6.25 6.25 0 1 0 12.5 0a6.25 6.25 0 1 0 -12.5 0M5.3 8.2l1.8 1.8 3.6-3.9",
  out: "M4.5 2.5h5v5M9.5 2.5l-7 7",
  chevron: "M6 3.5L10.5 8 6 12.5",
} as const;

const STATE_WORDS = {
  operational: "Operational",
  outage: "Outage",
  maintenance: "In maintenance",
  none: "No data",
} as const;

const UPDATE_WORDS: Record<UpdateStatus, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};

const PROFILES: Record<ProfilePlatform, { label: string; size: number; path: string }> = {
  github: {
    label: "GitHub profile",
    size: 20,
    path: "M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z",
  },
  linkedin: {
    label: "LinkedIn profile",
    size: 19,
    path: "M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45z",
  },
};

/** infrared's mark; status.css colours and animates it. */
const MARK =
  '<svg class="mark" width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><circle cx="6" cy="6" r="2.67"/><circle cx="16" cy="6" r="3.36"/><circle cx="26" cy="6" r="3.19"/><circle cx="6" cy="16" r="2.70"/><circle cx="16" cy="16" r="3.59"/><circle cx="26" cy="16" r="3.36"/><circle cx="6" cy="26" r="2.61"/><circle cx="16" cy="26" r="2.70"/><circle cx="26" cy="26" r="2.67"/></svg>';

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function icon(path: string, className = "ico s13"): string {
  return `<svg class="${className}" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
}

/** Formats times in the page's configured zone; the page's script redoes them in the visitor's. */
class Clock {
  private readonly time: Intl.DateTimeFormat;
  private readonly date: Intl.DateTimeFormat;
  private readonly zone: Intl.DateTimeFormat;

  readonly timeZone: string;

  constructor(zone: string) {
    const timeZone = usableTimeZone(zone);
    this.timeZone = timeZone;
    this.time = new Intl.DateTimeFormat("en-AU", { timeZone, hour: "numeric", minute: "2-digit" });
    this.date = new Intl.DateTimeFormat("en-AU", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    this.zone = new Intl.DateTimeFormat("en-AU", { timeZone, timeZoneName: "short" });
  }

  /** A `<time>` element the script can localise. */
  tag(iso: string, kind: "time" | "date" | "datetime", withZone = false): string {
    const at = new Date(iso);
    const text =
      kind === "time"
        ? this.time.format(at)
        : kind === "date"
          ? this.date.format(at)
          : `${this.date.format(at)}, ${this.time.format(at)}`;
    const zone = withZone ? ` ${this.zoneName(at)}` : "";
    return `<time datetime="${escapeHtml(at.toISOString())}" data-t="${kind}"${withZone ? " data-zone" : ""}>${escapeHtml(text + zone)}</time>`;
  }

  zoneName(at: Date): string {
    return this.zone.formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "";
  }
}

function duration(minutes: number): string {
  const whole = Math.max(1, Math.round(minutes));
  if (whole < 60) return `${String(whole)} min`;
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(rest)}min`;
}

/** 99.98%, cut down rather than rounded up, so a bad day never reads as 100%. */
export function percent(share: number): string {
  if (share >= 1) return "100%";
  return `${(Math.floor(share * 10_000) / 100).toFixed(2)}%`;
}

/** Plain text with web and email addresses as links, everything escaped. */
function richText(message: string): string {
  return linkify(message)
    .map((part) =>
      part.kind === "text"
        ? escapeHtml(part.text)
        : `<a href="${escapeHtml(part.href)}" rel="nofollow noopener noreferrer" target="_blank">${escapeHtml(part.text)}</a>`,
    )
    .join("");
}

/** A day's date, YYYY-MM-DD, as "Sat 28 Nov". */
function dayName(date: string): string {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** Pads a component's days to the full history with days before it was monitored. */
function fullHistory(days: readonly PublicDay[]): (PublicDay | { date: string; missing: true })[] {
  const last = days.at(-1)?.date;
  if (last === undefined || days.length >= PUBLIC_HISTORY_DAYS)
    return days.slice(-PUBLIC_HISTORY_DAYS);
  const lastMs = Date.parse(`${last}T00:00:00Z`);
  const padding = Array.from({ length: PUBLIC_HISTORY_DAYS - days.length }, (_, index) => ({
    date: new Date(lastMs - (PUBLIC_HISTORY_DAYS - 1 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10),
    missing: true as const,
  }));
  return [...padding, ...days];
}

function bar(
  day: PublicDay | { date: string; missing: true },
  index: number,
  count: number,
  ongoing: boolean,
): string {
  const side = index < 8 ? " start" : index > count - 9 ? " end" : "";
  const label =
    index === count - 1 ? "Today" : index === count - 2 ? "Yesterday" : dayName(day.date);
  let className = "";
  let text: string;
  if ("missing" in day || day.availability === null) {
    className = "none";
    text = "No data";
  } else if (day.downMinutes > 0) {
    className = day.downMinutes < 30 ? "minor" : "major";
    if (ongoing) className += " ongoing";
    text = `${percent(day.availability)} · ${duration(day.downMinutes)} down${ongoing ? ", ongoing" : ""}`;
    if (day.maintenanceMinutes > 0) {
      text += ` · ${duration(day.maintenanceMinutes)} maintenance, not counted`;
    }
  } else if (day.maintenanceMinutes > 0) {
    className = "maint";
    text = `100% · ${duration(day.maintenanceMinutes)} planned maintenance, not counted`;
  } else {
    text = "100% · Operational all day";
  }
  return `<span class="bar${className === "" ? "" : ` ${className}`}"><span class="tip${side}"><b>${escapeHtml(label)}</b><span>${escapeHtml(text)}</span></span></span>`;
}

function componentRow(component: PublicComponent): string {
  const days = fullHistory(component.days);
  const outageDays = component.days.filter((day) => day.downMinutes > 0).length;
  const name = escapeHtml(component.name);
  const title =
    component.link === null
      ? `<span class="cname">${name}</span>`
      : `<a class="cname" href="${escapeHtml(component.link)}">${name}${icon(PATHS.out, "ico s13 out")}<span class="sr"> (opens the site)</span></a>`;
  const uptime = component.uptime === null ? "No data" : percent(component.uptime);
  const summary =
    component.uptime === null
      ? `${STATE_WORDS[component.state]}. No data yet.`
      : `${STATE_WORDS[component.state]}. ${percent(component.uptime)} uptime over the last ${String(PUBLIC_HISTORY_DAYS)} days, with outages on ${String(outageDays)} ${outageDays === 1 ? "day" : "days"}.`;
  return `<div class="comp">
  <div class="crow">
    ${component.icon === null ? "" : `<img class="cicon" src="${escapeHtml(component.icon)}" alt="" width="26" height="26">`}
    ${title}
    <span class="state ${component.state}">${icon(PATHS[component.state])}${STATE_WORDS[component.state]}</span>
    <span class="uptime"><b class="mono">${uptime}</b>${component.uptime === null ? "" : " uptime"}</span>
  </div>
  <p class="sr">${escapeHtml(summary)}</p>
  <div class="bars" aria-hidden="true">${days
    .map((day, index) =>
      bar(day, index, days.length, index === days.length - 1 && component.state === "outage"),
    )
    .join("")}</div>
  <div class="axis" aria-hidden="true"><span>${String(PUBLIC_HISTORY_DAYS)} days ago</span><span>Today</span></div>
</div>`;
}

function updates(list: PublicIncident["updates"], clock: Clock): string {
  return `<ol class="ups" aria-label="Updates, newest first">${list
    .map(
      (update) =>
        `<li class="up"><span class="ust ${update.status}"><b>${icon(PATHS[update.status])}${UPDATE_WORDS[update.status]}</b><span class="mono">${clock.tag(update.at, "time")}</span></span><p class="utext">${richText(update.message)}</p></li>`,
    )
    .join("")}</ol>`;
}

export function renderPage(snapshot: PublicSnapshot | null, now: number): string {
  if (snapshot === null) {
    return document(
      null,
      null,
      `<header class="top"><div class="wrap"><span class="brand"><b>Status</b></span></div></header>
<main class="wrap">
  <section class="hero unknown" aria-label="Overall status"><span class="badge">${icon(PATHS.none, "ico")}</span><h1>Status isn’t available yet</h1></section>
</main>
${footer(null, now)}`,
    );
  }

  const clock = new Clock(snapshot.page.timeZone);
  const components = snapshot.groups.flatMap((group) => group.components);
  const names = components.map((component) => component.name);
  const labelOf = (index: number): string => {
    const component = components[index];
    if (component === undefined) return "";
    if (names.filter((name) => name === component.name).length === 1) return component.name;
    const group = snapshot.groups.find((candidate) => candidate.components.includes(component));
    return group?.name === null || group === undefined
      ? component.name
      : `${component.name} (${group.name})`;
  };
  const iconOf = (index: number): string => {
    const path = components[index]?.icon;
    return path == null ? "" : `<img src="${escapeHtml(path)}" alt="" width="24" height="24">`;
  };
  const nowIso = new Date(now).toISOString();
  const open = snapshot.incidents.filter((incident) => incident.resolvedAt === null);
  const past = snapshot.incidents.filter(
    (incident) =>
      incident.resolvedAt !== null &&
      now - Date.parse(incident.startedAt) <= PUBLIC_INCIDENT_DAYS * 86_400_000,
  );
  const inProgress = snapshot.maintenance.filter(
    (window) => window.startsAt <= nowIso && window.endsAt > nowIso,
  );
  const upcoming = snapshot.maintenance.filter((window) => window.startsAt > nowIso);
  const finished = snapshot.maintenance.filter(
    (window) =>
      window.endsAt <= nowIso &&
      now - Date.parse(window.startsAt) <= PUBLIC_INCIDENT_DAYS * 86_400_000,
  );
  const page = snapshot.page;

  // A breadcrumb: the site, which links to it, then this page, which doesn't.
  const site = `${page.icon === null ? "" : `<img src="${escapeHtml(page.icon)}" alt="" width="32" height="32">`}<b>${escapeHtml(page.title)}</b>`;
  const header = `<header class="top"><div class="wrap">
  <div class="brand">${
    page.link === null
      ? `<span class="brand-site">${site}</span>`
      : `<a class="brand-site" href="${escapeHtml(page.link)}">${site}</a>`
  }<span class="brand-sep" aria-hidden="true">/</span><span class="brand-page">status</span></div>
  ${
    page.profiles.length === 0
      ? ""
      : `<nav class="socials" aria-label="Elsewhere">${page.profiles
          .map((profile) => {
            const brand = PROFILES[profile.platform];
            return `<a class="social" href="${escapeHtml(profile.url)}" aria-label="${brand.label}" rel="me noopener" target="_blank"><svg width="${String(brand.size)}" height="${String(brand.size)}" viewBox="0 0 24 24" aria-hidden="true"><path d="${brand.path}"/></svg></a>`;
          })
          .join("")}</nav>`
  }
</div></header>`;

  const happening =
    open.length === 0 && inProgress.length === 0
      ? `<section class="hero" aria-label="Overall status"><span class="badge">${icon(PATHS.operational, "ico")}</span><h1>All systems operational</h1></section>`
      : `<section class="sec" aria-labelledby="now-h">
  <div class="sech"><h1 id="now-h">Happening now</h1></div>
  ${open
    .map(
      (incident, index) => `<article class="card event" aria-labelledby="incident-${String(index)}">
    <div class="ehead">${iconOf(incident.component)}<h2 id="incident-${String(index)}">${escapeHtml(labelOf(incident.component))}</h2><span class="tag">${icon(PATHS.outage)}Outage</span></div>
    <p class="emeta">Started ${clock.tag(incident.startedAt, "time")} · ongoing for ${duration((now - Date.parse(incident.startedAt)) / MINUTE_MS)}</p>
    ${incident.updates.length === 0 ? `<p class="quiet">No updates yet.</p>` : updates(incident.updates, clock)}
  </article>`,
    )
    .join("\n  ")}
  ${inProgress.map((window, index) => maintenanceCard(window, index, clock, labelOf, iconOf)).join("\n  ")}
</section>`;

  const services =
    components.length === 0
      ? ""
      : `<section class="sec" aria-labelledby="services-h">
  <div class="sech"><h2 id="services-h">Services</h2>
    <ul class="legend" aria-label="Bar key"><li><i class="sw"></i>Operational</li><li><i class="sw minor"></i>Down under 30 min</li><li><i class="sw major"></i>Down 30 min or more</li><li><i class="sw maint"></i>Maintenance</li><li><i class="sw none"></i>No data</li></ul>
  </div>
  ${snapshot.groups
    .map((group) => {
      if (group.name === null)
        return `<div class="card">${group.components.map(componentRow).join("")}</div>`;
      const down = group.components.filter((component) => component.state === "outage").length;
      const maintenance = group.components.filter((c) => c.state === "maintenance").length;
      const summary =
        down > 0
          ? `${String(down)} of ${String(group.components.length)} down`
          : maintenance > 0
            ? `${String(maintenance)} in maintenance`
            : group.components.every((component) => component.state === "none")
              ? "No data"
              : "Operational";
      return `<section class="card" aria-label="${escapeHtml(group.name)}"><div class="ghead"><h3>${escapeHtml(group.name)}</h3><span class="gsum">${summary}</span></div>${group.components.map(componentRow).join("")}</section>`;
    })
    .join("\n  ")}
</section>`;

  const planned =
    upcoming.length === 0
      ? ""
      : `<section class="sec" aria-labelledby="planned-h">
  <div class="sech"><h2 id="planned-h">Planned maintenance</h2><span>Upcoming</span></div>
  <div class="card">${upcoming
    .map(
      (window) =>
        `<div class="mrow"><span class="mdate"><b>${clock.tag(window.startsAt, "date")}</b><span class="mono">${clock.tag(window.startsAt, "time")}–${clock.tag(window.endsAt, "time")}</span></span><div><h3>${escapeHtml(window.title)}</h3><p>${escapeHtml(list(window.components.map(labelOf)))}${window.note === null ? "" : `. ${escapeHtml(window.note)}`}</p></div></div>`,
    )
    .join("")}</div>
</section>`;

  const history = `<section class="sec" aria-labelledby="past-h">
  <div class="sech"><h2 id="past-h">Past incidents</h2><span>Last ${String(PUBLIC_INCIDENT_DAYS)} days</span></div>
  ${
    past.length + finished.length === 0
      ? `<div class="card"><p class="quiet empty">No incidents in the last ${String(PUBLIC_INCIDENT_DAYS)} days.</p></div>`
      : `<div class="pastlist">${[
          ...past.map((incident) => ({
            startedAt: incident.startedAt,
            html: pastIncident(incident),
          })),
          ...finished.map((window) => ({ startedAt: window.startsAt, html: pastWindow(window) })),
        ]
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .map((row) => row.html)
          .join("")}</div>`
  }
</section>`;

  function pastWindow(window: PublicMaintenance): string {
    const lasted = duration((Date.parse(window.endsAt) - Date.parse(window.startsAt)) / MINUTE_MS);
    return `<details class="past maint"><summary><span class="pdate">${clock.tag(window.startsAt, "date")}</span><span class="ptitle">${iconOf(window.components[0] ?? -1)}<span><b>${escapeHtml(window.title)}</b><i>Maintenance · ${clock.tag(window.startsAt, "time")} to ${clock.tag(window.endsAt, "time")}</i></span></span><span class="pdur mono">${lasted}</span>${icon(PATHS.chevron, "ico chev")}</summary><div class="pbody"><p class="quiet">${escapeHtml(list(window.components.map(labelOf)))}${window.note === null ? "" : `. ${escapeHtml(window.note)}`}</p></div></details>`;
  }

  function pastIncident(incident: PublicIncident): string {
    const end = incident.resolvedAt ?? nowIso;
    const lasted = duration((Date.parse(end) - Date.parse(incident.startedAt)) / MINUTE_MS);
    const label = escapeHtml(labelOf(incident.component));
    return `<details class="past"><summary><span class="pdate">${clock.tag(incident.startedAt, "date")}</span><span class="ptitle">${iconOf(incident.component)}<span><b>${label}</b><i>Resolved · ${clock.tag(incident.startedAt, "time")} to ${clock.tag(end, "time")}</i></span></span><span class="pdur mono">${lasted}</span>${icon(PATHS.chevron, "ico chev")}</summary><div class="pbody">${
      incident.updates.length === 0
        ? `<p class="quiet">${label} had an outage from ${clock.tag(incident.startedAt, "time")} to ${clock.tag(end, "time")}. No updates were posted.</p>`
        : updates(incident.updates, clock)
    }</div></details>`;
  }

  return document(
    page.title,
    page.icon,
    `${header}
<main class="wrap">
${happening}
${services}
${planned}
${history}
</main>
${footer({ generatedAt: snapshot.generatedAt, clock }, now)}`,
  );
}

function maintenanceCard(
  window: PublicMaintenance,
  index: number,
  clock: Clock,
  labelOf: (index: number) => string,
  iconOf: (index: number) => string,
): string {
  return `<article class="card event maint" aria-labelledby="maintenance-${String(index)}">
    <div class="ehead">${iconOf(window.components[0] ?? -1)}<h3 id="maintenance-${String(index)}">${escapeHtml(window.title)}</h3><span class="tag">${icon(PATHS.maintenance)}Maintenance in progress</span></div>
    <p class="emeta">${clock.tag(window.startsAt, "time")} to ${clock.tag(window.endsAt, "time")} · ${escapeHtml(list(window.components.map(labelOf)))}</p>
    ${window.note === null ? "" : `<p class="note">${escapeHtml(window.note)}</p>`}
  </article>`;
}

/** "A", "A and B", "A, B and C". */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

function footer(updated: { generatedAt: string; clock: Clock } | null, now: number): string {
  const powered = `<span>Powered by</span>${MARK}<span class="wordmark" aria-hidden="true"><span class="wi">ı<span class="wdot"></span></span>nfrared</span>`;
  const credit =
    INFRARED_SITE === null
      ? `<span class="powered" aria-label="Powered by infrared">${powered}</span>`
      : `<a class="powered" href="${INFRARED_SITE}" aria-label="Powered by infrared">${powered}</a>`;
  if (updated === null)
    return `<footer class="foot"><div class="wrap"><span></span>${credit}</div></footer>`;
  const age = now - Date.parse(updated.generatedAt);
  const stale = age > SNAPSHOT_STALE_MS;
  const minutes = Math.round(age / MINUTE_MS);
  const ago = stale
    ? ` · ${minutes < 120 ? `${String(minutes)} minutes ago` : `${String(Math.round(minutes / 60))} hours ago`}`
    : "";
  return `<footer class="foot"><div class="wrap">
  <span class="updated${stale ? " late" : ""}" data-generated="${escapeHtml(updated.generatedAt)}"><b>Last updated ${updated.clock.tag(updated.generatedAt, "datetime", true)}<span data-ago>${ago}</span></b><span data-zone-note>Times are in ${escapeHtml(updated.clock.zoneName(new Date(now)))}.</span></span>
  ${credit}
</div></footer>`;
}

/** `title` is the page's own name, or null before the first snapshot names it. */
function document(title: string | null, favicon: string | null, body: string): string {
  const name = title === null ? "Status" : `${escapeHtml(title)} status`;
  const description =
    title === null ? "Live service status." : `Live status of ${escapeHtml(title)}'s services.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<meta name="description" content="${description}">
<meta name="color-scheme" content="dark light">
<link rel="preload" href="/assets/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/status.css">
${favicon === null ? "" : `<link rel="icon" href="${escapeHtml(favicon)}">`}
<script src="/assets/time.js" defer></script>
</head>
<body>
${body}
</body>
</html>
`;
}
