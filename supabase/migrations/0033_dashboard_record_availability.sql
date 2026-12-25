-- No historical inference or backfill. Only the database operator sets these flags.
ALTER TABLE public.training_sessions ADD COLUMN unavailable_records text[] NOT NULL DEFAULT '{}'
  CHECK (unavailable_records <@ ARRAY['ATTENDANCE','TRAINING_RATING','BASELINE']);
ALTER TABLE public.matches ADD COLUMN unavailable_records text[] NOT NULL DEFAULT '{}'
  CHECK (unavailable_records <@ ARRAY['MATCH_RESULT','MATCH_EVALUATION']);
ALTER TABLE public.tournaments ADD COLUMN unavailable_records text[] NOT NULL DEFAULT '{}'
  CHECK (unavailable_records <@ ARRAY['TOURNAMENT_EVALUATION']);

-- Legacy RLS policies can allow whole-row updates. Only a table owner may change availability.
CREATE FUNCTION academy_business_private.guard_record_availability()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (CASE WHEN TG_OP='INSERT' THEN cardinality(NEW.unavailable_records)>0
           ELSE NEW.unavailable_records IS DISTINCT FROM OLD.unavailable_records END)
     AND NOT pg_has_role(current_user,(SELECT relowner FROM pg_class WHERE oid=TG_RELID),'USAGE')
  THEN RAISE EXCEPTION 'Only the table owner can mark historical records' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION academy_business_private.guard_record_availability() FROM PUBLIC;
CREATE TRIGGER training_availability BEFORE INSERT OR UPDATE OF unavailable_records ON public.training_sessions
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.guard_record_availability();
CREATE TRIGGER match_availability BEFORE INSERT OR UPDATE OF unavailable_records ON public.matches
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.guard_record_availability();
CREATE TRIGGER tournament_availability BEFORE INSERT OR UPDATE OF unavailable_records ON public.tournaments
  FOR EACH ROW EXECUTE FUNCTION academy_business_private.guard_record_availability();
