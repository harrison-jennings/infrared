import {
  DNS_READ_INTERVAL_MS,
  RDAP_READ_INTERVAL_MS,
  RETRY_AFTER_PROBLEM_MS,
} from "../../../shared/domains";
import type { Domain } from "../../../shared/topology";
import {
  deleteDomainsOutside,
  readDomains as readStoredDomains,
  writeDns,
  writeRegistration,
} from "../../db/domains";
import type { FetchLike } from "../status/feeds";
import { DomainReadError, readDns } from "./dns";
import { readBootstrap, readRegistration, rdapServer } from "./rdap";
import {
  type DomainReadState,
  readDomainsState,
  recordDomainsState,
  type SourceRead,
} from "./state";

/** Whether a source is due: never asked, or asked long enough ago (sooner after a problem). */
function due(read: SourceRead | null, interval: number, now: number): boolean {
  if (read === null) return true;
  const since = now - Date.parse(read.attemptedAt);
  return since >= interval || (read.problem !== null && since >= RETRY_AFTER_PROBLEM_MS);
}

const problemOf = (error: unknown) =>
  error instanceof DomainReadError ? error.problem : "Read failed";

export interface DomainsSummary {
  domains: number;
  /** How many domains' DNS and registration were asked this time, and how many answered. */
  dnsAsked: number;
  dnsRead: number;
  rdapAsked: number;
  rdapRead: number;
}

/**
 * Reads each listed domain's DNS when it's due (every 6 hours) and its registration when that's
 * due (daily), sooner after a problem, and as soon as a domain or its monitored hosts change. A
 * source that fails keeps the last answer it gave. Rows change only when an answer does. Never
 * throws on a source's answer.
 */
export async function readDomains(
  db: D1Database,
  fetcher: FetchLike,
  domains: readonly Domain[],
  now: number,
): Promise<DomainsSummary> {
  const at = new Date(now).toISOString();
  const [state, stored] = await Promise.all([readDomainsState(db), readStoredDomains(db)]);
  const summary: DomainsSummary = {
    domains: domains.length,
    dnsAsked: 0,
    dnsRead: 0,
    rdapAsked: 0,
    rdapRead: 0,
  };
  const statements: D1PreparedStatement[] = [];
  const next: DomainReadState[] = [];
  let bootstrap: Promise<unknown> | null = null;

  for (const domain of domains) {
    const previous = state.domains.find((entry) => entry.name === domain.name);
    const hostsChanged = JSON.stringify(previous?.hosts ?? null) !== JSON.stringify(domain.hosts);
    let dns = previous?.dns ?? null;
    if (hostsChanged || due(dns, DNS_READ_INTERVAL_MS, now)) {
      summary.dnsAsked += 1;
      try {
        const record = await readDns(fetcher, domain);
        statements.push(
          ...writeDns(
            db,
            domain.name,
            record,
            stored.find((row) => row.name === domain.name),
            at,
          ),
        );
        dns = { attemptedAt: at, readAt: at, problem: null };
        summary.dnsRead += 1;
      } catch (error) {
        dns = { attemptedAt: at, readAt: dns?.readAt ?? null, problem: problemOf(error) };
      }
    }

    let rdap = previous?.rdap ?? null;
    if (due(rdap, RDAP_READ_INTERVAL_MS, now)) {
      summary.rdapAsked += 1;
      let server: URL | null = null;
      try {
        bootstrap ??= readBootstrap(fetcher);
        server = rdapServer(await bootstrap, domain.name);
        if (server === null) throw new DomainReadError("No registry answers for it");
        const record = await readRegistration(fetcher, server, domain.name);
        statements.push(writeRegistration(db, domain.name, record, at));
        rdap = { attemptedAt: at, readAt: at, problem: null, server: server.host };
        summary.rdapRead += 1;
      } catch (error) {
        rdap = {
          attemptedAt: at,
          readAt: rdap?.readAt ?? null,
          problem: problemOf(error),
          server: server?.host ?? rdap?.server ?? null,
        };
      }
    }
    next.push({ name: domain.name, hosts: [...domain.hosts], dns, rdap });
  }

  const listed = domains.map((domain) => domain.name);
  const removed = stored.some((row) => !listed.includes(row.name));
  const changed =
    summary.dnsAsked + summary.rdapAsked > 0 || removed || state.domains.length !== next.length;
  if (!changed) return summary;
  await db.batch([
    ...statements,
    ...deleteDomainsOutside(db, listed),
    recordDomainsState(db, { domains: next }, at),
  ]);
  return summary;
}
