-- Records for listing nodes (src/shared/records.ts): each listing's live version, as its
-- marketplace's public API reports it, and the project's GitHub releases to compare it with.
-- Context only: they never open incidents, send alerts or change a project's state, and never
-- reach the public status page. Times are UTC ISO timestamps.
--
-- The listings connector's own state (its last read and any problem) lives in system_state under
-- the key "listings_connector".

-- A listing node's live version, when the marketplace says it was published, and the versions it
-- lists, newest first. Written only when one of those changes; removed when its node is.
CREATE TABLE listings (
  node         TEXT PRIMARY KEY,
  version      TEXT,
  published_at TEXT,
  -- JSON array of version strings, newest first, at most 20.
  versions     TEXT NOT NULL DEFAULT '[]',
  url          TEXT NOT NULL,
  -- When the live version last changed.
  changed_at   TEXT NOT NULL
) WITHOUT ROWID;

-- A published GitHub release of a repository whose project has a listing: drafts and pre-releases
-- are left out. The newest 20 per repository are kept.
CREATE TABLE releases (
  repository    TEXT NOT NULL,
  tag           TEXT NOT NULL,
  name          TEXT,
  published_at  TEXT NOT NULL,
  url           TEXT,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (repository, tag)
) WITHOUT ROWID;

CREATE INDEX releases_by_publication ON releases (repository, published_at);
