-- Monitoring cycle storage.
--
-- check_results holds one compact row per monitor per scheduled cycle. It is a WITHOUT ROWID table
-- whose primary key is (monitor_id, run_id): the key is the deterministic identity of a result,
-- prevents duplicate writes when a cycle is retried, and serves per-monitor time-range queries.
-- There are deliberately no secondary indexes, so each result costs one D1 row write.
-- Response bodies and headers are never stored.

CREATE TABLE check_results (
  monitor_id       TEXT    NOT NULL,
  -- Scheduled minute of the cycle in UTC, for example 2026-11-21T08:15Z. Sorts chronologically.
  run_id           TEXT    NOT NULL,
  -- When the check finished, as an ISO 8601 UTC timestamp.
  checked_at       TEXT    NOT NULL,
  outcome          TEXT    NOT NULL CHECK (outcome IN ('success', 'failure')),
  failure_reason   TEXT CHECK (
    failure_reason IN (
      'timeout',
      'network_error',
      'unexpected_status',
      'assertion_failed',
      'redirect_limit',
      'unsafe_redirect',
      'internal_error'
    )
  ),
  status_code      INTEGER,
  latency_ms       INTEGER,
  assertion_passed INTEGER CHECK (assertion_passed IN (0, 1)),
  final_host       TEXT,
  PRIMARY KEY (monitor_id, run_id),
  CHECK ((outcome = 'success') = (failure_reason IS NULL))
) WITHOUT ROWID;

-- Small, typed operational records keyed by name (see src/worker/db/system-state.ts).
CREATE TABLE system_state (
  key        TEXT NOT NULL PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
