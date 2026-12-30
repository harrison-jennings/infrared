import {
  CERTIFICATE_READ_INTERVAL_MS,
  CERTSPOTTER_HOURLY_REQUESTS,
  CERTSPOTTER_MAX_PAGES,
} from "../../../shared/certificates";
import { RETRY_AFTER_PROBLEM_MS } from "../../../shared/domains";
import {
  deleteCertificatesOutside,
  readCertificates as readStoredCertificates,
  writeCertificate,
} from "../../db/certificates";
import type { FetchLike } from "../status/feeds";
import { CertificateReadError, OutOfRequests, readHostCertificate } from "./certspotter";
import {
  type CertificatesReadState,
  type HostRead,
  readCertificatesState,
  recordCertificatesState,
} from "./state";

const HOUR_MS = 60 * 60_000;

/** Whether a host is due: never asked, or asked long enough ago (sooner after a problem). */
function due(read: HostRead | undefined, now: number): boolean {
  if (read === undefined) return true;
  const since = now - Date.parse(read.attemptedAt);
  return (
    since >= CERTIFICATE_READ_INTERVAL_MS ||
    (read.problem !== null && since >= RETRY_AFTER_PROBLEM_MS)
  );
}

export interface CertificatesSummary {
  hosts: number;
  /** How many hosts were asked this time, and how many answered. */
  asked: number;
  read: number;
  /** Requests sent to Cert Spotter this time. */
  requests: number;
  /** Set when Cert Spotter limited reads, until when none is sent. */
  pausedUntil: string | null;
}

export interface CertificateReadOptions {
  /** An SSLMate API key, or an empty string to read without one. */
  key: string;
  /** No host is started after this time (epoch ms), so the step ends within its timeout. */
  until: number;
}

/**
 * Reads each monitored host's certificate when it's due (daily), sooner after a problem, within
 * an hourly request budget and never while Cert Spotter has asked to wait. A host that fails keeps
 * the certificate read before; one whose answer holds no certificate keeps it too, so a lapsed
 * certificate is still shown as expired. Rows change only when a different certificate is read.
 * Never throws on Cert Spotter's answer.
 */
export async function readCertificates(
  db: D1Database,
  fetcher: FetchLike,
  hosts: readonly string[],
  now: number,
  options: CertificateReadOptions,
): Promise<CertificatesSummary> {
  const at = new Date(now).toISOString();
  const [state, stored] = await Promise.all([
    readCertificatesState(db),
    readStoredCertificates(db),
  ]);
  const summary: CertificatesSummary = {
    hosts: hosts.length,
    asked: 0,
    read: 0,
    requests: 0,
    pausedUntil:
      state.pausedUntil !== null && Date.parse(state.pausedUntil) > now ? state.pausedUntil : null,
  };
  const hour =
    state.hour !== null && now - Date.parse(state.hour.start) < HOUR_MS
      ? state.hour
      : { start: at, requests: 0 };
  const budget = { left: Math.max(0, CERTSPOTTER_HOURLY_REQUESTS - hour.requests) };
  const statements: D1PreparedStatement[] = [];
  const next: HostRead[] = [];
  let stopped = summary.pausedUntil !== null;

  for (const host of hosts) {
    const previous = state.hosts.find((entry) => entry.host === host);
    if (stopped || !due(previous, now) || Date.now() > options.until) {
      if (previous !== undefined) next.push(previous);
      continue;
    }
    const before = budget.left;
    try {
      const certificate = await readHostCertificate(
        fetcher,
        host,
        options.key,
        budget,
        CERTSPOTTER_MAX_PAGES,
        now,
      );
      if (certificate !== null) statements.push(writeCertificate(db, host, certificate, at));
      next.push({ host, attemptedAt: at, readAt: at, problem: null, found: certificate !== null });
      summary.asked += 1;
      summary.read += 1;
    } catch (error) {
      if (error instanceof OutOfRequests) {
        // Not a problem: it's read once the hour's requests allow.
        stopped = true;
        if (previous !== undefined) next.push(previous);
      } else {
        const problem =
          error instanceof CertificateReadError ? error.problem : "Cert Spotter read failed";
        next.push({
          host,
          attemptedAt: at,
          readAt: previous?.readAt ?? null,
          problem,
          found: previous?.found ?? null,
        });
        summary.asked += 1;
        if (error instanceof CertificateReadError && error.pauseMs !== null) {
          summary.pausedUntil = new Date(now + error.pauseMs).toISOString();
          stopped = true;
        }
      }
    }
    summary.requests += before - budget.left;
  }

  const removed = stored.some((row) => !hosts.includes(row.host));
  const changed =
    summary.asked > 0 ||
    summary.requests > 0 ||
    removed ||
    state.hosts.length !== next.length ||
    summary.pausedUntil !== state.pausedUntil;
  if (!changed) return summary;
  const recorded: CertificatesReadState = {
    hosts: next,
    pausedUntil: summary.pausedUntil,
    hour: { start: hour.start, requests: hour.requests + summary.requests },
  };
  await db.batch([
    ...statements,
    deleteCertificatesOutside(db, hosts),
    recordCertificatesState(db, recorded, at),
  ]);
  return summary;
}
