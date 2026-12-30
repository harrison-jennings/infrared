-- Incident updates and internal notes, written on an incident's page. An update has a status
-- (investigating, identified, monitoring or resolved) and is meant for the public status page; a
-- note has no status and is never public. Neither changes the incident itself: only checks open and
-- recover it. Like incidents, they're kept. Times are UTC ISO timestamps.

CREATE TABLE incident_updates (
  -- A random UUID.
  id           TEXT NOT NULL PRIMARY KEY,
  incident_id  TEXT NOT NULL REFERENCES incidents (id),
  kind         TEXT NOT NULL CHECK (kind IN ('update', 'note')),
  status       TEXT CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  -- Plain text, trimmed, at most 1,000 characters.
  message      TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  created_at   TEXT NOT NULL,
  -- When it was last edited; null if never.
  edited_at    TEXT,
  -- Only updates have a status.
  CHECK ((kind = 'update') = (status IS NOT NULL))
) WITHOUT ROWID;

-- An incident's updates and notes in the order they were written.
CREATE INDEX incident_updates_by_incident ON incident_updates (incident_id, created_at);
