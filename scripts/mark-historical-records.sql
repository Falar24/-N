-- Run separately after 0033 as the database operator. Keep real IDs outside Git.
-- Fill only the reviewed import list in a private copy. One row per event and kind.
-- Example syntax (replace placeholders with exact UUIDs):
-- INSERT INTO requested VALUES ('school','category','season','training','event','TRAINING_RATING',true);
-- true = unavailable, false = resume checking for missing records.
-- Existing scores and attendance remain intact. Always review the dry run first.
BEGIN;
CREATE TEMP TABLE requested (
  school_id uuid NOT NULL, category_id uuid NOT NULL, season_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('training','match','tournament')),
  event_id uuid NOT NULL, record_kind text NOT NULL, unavailable boolean NOT NULL,
  PRIMARY KEY(kind,event_id,record_kind)
) ON COMMIT DROP;

-- INSERT INTO requested ... here.
-- training: ATTENDANCE, TRAINING_RATING, BASELINE
-- match: MATCH_RESULT, MATCH_EVALUATION (legacy tournament participation)
-- tournament: TOURNAMENT_EVALUATION

DO $$
DECLARE
  r requested;
  target text;
  affected integer;
BEGIN
  FOR r IN SELECT * FROM requested ORDER BY kind,event_id,record_kind LOOP
    target := CASE r.kind WHEN 'training' THEN 'training_sessions'
      WHEN 'match' THEN 'matches' ELSE 'tournaments' END;
    EXECUTE format('UPDATE public.%I SET unavailable_records =
      CASE WHEN $6 THEN array_append(array_remove(unavailable_records,$5),$5)
        ELSE array_remove(unavailable_records,$5) END
      WHERE school_id=$1 AND category_id=$2 AND season_id=$3 AND id=$4 AND status=''completed''',target)
      USING r.school_id,r.category_id,r.season_id,r.event_id,r.record_kind,r.unavailable;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN RAISE EXCEPTION 'Missing, incomplete or out-of-scope event %',r.event_id; END IF;
  END LOOP;
END $$;
SELECT kind,record_kind,unavailable,count(*) FROM requested GROUP BY 1,2,3 ORDER BY 1,2,3;
SELECT * FROM requested ORDER BY kind,event_id,record_kind;
ROLLBACK; -- Only after verification replace this final statement with COMMIT in the private copy.
