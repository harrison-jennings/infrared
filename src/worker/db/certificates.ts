/**
 * Storage for each monitored host's certificate as Certificate Transparency last showed it
 * (migration 0018). A row is rewritten only when a different certificate replaces it.
 */

/** A certificate covering a host. */
export interface CertificateRecord {
  notBefore: string;
  notAfter: string;
  /** The issuer's short name, such as "Google Trust Services". */
  issuer: string;
  /** Its distinguished name, when Cert Spotter gives one. */
  issuerDn: string | null;
  /** The names it covers, lower case. */
  names: string[];
}

export interface StoredCertificate extends CertificateRecord {
  host: string;
  /** When this certificate was first read for the host. */
  since: string;
}

interface CertificateRow {
  host: string;
  not_before: string;
  not_after: string;
  issuer: string;
  issuer_dn: string | null;
  names: string;
  since: string;
}

function names(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value)
      ? value.filter((name): name is string => typeof name === "string")
      : [];
  } catch {
    return [];
  }
}

export async function readCertificates(db: D1Database): Promise<StoredCertificate[]> {
  const { results } = await db
    .prepare(
      "SELECT host, not_before, not_after, issuer, issuer_dn, names, since FROM certificates ORDER BY host",
    )
    .all<CertificateRow>();
  return results.map((row) => ({
    host: row.host,
    notBefore: row.not_before,
    notAfter: row.not_after,
    issuer: row.issuer,
    issuerDn: row.issuer_dn,
    names: names(row.names),
    since: row.since,
  }));
}

/** Writes a host's certificate, changing the row only when it's a different certificate. */
export function writeCertificate(
  db: D1Database,
  host: string,
  certificate: CertificateRecord,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO certificates (host, not_before, not_after, issuer, issuer_dn, names, since, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (host) DO UPDATE SET
         not_before = excluded.not_before, not_after = excluded.not_after,
         issuer = excluded.issuer, issuer_dn = excluded.issuer_dn, names = excluded.names,
         since = excluded.since, updated_at = excluded.updated_at
       WHERE certificates.not_before IS NOT excluded.not_before
         OR certificates.not_after IS NOT excluded.not_after
         OR certificates.issuer_dn IS NOT excluded.issuer_dn
         OR certificates.names IS NOT excluded.names`,
    )
    .bind(
      host,
      certificate.notBefore,
      certificate.notAfter,
      certificate.issuer,
      certificate.issuerDn,
      JSON.stringify(certificate.names),
      now,
      now,
    );
}

/** Removes hosts no longer monitored. */
export function deleteCertificatesOutside(
  db: D1Database,
  hosts: readonly string[],
): D1PreparedStatement {
  return db
    .prepare("DELETE FROM certificates WHERE host NOT IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(hosts));
}
