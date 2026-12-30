-- The watchdog. Each completed cycle sends one GET to an outside heartbeat service
-- (WATCHDOG_URL), which alerts when the pings stop. The answer is kept on the cycle's own record,
-- so the ping writes no row of its own: the HTTP status, 0 when nothing answered, and NULL when the
-- cycle didn't ping (no WATCHDOG_URL, or a record from before this column).
ALTER TABLE cycles ADD COLUMN watchdog_status INTEGER;
