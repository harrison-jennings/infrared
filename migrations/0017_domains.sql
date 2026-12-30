-- The domains the topology lists, as last read from DNS (Cloudflare's DNS over
-- HTTPS) and their registries' RDAP servers. A row is written only when something it holds
-- changes; when each source was last read, and any problem, are kept in system_state
-- (domains_connector). Times are UTC ISO timestamps.
CREATE TABLE domains (
  name         TEXT PRIMARY KEY,
  -- JSON array of host names, lower case without the trailing dot, sorted; null until DNS is read.
  name_servers TEXT,
  -- signed: answers validate; unsigned: no DNSSEC; broken: validation fails. Null until read.
  dnssec       TEXT CHECK (dnssec IN ('signed', 'unsigned', 'broken')),
  -- JSON array of { host, resolves } for each monitored host on the domain.
  hosts        TEXT NOT NULL DEFAULT '[]',
  -- From RDAP: the expiry the registry publishes (null when it publishes none), the registrar's
  -- name, and the EPP status codes as the registry writes them, such as "client hold".
  expires_at   TEXT,
  registrar    TEXT,
  statuses     TEXT NOT NULL DEFAULT '[]',
  -- When DNS and registration were first read into the row; null until each has been.
  dns_since    TEXT,
  rdap_since   TEXT,
  updated_at   TEXT NOT NULL
) WITHOUT ROWID;

-- Changes to a domain's name servers, kept 90 days. The first read records none.
CREATE TABLE domain_events (
  domain   TEXT NOT NULL,
  at       TEXT NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('name_servers')),
  -- JSON arrays: the name servers before and after.
  before   TEXT NOT NULL,
  after    TEXT NOT NULL,
  PRIMARY KEY (domain, at, kind)
) WITHOUT ROWID;

-- Retention deletes by time.
CREATE INDEX domain_events_by_at ON domain_events (at);
