/**
 * Certificates for each enabled monitor's HTTPS host, as Certificate Transparency shows them
 * through Cert Spotter. CT shows what was issued, not what a site serves; on Cloudflare the two
 * are the same. Shared by the reads, the API and the pages.
 */

const DAY_MS = 24 * 60 * 60_000;

/** Each host is read at most this often. */
export const CERTIFICATE_READ_INTERVAL_MS = DAY_MS;

/** A host's read is stale once two have been missed: the pages then say "Not read since". */
export const CERTIFICATE_STALE_AFTER_MS = 2 * CERTIFICATE_READ_INTERVAL_MS;

/** Renewal is overdue at most this long before expiry. */
export const RENEWAL_OVERDUE_DAYS = 14;

/**
 * Requests sent to Cert Spotter in any hour, below the 100 it allows without a key. Its limit is
 * per address, and a Worker's outbound address is shared, so a read may still be refused; the
 * hosts it didn't reach are read later.
 */
export const CERTSPOTTER_HOURLY_REQUESTS = 60;

/** Pages followed for one host: each holds many certificates, and only unexpired ones are listed. */
export const CERTSPOTTER_MAX_PAGES = 5;

/** IPv4 dotted quads and bracketed IPv6, which no public certificate names. */
function isAddress(host: string): boolean {
  return host.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

/** The distinct hosts of these monitors' HTTPS addresses that a public certificate could name. */
export function certificateHosts(monitors: readonly { url: string; enabled: boolean }[]): string[] {
  const hosts: string[] = [];
  for (const monitor of monitors) {
    if (!monitor.enabled) continue;
    let url: URL;
    try {
      url = new URL(monitor.url);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || isAddress(host) || !host.includes(".")) continue;
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

/** Whether any enabled monitor has a host the certificates connector reads. */
export function readsCertificates(topology: {
  monitors: readonly { url: string; enabled: boolean }[];
}): boolean {
  return certificateHosts(topology.monitors).length > 0;
}

/** The HTTPS host of a monitored address a certificate is read for, or null. */
export function certificateHost(url: string): string | null {
  return certificateHosts([{ url, enabled: true }])[0] ?? null;
}

/** Whether a certificate name covers a host: the same name, or a wildcard for its parent. */
export function covers(name: string, host: string): boolean {
  const lower = name.toLowerCase();
  if (lower === host) return true;
  if (!lower.startsWith("*.")) return false;
  const dot = host.indexOf(".");
  return dot > 0 && host.slice(dot + 1) === lower.slice(2);
}

/**
 * How long before expiry renewal is overdue: 14 days, or a third of the certificate's lifetime if
 * that's shorter. Cloudflare and Let's Encrypt renew about 30 days ahead of a 90-day certificate,
 * and certificates are getting shorter, so a share of the lifetime keeps meaning "renewal failed".
 */
export function renewalOverdueMs(notBefore: string, notAfter: string): number {
  const lifetime = Date.parse(notAfter) - Date.parse(notBefore);
  return Math.min(RENEWAL_OVERDUE_DAYS * DAY_MS, Math.max(0, lifetime / 3));
}

/**
 * A host's certificate needs attention: no newer one has been issued, and it expires within the
 * overdue window, or has expired. Never an incident: an expired certificate already fails its
 * monitor.
 */
export interface CertificateWarning {
  kind: "renewal-overdue";
  /** When the certificate expires, or expired. */
  at: string;
}

export function certificateWarning(
  certificate: { notBefore: string; notAfter: string },
  now: number,
): CertificateWarning | null {
  const left = Date.parse(certificate.notAfter) - now;
  return left <= renewalOverdueMs(certificate.notBefore, certificate.notAfter)
    ? { kind: "renewal-overdue", at: certificate.notAfter }
    : null;
}
