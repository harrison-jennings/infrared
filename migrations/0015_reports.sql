-- Signed reports (POST /hooks/events/{reporter}): runs and versions that something outside
-- infrared tells it about, for the nodes whose source names that reporter. They are written into
-- the existing runs and deployments tables under the connector "report", so they're context only,
-- like every connector's records: they never open incidents, send alerts or change a project's
-- state, and never reach the public status page. Report IDs are de-duplicated in
-- webhook_deliveries (source "report:{reporter}"). Times are UTC ISO timestamps.
--
-- Each reporter's last accepted report and last refusal (never the body) live in system_state
-- under the key "reporter:{id}".

-- How many reports each reporter sent each UTC day, by outcome: accepted, duplicate, or refused as
-- stale, invalid, out_of_scope, rate or cap. A report whose signature doesn't verify is never
-- counted, since nothing touches the database before the signature passes. Kept 90 days.
CREATE TABLE report_days (
  reporter TEXT    NOT NULL,
  day      TEXT    NOT NULL,
  outcome  TEXT    NOT NULL
             CHECK (outcome IN ('accepted', 'duplicate', 'stale', 'invalid', 'out_of_scope', 'rate', 'cap')),
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (reporter, day, outcome)
) WITHOUT ROWID;

CREATE INDEX report_days_by_day ON report_days (day);

-- The commit a reported version was built from, as its reporter said. Null for the Cloudflare
-- connector's deployments, whose commits come from the runs that built them.
ALTER TABLE deployments ADD COLUMN sha TEXT;

-- Reports accepted or refused each day, towards infrared's own usage.
ALTER TABLE usage_days ADD COLUMN reports INTEGER NOT NULL DEFAULT 0;
