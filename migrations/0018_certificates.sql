-- The certificate for each enabled monitor's HTTPS host, as Certificate Transparency
-- last showed it through Cert Spotter: the unexpired certificate covering the host, by its name or
-- a wildcard, that expires last. A row is written when a certificate is first found for a host and
-- rewritten only when a newer one replaces it; while no newer one is found, the last stays, so an
-- expired certificate is still shown as expired. When each host was last read, and any problem,
-- are kept in system_state (certificates_connector). Times are UTC ISO timestamps.
CREATE TABLE certificates (
  host        TEXT PRIMARY KEY,
  not_before  TEXT NOT NULL,
  not_after   TEXT NOT NULL,
  -- The issuer's short name, such as "Google Trust Services", and its distinguished name.
  issuer      TEXT NOT NULL,
  issuer_dn   TEXT,
  -- JSON array of the names it covers, lower case, at most 20.
  names       TEXT NOT NULL DEFAULT '[]',
  -- When this certificate was first read for the host.
  since       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
) WITHOUT ROWID;
