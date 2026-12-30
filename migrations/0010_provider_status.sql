-- Provider status, read every 5 minutes from public status feeds (Cloudflare, GitHub, Resend and
-- Google Cloud). Context only: it never opens incidents, sends alerts or changes an endpoint's
-- state. Rows are written only when something changes. Times are UTC ISO timestamps.
--
-- Each feed's freshness lives in system_state under the key "provider_feeds", so a read that
-- changes nothing writes one row.

-- The current state of each provider service. Data centres aren't stored.
CREATE TABLE provider_components (
  provider      TEXT NOT NULL,
  -- The provider's own component ID.
  component_id  TEXT NOT NULL,
  -- The provider's name for it, which topology mappings refer to.
  name          TEXT NOT NULL,
  group_name    TEXT,
  state         TEXT NOT NULL
                  CHECK (state IN ('operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance')),
  -- When infrared first saw it in this state.
  changed_at    TEXT NOT NULL,
  PRIMARY KEY (provider, component_id)
) WITHOUT ROWID;

-- Provider incidents and maintenance, as the provider wrote them. Kept 90 days after they end, so
-- an incident in infrared can be compared with what providers reported at the time.
CREATE TABLE provider_events (
  provider         TEXT NOT NULL,
  event_id         TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('incident', 'maintenance')),
  title            TEXT NOT NULL,
  impact           TEXT NOT NULL CHECK (impact IN ('none', 'minor', 'major', 'critical', 'maintenance')),
  status           TEXT NOT NULL,
  -- A link to the event on the provider's own status page.
  url              TEXT,
  started_at       TEXT NOT NULL,
  -- When a maintenance is planned to end.
  scheduled_until  TEXT,
  -- When it ended: the provider's time where the feed gives one, otherwise the first read that no
  -- longer listed it.
  ended_at         TEXT,
  latest_update    TEXT,
  latest_update_at TEXT,
  -- JSON arrays: affected components or products by the provider's names, and locations by ID.
  components       TEXT NOT NULL DEFAULT '[]',
  locations        TEXT NOT NULL DEFAULT '[]',
  first_seen_at    TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (provider, event_id)
) WITHOUT ROWID;

-- Each read asks which of a provider's events are still open.
CREATE INDEX provider_events_open ON provider_events (provider) WHERE ended_at IS NULL;
-- Incidents ask which events overlapped them; retention deletes by end.
CREATE INDEX provider_events_by_start ON provider_events (started_at);
CREATE INDEX provider_events_by_end ON provider_events (ended_at) WHERE ended_at IS NOT NULL;

-- Provider reads counted towards the day's usage, alongside monitoring cycles.
ALTER TABLE usage_days ADD COLUMN provider_reads INTEGER NOT NULL DEFAULT 0;
