-- ============================================================================
-- Football Academy Manager (ŠN) - Migration 0005: Least-Privilege Runtime Role & RLS Hardening
-- Target: Supabase PostgreSQL (Transaction Pooler & Vercel Serverless compatible)
--
-- Purpose:
--   1. Creates a dedicated non-privileged database runtime role (academy_runtime)
--      with NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT.
--      No password is stored in this migration; the DBA configures the login
--      password manually in Supabase SQL Editor.
--   2. Grants membership in `authenticated` to `academy_runtime` so backend
--      user-scoped transactions execute `SET LOCAL ROLE authenticated` +
--      `SELECT set_config('request.jwt.claims', ..., true)` under full RLS.
--   3. Restricts `authenticated` and `academy_runtime` to minimal table privileges
--      on business tables only, revoking all access to `revoked_tokens` and
--      `schema_migrations`.
--   4. Updates RLS policies & adds narrow SECURITY DEFINER helpers for full
--      compatibility with multi-head-coach categories, staff display hydration,
--      historical roster views after player transfers, and assistant coach
--      attendance/match completion.
-- ============================================================================

-- 1. Ensure `authenticated` role exists (pre-existing on Supabase; created if needed on vanilla PG)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
END;
$$;

-- 2. Dedicated least-privilege runtime role (NO password hardcoded here)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'academy_runtime') THEN
    CREATE ROLE academy_runtime
      NOLOGIN
      NOINHERIT
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      NOBYPASSRLS;
  ELSE
    ALTER ROLE academy_runtime
      NOINHERIT
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      NOBYPASSRLS;
  END IF;
END;
$$;

GRANT authenticated TO academy_runtime;

-- 3. Minimal privileges on schema and tables
GRANT USAGE ON SCHEMA public TO authenticated, academy_runtime;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schools',
    'users',
    'seasons',
    'categories',
    'coach_category_assignments',
    'players',
    'player_category_history',
    'training_sessions',
    'attendance_records',
    'player_evaluations',
    'development_plans',
    'matches',
    'match_appearances',
    'parent_player_links'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, authenticated, academy_runtime;', tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', tbl);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated;', tbl);
  END LOOP;
END;
$$;

-- Revoke all access to security/system metadata tables from runtime & client roles
REVOKE ALL ON TABLE public.revoked_tokens FROM PUBLIC, authenticated, academy_runtime;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.revoked_tokens FROM anon;
  END IF;
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.schema_migrations FROM PUBLIC, authenticated, academy_runtime;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      REVOKE ALL ON TABLE public.schema_migrations FROM anon;
    END IF;
  END IF;
END;
$$;

-- 4. RLS compatibility for co-head coaches & assistant coaches viewing fellow category coaches
DROP POLICY IF EXISTS coach_assignments_select_policy ON public.coach_category_assignments;
CREATE POLICY coach_assignments_select_policy ON public.coach_category_assignments
  FOR SELECT USING (
    public.is_school_admin(school_id)
    OR public.is_coach_assigned_to_category(school_id, category_id)
  );

-- 5. Read-only historical player visibility on training/match rosters after category transfer
CREATE OR REPLACE FUNCTION public.is_coach_assigned_to_player_session_history(
  target_school_id UUID,
  target_player_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_school_id() = target_school_id
    AND public.current_app_user_role() IN ('HEAD_COACH', 'ASSISTANT_COACH')
    AND (
      EXISTS (
        SELECT 1
        FROM public.attendance_records ar
        JOIN public.coach_category_assignments cca
          ON cca.school_id = ar.school_id
         AND cca.category_id = ar.category_id
         AND cca.user_id = public.current_app_user_id()
        WHERE ar.school_id = target_school_id
          AND ar.player_id = target_player_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.match_appearances ma
        JOIN public.coach_category_assignments cca
          ON cca.school_id = ma.school_id
         AND cca.category_id = ma.category_id
         AND cca.user_id = public.current_app_user_id()
        WHERE ma.school_id = target_school_id
          AND ma.player_id = target_player_id
      )
    );
$$;

DROP POLICY IF EXISTS players_select_policy ON public.players;
CREATE POLICY players_select_policy ON public.players
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR public.is_parent_linked_to_player(school_id, id)
    OR public.is_coach_assigned_to_player_session_history(school_id, id)
  );

-- 6. Narrow SECURITY DEFINER helper to hydrate coaching/admin display names without exposing public.users
CREATE OR REPLACE FUNCTION public.get_school_staff_profiles(target_user_ids UUID[])
RETURNS TABLE (
  id UUID,
  first_name TEXT,
  last_name TEXT,
  email TEXT,
  role TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id,
         u.first_name,
         u.last_name,
         CASE
           WHEN public.is_superadmin()
             OR (
               u.school_id = public.current_app_school_id()
               AND public.current_app_user_role() IN ('SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH')
             )
           THEN u.email
           ELSE ''
         END AS email,
         u.role
  FROM public.users u
  WHERE u.id = ANY(COALESCE(target_user_ids, ARRAY[]::uuid[]))
    AND u.role IN ('SUPERADMIN', 'SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH')
    AND public.current_app_user_id() IS NOT NULL
    AND (
      public.is_superadmin()
      OR u.school_id = public.current_app_school_id()
      OR (u.role = 'SUPERADMIN' AND public.current_app_user_role() IS NOT NULL)
    );
$$;

-- 7. Narrow SECURITY DEFINER helpers allowing assigned ASSISTANT_COACH to complete sessions via attendance/appearances
CREATE OR REPLACE FUNCTION public.complete_training_session_from_attendance(target_training_id UUID)
RETURNS SETOF public.training_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_training public.training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_training
  FROM public.training_sessions
  WHERE id = target_training_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT public.is_coach_assigned_to_category(v_training.school_id, v_training.category_id) THEN
    RAISE EXCEPTION 'Forbidden: Coach is not assigned to training category'
      USING ERRCODE = '42501';
  END IF;

  IF v_training.status = 'cancelled' THEN
    RETURN NEXT v_training;
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.training_sessions
  SET status = 'completed',
      updated_at = NOW()
  WHERE id = v_training.id
    AND school_id = v_training.school_id
    AND status <> 'cancelled'
  RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_match_from_appearances(
  target_match_id UUID,
  new_goals_for SMALLINT DEFAULT NULL,
  new_goals_against SMALLINT DEFAULT NULL,
  should_complete BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match public.matches%ROWTYPE;
BEGIN
  SELECT * INTO v_match
  FROM public.matches
  WHERE id = target_match_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT public.is_coach_assigned_to_category(v_match.school_id, v_match.category_id) THEN
    RAISE EXCEPTION 'Forbidden: Coach is not assigned to match category'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  UPDATE public.matches
  SET goals_for = COALESCE(new_goals_for, goals_for),
      goals_against = COALESCE(new_goals_against, goals_against),
      status = CASE
        WHEN should_complete AND status <> 'cancelled' THEN 'completed'
        ELSE status
      END,
      updated_at = NOW()
  WHERE id = v_match.id
    AND school_id = v_match.school_id
  RETURNING *;
END;
$$;

-- 8. Explicit function execution permissions for authenticated runtime role
REVOKE ALL ON FUNCTION public.get_school_staff_profiles(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_training_session_from_attendance(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_match_from_appearances(UUID, SMALLINT, SMALLINT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_coach_assigned_to_player_session_history(UUID, UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.current_jwt_sub() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_school_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_superadmin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_school_admin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_school_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_coach_assigned_to_category(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_head_coach_assigned_to_category(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_parent_linked_to_player(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_coach_assigned_to_player_session_history(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_school_staff_profiles(UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_training_session_from_attendance(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_match_from_appearances(UUID, SMALLINT, SMALLINT, BOOLEAN) TO authenticated;
