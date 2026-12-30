import type { DomainSourceView, DomainView } from "../../shared/api";
import { EXPIRY_WARNING_DAYS } from "../../shared/domains";
import type { IconTone } from "../components/StateIcon";
import { DNSSEC_WORDS, domainReadWords, renewsText } from "../topology/delivery-words";

const DAY_MS = 86_400_000;

/** Registries date expiry in UTC, and a declared date is a day, so both are shown in UTC. */
const DATE = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/**
 * "Renews in 99 d", "Renews today" or "Lapsed 3 d ago", with its tone: attention within 30 days,
 * as the domain's warning on the map says.
 */
export function expiryWords(at: string, now: number): { text: string; tone: IconTone } {
  const left = Date.parse(at) - now;
  return {
    text: renewsText(at, now),
    tone: left <= 0 ? "outage" : left <= EXPIRY_WARNING_DAYS * DAY_MS ? "attention" : "operational",
  };
}

function hostsText(hosts: DomainView["hosts"]): string {
  const missing = hosts.filter((host) => host.resolves === false).map((host) => host.host);
  if (missing.length > 0) {
    return `${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no address`;
  }
  if (hosts.some((host) => host.resolves === null)) return "Not read yet";
  return hosts.length === 1 ? "Resolves" : `All ${String(hosts.length)} resolve`;
}

function nameServersSince(domain: DomainView): string {
  if (domain.nameServersChangedAt !== null) {
    return `changed ${SHORT_DATE.format(new Date(domain.nameServersChangedAt))}`;
  }
  return domain.nameServersSince === null
    ? ""
    : `unchanged since ${SHORT_DATE.format(new Date(domain.nameServersSince))}`;
}

function expiryText(domain: DomainView): string {
  if (domain.expires === null) {
    return domain.registration.readAt === null
      ? "Not read yet"
      : "The registry doesn’t publish it; declare it as renews in the topology";
  }
  const date = DATE.format(new Date(domain.expires.at));
  if (domain.expires.source === "registry") {
    return domain.registration.server === null
      ? `${date} · from the registry`
      : `${date} · from ${domain.registration.server}`;
  }
  return domain.registration.readAt === null
    ? `${date} · declared in the topology`
    : `${date} · declared in the topology; the registry doesn’t publish it`;
}

/**
 * "DNS read 2 h ago" or "DNS not read since 3 Dec", amber once stale, and while a failed try is
 * being retried, why: "Last try 20 min ago: read failed · HTTP 503. Trying again hourly."
 */
export function ReadLine({
  label,
  source,
  now,
}: {
  label: "DNS" | "Registration" | "Certificate";
  source: DomainSourceView;
  now: number;
}) {
  const words = domainReadWords(label, source, now);
  return (
    <span className="dom-read">
      <span className={words.tone === "attention" ? "dom-read-stale" : undefined}>
        {label} {words.state.charAt(0).toLowerCase()}
        {words.state.slice(1)}
      </span>
      {words.retry === null ? null : <span className="dom-read-retry">{words.retry}</span>}
    </span>
  );
}

/**
 * A domain's facts, as rows of a description list: its name servers, DNSSEC, its hosts (or the one
 * host a monitor checks), registration and reads. Shared by the Monitors page's Domains section and
 * a monitor's page.
 */
export function DomainFactRows({
  domain,
  host,
  now,
}: {
  domain: DomainView;
  /** The one host to speak of, on a monitor's page; all of the domain's otherwise. */
  host?: { host: string; resolves: boolean | null };
  now: number;
}) {
  const hosts = domain.hosts.length;
  return (
    <>
      <dt>Name servers</dt>
      <dd>
        {domain.nameServers === null ? (
          "Not read yet"
        ) : (
          <>
            {domain.nameServers.map((server, index) => (
              <span key={server}>
                <span className="connector-host">{server}</span>
                {index < (domain.nameServers?.length ?? 0) - 1 ? ", " : null}
              </span>
            ))}
            {nameServersSince(domain) === "" ? null : ` · ${nameServersSince(domain)}`}
          </>
        )}
      </dd>
      <dt>DNSSEC</dt>
      <dd data-tone={domain.dnssec === "broken" ? "outage" : undefined}>
        {domain.dnssec === null ? "Not read yet" : DNSSEC_WORDS[domain.dnssec]}
      </dd>
      {host !== undefined ? (
        <>
          <dt>Address</dt>
          <dd data-tone={host.resolves === false ? "outage" : undefined}>
            {host.resolves === null
              ? "Not read yet"
              : host.resolves
                ? `${host.host} resolves`
                : `${host.host} has no address`}
          </dd>
        </>
      ) : hosts === 0 ? null : (
        <>
          <dt>Hosts</dt>
          <dd>{hostsText(domain.hosts)}</dd>
        </>
      )}
      <dt>Renews</dt>
      <dd>{expiryText(domain)}</dd>
      {domain.registrar === null ? null : (
        <>
          <dt>Registrar</dt>
          <dd>{domain.registrar}</dd>
        </>
      )}
      {domain.statuses.length === 0 ? null : (
        <>
          <dt>Status</dt>
          <dd>{domain.statuses.join(", ")}</dd>
        </>
      )}
      <dt>Read</dt>
      <dd className="dom-reads">
        <ReadLine label="DNS" source={domain.dns} now={now} />
        <ReadLine label="Registration" source={domain.registration} now={now} />
      </dd>
    </>
  );
}
