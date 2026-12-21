-- The migration runner wraps this file and the schema version in one transaction.
ALTER TABLE public.training_sessions
  ALTER COLUMN start_time DROP NOT NULL,
  ALTER COLUMN end_time DROP NOT NULL,
  DROP CONSTRAINT training_sessions_focus_area_check,
  ADD CONSTRAINT training_sessions_focus_area_check
    CHECK (focus_area IN ('technical','tactical','conditioning','match_prep','recovery','unknown')),
  ADD CONSTRAINT training_metadata_complete CHECK (
    (start_time IS NULL) = (end_time IS NULL)
    AND ((start_time IS NOT NULL AND focus_area <> 'unknown')
      OR (status = 'completed' AND session_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Zagreb')::date))
  );
