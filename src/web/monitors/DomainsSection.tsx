import { type CSSProperties, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import type { DomainView } from "../../shared/api";
import { domainWarnings } from "../../shared/domains";
import { useApi } from "../api";
import { StateIcon } from "../components/StateIcon";
import { DomainFactRows, expiryWords } from "./DomainFacts";
import { domainWarningText } from "../topology/delivery-words";
import { GlobeSvg } from "../topology/parts";
import "./domains.css";

/** The part of each host before its domain: "www" for www.example.com, the domain itself bare. */
function hostsText(domain: DomainView): string {
  if (domain.hosts.length === 0) return "No monitored hosts";
  return domain.hosts
    .map((entry) =>
      entry.host === domain.name ? domain.name : entry.host.slice(0, -domain.name.length - 1),
    )
    .join(" · ");
}

function DomainRow({ domain, now, index }: { domain: DomainView; now: number; index: number }) {
  const expiry = domain.expires === null ? null : expiryWords(domain.expires.at, now);
  // The expiry pill already says when it renews, so only the other warnings get one of their own.
  const warnings = domainWarnings(domain, now).filter((warning) => warning.kind !== "expiring");
  const id = `domain-${domain.name.replaceAll(".", "-")}`;
  const warned = warnings.length > 0 || (expiry !== null && expiry.tone !== "operational");
  return (
    <section className="domain-row" aria-labelledby={id} style={{ "--i": index } as CSSProperties}>
      <div className="domain-row-head">
        <span className="domain-mark" data-warn={warned || undefined} aria-hidden="true">
          <GlobeSvg />
        </span>
        <span className="domain-title">
          <span id={id} className="domain-name">
            {domain.name}
          </span>
          <span className="domain-hosts">{hostsText(domain)}</span>
        </span>
        <span className="domain-badges">
          {warnings.map((warning) => (
            <span key={warning.kind} className="state-pill" data-tone="attention">
              <StateIcon tone="attention" />
              {domainWarningText(warning, now)}
            </span>
          ))}
          {expiry === null ? null : (
            <span className="state-pill" data-tone={expiry.tone}>
              <StateIcon tone={expiry.tone} />
              {expiry.text}
            </span>
          )}
        </span>
      </div>
      <dl className="domain-facts">
        <DomainFactRows domain={domain} now={now} />
      </dl>
    </section>
  );
}

/**
 * The Monitors page's Domains section, after Heartbeats: each listed domain's warnings, name
 * servers, DNSSEC, monitored hosts and renewal. Like monitors and heartbeats, domains are things
 * infrared watches. Shown only when the topology lists domains.
 */
export function DomainsSection({ now }: { now: number }) {
  const domains = useApi<DomainView[]>("/api/domains");
  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const loaded = domains.data !== undefined;
  // A link to /monitors#domains lands here once the section exists.
  useEffect(() => {
    if (loaded && hash === "#domains") section.current?.scrollIntoView({ block: "start" });
  }, [loaded, hash]);
  const list = domains.data ?? [];
  if (list.length === 0) return null;
  return (
    <section className="hb-section" id="domains" ref={section} aria-labelledby="domains-heading">
      <div className="hb-section-head">
        <h2 id="domains-heading">Domains</h2>
        <span className="muted-note">
          DNS from cloudflare-dns.com every 6 hours; registration from each registry’s RDAP server
          daily
        </span>
      </div>
      <div className="domain-list">
        {list.map((domain, index) => (
          <DomainRow key={domain.name} domain={domain} now={now} index={index} />
        ))}
      </div>
    </section>
  );
}
