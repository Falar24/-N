-- ============================================================================
-- Football Academy Manager (ŠN) - Migration 0001: Initial Production Schema
-- Target: Supabase PostgreSQL
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Automatic updated_at trigger helper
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

-- 2. Users (App accounts + optional link to Supabase auth.users via auth_user_id)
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_head_coach_per_category
  ON public.coach_category_assignments(category_id)
  WHERE assignment_role = 'HEAD_COACH';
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

CREATE INDEX IF NOT EXISTS idx_trainings_school_category_date
  ON public.training_sessions(school_id, category_id, session_date);
CREATE INDEX IF NOT EXISTS idx_trainings_school_season
  ON public.training_sessions(school_id, season_id);

-- 9. Attendance Records (including 1-5 training performance rating)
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

-- 10. Player Performance Evaluations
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
  overall_rating NUMERIC(3, 1) NOT NULL,
  strengths TEXT NOT NULL DEFAULT '',
  improvement_areas TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evaluations_school_player_season
  ON public.player_evaluations(school_id, player_id, season_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_school_category
  ON public.player_evaluations(school_id, category_id);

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

CREATE INDEX IF NOT EXISTS idx_dev_plans_school_player_season
  ON public.development_plans(school_id, player_id, season_id);
CREATE INDEX IF NOT EXISTS idx_dev_plans_school_category
  ON public.development_plans(school_id, category_id);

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

CREATE INDEX IF NOT EXISTS idx_matches_school_category_date
  ON public.matches(school_id, category_id, match_date);
CREATE INDEX IF NOT EXISTS idx_matches_school_season
  ON public.matches(school_id, season_id);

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

CREATE INDEX IF NOT EXISTS idx_match_appearances_school_match
  ON public.match_appearances(school_id, match_id);
CREATE INDEX IF NOT EXISTS idx_match_appearances_school_player
  ON public.match_appearances(school_id, player_id, season_id);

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

CREATE INDEX IF NOT EXISTS idx_parent_links_school_parent
  ON public.parent_player_links(school_id, parent_user_id);
CREATE INDEX IF NOT EXISTS idx_parent_links_school_player
  ON public.parent_player_links(school_id, player_id);

-- 15. Revoked Session Tokens (Serverless-safe logout persistence)
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON public.revoked_tokens(expires_at);

-- Attach updated_at triggers
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schools',
    'users',
    'seasons',
    'categories',
    'players',
    'training_sessions',
    'attendance_records',
    'player_evaluations',
    'development_plans',
    'matches',
    'match_appearances'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl,
      tbl
    );
  END LOOP;
END;
$$;
