-- Only the bound business runtime can use these event-scoped projections.
CREATE FUNCTION public.academy_training_category_scope(school uuid, category uuid, season uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.academy_business_row_allowed(school,'player',category)
    AND EXISTS (SELECT 1 FROM public.categories c WHERE c.id=category AND c.school_id=school)
    AND EXISTS (SELECT 1 FROM public.seasons s WHERE s.id=season AND s.school_id=school)
$$;

CREATE FUNCTION public.academy_training_context(event uuid)
RETURNS public.training_sessions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT t FROM public.training_sessions t
  WHERE t.id = event AND public.academy_training_category_scope(t.school_id,t.category_id,t.season_id)
$$;

CREATE FUNCTION public.academy_training_actor()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT b.actor_id FROM academy_business_private.request_scope b
  WHERE session_user = 'academy_business_runtime' AND b.backend_pid = pg_backend_pid()
    AND b.transaction_id = pg_current_xact_id_if_assigned()
$$;

CREATE FUNCTION public.academy_training_write(school uuid, category uuid, managers_only boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.academy_business_row_allowed(school,
    CASE WHEN managers_only THEN 'player_write' ELSE 'player' END, category) AND EXISTS (
      SELECT 1 FROM academy_business_private.request_scope b
      WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id_if_assigned()
        AND b.school_write
    )
$$;

CREATE FUNCTION public.academy_training_tuple(event uuid, school uuid, category uuid, season uuid, day date DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.academy_training_context(event) t
    WHERE t.id IS NOT NULL AND t.school_id = school AND t.category_id = category AND t.season_id = season
    AND (day IS NULL OR t.session_date = day))
$$;

-- Precedence: latest confirmation, then current/historical membership.
-- Existing evidence remains visible under the event's category.
CREATE FUNCTION public.academy_training_participants(event uuid, include_history boolean)
RETURNS TABLE(id uuid, first_name text, last_name text, "position" text, status text, category_id uuid, joined_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.first_name, p.last_name, p.position, p.status, p.category_id, p.joined_date
  FROM public.academy_training_context(event) t
  JOIN public.players p ON p.school_id = t.school_id
  LEFT JOIN LATERAL (
    SELECT r.version FROM public.training_roster_revisions r WHERE r.training_id = t.id
      AND r.school_id = t.school_id AND r.category_id = t.category_id AND r.season_id = t.season_id
    ORDER BY r.version DESC LIMIT 1
  ) latest ON true
  WHERE (latest.version IS NULL AND p.category_id = t.category_id AND p.status IN ('active', 'injured'))
    OR (include_history AND p.category_id = t.category_id)
    OR EXISTS (SELECT 1 FROM public.training_roster_members m WHERE m.training_id = t.id AND m.school_id = t.school_id
      AND m.version = latest.version AND m.player_id = p.id)
    OR EXISTS (SELECT 1 FROM public.attendance_records a WHERE a.training_session_id = t.id AND a.school_id = t.school_id
      AND a.category_id = t.category_id AND a.season_id = t.season_id AND a.player_id = p.id)
    OR EXISTS (SELECT 1 FROM public.player_category_history h WHERE h.school_id = t.school_id
      AND h.category_id = t.category_id AND h.season_id = t.season_id AND h.player_id = p.id
      AND (include_history OR (latest.version IS NULL AND t.session_date < (now() AT TIME ZONE 'Europe/Zagreb')::date
         AND p.joined_date <= t.session_date AND h.valid_from <= t.session_date
         AND (h.valid_to IS NULL OR t.session_date < h.valid_to))))
$$;

CREATE FUNCTION public.academy_training_evidence(event uuid)
RETURNS TABLE(player_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.player_id FROM public.academy_training_context(event) t JOIN public.attendance_records a
    ON a.training_session_id=t.id AND a.school_id=t.school_id AND a.category_id=t.category_id AND a.season_id=t.season_id
    JOIN public.players p ON p.id=a.player_id AND p.school_id=t.school_id
  UNION SELECT e.player_id FROM public.academy_training_context(event) t JOIN public.player_evaluations e
    ON e.training_id=t.id AND e.school_id=t.school_id AND e.category_id=t.category_id AND e.season_id=t.season_id
    JOIN public.players p ON p.id=e.player_id AND p.school_id=t.school_id
  UNION SELECT d.player_id FROM public.academy_training_context(event) t JOIN public.event_discipline d
    ON d.event_type='training' AND d.event_id=t.id AND d.school_id=t.school_id
    AND d.category_id=t.category_id AND d.season_id=t.season_id
    JOIN public.players p ON p.id=d.player_id AND p.school_id=t.school_id
$$;

CREATE FUNCTION public.academy_training_staff(school uuid, category uuid DEFAULT NULL)
RETURNS TABLE(category_id uuid, user_id uuid, assignment_role text, first_name text, last_name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.category_id, u.id, a.assignment_role, u.first_name, u.last_name, u.email
  FROM public.school_coach_assignments a
  JOIN public.school_membership_roles r ON r.school_id=a.school_id AND r.user_id=a.user_id AND r.role=a.assignment_role
  JOIN public.school_memberships m ON m.school_id=a.school_id AND m.user_id=a.user_id
  JOIN public.users u ON u.id=a.user_id
  WHERE a.school_id=school AND (category IS NULL OR a.category_id=category) AND r.status='active'
    AND m.status='active' AND u.active AND public.academy_business_row_allowed(school,'player',a.category_id)
$$;

CREATE FUNCTION public.academy_training_author(event uuid)
RETURNS TABLE(id uuid, first_name text, last_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT u.id, u.first_name, u.last_name FROM public.academy_training_context(event) t
  JOIN public.users u ON u.id=t.coach_id
$$;

CREATE FUNCTION public.academy_lock_training(event uuid, managers_only boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  t public.training_sessions;
BEGIN
  SELECT * INTO t FROM public.academy_training_context(event);
  IF t.id IS NULL OR NOT public.academy_training_write(t.school_id,t.category_id,managers_only) THEN RETURN false; END IF;
  PERFORM 1 FROM public.training_sessions s WHERE s.id=t.id AND s.school_id=t.school_id
    AND s.category_id=t.category_id AND s.season_id=t.season_id FOR UPDATE;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.academy_training_complete(event uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.academy_lock_training(event,false) OR NOT EXISTS (
    SELECT 1 FROM public.academy_training_context(event) t JOIN public.attendance_records a
      ON a.training_session_id=t.id AND a.school_id=t.school_id AND a.category_id=t.category_id AND a.season_id=t.season_id
    WHERE a.recorded_by_user_id=public.academy_training_actor()
  ) THEN RETURN false; END IF;
  UPDATE public.training_sessions SET status='completed', updated_at=now() WHERE id=event AND status <> 'cancelled';
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.academy_training_delete(event uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.academy_lock_training(event,true) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.training_roster_revisions WHERE training_id=event)
    OR EXISTS (SELECT 1 FROM public.player_evaluations WHERE training_id=event)
    OR EXISTS (SELECT 1 FROM public.event_discipline WHERE event_type='training' AND event_id=event)
  THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='TRAINING_HAS_PROTECTED_RECORDS'; END IF;
  DELETE FROM public.training_sessions WHERE id=event;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.academy_confirm_training_roster(event uuid, revision integer, ids uuid[], explanation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  t public.training_sessions;
  previous integer;
BEGIN
  IF NOT public.academy_lock_training(event,true) THEN RETURN false; END IF;
  SELECT * INTO t FROM public.academy_training_context(event);
  IF t.status = 'cancelled' THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='CANCELLED_TRAINING'; END IF;
  SELECT coalesce(max(r.version),0) INTO previous FROM public.training_roster_revisions r WHERE r.training_id=event;
  IF revision IS DISTINCT FROM previous+1 THEN RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='ROSTER_CHANGED'; END IF;
  IF ids IS NULL OR cardinality(ids)>500 OR length(explanation)>1000
    OR (previous>0 AND coalesce(btrim(explanation),'')='') OR EXISTS (
      SELECT 1 FROM unnest(ids) x(id) GROUP BY x.id HAVING x.id IS NULL OR count(*)>1
    ) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='INVALID_ROSTER'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x(id) WHERE NOT EXISTS (
    SELECT 1 FROM public.players p WHERE p.id=x.id AND p.school_id=t.school_id
      AND (public.academy_business_row_allowed(t.school_id,'player_write',p.category_id) OR EXISTS (
       SELECT 1 FROM public.training_roster_members m WHERE m.training_id=event AND m.version=previous
         AND m.school_id=t.school_id AND m.player_id=p.id
      ))
  )) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.academy_training_evidence(event) e WHERE NOT (e.player_id=ANY(ids))) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='ROSTER_HAS_PLAYER_RECORDS';
  END IF;
  INSERT INTO public.training_roster_revisions(training_id,school_id,category_id,season_id,version,confirmed_by,reason)
  VALUES(event,t.school_id,t.category_id,t.season_id,revision,public.academy_training_actor(),explanation);
  INSERT INTO public.training_roster_members(training_id,version,school_id,player_id)
  SELECT event,revision,t.school_id,x.id FROM unnest(ids) x(id);
  RETURN true;
END;
$$;

-- Only the rating inputs of eligible players in an authorized event. No raw
-- evaluation access is granted to the runtime role.
CREATE FUNCTION public.academy_training_rating_inputs(event uuid, semester text)
RETURNS TABLE(baselines jsonb, evaluations jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT jsonb_agg(jsonb_build_object('player_id',b.player_id,'technical_rating',b.technical_rating,
      'training_date',b.training_date,'tactical_rating',b.tactical_rating,'physical_rating',b.physical_rating,'mental_rating',b.mental_rating))
    FROM public.semester_baselines b
    WHERE b.school_id=t.school_id AND b.season_id=t.season_id AND b.kind=semester
      AND public.academy_business_row_allowed(b.school_id,'player',b.category_id)
      AND EXISTS (SELECT 1 FROM public.academy_training_participants(event,false) p WHERE p.id=b.player_id)
  ),'[]'::jsonb), coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',e.id,'player_id',e.player_id,'kind',e.kind,'evaluation_date',e.evaluation_date,
      'created_at',e.created_at,'technical_rating',e.technical_rating,'tactical_rating',e.tactical_rating,
      'physical_rating',e.physical_rating,'mental_rating',e.mental_rating))
    FROM public.periodic_player_evaluations e
    WHERE e.school_id=t.school_id AND e.season_id=t.season_id AND e.semester_kind=semester
      AND public.academy_business_row_allowed(e.school_id,'player',e.category_id)
      AND EXISTS (SELECT 1 FROM public.academy_training_participants(event,false) p WHERE p.id=e.player_id)
  ),'[]'::jsonb)
  FROM public.academy_training_context(event) t WHERE t.id IS NOT NULL
$$;

CREATE FUNCTION public.academy_training_player(event uuid, target_player uuid)
RETURNS TABLE(id uuid, school_id uuid, category_id uuid, first_name text, last_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.school_id, p.category_id, p.first_name, p.last_name
  FROM public.academy_training_context(event) t JOIN public.players p ON p.school_id=t.school_id
  WHERE p.id=target_player AND (p.category_id=t.category_id
    OR EXISTS (SELECT 1 FROM public.academy_training_participants(event,false) pp WHERE pp.id=p.id)
    OR EXISTS (SELECT 1 FROM public.academy_training_evidence(event) e WHERE e.player_id=p.id))
$$;

CREATE FUNCTION public.academy_training_subject(event uuid, target_player uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.academy_training_context(event) t
    JOIN public.players p ON p.school_id=t.school_id WHERE p.id=target_player)
$$;

CREATE FUNCTION public.academy_training_rules_scope(school uuid, writing boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT session_user='academy_business_runtime' AND EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid=pg_backend_pid() AND b.transaction_id=pg_current_xact_id_if_assigned()
      AND b.school_id=school AND (CASE WHEN writing THEN b.school_write AND b.effective_role='SCHOOL_ADMIN'
        ELSE b.effective_role IN ('SCHOOL_ADMIN','HEAD_COACH','ASSISTANT_COACH') END)
  )
$$;

DO $$
DECLARE
  definition record;
  grantee text;
  legacy_roles text;
BEGIN
  FOR definition IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN (
      'academy_training_category_scope','academy_training_context','academy_training_actor','academy_training_write','academy_training_tuple',
      'academy_training_participants','academy_training_evidence','academy_training_staff','academy_training_author',
      'academy_lock_training','academy_training_complete','academy_training_delete','academy_confirm_training_roster',
      'academy_training_rating_inputs','academy_training_player','academy_training_subject','academy_training_rules_scope')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',definition.signature);
    FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=grantee) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',definition.signature,grantee);
      END IF;
    END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO academy_business_runtime',definition.signature);
  END LOOP;
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO legacy_roles
    FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','academy_runtime','postgres');
  FOR definition IN SELECT c.relname,p.polname FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
    WHERE c.relnamespace='public'::regnamespace AND p.polroles=ARRAY[0::oid]
      AND c.relname IN ('training_sessions','attendance_records','event_discipline','scoring_rule_versions')
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO %s', definition.polname,definition.relname,legacy_roles);
  END LOOP;
END;
$$;

REVOKE ALL ON public.training_roster_revisions, public.training_roster_members FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY training_roster_revisions_server_only ON public.training_roster_revisions;
DROP POLICY training_roster_members_server_only ON public.training_roster_members;
GRANT SELECT ON public.training_roster_revisions, public.training_roster_members TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,category_id,season_id,coach_id,title,session_date,start_time,end_time,location,focus_area,status,notes,is_demo),
  UPDATE (title,session_date,start_time,end_time,location,focus_area,status,notes,updated_at)
  ON public.training_sessions TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,training_session_id,player_id,category_id,season_id,status,absence_reason,training_rating,notes,recorded_by_user_id,rating_scale),
  UPDATE (status,absence_reason,training_rating,rating_scale,original_training_rating,notes,recorded_by_user_id,updated_at)
  ON public.attendance_records TO academy_business_runtime;
GRANT SELECT, INSERT (school_id,category_id,season_id,player_id,event_type,event_id,event_date,rule_id,
  expected,status,late_minutes,reason,changed_by,changed_at,rules_pinned,reason_code),
  UPDATE (rule_id,rules_pinned,expected,status,late_minutes,reason,reason_code,changed_by,changed_at,history)
  ON public.event_discipline TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,effective_on,created_by,late_cap,late_deduction,absence_score,late_discipline)
  ON public.scoring_rule_versions TO academy_business_runtime;

CREATE POLICY academy_training_read ON public.training_sessions FOR SELECT TO academy_business_runtime
  USING (public.academy_training_category_scope(school_id,category_id,season_id));
CREATE POLICY academy_training_insert ON public.training_sessions FOR INSERT TO academy_business_runtime
  WITH CHECK (NOT is_demo AND coach_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,true)
    AND public.academy_master_link(school_id,category_id,season_id,NULL));
CREATE POLICY academy_training_update ON public.training_sessions FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,true))
  WITH CHECK (public.academy_training_write(school_id,category_id,true));

CREATE POLICY academy_roster_revision_read ON public.training_roster_revisions FOR SELECT TO academy_business_runtime
  USING (public.academy_training_tuple(training_id,school_id,category_id,season_id));
CREATE POLICY academy_roster_member_read ON public.training_roster_members FOR SELECT TO academy_business_runtime
  USING (EXISTS (SELECT 1 FROM public.academy_training_context(training_id) t WHERE t.school_id=training_roster_members.school_id));

CREATE POLICY academy_attendance_read ON public.attendance_records FOR SELECT TO academy_business_runtime
  USING (public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND public.academy_training_subject(training_session_id,player_id));
CREATE POLICY academy_attendance_insert ON public.attendance_records FOR INSERT TO academy_business_runtime
  WITH CHECK (recorded_by_user_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND EXISTS (SELECT 1 FROM public.academy_training_participants(training_session_id,false) p WHERE p.id=player_id));
CREATE POLICY academy_attendance_update ON public.attendance_records FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id))
  WITH CHECK (recorded_by_user_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND EXISTS (SELECT 1 FROM public.academy_training_participants(training_session_id,false) p WHERE p.id=player_id));

CREATE POLICY academy_discipline_read ON public.event_discipline FOR SELECT TO academy_business_runtime
  USING (event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND public.academy_training_subject(event_id,player_id));
CREATE POLICY academy_discipline_insert ON public.event_discipline FOR INSERT TO academy_business_runtime
  WITH CHECK (event_type='training' AND changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
CREATE POLICY academy_discipline_update ON public.event_discipline FOR UPDATE TO academy_business_runtime
  USING (event_type='training' AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date))
  WITH CHECK (event_type='training' AND changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));

CREATE POLICY academy_rules_read ON public.scoring_rule_versions FOR SELECT TO academy_business_runtime
  USING (public.academy_training_rules_scope(school_id,false));
CREATE POLICY academy_rules_insert ON public.scoring_rule_versions FOR INSERT TO academy_business_runtime
  WITH CHECK (created_by=public.academy_training_actor() AND public.academy_training_rules_scope(school_id,true)
    AND effective_on > (now() AT TIME ZONE 'Europe/Zagreb')::date);

CREATE POLICY academy_training_read_limit ON public.training_sessions AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_training_category_scope(school_id,category_id,season_id));

CREATE POLICY academy_training_insert_limit ON public.training_sessions AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (NOT is_demo AND coach_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,true)
    AND public.academy_master_link(school_id,category_id,season_id,NULL));

CREATE POLICY academy_training_update_limit ON public.training_sessions AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,true))
  WITH CHECK (public.academy_training_write(school_id,category_id,true));

CREATE POLICY academy_roster_revision_read_limit ON public.training_roster_revisions AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_training_tuple(training_id,school_id,category_id,season_id));

CREATE POLICY academy_roster_member_read_limit ON public.training_roster_members AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (EXISTS (SELECT 1 FROM public.academy_training_context(training_id) t WHERE t.school_id=training_roster_members.school_id));

CREATE POLICY academy_attendance_read_limit ON public.attendance_records AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND public.academy_training_subject(training_session_id,player_id));

CREATE POLICY academy_attendance_insert_limit ON public.attendance_records AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (recorded_by_user_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND EXISTS (SELECT 1 FROM public.academy_training_participants(training_session_id,false) p WHERE p.id=player_id));

CREATE POLICY academy_attendance_update_limit ON public.attendance_records AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id))
  WITH CHECK (recorded_by_user_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(training_session_id,school_id,category_id,season_id)
    AND EXISTS (SELECT 1 FROM public.academy_training_participants(training_session_id,false) p WHERE p.id=player_id));

CREATE POLICY academy_discipline_read_limit ON public.event_discipline AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND public.academy_training_subject(event_id,player_id));

CREATE POLICY academy_discipline_insert_limit ON public.event_discipline AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (event_type='training' AND changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));

CREATE POLICY academy_discipline_update_limit ON public.event_discipline AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (event_type='training' AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date))
  WITH CHECK (event_type='training' AND changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));

CREATE POLICY academy_rules_read_limit ON public.scoring_rule_versions AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_training_rules_scope(school_id,false));

CREATE POLICY academy_rules_insert_limit ON public.scoring_rule_versions AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (created_by=public.academy_training_actor() AND public.academy_training_rules_scope(school_id,true)
    AND effective_on > (now() AT TIME ZONE 'Europe/Zagreb')::date);

CREATE OR REPLACE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move', 'training_create', 'training_update',
    'training_delete', 'training_roster', 'training_attendance', 'training_discipline', 'scoring_rule') THEN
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
