-- Fifteen-minute summaries of check results, so 24-hour and 7-day views read about a hundred rows
-- per monitor instead of thousands.
--
-- One row per monitor per 15-minute window, keyed like check_results. Each monitoring cycle
-- recomputes its window's row from check_results (see src/worker/db/rollups.ts), so a retried cycle
-- rewrites rather than double-counts. Response times are kept as counts of passing checks in fixed
-- latency bands, which add up across windows; medians and 95th percentiles are estimated from them.
-- Rows are kept for 90 days, longer than raw results, for uptime reporting.

CREATE TABLE check_rollups (
  monitor_id          TEXT    NOT NULL,
  -- Start of the window, in run ID form, for example 2026-11-21T08:15Z.
  bucket              TEXT    NOT NULL,
  checks              INTEGER NOT NULL,
  failures            INTEGER NOT NULL,
  -- Passing checks with a recorded latency, and the sum and maximum of those latencies.
  latency_count       INTEGER NOT NULL,
  latency_sum         INTEGER NOT NULL,
  latency_max         INTEGER,
  -- Passing checks by latency band: up to 50 ms, then 50-100, 100-150 ... 2000-4000, then slower.
  h_50                INTEGER NOT NULL,
  h_100               INTEGER NOT NULL,
  h_150               INTEGER NOT NULL,
  h_200               INTEGER NOT NULL,
  h_300               INTEGER NOT NULL,
  h_400               INTEGER NOT NULL,
  h_600               INTEGER NOT NULL,
  h_800               INTEGER NOT NULL,
  h_1200              INTEGER NOT NULL,
  h_2000              INTEGER NOT NULL,
  h_4000              INTEGER NOT NULL,
  h_over              INTEGER NOT NULL,
  -- The most recent failure in the window, for tooltips.
  last_failure_reason TEXT,
  last_status_code    INTEGER,
  PRIMARY KEY (monitor_id, bucket)
) WITHOUT ROWID;

-- Lists a monitor's recent failures without scanning its passing checks. Only failures are indexed,
-- so a passing check still costs one row write.
CREATE INDEX check_results_failures ON check_results (monitor_id, run_id) WHERE outcome = 'failure';

-- Summarise existing history. The same statement, narrowed to one window, runs every cycle.
INSERT INTO check_rollups (monitor_id, bucket, checks, failures, latency_count, latency_sum, latency_max, h_50, h_100, h_150, h_200, h_300, h_400, h_600, h_800, h_1200, h_2000, h_4000, h_over, last_failure_reason, last_status_code)
SELECT monitor_id, substr(run_id, 1, 14) || printf('%02d', (CAST(substr(run_id, 15, 2) AS INTEGER) / 15) * 15) || 'Z' AS bucket, COUNT(*), SUM(outcome = 'failure'),
  SUM(outcome = 'success' AND latency_ms IS NOT NULL),
  COALESCE(SUM(CASE WHEN outcome = 'success' THEN latency_ms END), 0),
  MAX(CASE WHEN outcome = 'success' THEN latency_ms END),
  SUM(outcome = 'success' AND latency_ms <= 50) AS h_50,
  SUM(outcome = 'success' AND latency_ms > 50 AND latency_ms <= 100) AS h_100,
  SUM(outcome = 'success' AND latency_ms > 100 AND latency_ms <= 150) AS h_150,
  SUM(outcome = 'success' AND latency_ms > 150 AND latency_ms <= 200) AS h_200,
  SUM(outcome = 'success' AND latency_ms > 200 AND latency_ms <= 300) AS h_300,
  SUM(outcome = 'success' AND latency_ms > 300 AND latency_ms <= 400) AS h_400,
  SUM(outcome = 'success' AND latency_ms > 400 AND latency_ms <= 600) AS h_600,
  SUM(outcome = 'success' AND latency_ms > 600 AND latency_ms <= 800) AS h_800,
  SUM(outcome = 'success' AND latency_ms > 800 AND latency_ms <= 1200) AS h_1200,
  SUM(outcome = 'success' AND latency_ms > 1200 AND latency_ms <= 2000) AS h_2000,
  SUM(outcome = 'success' AND latency_ms > 2000 AND latency_ms <= 4000) AS h_4000,
  SUM(outcome = 'success' AND latency_ms > 4000) AS h_over,
  substr(MAX(CASE WHEN outcome = 'failure' THEN run_id || failure_reason END), 18),
  CAST(NULLIF(substr(MAX(CASE WHEN outcome = 'failure' THEN run_id || COALESCE(status_code, '') END), 18), '') AS INTEGER)
FROM check_results WHERE true
GROUP BY monitor_id, bucket
ON CONFLICT (monitor_id, bucket) DO UPDATE SET checks = excluded.checks, failures = excluded.failures, latency_count = excluded.latency_count, latency_sum = excluded.latency_sum, latency_max = excluded.latency_max, h_50 = excluded.h_50, h_100 = excluded.h_100, h_150 = excluded.h_150, h_200 = excluded.h_200, h_300 = excluded.h_300, h_400 = excluded.h_400, h_600 = excluded.h_600, h_800 = excluded.h_800, h_1200 = excluded.h_1200, h_2000 = excluded.h_2000, h_4000 = excluded.h_4000, h_over = excluded.h_over, last_failure_reason = excluded.last_failure_reason, last_status_code = excluded.last_status_code;
