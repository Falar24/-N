-- Historical reads use the category and season on the record. A player's
-- current category is required for new standalone records and plan edits.
CREATE FUNCTION public.academy_individual_scope(school uuid, category uuid, season uuid, player uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.academy_training_category_scope(school,category,season)
    AND EXISTS (SELECT 1 FROM public.players p WHERE p.id=player AND p.school_id=school)
$$;

CREATE FUNCTION public.academy_evaluation_training_player(event uuid, player uuid)
RETURNS TABLE(id uuid, school_id uuid, first_name text, last_name text, status text, "position" text, present boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id,p.school_id,p.first_name,p.last_name,p.status,p.position,
    t.status <> 'cancelled' AND coalesce(
      d.status IN ('on_time','late_excused','late_unexcused'), a.status IN ('present','late'), false)
  FROM public.academy_training_context(event) t
  JOIN public.players p ON p.school_id=t.school_id AND p.id=player
  LEFT JOIN public.event_discipline d ON d.school_id=t.school_id AND d.category_id=t.category_id
    AND d.season_id=t.season_id AND d.event_date=t.session_date AND d.event_type='training' AND d.event_id=t.id AND d.player_id=p.id
  LEFT JOIN public.attendance_records a ON a.school_id=t.school_id AND a.category_id=t.category_id
    AND a.season_id=t.season_id AND a.training_session_id=t.id AND a.player_id=p.id
  WHERE d.player_id IS NOT NULL OR a.player_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.academy_training_participants(event,false) pp WHERE pp.id=p.id)
$$;

CREATE FUNCTION public.academy_assessment_member(school uuid, category uuid, season uuid, player uuid, first_day date, last_day date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.academy_training_category_scope(school,category,season)
    AND EXISTS (SELECT 1 FROM public.players p WHERE p.id=player AND p.school_id=school AND p.joined_date<=last_day
      AND ((p.category_id=category AND NOT EXISTS (
        SELECT 1 FROM public.player_category_history h WHERE h.school_id=school AND h.player_id=player AND h.category_id=category
      )) OR EXISTS (
        SELECT 1 FROM public.player_category_history h WHERE h.school_id=school AND h.player_id=player
          AND h.category_id=category AND h.season_id=season AND h.valid_from<=last_day
          AND (h.valid_to IS NULL OR h.valid_to>=first_day)
      )))
$$;

CREATE FUNCTION public.academy_assessment_roster(school uuid, category uuid, season uuid, semester text)
RETURNS TABLE(id uuid, first_name text, last_name text, status text, category_id uuid, joined_date date, history jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id,p.first_name,p.last_name,p.status,
    CASE WHEN p.category_id=category THEN category END,p.joined_date,
    coalesce((SELECT jsonb_agg(jsonb_build_object('category_id',h.category_id,'valid_from',h.valid_from,'valid_to',h.valid_to))
      FROM public.player_category_history h WHERE h.school_id=school AND h.player_id=p.id AND h.category_id=category),'[]'::jsonb)
  FROM public.season_semesters s JOIN public.players p ON p.school_id=s.school_id
  WHERE s.school_id=school AND s.season_id=season AND s.kind=semester
    AND public.academy_training_category_scope(school,category,season)
    AND (public.academy_assessment_member(school,category,season,p.id,s.start_date,s.end_date)
      OR EXISTS (SELECT 1 FROM public.periodic_player_evaluations e
        WHERE e.school_id=school AND e.category_id=category AND e.season_id=season AND e.semester_kind=semester AND e.player_id=p.id))
  ORDER BY p.last_name,p.first_name,p.id
$$;

CREATE FUNCTION public.academy_individual_identities(records uuid[], resource text)
RETURNS TABLE(id uuid, first_name text, last_name text, "position" text, author_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH visible AS (
    SELECT e.id,e.school_id,e.player_id,e.evaluator_user_id AS author
    FROM public.player_evaluations e WHERE resource='evaluation' AND e.id=ANY(records)
      AND e.match_id IS NULL AND e.tournament_id IS NULL
      AND public.academy_individual_scope(e.school_id,e.category_id,e.season_id,e.player_id)
      AND (e.training_id IS NULL OR public.academy_training_tuple(e.training_id,e.school_id,e.category_id,e.season_id))
    UNION ALL
    SELECT d.id,d.school_id,d.player_id,d.created_by_user_id
    FROM public.development_plans d WHERE resource='plan' AND d.id=ANY(records)
      AND public.academy_individual_scope(d.school_id,d.category_id,d.season_id,d.player_id)
  )
  SELECT v.id,p.first_name,p.last_name,p.position,concat_ws(' ',u.first_name,u.last_name)
  FROM visible v JOIN public.players p ON p.id=v.player_id AND p.school_id=v.school_id
  JOIN public.users u ON u.id=v.author
$$;

CREATE FUNCTION public.academy_evaluation_editor_role(school uuid, author uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT session_user='academy_business_runtime' AND EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid=pg_backend_pid() AND b.transaction_id=pg_current_xact_id_if_assigned()
      AND b.school_id=school AND b.school_write AND b.actor_id IS NOT NULL
      AND (b.effective_role IN ('SCHOOL_ADMIN','HEAD_COACH')
        OR (b.effective_role='ASSISTANT_COACH' AND b.actor_id=author))
  )
$$;

CREATE FUNCTION public.academy_plan_subject(school uuid, player uuid, category uuid, require_current boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.academy_business_row_allowed(school,'player_write',category) AND EXISTS (
    SELECT 1 FROM public.players p WHERE p.id=player AND p.school_id=school
      AND public.academy_business_row_allowed(school,'player_write',p.category_id)
      AND (NOT require_current OR p.category_id=category)
  )
$$;

-- Serialize changes to the source records before validating presence or
-- membership. The trigger checks fresh state after a concurrent writer.
CREATE FUNCTION public.academy_lock_individual_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  player_category uuid;
  original jsonb;
BEGIN
  IF session_user <> 'academy_business_runtime' THEN RETURN NEW; END IF;
  IF NOT public.academy_training_write(NEW.school_id,NEW.category_id,TG_TABLE_NAME='development_plans') THEN
    RAISE EXCEPTION 'Individual write outside work context' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='player_evaluations' THEN
    IF NEW.match_id IS NOT NULL OR NEW.tournament_id IS NOT NULL OR
       NOT public.academy_evaluation_editor_role(NEW.school_id,NEW.evaluator_user_id) THEN
      RAISE EXCEPTION 'Evaluation outside work context' USING ERRCODE='42501';
    END IF;
    IF TG_OP='UPDATE' THEN
      original := OLD.original_scores;
      IF OLD.rating_scale=5 AND NEW.rating_scale=10 THEN
        original := coalesce(original,jsonb_build_object(
          'technical_rating',OLD.technical_rating,'tactical_rating',OLD.tactical_rating,
          'physical_rating',OLD.physical_rating,'mental_rating',OLD.mental_rating,'base_rating',OLD.base_rating,
          'overall_rating',OLD.overall_rating,'comment_adjustment',OLD.comment_adjustment,
          'remark_tags',OLD.remark_tags,'rating_scale',5));
      ELSIF NEW.rating_scale IS DISTINCT FROM OLD.rating_scale THEN
        RAISE EXCEPTION 'Invalid historical rating scale change' USING ERRCODE='42501';
      END IF;
      IF NEW.original_scores IS DISTINCT FROM original THEN
        RAISE EXCEPTION 'Historical evaluation scores are immutable' USING ERRCODE='42501';
      END IF;
    END IF;
    IF NEW.training_id IS NOT NULL THEN
      IF NOT public.academy_training_tuple(NEW.training_id,NEW.school_id,NEW.category_id,NEW.season_id)
         OR NOT public.academy_lock_training(NEW.training_id,false) THEN
        RAISE EXCEPTION 'Training outside work context' USING ERRCODE='42501';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.academy_evaluation_training_player(NEW.training_id,NEW.player_id) e WHERE e.present) THEN
        RAISE EXCEPTION 'Training evaluation requires confirmed attendance' USING ERRCODE='23514';
      END IF;
      IF TG_OP='INSERT' AND NOT public.academy_training_tuple(NEW.training_id,NEW.school_id,NEW.category_id,NEW.season_id,NEW.evaluation_date) THEN
        RAISE EXCEPTION 'Evaluation date does not match the training' USING ERRCODE='23514';
      END IF;
      IF TG_OP='UPDATE' AND NEW.evaluation_date IS DISTINCT FROM OLD.evaluation_date THEN
        RAISE EXCEPTION 'Training evaluation date is fixed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='UPDATE' THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='development_plans' THEN
    IF NOT public.academy_plan_subject(NEW.school_id,NEW.player_id,NEW.category_id,TG_OP='INSERT') THEN
      RAISE EXCEPTION 'Development plan outside work context' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.academy_assessment_member(NEW.school_id,NEW.category_id,NEW.season_id,NEW.player_id,NEW.period_start,NEW.period_end) THEN
    RAISE EXCEPTION 'Assessment outside work context' USING ERRCODE='42501';
  END IF;

  SELECT p.category_id INTO player_category FROM public.players p
  WHERE p.id=NEW.player_id AND p.school_id=NEW.school_id FOR SHARE;
  IF player_category IS NULL OR (
    TG_TABLE_NAME='development_plans' AND (
      NOT public.academy_business_row_allowed(NEW.school_id,'player_write',player_category)
      OR (TG_OP='INSERT' AND player_category<>NEW.category_id)
    )
  ) OR (TG_TABLE_NAME='player_evaluations' AND player_category<>NEW.category_id) THEN
    RAISE EXCEPTION 'Player outside work context' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER academy_lock_individual_write BEFORE INSERT OR UPDATE ON public.player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.academy_lock_individual_write();
CREATE TRIGGER academy_lock_individual_write BEFORE INSERT OR UPDATE ON public.development_plans
  FOR EACH ROW EXECUTE FUNCTION public.academy_lock_individual_write();
CREATE TRIGGER academy_lock_individual_write BEFORE INSERT ON public.periodic_player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.academy_lock_individual_write();

CREATE FUNCTION public.academy_baseline_history(school uuid, season uuid, semester text, player uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT b.history FROM public.semester_baselines b
    WHERE b.school_id=school AND b.season_id=season AND b.kind=semester AND b.player_id=player
      AND public.academy_individual_scope(b.school_id,b.category_id,b.season_id,b.player_id)
      AND EXISTS (SELECT 1 FROM academy_business_private.request_scope sc
        WHERE sc.backend_pid=pg_backend_pid() AND sc.transaction_id=pg_current_xact_id_if_assigned()
          AND sc.school_id=b.school_id AND sc.effective_role IN ('SCHOOL_ADMIN','HEAD_COACH'))
  ),'[]'::jsonb)
$$;

-- Correction never grants UPDATE on the reference or its audit history.
CREATE FUNCTION public.academy_correct_training_baseline(event uuid, player uuid, ratings smallint[], reason text)
RETURNS SETOF public.semester_baselines LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  t public.training_sessions;
BEGIN
  IF cardinality(ratings) IS DISTINCT FROM 4 OR array_lower(ratings,1) IS DISTINCT FROM 1 OR
     EXISTS (SELECT 1 FROM unnest(ratings) r WHERE r IS NULL OR r NOT BETWEEN 1 AND 10)
     OR reason IS NULL OR char_length(btrim(reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid baseline correction' USING ERRCODE='23514';
  END IF;
  IF NOT public.academy_lock_training(event,true) THEN RETURN; END IF;
  SELECT * INTO t FROM public.academy_training_context(event);
  IF NOT EXISTS (SELECT 1 FROM public.academy_evaluation_training_player(event,player)) THEN RETURN; END IF;
  RETURN QUERY UPDATE public.semester_baselines b
  SET technical_rating=ratings[1],tactical_rating=ratings[2],physical_rating=ratings[3],mental_rating=ratings[4],
      overall_rating=greatest(1,least(10,(ratings[1]+ratings[2]+ratings[3]+ratings[4])/4.0+b.sport_adjustment)),
      history=b.history || jsonb_build_array(jsonb_build_object(
        'previous',jsonb_build_object('technical_rating',b.technical_rating,'tactical_rating',b.tactical_rating,
          'physical_rating',b.physical_rating,'mental_rating',b.mental_rating),
        'ratings',jsonb_build_object('technical_rating',ratings[1],'tactical_rating',ratings[2],
          'physical_rating',ratings[3],'mental_rating',ratings[4]),
        'reason',btrim(reason),'changed_by',public.academy_training_actor(),'changed_at',clock_timestamp()))
  FROM public.season_semesters s
  WHERE (s.school_id,s.season_id,s.kind)=(b.school_id,b.season_id,b.kind)
    AND b.school_id=t.school_id AND b.season_id=t.season_id AND b.player_id=player
    AND t.session_date BETWEEN s.start_date AND s.end_date
    AND public.academy_individual_scope(b.school_id,b.category_id,b.season_id,b.player_id)
    AND public.academy_business_row_allowed(b.school_id,'player_write',b.category_id)
  RETURNING b.*;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move', 'training_create', 'training_update',
    'training_delete', 'training_roster', 'training_attendance', 'training_discipline', 'scoring_rule',
    'evaluation_create', 'evaluation_update', 'plan_create', 'plan_update', 'baseline_correct',
    'evaluation_frequency', 'periodic_evaluation_create') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'INVALID_AUDIT_OPERATION';
  END IF;
  INSERT INTO academy_business_private.administration_events
    (actor_id, session_id, school_id, effective_role, action, outcome, reason)
  SELECT b.actor_id, b.session_id, coalesce(b.school_id, target_school), b.effective_role,
    operation, outcome, b.reason
  FROM academy_business_private.request_scope b
  WHERE session_user = 'academy_business_runtime' AND b.backend_pid = pg_backend_pid()
    AND b.transaction_id = pg_current_xact_id_if_assigned() AND b.school_write
    AND b.actor_id IS NOT NULL AND (b.school_id IS NOT NULL OR b.effective_role = 'SYSTEM_GLOBAL');
END;
$$;

GRANT SELECT, INSERT (id,school_id,player_id,category_id,season_id,evaluator_user_id,
  evaluation_date,period_label,technical_rating,tactical_rating,physical_rating,mental_rating,base_rating,comment_adjustment,
  remark_tags,overall_rating,strengths,improvement_areas,notes,is_demo,training_id,rating_scale),
  UPDATE (evaluation_date,period_label,technical_rating,tactical_rating,physical_rating,mental_rating,base_rating,comment_adjustment,
  remark_tags,overall_rating,strengths,improvement_areas,notes,original_scores,rating_scale,updated_at)
  ON public.player_evaluations TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,player_id,category_id,season_id,created_by_user_id,title,focus_area,target_date,status,
  progress_percent,goal_description,action_steps,coach_feedback,is_demo),
  UPDATE (title,focus_area,target_date,status,progress_percent,goal_description,action_steps,coach_feedback,updated_at)
  ON public.development_plans TO academy_business_runtime;
GRANT SELECT (school_id,season_id,kind,player_id,category_id,training_id,evaluation_id,training_date,
  technical_rating,tactical_rating,physical_rating,mental_rating,overall_rating,sport_adjustment)
  ON public.semester_baselines TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,season_id,category_id,semester_kind,kind,player_id,evaluator_user_id,
  period_start,period_end,evaluation_date,technical_rating,tactical_rating,physical_rating,mental_rating,notes,created_at)
  ON public.periodic_player_evaluations TO academy_business_runtime;
GRANT SELECT, INSERT (school_id,category_id,season_id,frequency), UPDATE (frequency)
  ON public.category_evaluation_frequency TO academy_business_runtime;

DO $$
DECLARE
  rule record;
  legacy_roles text;
  signature text;
  grantee text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO legacy_roles
    FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','academy_runtime','postgres');
  FOR rule IN SELECT c.relname,p.polname FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
    WHERE c.relnamespace='public'::regnamespace AND p.polroles=ARRAY[0::oid]
      AND c.relname IN ('player_evaluations','development_plans','semester_baselines','periodic_player_evaluations','category_evaluation_frequency')
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO %s', rule.polname,rule.relname,legacy_roles);
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
    'academy_individual_scope(uuid,uuid,uuid,uuid)', 'academy_evaluation_training_player(uuid,uuid)',
    'academy_assessment_member(uuid,uuid,uuid,uuid,date,date)', 'academy_assessment_roster(uuid,uuid,uuid,text)',
    'academy_individual_identities(uuid[],text)', 'academy_evaluation_editor_role(uuid,uuid)',
    'academy_plan_subject(uuid,uuid,uuid,boolean)', 'academy_baseline_history(uuid,uuid,text,uuid)',
    'academy_correct_training_baseline(uuid,uuid,smallint[],text)',
    'academy_lock_individual_write()', 'capture_semester_baseline()', 'protect_baseline_training_date()',
    'validate_periodic_assessment()', 'protect_assessed_semester_dates()',
    'validate_semester_dates()', 'protect_semester_season_dates()', 'validate_match_event_player()', 'validate_discipline_player()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, academy_business_runtime',signature);
    FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=grantee) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',signature,grantee);
      END IF;
    END LOOP;
    IF signature NOT IN ('academy_lock_individual_write()', 'capture_semester_baseline()', 'protect_baseline_training_date()',
      'validate_periodic_assessment()', 'protect_assessed_semester_dates()', 'validate_semester_dates()', 'protect_semester_season_dates()', 'validate_match_event_player()', 'validate_discipline_player()') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO academy_business_runtime',signature);
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  rule record;
  condition text;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('player_evaluations','SELECT', $rule$
      match_id IS NULL AND tournament_id IS NULL AND public.academy_individual_scope(school_id,category_id,season_id,player_id)
      AND (training_id IS NULL OR public.academy_training_tuple(training_id,school_id,category_id,season_id)) $rule$),
    ('player_evaluations','INSERT', $rule$
      NOT is_demo AND rating_scale=10 AND match_id IS NULL AND tournament_id IS NULL
      AND public.academy_training_write(school_id,category_id,false)
      AND public.academy_master_link(school_id,category_id,season_id,NULL)
      AND evaluator_user_id=public.academy_training_actor() $rule$),
    ('player_evaluations','UPDATE', $rule$
      match_id IS NULL AND tournament_id IS NULL AND public.academy_individual_scope(school_id,category_id,season_id,player_id)
      AND public.academy_training_write(school_id,category_id,false)
      AND public.academy_evaluation_editor_role(school_id,evaluator_user_id) $rule$),
    ('development_plans','SELECT', $rule$ public.academy_individual_scope(school_id,category_id,season_id,player_id) $rule$),
    ('development_plans','INSERT', $rule$ NOT is_demo AND public.academy_plan_subject(school_id,player_id,category_id,true)
      AND public.academy_master_link(school_id,category_id,season_id,NULL)
      AND created_by_user_id=public.academy_training_actor() $rule$),
    ('development_plans','UPDATE', $rule$ public.academy_plan_subject(school_id,player_id,category_id,false) $rule$),
    ('semester_baselines','SELECT', $rule$ public.academy_individual_scope(school_id,category_id,season_id,player_id) $rule$),
    ('periodic_player_evaluations','SELECT', $rule$ public.academy_individual_scope(school_id,category_id,season_id,player_id) $rule$),
    ('periodic_player_evaluations','INSERT', $rule$
      public.academy_training_write(school_id,category_id,false)
      AND evaluator_user_id=public.academy_training_actor()
      AND evaluation_date <= (now() AT TIME ZONE 'Europe/Zagreb')::date
      AND public.academy_assessment_member(school_id,category_id,season_id,player_id,period_start,period_end) $rule$),
    ('category_evaluation_frequency','SELECT', $rule$ public.academy_training_category_scope(school_id,category_id,season_id) $rule$),
    ('category_evaluation_frequency','INSERT', $rule$ public.academy_training_rules_scope(school_id,true)
      AND public.academy_master_link(school_id,category_id,season_id,NULL) $rule$),
    ('category_evaluation_frequency','UPDATE', $rule$ public.academy_training_rules_scope(school_id,true)
      AND public.academy_master_link(school_id,category_id,season_id,NULL) $rule$)
  ) AS rules(relation,command,predicate)
  LOOP
    condition := CASE rule.command
      WHEN 'SELECT' THEN format('USING (%s)',rule.predicate)
      WHEN 'INSERT' THEN format('WITH CHECK (%s)',rule.predicate)
      ELSE format('USING (%s) WITH CHECK (%s)',rule.predicate,rule.predicate) END;
    EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO academy_business_runtime %s',
      'academy_individual_' || lower(rule.command),rule.relation,rule.command,condition);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO academy_business_runtime %s',
      'academy_individual_limit_' || lower(rule.command),rule.relation,rule.command,condition);
  END LOOP;
END;
$$;
