-- Usage that infrared counts itself, for the System page.
--
-- usage_days holds one row of counters per UTC day. Each monitoring cycle, and each API request
-- that touches the database, adds to it with one upsert, using the row counts D1 reports for its
-- own queries. It is a small running total, not billing data.
--
-- cycles holds one row per monitoring cycle, for the cycle-duration chart. It is kept for a day.

CREATE TABLE usage_days (
  -- UTC date, for example 2026-11-22.
  day              TEXT    NOT NULL PRIMARY KEY,
  -- The first cycle counted that day. Null until a cycle runs; on the first day infrared counted,
  -- it marks when counting began.
  first_run_id     TEXT,
  cycles           INTEGER NOT NULL DEFAULT 0,
  step_attempts    INTEGER NOT NULL DEFAULT 0,
  checks           INTEGER NOT NULL DEFAULT 0,
  rows_read        INTEGER NOT NULL DEFAULT 0,
  rows_written     INTEGER NOT NULL DEFAULT 0,
  api_requests     INTEGER NOT NULL DEFAULT 0,
  -- The most outbound requests (checks, redirects and emails) any one cycle made that day.
  peak_subrequests INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE cycles (
  -- Scheduled minute of the cycle in UTC, as in check_results.
  run_id       TEXT    NOT NULL PRIMARY KEY,
  completed_at TEXT    NOT NULL,
  duration_ms  INTEGER NOT NULL,
  checked      INTEGER NOT NULL,
  failed       INTEGER NOT NULL,
  subrequests  INTEGER NOT NULL
) WITHOUT ROWID;
