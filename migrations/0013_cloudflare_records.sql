-- Records the Cloudflare connector writes (src/shared/records.ts): each topology Worker's
-- deployments, and its resource bindings and cron schedules. Context only: they never open
-- incidents, send alerts or change a project's state, and never reach the public status page.
-- Times are UTC ISO timestamps.
--
-- The connector's own state (its last read, the credential guard's last check and any problem)
-- lives in system_state under the key "cloudflare_connector".

-- One deployment of a runtime node's Worker: which versions it serves, and how much of its traffic
-- each takes. Kept 90 days. Who made it isn't kept.
CREATE TABLE deployments (
  connector    TEXT NOT NULL,
  -- The provider's own ID for it.
  id           TEXT NOT NULL,
  node         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  -- How it was made, as the provider names it, such as wrangler, dashboard or api.
  source       TEXT,
  -- What made it, as the provider names it, such as deployment or rollback.
  triggered_by TEXT,
  -- JSON array of { "version": ID, "percent": 0-100 }.
  versions     TEXT NOT NULL DEFAULT '[]',
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (connector, id)
) WITHOUT ROWID;

CREATE INDEX deployments_by_node ON deployments (node, created_at);
CREATE INDEX deployments_by_creation ON deployments (created_at);

-- A runtime node's resource bindings (D1, KV, R2, Queues, Workflows, Durable Objects) and cron
-- schedules, by type and name only. Secrets and variables are never read into it. Each read
-- replaces a node's rows.
CREATE TABLE resources (
  node          TEXT NOT NULL,
  -- d1, kv, r2, queue, workflow, durable-object or schedule.
  type          TEXT NOT NULL,
  -- The binding's name, or the schedule as written (a cron expression).
  name          TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (node, type, name)
) WITHOUT ROWID;
