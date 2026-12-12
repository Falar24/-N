-- Expand the isolated 0B.4 runtime. No changes to application identity tables.
ALTER TABLE academy_business_private.request_scope
  ALTER COLUMN school_id DROP NOT NULL,
  ADD COLUMN actor_id uuid,
  ADD COLUMN session_id uuid,
  ADD COLUMN reason text;

CREATE OR REPLACE FUNCTION public.bind_academy_business_scope(
  auth_subject uuid, auth_session uuid, app_session uuid, expected_version bigint,
  password_proof bigint, token_expiry bigint, school_write boolean
)
RETURNS TABLE(school_id uuid, effective_role text, session_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  identity_id uuid;
  identity_active boolean;
  session_row public.work_sessions%ROWTYPE;
  credential_state public.user_auth_security%ROWTYPE;
  school_enabled boolean;
  allowed_role text;
  allowed_categories uuid[] := '{}';
BEGIN
  IF session_user <> 'academy_business_runtime' OR auth_subject IS NULL OR auth_session IS NULL OR
    app_session IS NULL OR expected_version IS NULL OR expected_version < 0 OR password_proof IS NULL OR
    token_expiry IS NULL OR school_write IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id()
  ) THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_ALREADY_BOUND'; END IF;

  -- Same ordering as the work-session service. Hold locks until the operation commits.
  SELECT u.id, u.active INTO identity_id, identity_active FROM public.users u
    WHERE u.auth_user_id = auth_subject FOR SHARE;
  IF identity_id IS NULL OR NOT identity_active THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
  END IF;
  SELECT * INTO credential_state FROM public.user_auth_security u WHERE u.user_id = identity_id FOR SHARE;
  SELECT * INTO session_row FROM public.work_sessions w
    WHERE w.id = app_session AND w.auth_session_id = auth_session AND w.user_id = identity_id FOR SHARE;
  IF NOT FOUND OR session_row.expires_at <= clock_timestamp() OR session_row.revoked_at IS NOT NULL
    OR session_row.credential_version <> coalesce(credential_state.credential_version, 0)
    OR password_proof <= coalesce(credential_state.fresh_password_after, 0)
    OR token_expiry <= extract(epoch FROM clock_timestamp())
    OR coalesce(credential_state.must_change_password, false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
  END IF;
  IF session_row.context_version IS DISTINCT FROM expected_version THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'STALE_CONTEXT';
  END IF;
  IF session_row.school_id IS NULL THEN
    IF NOT session_row.system_context THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
    END IF;
    PERFORM 1 FROM public.global_user_roles g WHERE g.user_id = identity_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE'; END IF;
    allowed_role := 'SYSTEM_GLOBAL';
  ELSE
  IF school_write THEN
    SELECT s.active INTO school_enabled FROM public.schools s WHERE s.id = session_row.school_id FOR UPDATE;
  ELSE
    SELECT s.active INTO school_enabled FROM public.schools s WHERE s.id = session_row.school_id FOR SHARE;
  END IF;
  IF school_enabled IS DISTINCT FROM true OR EXISTS (
    SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = session_row.school_id
  ) THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE'; END IF;

  IF session_row.system_context THEN
    PERFORM 1 FROM public.global_user_roles g WHERE g.user_id = identity_id FOR SHARE;
    IF NOT FOUND OR coalesce(btrim(session_row.system_reason), '') = '' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
    END IF;
    allowed_role := 'SUPERADMIN';
  ELSE
    SELECT r.role INTO allowed_role FROM public.school_memberships m
      JOIN public.school_membership_roles r USING (school_id, user_id)
      WHERE m.school_id = session_row.school_id AND m.user_id = identity_id
        AND m.status = 'active' AND r.status = 'active' AND r.role = session_row.school_role
      FOR SHARE OF m, r;
    IF allowed_role IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
    END IF;
    IF allowed_role IN ('HEAD_COACH', 'ASSISTANT_COACH') THEN
      SELECT coalesce(array_agg(a.category_id), '{}') INTO allowed_categories FROM (
        SELECT ca.category_id FROM public.school_coach_assignments ca
        WHERE ca.school_id = session_row.school_id AND ca.user_id = identity_id
          AND ca.assignment_role = allowed_role ORDER BY ca.category_id FOR SHARE
      ) a;
    END IF;
  END IF;

  END IF;
  INSERT INTO academy_business_private.request_scope AS b
    (backend_pid, transaction_id, school_id, effective_role, category_ids, school_write, actor_id, session_id, reason)
  VALUES (
    pg_backend_pid(), pg_current_xact_id(), session_row.school_id, allowed_role, allowed_categories, school_write, identity_id, session_row.id, session_row.system_reason
  ) ON CONFLICT (backend_pid) DO UPDATE SET transaction_id = EXCLUDED.transaction_id,
    school_id = EXCLUDED.school_id, effective_role = EXCLUDED.effective_role, category_ids = EXCLUDED.category_ids, school_write = EXCLUDED.school_write,
    actor_id = EXCLUDED.actor_id, session_id = EXCLUDED.session_id, reason = EXCLUDED.reason;
  RETURN QUERY SELECT session_row.school_id, allowed_role, session_row.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.academy_business_row_allowed(target_school uuid, resource text, category uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT session_user = 'academy_business_runtime' AND EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id_if_assigned()
      AND b.school_id = target_school AND CASE resource
        WHEN 'school' THEN true
        WHEN 'school_write' THEN b.school_write AND b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN')
        WHEN 'season' THEN b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN', 'HEAD_COACH', 'ASSISTANT_COACH')
        WHEN 'season_write' THEN b.school_write AND b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN')
        WHEN 'semester_write' THEN b.school_write AND b.effective_role = 'SCHOOL_ADMIN'
        WHEN 'category_write' THEN b.school_write AND b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN')
        WHEN 'player' THEN b.effective_role = 'SCHOOL_ADMIN' OR
          (b.effective_role IN ('HEAD_COACH', 'ASSISTANT_COACH') AND category = ANY(b.category_ids))
        WHEN 'player_write' THEN b.school_write AND (b.effective_role = 'SCHOOL_ADMIN' OR
          (b.effective_role = 'HEAD_COACH' AND category = ANY(b.category_ids)))
        WHEN 'category' THEN b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN') OR category = ANY(b.category_ids)
        ELSE false
      END
  );
$$;

-- Sealing removes effective data without allowing a second bind in the same
-- transaction. Rollback restores only a previous, transaction-ineligible row.
CREATE FUNCTION public.seal_academy_business_scope()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE academy_business_private.request_scope
  SET school_id = NULL, effective_role = 'SEALED', category_ids = '{}', school_write = false,
      actor_id = NULL, session_id = NULL, reason = NULL
  WHERE session_user = 'academy_business_runtime' AND backend_pid = pg_backend_pid()
    AND transaction_id = pg_current_xact_id_if_assigned();
$$;

-- Operator only. Never remove a live backend's row, even if its transaction
-- ended. A reused PID replaces its old, transaction-ineligible row at bind.
CREATE FUNCTION academy_business_private.prune_closed_backends()
RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH stale AS (
    SELECT b.backend_pid FROM academy_business_private.request_scope b
    WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity a WHERE a.pid = b.backend_pid)
    ORDER BY b.backend_pid LIMIT 1000 FOR UPDATE OF b SKIP LOCKED
  ), removed AS (
    DELETE FROM academy_business_private.request_scope b USING stale s
    WHERE b.backend_pid = s.backend_pid RETURNING 1
  ) SELECT count(*) FROM removed;
$$;
REVOKE ALL ON FUNCTION academy_business_private.prune_closed_backends() FROM PUBLIC;

CREATE TABLE academy_business_private.administration_events (
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  school_id uuid,
  effective_role text NOT NULL,
  action text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied')),
  reason text
);
ALTER TABLE academy_business_private.administration_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.administration_events FROM PUBLIC;

CREATE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move') THEN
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

CREATE FUNCTION public.academy_global_schools()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id', s.id, 'name', s.name, 'short_name', s.short_name, 'logo', s.logo,
    'address', s.address, 'city', s.city, 'country', s.country, 'contact_email', s.contact_email,
    'phone', s.phone, 'active', s.active, 'is_demo', s.is_demo, 'created_at', s.created_at, 'updated_at', s.updated_at) || jsonb_build_object(
    'user_count', (SELECT count(*) FROM public.school_memberships m WHERE m.school_id = s.id),
    'player_count', (SELECT count(*) FROM public.players p WHERE p.school_id = s.id),
    'category_count', (SELECT count(*) FROM public.categories c WHERE c.school_id = s.id)
  )
  FROM public.schools s
  WHERE session_user = 'academy_business_runtime'
    AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = s.id)
    AND EXISTS (SELECT 1 FROM academy_business_private.request_scope b
      WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id_if_assigned()
        AND b.effective_role = 'SYSTEM_GLOBAL')
  ORDER BY s.created_at;
$$;

CREATE FUNCTION public.academy_global_school_status(target_school uuid, enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF enabled IS NULL OR session_user <> 'academy_business_runtime' OR NOT EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id_if_assigned()
      AND b.effective_role = 'SYSTEM_GLOBAL' AND b.school_write
  ) THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE'; END IF;

  IF enabled AND NOT EXISTS (
    SELECT 1 FROM academy_business_private.administrator_invariants g WHERE g.singleton AND g.enabled
  ) THEN RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'ACTIVATION_REQUIRES_ADMIN_GUARD'; END IF;
  UPDATE public.schools s SET active = enabled
    WHERE s.id = target_school AND NOT EXISTS (
      SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = s.id
    ) RETURNING jsonb_build_object('id', s.id, 'name', s.name, 'short_name', s.short_name, 'logo', s.logo,
    'address', s.address, 'city', s.city, 'country', s.country, 'contact_email', s.contact_email,
    'phone', s.phone, 'active', s.active, 'is_demo', s.is_demo, 'created_at', s.created_at, 'updated_at', s.updated_at) INTO result;
  RETURN result;
END;
$$;

CREATE FUNCTION public.academy_master_link(school uuid, category uuid, season uuid, player uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT session_user = 'academy_business_runtime' AND EXISTS (
    SELECT 1 FROM academy_business_private.request_scope b
    WHERE b.backend_pid = pg_backend_pid() AND b.transaction_id = pg_current_xact_id_if_assigned()
      AND b.school_id = school AND b.school_write
  ) AND (category IS NULL OR EXISTS (SELECT 1 FROM public.categories c
    WHERE c.id = category AND c.school_id = school AND (season IS NULL OR c.season_id = season)
      AND public.academy_business_row_allowed(school, 'category', c.id)))
    AND (season IS NULL OR EXISTS (SELECT 1 FROM public.seasons s WHERE s.id = season AND s.school_id = school))
    AND (player IS NULL OR EXISTS (SELECT 1 FROM public.players p WHERE p.id = player AND p.school_id = school
      AND public.academy_business_row_allowed(school, 'player_write', p.category_id)));
$$;

DO $$
DECLARE
  signature text;
  grantee text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'seal_academy_business_scope()', 'audit_academy_administration(text,text,uuid)',
    'academy_global_schools()', 'academy_global_school_status(uuid,boolean)',
    'academy_master_link(uuid,uuid,uuid,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', signature);
    FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', signature, grantee);
      END IF;
    END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO academy_business_runtime', signature);
  END LOOP;
END;
$$;

-- Legacy policies may reach unrelated tables. Keep their existing expressions
-- for the known legacy actors and exclude them from the new runtime.
DO $$
DECLARE
  policy record;
  legacy_roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO legacy_roles
    FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'academy_runtime', 'postgres');
  FOR policy IN
    SELECT c.relname, p.polname FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('players', 'player_category_history', 'season_semesters') AND p.polroles = ARRAY[0::oid]
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO %s', policy.polname, policy.relname, legacy_roles);
  END LOOP;
END;
$$;

GRANT UPDATE (logo, updated_at) ON public.schools TO academy_business_runtime;
GRANT INSERT (id, school_id, name, start_date, end_date, is_current, active),
  UPDATE (name, is_current, active, updated_at) ON public.seasons TO academy_business_runtime;
GRANT INSERT (id, school_id, season_id, name, age_group, active),
  UPDATE (season_id, name, age_group, active, updated_at) ON public.categories TO academy_business_runtime;
GRANT SELECT, INSERT (school_id, season_id, kind, start_date, end_date),
  UPDATE (start_date, end_date) ON public.season_semesters TO academy_business_runtime;
GRANT SELECT, INSERT (id, school_id, category_id, first_name, last_name, date_of_birth, gender, position,
  dominant_foot, joined_date, status, notes, is_demo),
  UPDATE (category_id, first_name, last_name, date_of_birth, gender, position, dominant_foot, joined_date,
    status, notes, updated_at) ON public.players TO academy_business_runtime;
GRANT SELECT, INSERT (id, school_id, player_id, category_id, season_id, valid_from, valid_to, notes),
  UPDATE (valid_to) ON public.player_category_history TO academy_business_runtime;

CREATE POLICY academy_master_season_insert ON public.seasons FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'season_write'));
CREATE POLICY academy_master_season_update ON public.seasons FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'season_write'));
CREATE POLICY academy_master_category_insert ON public.categories FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'category_write')
    AND public.academy_master_link(school_id, NULL, season_id, NULL));
CREATE POLICY academy_master_category_update ON public.categories FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'category_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'category_write')
    AND public.academy_master_link(school_id, NULL, season_id, NULL));

CREATE POLICY academy_master_semester_read ON public.season_semesters FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season'));
CREATE POLICY academy_master_semester_insert ON public.season_semesters FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'semester_write'));
CREATE POLICY academy_master_semester_update ON public.season_semesters FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'semester_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'semester_write'));

CREATE POLICY academy_master_player_read ON public.players FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player', category_id));
CREATE POLICY academy_master_player_insert ON public.players FOR INSERT TO academy_business_runtime
  WITH CHECK (NOT is_demo AND public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, NULL, NULL));
CREATE POLICY academy_master_player_update ON public.players FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player_write', category_id))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, NULL, NULL));

CREATE POLICY academy_master_history_read ON public.player_category_history FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player', category_id));
CREATE POLICY academy_master_history_insert ON public.player_category_history FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, season_id, player_id));
CREATE POLICY academy_master_history_close ON public.player_category_history FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player_write', category_id))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, NULL, season_id, player_id));

CREATE FUNCTION public.academy_history_move_ready(school uuid, player uuid, category uuid, move_day date)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  is_consistent boolean;
BEGIN
  IF NOT public.academy_business_row_allowed(school, 'player_write', category) OR NOT EXISTS (
    SELECT 1 FROM public.players p WHERE p.id = player AND p.school_id = school AND p.category_id = category
  ) THEN RETURN false; END IF;
  SELECT count(*) = 1 AND coalesce(bool_and(h.category_id = category AND h.valid_from <= move_day), false) INTO is_consistent
  FROM (
    SELECT ph.category_id, ph.valid_from FROM public.player_category_history ph
    WHERE ph.school_id = school AND ph.player_id = player AND ph.valid_to IS NULL
    ORDER BY ph.id FOR UPDATE
  ) h;
  RETURN is_consistent;
END;
$$;
REVOKE ALL ON FUNCTION public.academy_history_move_ready(uuid,uuid,uuid,date) FROM PUBLIC;
DO $$
DECLARE
  legacy_roles text;
  signature text;
  grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_history_move_ready(uuid,uuid,uuid,date) FROM %I', grantee);
    END IF;
  END LOOP;
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO legacy_roles
    FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'academy_runtime', 'postgres');
  FOREACH signature IN ARRAY ARRAY[
    'current_jwt_sub()', 'current_app_user_id()', 'current_app_user_role()', 'current_app_school_id()',
    'is_superadmin()', 'is_school_admin(uuid)', 'is_school_member(uuid)',
    'is_coach_assigned_to_category(uuid,uuid)', 'is_head_coach_assigned_to_category(uuid,uuid)',
    'is_parent_linked_to_player(uuid,uuid)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM PUBLIC, academy_business_runtime', signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', signature, legacy_roles);
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.academy_history_move_ready(uuid,uuid,uuid,date) TO academy_business_runtime;

CREATE POLICY academy_master_season_insert_limit ON public.seasons AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'season_write'));

CREATE POLICY academy_master_season_update_limit ON public.seasons AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'season_write'));

CREATE POLICY academy_master_category_insert_limit ON public.categories AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'category_write')
    AND public.academy_master_link(school_id, NULL, season_id, NULL));

CREATE POLICY academy_master_category_update_limit ON public.categories AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'category_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'category_write')
    AND public.academy_master_link(school_id, NULL, season_id, NULL));

CREATE POLICY academy_master_semester_read_limit ON public.season_semesters AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season'));

CREATE POLICY academy_master_semester_insert_limit ON public.season_semesters AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'semester_write'));

CREATE POLICY academy_master_semester_update_limit ON public.season_semesters AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'semester_write'))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'semester_write'));

CREATE POLICY academy_master_player_read_limit ON public.players AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player', category_id));

CREATE POLICY academy_master_player_insert_limit ON public.players AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (NOT is_demo AND public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, NULL, NULL));

CREATE POLICY academy_master_player_update_limit ON public.players AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player_write', category_id))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, NULL, NULL));

CREATE POLICY academy_master_history_read_limit ON public.player_category_history AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player', category_id));

CREATE POLICY academy_master_history_insert_limit ON public.player_category_history AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, category_id, season_id, player_id));

CREATE POLICY academy_master_history_close_limit ON public.player_category_history AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'player_write', category_id))
  WITH CHECK (public.academy_business_row_allowed(school_id, 'player_write', category_id)
    AND public.academy_master_link(school_id, NULL, season_id, player_id));

CREATE OR REPLACE FUNCTION public.academy_business_category_details(target_category uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target_school uuid;
BEGIN
  SELECT c.school_id INTO target_school FROM public.categories c WHERE c.id = target_category;
  IF target_school IS NULL OR NOT public.academy_business_row_allowed(target_school, 'category', target_category) THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT jsonb_build_object('id', c.id, 'school_id', c.school_id, 'season_id', c.season_id,
    'name', c.name, 'age_group', c.age_group, 'active', c.active, 'created_at', c.created_at, 'updated_at', c.updated_at) || jsonb_build_object(
    'season_name', coalesce(s.name, ''),
    'head_coaches', staff.heads,
    'head_coach', staff.heads -> 0,
    'assistant_coaches', staff.assistants,
    'player_count', (SELECT count(*) FROM public.players p WHERE p.school_id = c.school_id AND p.category_id = c.id)
  )
  FROM public.categories c
  LEFT JOIN public.seasons s ON s.id = c.season_id AND s.school_id = c.school_id
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(entry ORDER BY created_at, assignment_id)
      FILTER (WHERE assignment_role = 'HEAD_COACH'), '[]'::jsonb) AS heads,
      coalesce(jsonb_agg(entry ORDER BY created_at, assignment_id)
      FILTER (WHERE assignment_role = 'ASSISTANT_COACH'), '[]'::jsonb) AS assistants
    FROM (
      SELECT jsonb_build_object('user_id', u.id, 'first_name', u.first_name, 'last_name', u.last_name,
        'email', u.email, 'assignment_role', a.assignment_role) AS entry,
        a.created_at, a.id AS assignment_id, a.assignment_role
      FROM public.school_coach_assignments a JOIN public.users u ON u.id = a.user_id
      JOIN public.school_memberships m ON m.school_id = a.school_id AND m.user_id = a.user_id
      JOIN public.school_membership_roles r ON r.school_id = a.school_id AND r.user_id = a.user_id
        AND r.role = a.assignment_role
      WHERE a.school_id = c.school_id AND a.category_id = c.id
        AND m.status = 'active' AND r.status = 'active' AND u.active
    ) scoped_staff
  ) staff
  WHERE c.id = target_category AND c.school_id = target_school);
END;
$$;
