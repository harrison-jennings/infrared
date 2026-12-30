import { covers } from "../../../shared/certificates";
import type { CertificateRecord } from "../../db/certificates";
import { type FetchLike, readCapped } from "../status/feeds";

/**
 * Certificates from Certificate Transparency, through SSLMate's Cert Spotter API: the unexpired
 * issuances for a host, including wildcards for its parent, in the order they were logged. Only
 * their dates, issuer and names are kept. GET only, a timeout, no redirects and a size cap. Pages
 * are followed by their `after` cursor on the fixed address, never by the link the API returns.
 */

export const CERTSPOTTER_URL = "https://api.certspotter.com/v1/issuances";
export const CERTSPOTTER_TIMEOUT_MS = 10_000;
export const CERTSPOTTER_MAX_BYTES = 1024 * 1024;

const MAX_NAMES = 20;
const MAX_NAME_LENGTH = 253;
const MAX_ISSUER_LENGTH = 120;
const MAX_ISSUER_DN_LENGTH = 300;

/** A read that went wrong, with a fixed template for the System page. */
export class CertificateReadError extends Error {
  readonly problem: string;
  /** Set when Cert Spotter limited reads: how long to wait before asking again. */
  readonly pauseMs: number | null;

  constructor(problem: string, pauseMs: number | null = null) {
    super(problem);
    this.problem = problem;
    this.pauseMs = pauseMs;
  }
}

/** The hour's requests ran out before a host's pages did: it's read later, with no problem. */
export class OutOfRequests extends Error {}

/** How long Cert Spotter asked to wait, from Retry-After in seconds: 5 minutes to an hour. */
export function pauseFor(header: string | null): number {
  const seconds = header === null ? Number.NaN : Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : 60 * 60_000;
  return Math.min(60 * 60_000, Math.max(5 * 60_000, ms));
}

/** The next page's cursor from a `link: <…?after=ID…>; rel="next"` header, or null. */
export function nextAfter(link: string | null): string | null {
  if (link === null) return null;
  const match = /<([^>]+)>\s*;\s*rel="next"/.exec(link);
  if (match?.[1] === undefined) return null;
  let after: string | null;
  try {
    after = new URL(match[1]).searchParams.get("after");
  } catch {
    return null;
  }
  return after !== null && /^\d{1,20}$/.test(after) ? after : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function time(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** One issuance as a certificate covering the host, or null when it isn't one. */
function certificateOf(value: unknown, host: string): CertificateRecord | null {
  if (!isRecord(value) || value.revoked === true) return null;
  const notBefore = time(value.not_before);
  const notAfter = time(value.not_after);
  if (notBefore === null || notAfter === null) return null;
  const names = (Array.isArray(value.dns_names) ? (value.dns_names as unknown[]) : [])
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.toLowerCase().slice(0, MAX_NAME_LENGTH));
  if (!names.some((name) => covers(name, host))) return null;
  const issuer = isRecord(value.issuer) ? value.issuer : {};
  const friendly = typeof issuer.friendly_name === "string" ? issuer.friendly_name.trim() : "";
  const dn = typeof issuer.name === "string" ? issuer.name.trim() : "";
  return {
    notBefore,
    notAfter,
    issuer: (friendly || dn || "Unknown issuer").slice(0, MAX_ISSUER_LENGTH),
    issuerDn: dn === "" ? null : dn.slice(0, MAX_ISSUER_DN_LENGTH),
    // The host's own name first, then the rest as issued.
    names: [
      ...names.filter((name) => covers(name, host)),
      ...names.filter((name) => !covers(name, host)),
    ].slice(0, MAX_NAMES),
  };
}

/**
 * Of these issuances, the unexpired certificate covering the host that expires last, or null.
 * Revoked ones are passed over.
 */
export function pickCertificate(
  issuances: readonly unknown[],
  host: string,
  now: number,
): CertificateRecord | null {
  let best: CertificateRecord | null = null;
  for (const issuance of issuances) {
    const certificate = certificateOf(issuance, host);
    if (certificate === null || Date.parse(certificate.notAfter) <= now) continue;
    if (best === null || certificate.notAfter > best.notAfter) best = certificate;
  }
  return best;
}

async function readPage(
  fetcher: FetchLike,
  host: string,
  after: string | null,
  key: string,
): Promise<{ issuances: unknown[]; after: string | null }> {
  const url = new URL(CERTSPOTTER_URL);
  url.searchParams.set("domain", host);
  url.searchParams.set("match_wildcards", "true");
  url.searchParams.append("expand", "dns_names");
  url.searchParams.append("expand", "issuer");
  if (after !== null) url.searchParams.set("after", after);
  const headers: Record<string, string> = { accept: "application/json" };
  if (key !== "") headers.authorization = `Bearer ${key}`;
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(CERTSPOTTER_TIMEOUT_MS),
    });
  } catch {
    throw new CertificateReadError("Cert Spotter read failed");
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    const status = String(response.status);
    if (response.status === 429) {
      throw new CertificateReadError(
        `Cert Spotter limited reads · HTTP ${status}`,
        pauseFor(response.headers.get("retry-after")),
      );
    }
    if (key !== "" && (response.status === 401 || response.status === 403)) {
      throw new CertificateReadError(`Cert Spotter refused the API key · HTTP ${status}`);
    }
    throw new CertificateReadError(`Cert Spotter read failed · HTTP ${status}`);
  }
  const text = await readCapped(response, CERTSPOTTER_MAX_BYTES).catch(() => null);
  if (text === null) throw new CertificateReadError("Cert Spotter read failed");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new CertificateReadError("Cert Spotter read failed");
  }
  if (!Array.isArray(body)) throw new CertificateReadError("Cert Spotter read failed");
  return {
    issuances: body as unknown[],
    after: body.length === 0 ? null : nextAfter(response.headers.get("link")),
  };
}

/**
 * Reads a host's unexpired certificates, page by page up to `maxPages`, spending one of `budget`'s
 * requests on each, and returns the one that expires last, or null when none covers it. Throws a
 * CertificateReadError, or OutOfRequests when the budget runs out first.
 */
export async function readHostCertificate(
  fetcher: FetchLike,
  host: string,
  key: string,
  budget: { left: number },
  maxPages: number,
  now: number,
): Promise<CertificateRecord | null> {
  const seen: unknown[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    if (budget.left <= 0) throw new OutOfRequests();
    budget.left -= 1;
    const read = await readPage(fetcher, host, after, key);
    seen.push(...read.issuances);
    if (read.after === null) return pickCertificate(seen, host, now);
    after = read.after;
  }
  throw new CertificateReadError("Too many certificates to read");
}
