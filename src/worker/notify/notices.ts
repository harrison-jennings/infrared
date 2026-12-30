import type { CertificateView, DomainView } from "../../shared/api";
import { certificateHost } from "../../shared/certificates";
import { EXPIRY_WARNING_DAYS, NAME_SERVER_CHANGE_SHOWN_MS } from "../../shared/domains";
import type { CompiledTopology, Monitor } from "../../shared/topology";
import { certificatesStatus } from "../api/certificates";
import { domainViews } from "../api/domains";
import { type NameServerChange, readDomains, readLatestNameServerChanges } from "../db/domains";
import { type Notice, queueNotice, queuedNoticeKeys } from "../db/notices";
import { readAlertConfig } from "./config";

const DAY_MS = 24 * 60 * 60_000;

/** A certificate's last notice is sent this close to its expiry. */
export const CERTIFICATE_FINAL_NOTICE_DAYS = 3;

/** A domain's second notice is sent this close to its expiry. */
export const DOMAIN_FINAL_NOTICE_DAYS = 7;

export interface NoticeInput {
  domains: readonly DomainView[];
  /** When each domain's DNSSEC state was first read as it is now. */
  dnssecSince: ReadonlyMap<string, string>;
  /** Each domain's latest name-server change. */
  changes: ReadonlyMap<string, NameServerChange>;
  certificates: readonly CertificateView[];
  monitors: readonly Monitor[];
}

/**
 * The notices due now, one per threshold reached. When a later threshold is reached before an
 * earlier one was noticed (a host first read 2 days before expiry, say), only the later one is
 * due. Each depends on an answer that isn't stale, except a declared renewal date.
 */
export function dueNotices(input: NoticeInput, now: number): Notice[] {
  const at = new Date(now).toISOString();
  const notices: Notice[] = [];

  for (const view of input.certificates) {
    const certificate = view.certificate;
    if (certificate === null || view.warning === null || view.read.stale) continue;
    const left = Date.parse(certificate.notAfter) - now;
    const stage = left <= CERTIFICATE_FINAL_NOTICE_DAYS * DAY_MS ? "final" : "overdue";
    const monitor = input.monitors.find(
      (candidate) => candidate.enabled && certificateHost(candidate.url) === view.host,
    );
    notices.push({
      key: `certificate/${view.host}/${certificate.notAfter}/${stage}`,
      payload: {
        kind: "certificate",
        stage,
        host: view.host,
        monitor: monitor?.id ?? null,
        notBefore: certificate.notBefore,
        notAfter: certificate.notAfter,
        issuer: certificate.issuer,
        at,
      },
    });
  }

  for (const domain of input.domains) {
    const expires = domain.expires;
    if (
      expires !== null &&
      (expires.source === "declared" || !domain.registration.stale) &&
      Date.parse(expires.at) - now <= EXPIRY_WARNING_DAYS * DAY_MS
    ) {
      const stage = Date.parse(expires.at) - now <= DOMAIN_FINAL_NOTICE_DAYS * DAY_MS ? 7 : 30;
      notices.push({
        key: `domain-expiring/${domain.name}/${expires.at}/${String(stage)}`,
        payload: {
          kind: "domain_expiring",
          stage,
          domain: domain.name,
          expiresAt: expires.at,
          source: expires.source,
          registrar: domain.registrar,
          at,
        },
      });
    }

    const change = input.changes.get(domain.name);
    if (change !== undefined && now - Date.parse(change.at) < NAME_SERVER_CHANGE_SHOWN_MS) {
      notices.push({
        key: `name-servers/${domain.name}/${change.at}`,
        payload: {
          kind: "name_servers",
          domain: domain.name,
          changedAt: change.at,
          before: change.before,
          after: change.after,
          at,
        },
      });
    }

    const since = input.dnssecSince.get(domain.name);
    if (domain.dnssec === "broken" && !domain.dns.stale && since !== undefined) {
      notices.push({
        key: `dnssec/${domain.name}/${since}`,
        payload: {
          kind: "dnssec",
          domain: domain.name,
          since,
          nameServers: domain.nameServers ?? [],
          at,
        },
      });
    }
  }
  return notices;
}

/**
 * Queues an email per recipient for each notice that's due and not yet queued, after the domains
 * and certificates have been read. Nothing is queued while alert email is off or misconfigured.
 * Returns how many notices were queued.
 */
export async function queueDueNotices(
  db: D1Database,
  env: Env,
  topology: Pick<CompiledTopology, "domains" | "monitors">,
  hosts: readonly string[],
  now: number,
): Promise<number> {
  const alerts = readAlertConfig(env);
  if (!alerts.ok || alerts.config.recipients.length === 0) return 0;
  const [domains, stored, changes, certificates] = await Promise.all([
    domainViews(db, topology.domains, now),
    topology.domains.length === 0 ? Promise.resolve([]) : readDomains(db),
    topology.domains.length === 0
      ? Promise.resolve(new Map<string, NameServerChange>())
      : readLatestNameServerChanges(db),
    certificatesStatus(db, env, hosts, now),
  ]);
  const dnssecSince = new Map(
    stored.flatMap((row) => (row.dns === null ? [] : [[row.name, row.dns.dnssecSince] as const])),
  );
  const due = dueNotices(
    {
      domains,
      dnssecSince,
      changes,
      certificates: certificates.hosts,
      monitors: topology.monitors,
    },
    now,
  );
  const queued = await queuedNoticeKeys(
    db,
    due.map((notice) => notice.key),
  );
  const fresh = due.filter((notice) => !queued.has(notice.key));
  if (fresh.length === 0) return 0;
  const labels = alerts.config.recipients.map((recipient) => recipient.label);
  const at = new Date(now).toISOString();
  await db.batch(fresh.flatMap((notice) => queueNotice(db, notice, labels, at)));
  return fresh.length;
}
