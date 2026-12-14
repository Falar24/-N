-- Dedicated application connection. Configure credentials separately in the isolated local environment.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'academy_business_runtime') THEN
    CREATE ROLE academy_business_runtime NOLOGIN NOINHERIT NOSUPERUSER
      NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'academy_business_runtime'
    AND (r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_auth_members m
        WHERE (m.member = r.oid OR m.roleid = r.oid)
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles administrator, pg_catalog.pg_roles grantor
            WHERE m.roleid = r.oid AND m.member = administrator.oid AND administrator.rolname = 'postgres'
              AND m.grantor = grantor.oid AND grantor.rolname = 'supabase_admin'
              AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option
          )
      ))
  ) THEN RAISE EXCEPTION 'Invalid business runtime role'; END IF;
END;
$$;

CREATE SCHEMA academy_business_private;
REVOKE ALL ON SCHEMA academy_business_private FROM PUBLIC;
CREATE TABLE academy_business_private.request_scope (
  backend_pid integer PRIMARY KEY,
  transaction_id xid8 NOT NULL,
  school_id uuid NOT NULL,
  effective_role text NOT NULL,
  category_ids uuid[] NOT NULL,
  school_write boolean NOT NULL
);
ALTER TABLE academy_business_private.request_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON academy_business_private.request_scope FROM PUBLIC;

-- Only the dedicated, server-held database login may bind a transaction. The
-- caller verifies the exact Supabase token before passing its claims here.
CREATE FUNCTION public.bind_academy_business_scope(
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
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CONTEXT_NOT_AVAILABLE';
  END IF;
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

  INSERT INTO academy_business_private.request_scope AS b VALUES (
    pg_backend_pid(), pg_current_xact_id(), session_row.school_id, allowed_role, allowed_categories, school_write
  ) ON CONFLICT (backend_pid) DO UPDATE SET transaction_id = EXCLUDED.transaction_id,
    school_id = EXCLUDED.school_id, effective_role = EXCLUDED.effective_role, category_ids = EXCLUDED.category_ids, school_write = EXCLUDED.school_write;
  RETURN QUERY SELECT session_row.school_id, allowed_role, session_row.expires_at;
END;
$$;

CREATE FUNCTION public.academy_business_row_allowed(target_school uuid, resource text, category uuid DEFAULT NULL)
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
        WHEN 'category' THEN b.effective_role IN ('SCHOOL_ADMIN', 'SUPERADMIN') OR category = ANY(b.category_ids)
        ELSE false
      END
  );
$$;

REVOKE ALL ON FUNCTION public.bind_academy_business_scope(uuid,uuid,uuid,bigint,bigint,bigint,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.academy_business_row_allowed(uuid,text,uuid) FROM PUBLIC;
DO $$
DECLARE
  grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.bind_academy_business_scope(uuid,uuid,uuid,bigint,bigint,bigint,boolean) FROM %I', grantee);
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_business_row_allowed(uuid,text,uuid) FROM %I', grantee);
    END IF;
  END LOOP;
END;
$$;

GRANT USAGE ON SCHEMA public TO academy_business_runtime;
GRANT EXECUTE ON FUNCTION public.bind_academy_business_scope(uuid,uuid,uuid,bigint,bigint,bigint,boolean) TO academy_business_runtime;
-- Legacy PUBLIC policies may be evaluated on the same tables. This helper
-- returns false for every login other than the dedicated runtime.
GRANT EXECUTE ON FUNCTION public.academy_business_row_allowed(uuid,text,uuid) TO academy_business_runtime;
REVOKE ALL ON public.schools, public.seasons, public.categories FROM academy_business_runtime;
GRANT SELECT ON public.schools, public.seasons, public.categories TO academy_business_runtime;
GRANT UPDATE (name, short_name, address, city, country, contact_email, phone) ON public.schools TO academy_business_runtime;

-- Keep legacy policies on their known legacy actors. A PUBLIC policy can
-- reference a table that this narrowly privileged login must not be able to read.
DO $$
DECLARE
  policy record;
  legacy_roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO legacy_roles
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'academy_runtime', 'postgres');
  FOR policy IN
    SELECT c.relname, p.polname FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('schools', 'seasons', 'categories') AND p.polroles = ARRAY[0::oid]
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I TO %s', policy.polname, policy.relname, legacy_roles);
  END LOOP;
END;
$$;

CREATE POLICY academy_business_school_read ON public.schools FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(id, 'school'));
CREATE POLICY academy_business_school_read_limit ON public.schools AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(id, 'school'));
CREATE POLICY academy_business_school_update ON public.schools FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(id, 'school_write'))
  WITH CHECK (public.academy_business_row_allowed(id, 'school_write'));
CREATE POLICY academy_business_school_update_limit ON public.schools AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_business_row_allowed(id, 'school_write'))
  WITH CHECK (public.academy_business_row_allowed(id, 'school_write'));
CREATE POLICY academy_business_season_read ON public.seasons FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season'));
CREATE POLICY academy_business_season_read_limit ON public.seasons AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'season'));
CREATE POLICY academy_business_category_read ON public.categories FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'category', id));
CREATE POLICY academy_business_category_read_limit ON public.categories AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (public.academy_business_row_allowed(school_id, 'category', id));

-- Narrow read needed to retain category summaries without granting direct access
-- to users, player rows or the new authorization tables.
CREATE FUNCTION public.academy_business_category_details(target_category uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target_school uuid;
BEGIN
  SELECT c.school_id INTO target_school FROM public.categories c WHERE c.id = target_category;
  IF target_school IS NULL OR NOT public.academy_business_row_allowed(target_school, 'category', target_category) THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT to_jsonb(c) || jsonb_build_object(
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
REVOKE ALL ON FUNCTION public.academy_business_category_details(uuid) FROM PUBLIC;
DO $$
DECLARE
  grantee text;
BEGIN
  FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'academy_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = grantee) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.academy_business_category_details(uuid) FROM %I', grantee);
    END IF;
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.academy_business_category_details(uuid) TO academy_business_runtime;
