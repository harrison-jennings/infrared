-- Maintenance windows: planned work on chosen monitors. During a window their checks still run
-- and are stored, but no incident opens and no alert is sent, and the time doesn't count against
-- availability. Times are UTC ISO timestamps.

CREATE TABLE maintenance_windows (
  -- A random UUID.
  id               TEXT NOT NULL PRIMARY KEY,
  title            TEXT NOT NULL,
  note             TEXT,
  starts_at        TEXT NOT NULL,
  -- When it ends. "End now" brings this forward; extending moves it and planned_ends_at on.
  ends_at          TEXT NOT NULL,
  -- When it was planned to end, so a window ended early can say so.
  planned_ends_at  TEXT NOT NULL,
  -- Scheduled "until I end it": ends_at is then a safety limit, 24 hours after the start.
  open_ended       INTEGER NOT NULL DEFAULT 0 CHECK (open_ended IN (0, 1)),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  -- Set when an upcoming window is cancelled. Cancelled windows never apply.
  cancelled_at     TEXT,
  CHECK (ends_at > starts_at)
) WITHOUT ROWID;

-- The cycle asks which windows are in progress: those ending after now.
CREATE INDEX maintenance_windows_by_end ON maintenance_windows (ends_at)
  WHERE cancelled_at IS NULL;

-- The monitors each window covers.
CREATE TABLE maintenance_window_monitors (
  window_id   TEXT NOT NULL REFERENCES maintenance_windows (id) ON DELETE CASCADE,
  monitor_id  TEXT NOT NULL,
  PRIMARY KEY (window_id, monitor_id)
) WITHOUT ROWID;
