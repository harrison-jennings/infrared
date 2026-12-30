import { type CSSProperties, Fragment, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import type {
  CertificatesStatusView,
  DomainSourceView,
  SystemResponse,
  UsageMeasure,
} from "../../shared/api";
import { appConfig } from "../app-config";
import { BrandMark } from "../components/BrandMark";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { MAIL_WORDS } from "../incidents/MailState";
import { dayLabel } from "../monitors/format";
import { useMediaQuery } from "../preferences";
import { domainReadWords } from "../topology/delivery-words";
import { GlobeSvg, LockSvg } from "../topology/parts";
import { CloudflareStatus, ConnectorFacts, ConnectorStatus, FeedRow, ItemGrid } from "./Providers";
import {
  needsAttention,
  SECTIONS,
  type SectionId,
  type Source,
  sources,
  USAGE_MEASURES,
  USAGE_STATUS,
  worstUsage,
} from "./sections";
import "./system.css";

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const count = (value: number, one: string, many: string) =>
  `${String(value)} ${value === 1 ? one : many}`;

function SourceMark({ logo }: { logo: Source["logo"] }) {
  if (logo === "globe" || logo === "lock") {
    return (
      <span className="brand-mark globe-mark">{logo === "globe" ? <GlobeSvg /> : <LockSvg />}</span>
    );
  }
  return <BrandMark logo={logo} />;
}

/** The tab bar: each section with its own address, and a dot where something needs attention. */
export function SectionTabs({
  active,
  tones,
}: {
  active: SectionId;
  tones: Record<SectionId, IconTone>;
}) {
  return (
    <nav className="system-tabs" aria-label="System sections">
      {SECTIONS.map((section) => {
        const tone = tones[section.id];
        const dot = needsAttention(tone);
        return (
          <Link
            key={section.id}
            to={section.path}
            className="system-tab"
            aria-current={section.id === active ? "page" : undefined}
            aria-label={dot ? `${section.label}, needs attention` : undefined}
          >
            {section.label}
            {dot ? <span className="tab-dot" data-tone={tone} aria-hidden="true" /> : null}
          </Link>
        );
      })}
    </nav>
  );
}

function Tile({
  to,
  index,
  title,
  icon,
  tone,
  state,
  note,
  children,
}: {
  to: string;
  index: number;
  title: string;
  icon: ReactNode;
  tone: IconTone;
  state: ReactNode;
  note: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link
      to={to}
      className="section-tile"
      data-tone={tone}
      style={{ "--i": index } as CSSProperties}
    >
      <span className="section-tile-head">
        <span className="section-tile-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="section-tile-title">{title}</span>
        <span className="section-tile-go" aria-hidden="true">
          Open
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M4.5 2.5 8 6l-3.5 3.5" />
          </svg>
        </span>
      </span>
      <span className="section-tile-state" data-tone={tone}>
        <StateIcon tone={tone} />
        {state}
      </span>
      <span className="section-tile-note">{note}</span>
      <span className="section-tile-viz">{children}</span>
    </Link>
  );
}

const ICONS = {
  sources: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M4 7h10M4 12h16M4 17h7" strokeLinecap="round" />
      <circle cx="18" cy="7" r="2" />
      <circle cx="15" cy="17" r="2" />
    </svg>
  ),
  alerts: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="m4.5 7.5 7.5 5.5 7.5-5.5" strokeLinejoin="round" />
    </svg>
  ),
  usage: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M5 19V12M10 19V6M15 19v-9M20 19V9" strokeLinecap="round" />
    </svg>
  ),
};

/** "All 6 reading", "2 need attention", or, while some aren't set up, "4 of 6 reading". */
function sourcesState(list: readonly Source[], reading: number): string {
  const troubled = list.filter((source) => needsAttention(source.tone)).length;
  if (troubled > 0) return `${String(troubled)} ${troubled === 1 ? "needs" : "need"} attention`;
  if (reading === list.length) return `All ${String(list.length)} reading`;
  return `${String(reading)} of ${String(list.length)} reading`;
}

function SourcesTile({ data, now, tone }: { data: SystemResponse; now: number; tone: IconTone }) {
  const list = sources(data, now);
  const reading = list.filter((source) => source.tone === "operational").length;
  const troubled = list.find((source) => needsAttention(source.tone));
  const idle = list.filter((source) => source.tone === "none");
  let note: ReactNode = "What infrared reads, and the reports it’s sent";
  if (troubled !== undefined) {
    note = (
      <>
        <b>{troubled.name}:</b> {troubled.detail}
      </>
    );
  } else if (idle.length > 0) {
    note = `${idle.map((source) => source.name).join(", ")}: ${idle[0]?.state.toLowerCase() ?? ""}`;
  }
  return (
    <Tile
      to="/system/sources"
      index={0}
      title="Sources"
      icon={ICONS.sources}
      tone={tone}
      state={sourcesState(list, reading)}
      note={note}
    >
      <span className="source-chips">
        {list.map((source, index) => (
          <span
            key={source.id}
            className="source-chip"
            data-tone={source.tone}
            title={`${source.name}: ${source.state}`}
            style={{ "--i": index } as CSSProperties}
          >
            <SourceMark logo={source.logo} />
            <span className="source-chip-dot" />
          </span>
        ))}
        {data.reporters.length === 0 ? null : (
          <span className="source-chips-more">
            + {count(data.reporters.length, "reporter", "reporters")}
          </span>
        )}
      </span>
    </Tile>
  );
}

function drillText(drill: SystemResponse["drill"]): string {
  if (drill.active) return drill.failing ? "Drill: simulating" : "Drill: recovering";
  if (drill.incident === null) return "No drill yet";
  return `Last drill: ${dayLabel(Date.parse(drill.incident.openedAt))}`;
}

function AlertsTile({ data, tone }: { data: SystemResponse; tone: IconTone }) {
  const alerts = data.alerts;
  const last = alerts.lastEmail;
  let state = "Off";
  if (alerts.status === "ready") {
    state = `Ready · ${count(alerts.recipients, "recipient", "recipients")}`;
  } else if (alerts.status === "misconfigured") {
    state = "Needs attention";
  }
  let note: ReactNode = "No alert email yet";
  if (data.environment === "preview") note = "Previews never send email";
  else if (last !== null) {
    note = (
      <>
        Last email <RelativeTime iso={last.at} /> · {MAIL_WORDS[last.status].toLowerCase()}
      </>
    );
  }
  return (
    <Tile
      to="/system/alerts"
      index={1}
      title="Alerts"
      icon={ICONS.alerts}
      tone={tone}
      state={state}
      note={note}
    >
      <span className="tile-meter">
        <span className="tile-meter-bar">
          <span
            style={{
              width: `${String(Math.max(1.5, Math.min(100, (alerts.sentToday / alerts.dailyCap) * 100)))}%`,
            }}
          />
        </span>
        <span className="tile-meter-text">
          <b>{alerts.sentToday}</b> of {alerts.dailyCap} sent today
        </span>
      </span>
      <span className="tile-chips">
        {alerts.recipientLabels.map((label) => (
          <span key={label} className="tile-chip">
            {label}
          </span>
        ))}
        {appConfig().drill ? (
          <span className="tile-chip tile-chip-quiet">{drillText(data.drill)}</span>
        ) : null}
      </span>
    </Tile>
  );
}

const share = (value: number, measure: UsageMeasure) =>
  Math.min(100, (value / measure.limit) * 100);

function UsageTile({ data, tone }: { data: SystemResponse; tone: IconTone }) {
  const allowance = USAGE_MEASURES.filter(([, key]) => key !== "alertEmails").map(([, key]) =>
    share(data.usage[key].used, data.usage[key]),
  );
  const most = Math.max(...allowance);
  return (
    <Tile
      to="/system/usage"
      index={2}
      title="Usage"
      icon={ICONS.usage}
      tone={tone}
      state={USAGE_STATUS[worstUsage(data.usage)].word}
      note={`At most ${most < 1 ? "under 1" : String(Math.round(most))}% of a day’s included allowance so far`}
    >
      <span className="tile-bars">
        {USAGE_MEASURES.map(([label, key], index) => {
          const measure = data.usage[key];
          const used = share(measure.used, measure);
          return (
            <span key={key} className="tile-bar" style={{ "--j": index } as CSSProperties}>
              <span className="tile-bar-label">{label}</span>
              <span className="tile-bar-track">
                {measure.basis === "cap" ? null : (
                  <span
                    className="tile-bar-proj"
                    style={{ width: `${String(share(measure.projected, measure))}%` }}
                  />
                )}
                <span
                  className="tile-bar-fill"
                  data-warn={measure.status === "on_track" ? undefined : true}
                  style={{ width: `${String(Math.max(1.5, used))}%` }}
                />
              </span>
              <span className="tile-bar-pct">
                {used < 1 ? "<1%" : `${String(Math.round(used))}%`}
              </span>
            </span>
          );
        })}
      </span>
    </Tile>
  );
}

/** The Overview's tiles: one per other section, saying how it is and linking to it. */
export function SectionTiles({
  data,
  now,
  tones,
}: {
  data: SystemResponse;
  now: number;
  tones: Record<SectionId, IconTone>;
}) {
  return (
    <div className="section-tiles">
      <SourcesTile data={data} now={now} tone={tones.sources} />
      <AlertsTile data={data} tone={tones.alerts} />
      <UsageTile data={data} tone={tones.usage} />
    </div>
  );
}

/** One of a domain's reads: how its last answer stands, and why a failed try is being retried. */
function DomainReadRow({
  label,
  schedule,
  source,
  now,
}: {
  label: "DNS" | "Registration";
  schedule: string;
  source: DomainSourceView;
  now: number;
}) {
  const words = domainReadWords(label, source, now);
  return (
    <li className="feed-row">
      <span className="feed-text">
        <span className="provider-name">{label}</span>
        <span className="provider-detail">{schedule}</span>
      </span>
      <span className="state-word" data-tone={words.tone}>
        <StateIcon tone={words.tone} />
        {words.state}
      </span>
      {words.retry === null ? null : <span className="feed-problem">{words.retry}</span>}
    </li>
  );
}

/** Each domain's two reads, each with its own state, then where the domains themselves are. */
function DomainReads({ data, now }: { data: SystemResponse; now: number }) {
  return (
    <ul className="feed-list">
      {data.domains.map((domain) => (
        <li key={domain.name} className="domain-read">
          <span className="provider-name mono domain-read-name" id={`reads-${domain.name}`}>
            {domain.name}
          </span>
          <ul className="domain-read-list" aria-labelledby={`reads-${domain.name}`}>
            <DomainReadRow label="DNS" schedule="Every 6 hours" source={domain.dns} now={now} />
            <DomainReadRow
              label="Registration"
              schedule={
                domain.registration.server === null
                  ? "Daily"
                  : `Daily, from ${domain.registration.server}`
              }
              source={domain.registration}
              now={now}
            />
          </ul>
        </li>
      ))}
      <li className="feed-row source-moved">
        <span className="feed-text">
          <span>
            Each domain’s name servers, DNSSEC and renewal are on the{" "}
            <Link to="/monitors#domains">Monitors page</Link>.
          </span>
        </span>
      </li>
    </ul>
  );
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const CERTIFICATE_DAY = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Each host's certificate read, with the certificate it found, then whether Cert Spotter has
 * paused reads.
 */
function CertificateReads({ status, now }: { status: CertificatesStatusView; now: number }) {
  return (
    <ul className="feed-list">
      {status.hosts.map((host) => {
        const words = domainReadWords("Certificate", host.read, now);
        const certificate = host.certificate;
        return (
          <li key={host.host} className="feed-row">
            <span className="feed-text">
              <span className="provider-name mono">{host.host}</span>
              <span className="provider-detail">
                {certificate !== null
                  ? `Expires ${CERTIFICATE_DAY.format(new Date(certificate.notAfter))} · ${certificate.issuer}`
                  : host.found === false
                    ? "None in the logs"
                    : "Daily"}
              </span>
            </span>
            <span className="state-word" data-tone={words.tone}>
              <StateIcon tone={words.tone} />
              {words.state}
            </span>
            {words.retry === null ? null : <span className="feed-problem">{words.retry}</span>}
          </li>
        );
      })}
      {status.pausedUntil === null ? null : (
        <li className="feed-row">
          <span className="feed-text">
            <span>
              Paused by Cert Spotter until{" "}
              <time dateTime={status.pausedUntil}>
                {CLOCK.format(new Date(status.pausedUntil))}
              </time>
            </span>
          </span>
        </li>
      )}
    </ul>
  );
}

function SourceStatus({
  source,
  data,
  now,
}: {
  source: Source;
  data: SystemResponse;
  now: number;
}) {
  const connector = source.connector;
  if (connector.status !== null) return <ConnectorStatus status={connector.status} />;
  if (connector.cloudflare !== null) return <CloudflareStatus status={connector.cloudflare} />;
  if (connector.listings !== null) {
    return (
      <ItemGrid
        label="Listings"
        items={connector.listings.listings.map((listing) => ({
          name: `${listing.marketplace} · ${listing.label}`,
          problem: listing.problem,
        }))}
        read={connector.listings.lastReadAt !== null}
      />
    );
  }
  if (connector.id === "domains") return <DomainReads data={data} now={now} />;
  if (connector.certificates !== null) {
    return <CertificateReads status={connector.certificates} now={now} />;
  }
  return (
    <ul className="feed-list">
      {data.providers.feeds
        .filter((feed) => feed.connector === connector.id)
        .map((feed) => (
          <FeedRow key={feed.provider} feed={feed} now={now} />
        ))}
    </ul>
  );
}

/** How many tiles a row of the Sources grid holds, as its CSS lays them out. */
function useSourceColumns(): number {
  const two = useMediaQuery("(width <= 980px)");
  const one = useMediaQuery("(width <= 720px)");
  if (one) return 1;
  return two ? 2 : 3;
}

function SourceTile({
  source,
  index,
  open,
  onToggle,
}: {
  source: Source;
  index: number;
  open: boolean;
  onToggle: () => void;
}) {
  const id = `source-${source.id}`;
  return (
    <div
      className="source-tile"
      data-tone={source.tone}
      data-open={open || undefined}
      style={{ "--i": index } as CSSProperties}
    >
      <button
        type="button"
        className="source-head"
        aria-expanded={open}
        aria-controls={open ? `${id}-body` : undefined}
        onClick={onToggle}
      >
        <SourceMark logo={source.logo} />
        <span className="source-text">
          <span className="source-name">
            <span id={id}>{source.name}</span>
            <span className="connector-credential">{source.credential}</span>
          </span>
          <span className="source-state" data-tone={source.tone}>
            <StateIcon tone={source.tone} />
            {source.state}
          </span>
          <span className="source-detail">{source.detail}</span>
        </span>
        <svg
          className="source-chev"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d="m3 4.5 3 3 3-3" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Sources: a tile per connector, with any that need attention first. A tile stays where it is when
 * opened: what it may read, where it connects and what it keeps, beside how its reads are going,
 * open in a panel across the grid beneath its row, so the same click closes it. The open one is in
 * the address (?open=github), so a link can open it.
 */
export function SourceGrid({ data, now }: { data: SystemResponse; now: number }) {
  const [params, setParams] = useSearchParams();
  const columns = useSourceColumns();
  const list = sources(data, now);
  const openIndex = list.findIndex((source) => source.id === params.get("open"));
  const opened = list[openIndex];
  // The panel follows the last tile of the open one's row.
  const row = Math.floor(openIndex / columns);
  const after = Math.min(list.length, (row + 1) * columns) - 1;
  const toggle = (source: Source) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (opened?.id === source.id) next.delete("open");
        else next.set("open", source.id);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  };
  return (
    <section className="source-block" aria-labelledby="sources-heading">
      <div className="block-head">
        <h2 id="sources-heading">Connectors</h2>
        <span className="card-note">
          Read-only access · status pages read every {String(data.providers.readIntervalMinutes)}{" "}
          minutes
        </span>
      </div>
      <div className="source-grid">
        {list.map((source, index) => (
          <Fragment key={source.id}>
            <SourceTile
              source={source}
              index={index}
              open={source === opened}
              onToggle={() => {
                toggle(source);
              }}
            />
            {opened !== undefined && index === after ? (
              <section
                key={`panel-${String(row)}`}
                className="source-body"
                id={`source-${opened.id}-body`}
                aria-labelledby={`source-${opened.id}`}
              >
                <div className="source-manifest">
                  <p className="source-reads">{sentence(opened.connector.reads)}</p>
                  <ConnectorFacts connector={opened.connector} />
                </div>
                <div className="source-status">
                  <SourceStatus source={opened} data={data} now={now} />
                </div>
              </section>
            ) : null}
          </Fragment>
        ))}
      </div>
    </section>
  );
}
