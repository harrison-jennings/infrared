import type { DnsRecord } from "../../db/domains";
import { type FetchLike, readCapped } from "../status/feeds";

/**
 * DNS from Cloudflare's public DNS over HTTPS resolver, which validates DNSSEC: a domain's name
 * servers, whether its answers validate, and whether each monitored host has an address. GET only,
 * no credentials, a timeout, no redirects and a size cap.
 */

export const DOH_URL = "https://cloudflare-dns.com/dns-query";
export const DNS_TIMEOUT_MS = 10_000;
export const DNS_MAX_BYTES = 64 * 1024;

const TYPES = { NS: 2, A: 1, AAAA: 28 } as const;

/** DNS response codes: https://www.iana.org/assignments/dns-parameters */
const NOERROR = 0;
const SERVFAIL = 2;
const NXDOMAIN = 3;

/** A read that went wrong, with the fixed template the System page shows. */
export class DomainReadError extends Error {
  readonly problem: string;

  constructor(problem: string) {
    super(problem);
    this.problem = problem;
  }
}

interface Answer {
  status: number;
  /** Whether the resolver validated the answer with DNSSEC. */
  authenticated: boolean;
  records: { type: number; data: string }[];
}

function parseAnswer(body: unknown): Answer {
  if (typeof body !== "object" || body === null) throw new DomainReadError("DNS read failed");
  const value = body as Record<string, unknown>;
  if (typeof value.Status !== "number") throw new DomainReadError("DNS read failed");
  const records = (Array.isArray(value.Answer) ? (value.Answer as unknown[]) : []).flatMap(
    (entry) => {
      if (typeof entry !== "object" || entry === null) return [];
      const record = entry as Record<string, unknown>;
      return typeof record.type === "number" && typeof record.data === "string"
        ? [{ type: record.type, data: record.data }]
        : [];
    },
  );
  return { status: value.Status, authenticated: value.AD === true, records };
}

/** One question to the resolver. `unchecked` asks it not to validate (DNS's CD bit). */
async function query(
  fetcher: FetchLike,
  name: string,
  type: keyof typeof TYPES,
  unchecked = false,
): Promise<Answer> {
  const url = new URL(DOH_URL);
  url.searchParams.set("name", name);
  url.searchParams.set("type", type);
  if (unchecked) url.searchParams.set("cd", "1");
  const signal = AbortSignal.timeout(DNS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: { accept: "application/dns-json" },
      redirect: "manual",
      signal,
    });
  } catch {
    throw new DomainReadError("DNS read failed");
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new DomainReadError(`DNS read failed · HTTP ${String(response.status)}`);
  }
  const text = await readCapped(response, DNS_MAX_BYTES).catch(() => null);
  if (text === null) throw new DomainReadError("DNS read failed");
  try {
    return parseAnswer(JSON.parse(text));
  } catch (error) {
    if (error instanceof DomainReadError) throw error;
    throw new DomainReadError("DNS read failed");
  }
}

/** A host name as DNS writes it, in lower case without the trailing dot. */
const hostName = (data: string) => data.trim().toLowerCase().replace(/\.$/, "");

/** Whether a host has an address, A first, then AAAA. A CNAME's target answers for it. */
async function resolves(fetcher: FetchLike, host: string, unchecked: boolean): Promise<boolean> {
  for (const type of ["A", "AAAA"] as const) {
    const answer = await query(fetcher, host, type, unchecked);
    if (answer.status === NOERROR && answer.records.some((record) => record.type === TYPES[type]))
      return true;
  }
  return false;
}

/**
 * Reads a domain's DNS. Its name servers come from its NS records. DNSSEC is "signed" when the
 * resolver validated them, "unsigned" when there was nothing to validate, and "broken" when
 * validation fails (SERVFAIL) but the same question answers without it. Hosts are then asked
 * without validation when it's broken, so each still says whether it has an address. Throws a
 * DomainReadError when the domain can't be read.
 */
export async function readDns(
  fetcher: FetchLike,
  domain: { name: string; hosts: readonly string[] },
): Promise<DnsRecord> {
  let answer = await query(fetcher, domain.name, "NS");
  let dnssec: DnsRecord["dnssec"] = answer.authenticated ? "signed" : "unsigned";
  if (answer.status === SERVFAIL) {
    answer = await query(fetcher, domain.name, "NS", true);
    if (answer.status !== NOERROR) throw new DomainReadError("DNS lookup failed · SERVFAIL");
    dnssec = "broken";
  }
  if (answer.status === NXDOMAIN) throw new DomainReadError("Not found in DNS");
  if (answer.status !== NOERROR) {
    throw new DomainReadError(`DNS lookup failed · response code ${String(answer.status)}`);
  }
  const nameServers = [
    ...new Set(
      answer.records.filter((record) => record.type === TYPES.NS).map((r) => hostName(r.data)),
    ),
  ].sort();
  if (nameServers.length === 0) throw new DomainReadError("No name servers in DNS");
  const hosts: DnsRecord["hosts"] = [];
  for (const host of domain.hosts) {
    hosts.push({ host, resolves: await resolves(fetcher, host, dnssec === "broken") });
  }
  return { nameServers, dnssec, hosts };
}
