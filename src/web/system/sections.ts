import type {
  CertificatesStatusView,
  CloudflareStatusView,
  ConnectorStatusView,
  ConnectorView,
  ListingsStatusView,
  ProviderFeedView,
  SystemResponse,
  SystemUsage,
  UsageMeasure,
  UsageStatus,
} from "../../shared/api";
import type { ConnectorId } from "../../shared/connectors";
import type { IconTone } from "../components/tones";
import { ageText, domainReadWords } from "../topology/delivery-words";
import type { LogoKey } from "../topology/logos";
import { feedReasonText } from "./feeds";

/** The System page's sections, each a tab with its own address. */
export type SectionId = "overview" | "sources" | "alerts" | "usage";

export const SECTIONS: readonly { id: SectionId; label: string; path: string }[] = [
  { id: "overview", label: "Overview", path: "/system" },
  { id: "sources", label: "Sources", path: "/system/sources" },
  { id: "alerts", label: "Alerts", path: "/system/alerts" },
  { id: "usage", label: "Usage", path: "/system/usage" },
];

/** The section an address names: the Overview at /system, null for an unknown one. */
export function sectionOf(param: string | undefined): SectionId | null {
  if (param === undefined) return "overview";
  if (param === "overview") return null;
  return SECTIONS.find((section) => section.id === param)?.id ?? null;
}

/** One source on the Sources tab: a connector, summed up in a line or two. */
export interface Source {
  id: ConnectorId;
  name: string;
  logo: LogoKey | "globe" | "lock";
  /** Its credential's kind, or "No credentials". */
  credential: string;
  /** Outage when it has stopped, attention when part of what it reads failed or went stale. */
  tone: IconTone;
  /** "Read 4 min ago", "Not read for 18 min", "Stopped" or "Not set up". */
  state: string;
  /** What it reads, or its first problem. */
  detail: string;
  connector: ConnectorView;
}

type Summary = Pick<Source, "logo" | "tone" | "state" | "detail">;

/** The order sources appear in, after any that need attention. */
const ORDER: readonly ConnectorId[] = [
  "github",
  "cloudflare",
  "listings",
  "domains",
  "certificates",
  "statuspage",
  "google-cloud-status",
];

const count = (value: number, one: string, many: string) =>
  `${String(value)} ${value === 1 ? one : many}`;

const readText = (at: string | null, now: number) =>
  at === null ? "Not read yet" : `Read ${ageText(at, now)} ago`;

/** Attention when something it reads failed; nothing to say before its first read. */
function readTone(failing: boolean, lastReadAt: string | null): IconTone {
  if (failing) return "attention";
  return lastReadAt === null ? "none" : "operational";
}

const newest = (times: readonly (string | null)[]): string | null =>
  times
    .filter((at): at is string => at !== null)
    .sort((a, b) => a.localeCompare(b))
    .at(-1) ?? null;

/** A connector with a credential: not set up, stopped by a problem, or reading its items. */
function credentialed(
  logo: LogoKey,
  on: boolean,
  problem: string | null,
  lastReadAt: string | null,
  items: string,
  failing: string | undefined,
  at: number,
): Summary {
  if (!on) return { logo, tone: "none", state: "Not set up", detail: items };
  if (problem !== null) return { logo, tone: "outage", state: "Stopped", detail: problem };
  return {
    logo,
    tone: readTone(failing !== undefined, lastReadAt),
    state: readText(lastReadAt, at),
    detail: failing ?? items,
  };
}

function github(status: ConnectorStatusView, at: number): Summary {
  const failing = status.repositories.find((repository) => repository.problem !== null);
  const webhook =
    status.lastWebhookAt === null ? "" : ` · webhook ${ageText(status.lastWebhookAt, at)} ago`;
  return credentialed(
    "github",
    status.app === "on",
    status.problem,
    status.lastReadAt,
    `${count(status.repositories.length, "repository", "repositories")}${webhook}`,
    failing?.problem ?? undefined,
    at,
  );
}

function cloudflare(status: CloudflareStatusView, at: number): Summary {
  const failing = status.workers.find((worker) => worker.problem !== null);
  return credentialed(
    "cloudflare",
    status.token === "on",
    status.problem,
    status.lastReadAt,
    count(status.workers.length, "Worker", "Workers"),
    failing?.problem ?? undefined,
    at,
  );
}

function listings(status: ListingsStatusView, at: number): Summary {
  const failing = status.listings.find((listing) => listing.problem !== null);
  return {
    logo: "vscode",
    tone: readTone(failing !== undefined, status.lastReadAt),
    state: readText(status.lastReadAt, at),
    detail: failing?.problem ?? count(status.listings.length, "listing", "listings"),
  };
}

const capitalised = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const oldest = (times: readonly (string | null)[]): string | null =>
  times.some((at) => at === null)
    ? null
    : (times
        .filter((at): at is string => at !== null)
        .sort((a, b) => a.localeCompare(b))
        .at(0) ?? null);

/**
 * Domains: how old each kind of read is, across every domain ("DNS 50 min ago · registration
 * 25 h ago"). It needs attention only once a read is stale; a failed try that is being retried
 * is said in the detail, while the answer before it still stands.
 */
function domains(data: SystemResponse, at: number): Summary {
  const reads = data.domains.flatMap((domain) =>
    (["DNS", "Registration"] as const).map((label) => ({
      domain: domain.name,
      label,
      words: domainReadWords(label, label === "DNS" ? domain.dns : domain.registration, at),
    })),
  );
  const named = (domain: string, text: string) =>
    data.domains.length === 1 ? text : `${domain}: ${text}`;
  const stale = reads.find((read) => read.words.tone === "attention");
  if (stale !== undefined) {
    return {
      logo: "globe",
      tone: "attention",
      state: `${stale.label} ${stale.words.state.charAt(0).toLowerCase()}${stale.words.state.slice(1)}`,
      detail: named(stale.domain, capitalised(stale.words.reason ?? "no answer lately")),
    };
  }
  const dns = oldest(data.domains.map((domain) => domain.dns.readAt));
  const registration = oldest(data.domains.map((domain) => domain.registration.readAt));
  const retrying = reads.find((read) => read.words.reason !== null);
  return {
    logo: "globe",
    tone: dns === null || registration === null ? "none" : "operational",
    state:
      dns === null || registration === null
        ? "Not read yet"
        : `DNS ${ageText(dns, at)} ago · registration ${ageText(registration, at)} ago`,
    detail:
      retrying === undefined
        ? count(data.domains.length, "domain", "domains")
        : named(retrying.domain, `${retrying.label} retrying: ${retrying.words.reason ?? ""}`),
  };
}

/**
 * Certificates: how old the oldest host's read is. Like domains, it needs attention only once a
 * read is stale; a failed try, or Cert Spotter asking to wait, is said in the detail meanwhile.
 */
function certificates(status: CertificatesStatusView, at: number): Summary {
  const reads = status.hosts.map((host) => ({
    host: host.host,
    words: domainReadWords("Certificate", host.read, at),
  }));
  const named = (host: string, text: string) =>
    status.hosts.length === 1 ? text : `${host}: ${text}`;
  const stale = reads.find((read) => read.words.tone === "attention");
  if (stale !== undefined) {
    return {
      logo: "lock",
      tone: "attention",
      state: stale.words.state,
      detail: named(stale.host, capitalised(stale.words.reason ?? "no answer lately")),
    };
  }
  const oldestRead = oldest(status.hosts.map((host) => host.read.readAt));
  const retrying = reads.find((read) => read.words.reason !== null);
  return {
    logo: "lock",
    tone: oldestRead === null ? "none" : "operational",
    state: readText(oldestRead, at),
    detail:
      status.pausedUntil !== null
        ? "Paused by Cert Spotter"
        : retrying === undefined
          ? count(status.hosts.length, "host", "hosts")
          : named(retrying.host, `Retrying: ${retrying.words.reason ?? ""}`),
  };
}

/** Why a stale feed isn't being read, naming it when its connector reads several. */
function staleDetail(stale: ProviderFeedView | undefined, feeds: number): string | null {
  const reason = stale === undefined ? null : feedReasonText(stale);
  if (stale === undefined || reason === null) return null;
  return feeds === 1
    ? reason
    : `${stale.name}: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
}

/** A connector that reads public status feeds: attention when one hasn't been read lately. */
function statusFeeds(connector: ConnectorView, data: SystemResponse, at: number): Summary {
  const feeds = data.providers.feeds.filter((feed) => feed.connector === connector.id);
  const stale = feeds.find((feed) => !feed.fresh);
  const last = newest(feeds.map((feed) => feed.lastReadAt));
  let state = readText(last, at);
  if (stale !== undefined) {
    state =
      stale.lastReadAt === null ? "Not read yet" : `Not read for ${ageText(stale.lastReadAt, at)}`;
  }
  return {
    logo: connector.id === "statuspage" ? "statuspage" : "googleCloud",
    tone: readTone(stale !== undefined, last),
    state,
    detail: staleDetail(stale, feeds.length) ?? feeds.map((feed) => feed.name).join(", "),
  };
}

function summarise(connector: ConnectorView, data: SystemResponse, at: number): Source {
  let summary: Summary;
  if (connector.status !== null) summary = github(connector.status, at);
  else if (connector.cloudflare !== null) summary = cloudflare(connector.cloudflare, at);
  else if (connector.listings !== null) summary = listings(connector.listings, at);
  else if (connector.id === "domains") summary = domains(data, at);
  else if (connector.certificates !== null) summary = certificates(connector.certificates, at);
  else summary = statusFeeds(connector, data, at);
  return {
    id: connector.id,
    name: connector.name,
    credential:
      connector.certificates?.key === "on"
        ? "SSLMate API key"
        : (connector.credential?.kind ?? "No credentials"),
    connector,
    ...summary,
  };
}

const SEVERITY: Partial<Record<IconTone, number>> = { outage: 0, attention: 1 };

/** Every connector in use as a source: those that need attention first, then in a fixed order. */
export function sources(data: SystemResponse, at: number): Source[] {
  const rank = (source: Source) => SEVERITY[source.tone] ?? 2;
  const place = (source: Source) => {
    const index = ORDER.indexOf(source.id);
    return index === -1 ? ORDER.length : index;
  };
  return data.connectors
    .map((connector) => summarise(connector, data, at))
    .sort((a, b) => rank(a) - rank(b) || place(a) - place(b));
}

/** The keys of today's usage that are measures against a limit. */
export type MeasureKey = {
  [K in keyof SystemUsage]: SystemUsage[K] extends UsageMeasure ? K : never;
}[keyof SystemUsage];

/** Usage measures with a short name, in the order the Usage card shows them. */
export const USAGE_MEASURES: readonly (readonly [string, MeasureKey])[] = [
  ["Steps", "workflowSteps"],
  ["Requests", "requests"],
  ["Writes", "d1RowsWritten"],
  ["Reads", "d1RowsRead"],
  ["Emails", "alertEmails"],
];

export const USAGE_STATUS: Record<UsageStatus, { tone: IconTone; word: string }> = {
  on_track: { tone: "operational", word: "On track" },
  above_pace: { tone: "suspect", word: "Above pace" },
  high: { tone: "suspect", word: "High" },
  capped: { tone: "suspect", word: "Cap reached" },
};

const STATUS_ORDER: readonly UsageStatus[] = ["capped", "high", "above_pace", "on_track"];

/** The usage status that needs the most attention today. */
export function worstUsage(usage: SystemUsage): UsageStatus {
  const statuses = new Set(USAGE_MEASURES.map(([, key]) => usage[key].status));
  return STATUS_ORDER.find((status) => statuses.has(status)) ?? "on_track";
}

function alertTone(status: SystemResponse["alerts"]["status"]): IconTone {
  if (status === "misconfigured") return "outage";
  return status === "off" ? "none" : "operational";
}

/** Each tab's tone: a tab whose section needs attention shows a dot. */
export function sectionTones(data: SystemResponse, at: number): Record<SectionId, IconTone> {
  const tones = new Set(sources(data, at).map((source) => source.tone));
  let sourceTone: IconTone = "operational";
  if (tones.has("outage")) sourceTone = "outage";
  else if (tones.has("attention")) sourceTone = "attention";
  return {
    overview: "operational",
    sources: sourceTone,
    alerts: alertTone(data.alerts.status),
    usage: USAGE_STATUS[worstUsage(data.usage)].tone,
  };
}

/** Whether a tone needs the reader: a tab shows a dot for these. */
export const needsAttention = (tone: IconTone) =>
  tone === "outage" || tone === "attention" || tone === "suspect";
