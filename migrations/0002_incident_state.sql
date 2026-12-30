-- Monitor runtime state and incidents.
--
-- monitor_state is written only when a monitor's state changes. Consecutive counters are capped at
-- the incident policy thresholds, so a steadily healthy (or steadily failing) monitor causes no
-- writes. The latest check time and latency are read from check_results rather than copied here.

CREATE TABLE monitor_state (
  monitor_id            TEXT    NOT NULL PRIMARY KEY,
  runtime_state         TEXT    NOT NULL CHECK (
    runtime_state IN ('operational', 'suspect', 'degraded', 'outage', 'maintenance', 'unknown')
  ),
  consecutive_failures  INTEGER NOT NULL CHECK (consecutive_failures >= 0),
  consecutive_successes INTEGER NOT NULL CHECK (consecutive_successes >= 0),
  -- When runtime_state last changed.
  state_changed_at      TEXT    NOT NULL,
  -- Run ID of the first failure in the current failing streak, if any.
  failing_since_run_id  TEXT,
  last_failure_reason   TEXT,
  open_incident_id      TEXT
) WITHOUT ROWID;

CREATE TABLE incidents (
  -- Deterministic: <monitor_id>-<opening run ID without separators>, for example
  -- personal-site-20261121T0815Z.
  id                    TEXT NOT NULL PRIMARY KEY,
  monitor_id            TEXT NOT NULL,
  status                TEXT NOT NULL CHECK (status IN ('open', 'recovered')),
  opened_at             TEXT NOT NULL,
  -- The check that opened the incident, and the first failure of the streak that led to it.
  opening_run_id        TEXT NOT NULL,
  first_failure_run_id  TEXT NOT NULL,
  opening_reason        TEXT NOT NULL,
  recovered_at          TEXT,
  recovery_run_id       TEXT,
  CHECK ((status = 'open') = (recovered_at IS NULL)),
  CHECK ((recovered_at IS NULL) = (recovery_run_id IS NULL))
) WITHOUT ROWID;

-- At most one open incident per monitor.
CREATE UNIQUE INDEX incidents_one_open_per_monitor ON incidents (monitor_id) WHERE status = 'open';

CREATE INDEX incidents_by_opened_at ON incidents (opened_at);

CREATE TABLE incident_events (
  incident_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  event_type  TEXT NOT NULL CHECK (event_type IN ('opened', 'recovered')),
  -- Concise, machine-generated description. Never contains response content.
  summary     TEXT NOT NULL,
  -- The check result (with the incident's monitor) that caused the event.
  run_id      TEXT NOT NULL,
  PRIMARY KEY (incident_id, occurred_at, event_type)
) WITHOUT ROWID;
