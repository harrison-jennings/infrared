-- Delivery records (src/shared/records.ts), first written by the GitHub connector: the
-- changes commits make, runs of CI, builds, deploys and post-deploy checks, open pull requests and
-- their previews. Context only: they never open incidents, send alerts or change a project's state,
-- and never reach the public status page. Provider text is kept as written and length-capped. Kept
-- 90 days. Rows are written only when something changes. Times are UTC ISO timestamps.
--
-- The GitHub connector's own state (its last read, last webhook and any problem) lives in
-- system_state under the key "github_connector".

-- One commit, which joins the work of several systems into a change.
CREATE TABLE changes (
  repository    TEXT NOT NULL,
  sha           TEXT NOT NULL,
  -- The first line of the commit message, at most 200 characters; empty under privacy: minimal.
  message       TEXT NOT NULL,
  author        TEXT NOT NULL,
  committed_at  TEXT NOT NULL,
  branch        TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (repository, sha)
) WITHOUT ROWID;

CREATE INDEX changes_by_seen ON changes (first_seen_at);

-- One run of CI, a build, a deploy, a post-deploy check or scheduled work, on one node.
CREATE TABLE runs (
  connector         TEXT NOT NULL,
  -- The connector's own ID for it, unique per connector.
  id                TEXT NOT NULL,
  node              TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('ci', 'build', 'deploy', 'check', 'scheduled')),
  -- The provider's name for what ran, and its own run number where it has one.
  name              TEXT NOT NULL,
  number            INTEGER,
  state             TEXT NOT NULL
                      CHECK (state IN ('queued', 'running', 'passed', 'failed', 'cancelled', 'skipped')),
  branch            TEXT,
  sha               TEXT,
  started_at        TEXT,
  ended_at          TEXT,
  -- JSON arrays: the run's steps by the provider's names with their states, and up to three error
  -- lines (empty under privacy: minimal).
  steps             TEXT NOT NULL DEFAULT '[]',
  failed_step       TEXT,
  errors            TEXT NOT NULL DEFAULT '[]',
  url               TEXT,
  -- A version it produced, such as a Workers version ID.
  version           TEXT,
  -- The provider's own time for what was read, so an older delivery never overwrites a newer one.
  source_updated_at TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (connector, id)
) WITHOUT ROWID;

-- Nodes ask for their latest runs, changes for the runs on their commit, and retention deletes by
-- age.
CREATE INDEX runs_by_node ON runs (node, started_at);
CREATE INDEX runs_by_sha ON runs (sha) WHERE sha IS NOT NULL;
CREATE INDEX runs_by_update ON runs (updated_at);

-- Open pull requests only: a closed one is deleted with its previews. Its CI is worked out from
-- the runs on its head commit.
CREATE TABLE pull_requests (
  repository        TEXT NOT NULL,
  number            INTEGER NOT NULL,
  -- As written, at most 200 characters.
  title             TEXT NOT NULL,
  author            TEXT NOT NULL,
  draft             INTEGER NOT NULL CHECK (draft IN (0, 1)),
  branch            TEXT NOT NULL,
  sha               TEXT NOT NULL,
  opened_at         TEXT NOT NULL,
  source_updated_at TEXT NOT NULL,
  PRIMARY KEY (repository, number)
) WITHOUT ROWID;

-- The latest preview of each branch on each runtime node. The address the repository recorded in
-- a GitHub Deployment ("deployment") wins over one worked out from the build ("build").
CREATE TABLE previews (
  repository  TEXT NOT NULL,
  branch      TEXT NOT NULL,
  node        TEXT NOT NULL,
  url         TEXT NOT NULL,
  sha         TEXT,
  origin      TEXT NOT NULL CHECK (origin IN ('deployment', 'build')),
  at          TEXT NOT NULL,
  PRIMARY KEY (repository, branch, node)
) WITHOUT ROWID;

CREATE INDEX previews_by_time ON previews (at);

-- Webhook deliveries already handled, by the source's own delivery ID, so a redelivery is ignored.
-- Kept 3 days.
CREATE TABLE webhook_deliveries (
  source       TEXT NOT NULL,
  id           TEXT NOT NULL,
  received_at  TEXT NOT NULL,
  PRIMARY KEY (source, id)
) WITHOUT ROWID;

CREATE INDEX webhook_deliveries_by_time ON webhook_deliveries (received_at);

-- Connector reads (the GitHub reconcile, every 15 minutes) counted towards the day's usage.
ALTER TABLE usage_days ADD COLUMN connector_reads INTEGER NOT NULL DEFAULT 0;
