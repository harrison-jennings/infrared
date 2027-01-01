-- A scheduled workflow's run that someone started: run from GitHub by hand (workflow_dispatch) on
-- the default branch, or a re-run of a scheduled run. It counts as the workflow's latest result,
-- but never towards how often its schedule runs or whether a run was missed. 0 for every other run,
-- and for runs stored before this column.
ALTER TABLE runs ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0 CHECK (by_hand IN (0, 1));
