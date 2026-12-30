import type { RegistrationRecord } from "../../db/domains";
import { type FetchLike, readCapped } from "../status/feeds";
import { DomainReadError } from "./dns";

/**
 * Registration from RDAP: IANA's bootstrap file names each top-level domain's RDAP server, and
 * that server answers for the domain with its expiry, registrar and status codes. Only those are
 * kept, never contacts. GET only, no credentials, a timeout, no redirects and a size cap.
 */

export const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
export const RDAP_TIMEOUT_MS = 10_000;
/** IANA's file lists every top-level domain, about 70 KB in December 2026. */
export const BOOTSTRAP_MAX_BYTES = 512 * 1024;
export const RDAP_MAX_BYTES = 256 * 1024;

const MAX_STATUSES = 12;
const MAX_STATUS_LENGTH = 64;
const MAX_REGISTRAR_LENGTH = 120;

async function getJson(
  fetcher: FetchLike,
  url: URL,
  accept: string,
  maxBytes: number,
  failed: string,
  notFound: string = failed,
): Promise<unknown> {
  const signal = AbortSignal.timeout(RDAP_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: { accept },
      redirect: "manual",
      signal,
    });
  } catch {
    throw new DomainReadError(failed);
  }
  if (response.status === 404) {
    await response.body?.cancel();
    throw new DomainReadError(notFound);
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new DomainReadError(`${failed} · HTTP ${String(response.status)}`);
  }
  const text = await readCapped(response, maxBytes).catch(() => null);
  if (text === null) throw new DomainReadError(failed);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DomainReadError(failed);
  }
}

/** IANA's bootstrap file: top-level domains and the RDAP servers that answer for them. */
export async function readBootstrap(fetcher: FetchLike): Promise<unknown> {
  return getJson(
    fetcher,
    new URL(BOOTSTRAP_URL),
    "application/json",
    BOOTSTRAP_MAX_BYTES,
    "Registry list read failed",
  );
}

/**
 * The RDAP server for a domain from the bootstrap file: the service whose entry is the longest
 * suffix of the name, and its first HTTPS address. Null when none answers for it.
 */
export function rdapServer(bootstrap: unknown, domain: string): URL | null {
  if (typeof bootstrap !== "object" || bootstrap === null) return null;
  const services = (bootstrap as Record<string, unknown>).services;
  if (!Array.isArray(services)) return null;
  let best: { length: number; url: URL } | null = null;
  for (const service of services as unknown[]) {
    if (!Array.isArray(service) || service.length < 2) continue;
    const [suffixes, urls] = service as [unknown, unknown];
    if (!Array.isArray(suffixes) || !Array.isArray(urls)) continue;
    const https = (urls as unknown[]).find(
      (url): url is string => typeof url === "string" && url.startsWith("https://"),
    );
    if (https === undefined) continue;
    let url: URL;
    try {
      url = new URL(https.endsWith("/") ? https : `${https}/`);
    } catch {
      continue;
    }
    for (const suffix of suffixes as unknown[]) {
      if (typeof suffix !== "string") continue;
      const lower = suffix.toLowerCase();
      if (domain !== lower && !domain.endsWith(`.${lower}`)) continue;
      if (best === null || lower.length > best.length) best = { length: lower.length, url };
    }
  }
  return best?.url ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The registrar's name from its vCard's `fn`, when the registry gives one. */
function registrarName(entities: unknown): string | null {
  if (!Array.isArray(entities)) return null;
  for (const entity of entities as unknown[]) {
    if (!isRecord(entity) || !Array.isArray(entity.roles) || !entity.roles.includes("registrar"))
      continue;
    const card = entity.vcardArray;
    if (!Array.isArray(card) || !Array.isArray(card[1])) continue;
    for (const property of card[1] as unknown[]) {
      if (Array.isArray(property) && property[0] === "fn" && typeof property[3] === "string") {
        const name = property[3].trim();
        if (name !== "") return name.slice(0, MAX_REGISTRAR_LENGTH);
      }
    }
  }
  return null;
}

/** The registry's answer for a domain: its expiry, if published, registrar and status codes. */
export function mapRegistration(body: unknown): RegistrationRecord {
  if (!isRecord(body)) throw new DomainReadError("Registration read failed");
  const events = Array.isArray(body.events) ? (body.events as unknown[]) : [];
  let expiresAt: string | null = null;
  for (const event of events) {
    if (!isRecord(event) || event.eventAction !== "expiration") continue;
    if (typeof event.eventDate !== "string") continue;
    const time = Date.parse(event.eventDate);
    if (!Number.isNaN(time)) expiresAt = new Date(time).toISOString();
  }
  const statuses = (Array.isArray(body.status) ? (body.status as unknown[]) : [])
    .filter((status): status is string => typeof status === "string")
    .map((status) => status.trim().toLowerCase().slice(0, MAX_STATUS_LENGTH))
    .filter((status) => status !== "")
    .slice(0, MAX_STATUSES);
  return { expiresAt, registrar: registrarName(body.entities), statuses };
}

/** Reads a domain's registration from its RDAP server. Throws a DomainReadError. */
export async function readRegistration(
  fetcher: FetchLike,
  server: URL,
  domain: string,
): Promise<RegistrationRecord> {
  const body = await getJson(
    fetcher,
    new URL(`domain/${encodeURIComponent(domain)}`, server),
    "application/rdap+json, application/json",
    RDAP_MAX_BYTES,
    "Registration read failed",
    "Not found at the registry",
  );
  return mapRegistration(body);
}
