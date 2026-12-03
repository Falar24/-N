-- ============================================================================
-- Football Academy Manager (ŠN) — Complete Supabase PostgreSQL Schema & RLS
-- Mirrors /supabase/migrations/0001_initial_schema.sql through
-- 0005_rls_runtime_role.sql as a single reference DDL.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. Schools (Tenants)
CREATE TABLE IF NOT EXISTS public.schools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  logo TEXT,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (linked to Supabase Auth via auth_user_id)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE,
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('SUPERADMIN', 'SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_school ON public.users(school_id);
CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON public.users(auth_user_id);

-- 3. Seasons
CREATE TABLE IF NOT EXISTS public.seasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, name)
);

CREATE INDEX IF NOT EXISTS idx_seasons_school ON public.seasons(school_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_seasons_one_current_per_school
  ON public.seasons(school_id)
  WHERE is_current = TRUE;

-- 4. Categories
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  age_group TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, season_id, name)
);

CREATE INDEX IF NOT EXISTS idx_categories_school_season ON public.categories(school_id, season_id);
CREATE INDEX IF NOT EXISTS idx_categories_season ON public.categories(season_id);

-- 5. Multi-category coach assignments
CREATE TABLE IF NOT EXISTS public.coach_category_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  assignment_role TEXT NOT NULL CHECK (assignment_role IN ('HEAD_COACH', 'ASSISTANT_COACH')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (category_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_coach_assignments_school_user
  ON public.coach_category_assignments(school_id, user_id);
CREATE INDEX IF NOT EXISTS idx_coach_assignments_school_category
  ON public.coach_category_assignments(school_id, category_id);

-- 6. Players
CREATE TABLE IF NOT EXISTS public.players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  date_of_birth DATE NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('M', 'F', 'other')),
  position TEXT NOT NULL CHECK (position IN ('GK', 'DF', 'MF', 'FW')),
  dominant_foot TEXT NOT NULL CHECK (dominant_foot IN ('right', 'left', 'both')),
  joined_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive', 'injured', 'archived')),
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_players_school_category ON public.players(school_id, category_id);
CREATE INDEX IF NOT EXISTS idx_players_school_status ON public.players(school_id, status);

-- 7. Player Category History
CREATE TABLE IF NOT EXISTS public.player_category_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  valid_from DATE NOT NULL,
  valid_to DATE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_history_player_season ON public.player_category_history(school_id, player_id, season_id);

-- 8. Training Sessions
CREATE TABLE IF NOT EXISTS public.training_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  coach_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  session_date DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  focus_area TEXT NOT NULL CHECK (focus_area IN ('technical', 'tactical', 'conditioning', 'match_prep', 'recovery')),
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trainings_school_category_date ON public.training_sessions(school_id, category_id, session_date);
CREATE INDEX IF NOT EXISTS idx_trainings_school_season ON public.training_sessions(school_id, season_id);
CREATE INDEX IF NOT EXISTS idx_trainings_coach ON public.training_sessions(coach_id);

-- 9. Attendance Records
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  training_session_id UUID NOT NULL REFERENCES public.training_sessions(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  absence_reason TEXT NOT NULL CHECK (absence_reason IN ('none', 'illness', 'injury', 'school_obligations', 'family', 'other')),
  training_rating SMALLINT CHECK (training_rating IS NULL OR training_rating BETWEEN 1 AND 5),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (training_session_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_school_session ON public.attendance_records(school_id, training_session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_school_player_season ON public.attendance_records(school_id, player_id, season_id);

-- 10. Player Evaluations
CREATE TABLE IF NOT EXISTS public.player_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  evaluator_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  evaluation_date DATE NOT NULL,
  period_label TEXT NOT NULL,
  technical_rating SMALLINT NOT NULL CHECK (technical_rating BETWEEN 1 AND 5),
  tactical_rating SMALLINT NOT NULL CHECK (tactical_rating BETWEEN 1 AND 5),
  physical_rating SMALLINT NOT NULL CHECK (physical_rating BETWEEN 1 AND 5),
  mental_rating SMALLINT NOT NULL CHECK (mental_rating BETWEEN 1 AND 5),
  base_rating NUMERIC(3, 1) NOT NULL,
  comment_adjustment NUMERIC(3, 1) NOT NULL DEFAULT 0,
  remark_tags TEXT[] NOT NULL DEFAULT '{}',
  overall_rating NUMERIC(3, 1) NOT NULL CHECK (overall_rating >= 1.0 AND overall_rating <= 5.0),
  strengths TEXT NOT NULL DEFAULT '',
  improvement_areas TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evaluations_school_player_season ON public.player_evaluations(school_id, player_id, season_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_school_category ON public.player_evaluations(school_id, category_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_evaluator ON public.player_evaluations(evaluator_user_id);

-- 11. Development Plans
CREATE TABLE IF NOT EXISTS public.development_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  created_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  focus_area TEXT NOT NULL CHECK (focus_area IN ('technical', 'tactical', 'physical', 'mental')),
  target_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'achieved', 'paused')),
  progress_percent SMALLINT NOT NULL CHECK (progress_percent BETWEEN 0 AND 100),
  goal_description TEXT NOT NULL DEFAULT '',
  action_steps TEXT NOT NULL DEFAULT '',
  coach_feedback TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dev_plans_school_player_season ON public.development_plans(school_id, player_id, season_id);
CREATE INDEX IF NOT EXISTS idx_dev_plans_school_category ON public.development_plans(school_id, category_id);
CREATE INDEX IF NOT EXISTS idx_dev_plans_created_by ON public.development_plans(created_by_user_id);

-- 12. Matches
CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  coach_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  opponent TEXT NOT NULL,
  competition TEXT NOT NULL DEFAULT '',
  match_date DATE NOT NULL,
  kickoff_time TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  is_home BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  goals_for SMALLINT CHECK (goals_for IS NULL OR goals_for >= 0),
  goals_against SMALLINT CHECK (goals_against IS NULL OR goals_against >= 0),
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_school_category_date ON public.matches(school_id, category_id, match_date);
CREATE INDEX IF NOT EXISTS idx_matches_school_season ON public.matches(school_id, season_id);
CREATE INDEX IF NOT EXISTS idx_matches_coach ON public.matches(coach_id);

-- 13. Match Appearances
CREATE TABLE IF NOT EXISTS public.match_appearances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE RESTRICT,
  played BOOLEAN NOT NULL DEFAULT FALSE,
  started BOOLEAN NOT NULL DEFAULT FALSE,
  minutes_played SMALLINT NOT NULL DEFAULT 0 CHECK (minutes_played >= 0),
  goals SMALLINT NOT NULL DEFAULT 0 CHECK (goals >= 0),
  assists SMALLINT NOT NULL DEFAULT 0 CHECK (assists >= 0),
  yellow_cards SMALLINT NOT NULL DEFAULT 0 CHECK (yellow_cards >= 0),
  red_cards SMALLINT NOT NULL DEFAULT 0 CHECK (red_cards >= 0),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_match_appearances_school_match ON public.match_appearances(school_id, match_id);
CREATE INDEX IF NOT EXISTS idx_match_appearances_school_player ON public.match_appearances(school_id, player_id, season_id);

-- 14. Parent-Player Links
CREATE TABLE IF NOT EXISTS public.parent_player_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  parent_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL DEFAULT 'parent' CHECK (relationship IN ('parent', 'guardian')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (parent_user_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_parent_links_school_parent ON public.parent_player_links(school_id, parent_user_id);
CREATE INDEX IF NOT EXISTS idx_parent_links_school_player ON public.parent_player_links(school_id, player_id);

-- 15. Revoked Session Tokens
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON public.revoked_tokens(expires_at);

-- updated_at triggers
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schools', 'users', 'seasons', 'categories', 'players',
    'training_sessions', 'attendance_records', 'player_evaluations',
    'development_plans', 'matches', 'match_appearances'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END;
$$;

-- ============================================================================
-- Row Level Security (RLS) Helper Functions & Policies
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_jwt_sub()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(
    COALESCE(
      NULLIF(current_setting('request.jwt.claim.sub', true), ''),
      (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid;
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE (u.auth_user_id = public.current_jwt_sub() OR u.id = public.current_jwt_sub())
    AND u.active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  JOIN public.schools s ON s.id = u.school_id
  WHERE u.id = public.current_app_user_id()
    AND u.active = TRUE
    AND (u.role = 'SUPERADMIN' OR s.active = TRUE)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_school_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.school_id
  FROM public.users u
  JOIN public.schools s ON s.id = u.school_id
  WHERE u.id = public.current_app_user_id()
    AND u.active = TRUE
    AND (u.role = 'SUPERADMIN' OR s.active = TRUE)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_app_user_role() = 'SUPERADMIN', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_school_admin(target_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_superadmin()
    OR (
      public.current_app_user_role() = 'SCHOOL_ADMIN'
      AND public.current_app_school_id() = target_school_id
    );
$$;

CREATE OR REPLACE FUNCTION public.is_school_member(target_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_superadmin()
    OR public.current_app_school_id() = target_school_id;
$$;

CREATE OR REPLACE FUNCTION public.is_coach_assigned_to_category(target_school_id UUID, target_category_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_school_admin(target_school_id)
    OR (
      public.current_app_school_id() = target_school_id
      AND public.current_app_user_role() IN ('HEAD_COACH', 'ASSISTANT_COACH')
      AND EXISTS (
        SELECT 1
        FROM public.coach_category_assignments cca
        WHERE cca.school_id = target_school_id
          AND cca.category_id = target_category_id
          AND cca.user_id = public.current_app_user_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_head_coach_assigned_to_category(target_school_id UUID, target_category_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_school_admin(target_school_id)
    OR (
      public.current_app_school_id() = target_school_id
      AND public.current_app_user_role() = 'HEAD_COACH'
      AND EXISTS (
        SELECT 1
        FROM public.coach_category_assignments cca
        WHERE cca.school_id = target_school_id
          AND cca.category_id = target_category_id
          AND cca.user_id = public.current_app_user_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_parent_linked_to_player(target_school_id UUID, target_player_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_school_id() = target_school_id
    AND public.current_app_user_role() = 'PARENT'
    AND EXISTS (
      SELECT 1
      FROM public.parent_player_links ppl
      WHERE ppl.school_id = target_school_id
        AND ppl.player_id = target_player_id
        AND ppl.parent_user_id = public.current_app_user_id()
    );
$$;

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

ALTER TABLE public.schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_category_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_category_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.development_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_appearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_player_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS schools_select_policy ON public.schools;
CREATE POLICY schools_select_policy ON public.schools FOR SELECT USING (public.is_school_member(id));
DROP POLICY IF EXISTS schools_insert_policy ON public.schools;
CREATE POLICY schools_insert_policy ON public.schools FOR INSERT WITH CHECK (public.is_superadmin());
DROP POLICY IF EXISTS schools_update_policy ON public.schools;
CREATE POLICY schools_update_policy ON public.schools FOR UPDATE USING (public.is_school_admin(id)) WITH CHECK (public.is_school_admin(id));
DROP POLICY IF EXISTS schools_delete_policy ON public.schools;
CREATE POLICY schools_delete_policy ON public.schools FOR DELETE USING (public.is_superadmin());

DROP POLICY IF EXISTS users_select_policy ON public.users;
CREATE POLICY users_select_policy ON public.users FOR SELECT USING (public.is_school_admin(school_id) OR id = public.current_app_user_id());
DROP POLICY IF EXISTS users_insert_policy ON public.users;
CREATE POLICY users_insert_policy ON public.users FOR INSERT WITH CHECK (public.is_superadmin() OR (public.is_school_admin(school_id) AND role <> 'SUPERADMIN'));
DROP POLICY IF EXISTS users_update_policy ON public.users;
CREATE POLICY users_update_policy ON public.users
  FOR UPDATE USING (public.is_superadmin() OR (public.is_school_admin(school_id) AND role <> 'SUPERADMIN'))
  WITH CHECK (public.is_superadmin() OR (public.is_school_admin(school_id) AND role <> 'SUPERADMIN'));
DROP POLICY IF EXISTS users_delete_policy ON public.users;
CREATE POLICY users_delete_policy ON public.users FOR DELETE USING (public.is_superadmin());

DROP POLICY IF EXISTS seasons_select_policy ON public.seasons;
CREATE POLICY seasons_select_policy ON public.seasons FOR SELECT USING (public.is_school_member(school_id));
DROP POLICY IF EXISTS seasons_write_policy ON public.seasons;
CREATE POLICY seasons_write_policy ON public.seasons FOR ALL USING (public.is_school_admin(school_id)) WITH CHECK (public.is_school_admin(school_id));

DROP POLICY IF EXISTS categories_select_policy ON public.categories;
CREATE POLICY categories_select_policy ON public.categories
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, id)
    OR (
      public.current_app_school_id() = school_id
      AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (
        SELECT 1 FROM public.players p
        WHERE p.school_id = categories.school_id AND p.category_id = categories.id
          AND public.is_parent_linked_to_player(categories.school_id, p.id)
      )
    )
  );
DROP POLICY IF EXISTS categories_write_policy ON public.categories;
CREATE POLICY categories_write_policy ON public.categories FOR ALL USING (public.is_school_admin(school_id)) WITH CHECK (public.is_school_admin(school_id));

DROP POLICY IF EXISTS coach_assignments_select_policy ON public.coach_category_assignments;
CREATE POLICY coach_assignments_select_policy ON public.coach_category_assignments FOR SELECT USING (public.is_school_admin(school_id) OR public.is_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS coach_assignments_write_policy ON public.coach_category_assignments;
CREATE POLICY coach_assignments_write_policy ON public.coach_category_assignments FOR ALL USING (public.is_school_admin(school_id)) WITH CHECK (public.is_school_admin(school_id));

DROP POLICY IF EXISTS players_select_policy ON public.players;
CREATE POLICY players_select_policy ON public.players FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, id) OR public.is_coach_assigned_to_player_session_history(school_id, id));
DROP POLICY IF EXISTS players_insert_policy ON public.players;
CREATE POLICY players_insert_policy ON public.players FOR INSERT WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS players_update_policy ON public.players;
CREATE POLICY players_update_policy ON public.players FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS players_delete_policy ON public.players;
CREATE POLICY players_delete_policy ON public.players FOR DELETE USING (public.is_school_admin(school_id));

DROP POLICY IF EXISTS player_history_select_policy ON public.player_category_history;
CREATE POLICY player_history_select_policy ON public.player_category_history FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, player_id));
DROP POLICY IF EXISTS player_history_insert_policy ON public.player_category_history;
CREATE POLICY player_history_insert_policy ON public.player_category_history FOR INSERT WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS player_history_update_policy ON public.player_category_history;
CREATE POLICY player_history_update_policy ON public.player_category_history FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS trainings_select_policy ON public.training_sessions;
CREATE POLICY trainings_select_policy ON public.training_sessions
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR (
      public.current_app_school_id() = school_id AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (SELECT 1 FROM public.attendance_records ar WHERE ar.training_session_id = training_sessions.id AND public.is_parent_linked_to_player(training_sessions.school_id, ar.player_id))
    )
  );
DROP POLICY IF EXISTS trainings_write_policy ON public.training_sessions;
CREATE POLICY trainings_write_policy ON public.training_sessions FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS attendance_select_policy ON public.attendance_records;
CREATE POLICY attendance_select_policy ON public.attendance_records FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, player_id));
DROP POLICY IF EXISTS attendance_write_policy ON public.attendance_records;
CREATE POLICY attendance_write_policy ON public.attendance_records FOR ALL USING (public.is_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS evaluations_select_policy ON public.player_evaluations;
CREATE POLICY evaluations_select_policy ON public.player_evaluations FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, player_id));
DROP POLICY IF EXISTS evaluations_insert_policy ON public.player_evaluations;
CREATE POLICY evaluations_insert_policy ON public.player_evaluations FOR INSERT WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS evaluations_update_policy ON public.player_evaluations;
CREATE POLICY evaluations_update_policy ON public.player_evaluations
  FOR UPDATE USING (public.is_head_coach_assigned_to_category(school_id, category_id) OR (public.is_coach_assigned_to_category(school_id, category_id) AND evaluator_user_id = public.current_app_user_id()))
  WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));
DROP POLICY IF EXISTS evaluations_delete_policy ON public.player_evaluations;
CREATE POLICY evaluations_delete_policy ON public.player_evaluations FOR DELETE USING (public.is_school_admin(school_id));

DROP POLICY IF EXISTS dev_plans_select_policy ON public.development_plans;
CREATE POLICY dev_plans_select_policy ON public.development_plans FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, player_id));
DROP POLICY IF EXISTS dev_plans_write_policy ON public.development_plans;
CREATE POLICY dev_plans_write_policy ON public.development_plans FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS matches_select_policy ON public.matches;
CREATE POLICY matches_select_policy ON public.matches
  FOR SELECT USING (
    public.is_coach_assigned_to_category(school_id, category_id)
    OR (
      public.current_app_school_id() = school_id AND public.current_app_user_role() = 'PARENT'
      AND EXISTS (SELECT 1 FROM public.match_appearances ma WHERE ma.match_id = matches.id AND public.is_parent_linked_to_player(matches.school_id, ma.player_id))
    )
  );
DROP POLICY IF EXISTS matches_write_policy ON public.matches;
CREATE POLICY matches_write_policy ON public.matches FOR ALL USING (public.is_head_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS match_appearances_select_policy ON public.match_appearances;
CREATE POLICY match_appearances_select_policy ON public.match_appearances FOR SELECT USING (public.is_coach_assigned_to_category(school_id, category_id) OR public.is_parent_linked_to_player(school_id, player_id));
DROP POLICY IF EXISTS match_appearances_write_policy ON public.match_appearances;
CREATE POLICY match_appearances_write_policy ON public.match_appearances FOR ALL USING (public.is_coach_assigned_to_category(school_id, category_id)) WITH CHECK (public.is_coach_assigned_to_category(school_id, category_id));

DROP POLICY IF EXISTS parent_links_select_policy ON public.parent_player_links;
CREATE POLICY parent_links_select_policy ON public.parent_player_links FOR SELECT USING (public.is_school_admin(school_id) OR (public.current_app_school_id() = school_id AND parent_user_id = public.current_app_user_id()));
DROP POLICY IF EXISTS parent_links_write_policy ON public.parent_player_links;
CREATE POLICY parent_links_write_policy ON public.parent_player_links FOR ALL USING (public.is_school_admin(school_id)) WITH CHECK (public.is_school_admin(school_id));

DROP POLICY IF EXISTS revoked_tokens_deny_all ON public.revoked_tokens;
CREATE POLICY revoked_tokens_deny_all ON public.revoked_tokens FOR ALL USING (FALSE) WITH CHECK (FALSE);
