-- Heartbeats (the topology's `heartbeats`): work infrared expects to hear from through a reporter's
-- signed reports, such as a nightly cron. One row per run that was due, written by the run's own
-- reports (POST /hooks/events/{reporter}, type "heartbeat") and by the minute cycle, which marks a
-- run missed once its grace has passed without a `passed`. A heartbeat has no rows until its first
-- report, and is never judged before then. Times are UTC ISO timestamps. Kept 90 days.
CREATE TABLE heartbeat_runs (
  heartbeat_id  TEXT NOT NULL,
  -- When the run was due, as a run ID such as 2026-12-06T03:17Z.
  due_run_id    TEXT NOT NULL,
  -- running: `started` arrived; passed: `passed` within its grace; late: `passed` after it, before
  -- the next run was due; failed: `failed` arrived; missed: nothing within its grace.
  state         TEXT NOT NULL CHECK (state IN ('running', 'passed', 'late', 'failed', 'missed')),
  -- When infrared received `started`, and `passed` or `failed`: infrared's clock, not the reporter's.
  started_at    TEXT,
  ended_at      TEXT,
  -- The reporter's own ID for the run; null for a run marked missed that nothing reported.
  report_id     TEXT,
  -- Up to three lines from a failed report, as a JSON array; null otherwise and under privacy: minimal.
  errors        TEXT,
  -- The cycle that last applied this run's outcome to its heartbeat's incident state; null until
  -- one has, and again whenever the outcome changes (a missed run reporting late, say).
  judged_run_id TEXT,
  PRIMARY KEY (heartbeat_id, due_run_id)
) WITHOUT ROWID;

-- A run's later reports find it by the reporter's ID.
CREATE INDEX heartbeat_runs_by_report ON heartbeat_runs (heartbeat_id, report_id);

-- Retention deletes by due time.
CREATE INDEX heartbeat_runs_by_due ON heartbeat_runs (due_run_id);

-- Settled outcomes the cycle hasn't applied yet: small, since the cycle applies them each minute.
CREATE INDEX heartbeat_runs_unjudged ON heartbeat_runs (heartbeat_id, due_run_id)
  WHERE judged_run_id IS NULL AND state <> 'running';
