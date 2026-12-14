-- Existing trigger also protects training classifications. Keep the event lock
-- and check the new and previous excuse before either phase of an upsert.
CREATE OR REPLACE FUNCTION public.academy_protect_competition_discipline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  previous public.event_discipline;
  event_day date;
  expected_history jsonb;
BEGIN
  IF session_user <> 'academy_business_runtime' THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN event_day := NEW.event_date; END IF;
  IF NEW.event_type='training' THEN
    IF NOT public.academy_lock_training(NEW.event_id,false)
      OR NOT public.academy_training_tuple(NEW.event_id,NEW.school_id,NEW.category_id,NEW.season_id,event_day) THEN
      RAISE EXCEPTION 'Discipline event outside work context' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.academy_lock_competition(NEW.event_type,NEW.event_id,false)
     OR NOT public.academy_competition_scope(NEW.event_type,NEW.event_id,NEW.school_id,NEW.category_id,NEW.season_id,event_day) THEN
    RAISE EXCEPTION 'Discipline event outside work context' USING ERRCODE='42501';
  END IF;

  IF TG_OP='UPDATE' THEN
    previous := OLD;
    expected_history := OLD.history || jsonb_build_array(jsonb_build_object(
      'expected',OLD.expected,'status',OLD.status,'late_minutes',OLD.late_minutes,'reason',OLD.reason,
      'reason_code',OLD.reason_code,'changed_by',OLD.changed_by,'changed_at',OLD.changed_at));
    IF NEW.history IS DISTINCT FROM expected_history OR
       (OLD.rules_pinned AND (NOT NEW.rules_pinned OR NEW.rule_id IS DISTINCT FROM OLD.rule_id)) THEN
      RAISE EXCEPTION 'Historical discipline and pinned rules are immutable' USING ERRCODE='42501';
    END IF;
  ELSE
    SELECT d.* INTO previous FROM public.event_discipline d
    WHERE (d.school_id,d.event_type,d.event_id,d.player_id)=(NEW.school_id,NEW.event_type,NEW.event_id,NEW.player_id);
  END IF;

  IF NOT public.academy_training_write(NEW.school_id,NEW.category_id,true) AND (
    (NEW.event_type='match' AND NEW.expected<>coalesce(previous.expected,false))
    OR ((coalesce(NEW.status IN ('absent_excused','late_excused'),false)
      OR coalesce(previous.status IN ('absent_excused','late_excused'),false))
      AND (NEW.status,NEW.reason,NEW.reason_code,NEW.late_minutes)
        IS DISTINCT FROM (previous.status,previous.reason,previous.reason_code,previous.late_minutes))
  ) THEN
    RAISE EXCEPTION 'EXCUSED_CLASSIFICATION_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$$;

-- Attendance can classify discipline indirectly. This guard also applies to
-- direct column updates before the repository has a chance to write discipline.
CREATE FUNCTION public.academy_protect_training_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  previous public.attendance_records;
BEGIN
  IF session_user <> 'academy_business_runtime' OR public.academy_training_write(NEW.school_id,NEW.category_id,true) THEN
    RETURN NEW;
  END IF;
  IF NOT public.academy_lock_training(NEW.training_session_id,false)
     OR NOT public.academy_training_tuple(NEW.training_session_id,NEW.school_id,NEW.category_id,NEW.season_id) THEN
    RAISE EXCEPTION 'Attendance outside work context' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' THEN
    previous := OLD;
  ELSE
    SELECT a.* INTO previous FROM public.attendance_records a
    WHERE (a.school_id,a.training_session_id,a.player_id)=(NEW.school_id,NEW.training_session_id,NEW.player_id);
  END IF;
  IF (NEW.status,NEW.absence_reason) IS DISTINCT FROM (previous.status,previous.absence_reason) AND (
    NEW.status='excused' OR NEW.absence_reason IN ('illness','injury') OR
    previous.status='excused' OR previous.absence_reason IN ('illness','injury') OR EXISTS (
      SELECT 1 FROM public.event_discipline d
      WHERE (d.school_id,d.event_type,d.event_id,d.player_id)=(NEW.school_id,'training',NEW.training_session_id,NEW.player_id)
        AND d.status IN ('absent_excused','late_excused'))
  ) THEN
    RAISE EXCEPTION 'EXCUSED_CLASSIFICATION_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER academy_protect_training_attendance
 BEFORE INSERT OR UPDATE OF status,absence_reason ON public.attendance_records
 FOR EACH ROW EXECUTE FUNCTION public.academy_protect_training_attendance();
REVOKE ALL ON FUNCTION public.academy_protect_training_attendance() FROM PUBLIC, anon, authenticated, service_role;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='academy_runtime') THEN
   REVOKE ALL ON FUNCTION public.academy_protect_training_attendance() FROM academy_runtime;
   REVOKE ALL ON FUNCTION public.academy_protect_competition_discipline() FROM academy_runtime;
 END IF;
END
$$;

-- A rescheduled event keeps existing discipline attached to the event's
-- original record. The trigger validates the date of newly inserted rows.
ALTER POLICY academy_discipline_read ON public.event_discipline TO academy_business_runtime
  USING (((event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id)
    AND public.academy_training_subject(event_id,player_id)) OR
    (public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id)
     AND public.academy_individual_scope(school_id,category_id,season_id,player_id))));
ALTER POLICY academy_discipline_insert ON public.event_discipline TO academy_business_runtime
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
ALTER POLICY academy_discipline_update ON public.event_discipline TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END))
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
ALTER POLICY academy_discipline_read_limit ON public.event_discipline TO academy_business_runtime
  USING (((event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id)
    AND public.academy_training_subject(event_id,player_id)) OR
    (public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id)
     AND public.academy_individual_scope(school_id,category_id,season_id,player_id))));
ALTER POLICY academy_discipline_insert_limit ON public.event_discipline TO academy_business_runtime
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
ALTER POLICY academy_discipline_update_limit ON public.event_discipline TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END))
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));


-- The approved parent projection exposes the currently confirmed membership
-- of linked children. Revision history and unrelated roster entries stay private.
CREATE OR REPLACE VIEW academy_parent.training_roster_members WITH (security_barrier=true) AS
 SELECT m.training_id,m.version,m.school_id,m.player_id
 FROM public.training_roster_members m
 JOIN academy_parent.training_roster_revisions r
   ON (r.training_id,r.version,r.school_id)=(m.training_id,m.version,m.school_id)
 JOIN academy_parent.linked l ON (l.school_id,l.player_id)=(m.school_id,m.player_id);

-- Discard out-of-catalog text from imported legacy remark arrays.
CREATE OR REPLACE VIEW academy_parent.player_evaluations WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.player_id,x.category_id,x.season_id,x.evaluation_date,x.period_label,x.technical_rating,x.tactical_rating,x.physical_rating,x.mental_rating,x.base_rating,x.comment_adjustment,ARRAY(SELECT tag FROM unnest(x.remark_tags) WITH ORDINALITY AS r(tag,position)
   WHERE tag IN ('WORK_ETHIC','TEAM_PLAY','DISCIPLINE_FOCUS','GAME_IMPACT',
                 'LACK_OF_FOCUS','ATTITUDE_DISCIPLINE','EFFORT_DROP','TACTICAL_NEGLIGENCE')
   ORDER BY r.position) AS remark_tags,x.overall_rating,x.strengths,x.improvement_areas,x.rating_scale,x.training_id,x.match_id,x.tournament_id,x.created_at,x.updated_at,''::text AS notes,concat_ws(' ',u.first_name,u.last_name) AS evaluator_name
 FROM public.player_evaluations x LEFT JOIN public.users u ON u.id=x.evaluator_user_id WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
