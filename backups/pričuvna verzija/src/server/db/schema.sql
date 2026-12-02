-- PostgreSQL-compatible reference DDL for Football Academy Manager
-- Canonical production migrations (including RLS policies) live in /supabase/migrations/.

CREATE TABLE schools (
  id UUID PRIMARY KEY,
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

CREATE TABLE users (
  id UUID PRIMARY KEY,
  auth_user_id UUID UNIQUE,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('SUPERADMIN', 'SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE seasons (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, name)
);

CREATE TABLE categories (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  age_group TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, season_id, name)
);

CREATE TABLE coach_category_assignments (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignment_role TEXT NOT NULL CHECK (assignment_role IN ('HEAD_COACH', 'ASSISTANT_COACH')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (category_id, user_id)
);

CREATE TABLE players (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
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

CREATE TABLE player_category_history (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  valid_from DATE NOT NULL,
  valid_to DATE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE training_sessions (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  coach_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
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

CREATE TABLE attendance_records (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  training_session_id UUID NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  absence_reason TEXT NOT NULL CHECK (absence_reason IN ('none', 'illness', 'injury', 'school_obligations', 'family', 'other')),
  training_rating SMALLINT CHECK (training_rating IS NULL OR training_rating BETWEEN 1 AND 5),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (training_session_id, player_id)
);

CREATE TABLE player_evaluations (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  evaluator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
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

CREATE TABLE development_plans (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  created_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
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

CREATE TABLE matches (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  coach_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  opponent TEXT NOT NULL,
  competition TEXT NOT NULL DEFAULT '',
  match_date DATE NOT NULL,
  kickoff_time TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  is_home BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  goals_for SMALLINT,
  goals_against SMALLINT,
  notes TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE match_appearances (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  played BOOLEAN NOT NULL DEFAULT FALSE,
  started BOOLEAN NOT NULL DEFAULT FALSE,
  minutes_played SMALLINT NOT NULL DEFAULT 0,
  goals SMALLINT NOT NULL DEFAULT 0,
  assists SMALLINT NOT NULL DEFAULT 0,
  yellow_cards SMALLINT NOT NULL DEFAULT 0,
  red_cards SMALLINT NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, player_id)
);

CREATE TABLE parent_player_links (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  parent_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL DEFAULT 'parent' CHECK (relationship IN ('parent', 'guardian')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (parent_user_id, player_id)
);

CREATE INDEX idx_users_school ON users(school_id);
CREATE INDEX idx_seasons_school ON seasons(school_id);
CREATE INDEX idx_categories_school_season ON categories(school_id, season_id);
CREATE INDEX idx_players_school_category ON players(school_id, category_id);
CREATE INDEX idx_history_player_season ON player_category_history(school_id, player_id, season_id);
CREATE INDEX idx_trainings_school_category_date ON training_sessions(school_id, category_id, session_date);
CREATE INDEX idx_attendance_school_session ON attendance_records(school_id, training_session_id);
CREATE INDEX idx_attendance_school_player_season ON attendance_records(school_id, player_id, season_id);
CREATE INDEX idx_evaluations_school_player_season ON player_evaluations(school_id, player_id, season_id);
CREATE INDEX idx_dev_plans_school_player_season ON development_plans(school_id, player_id, season_id);
CREATE INDEX idx_matches_school_category_date ON matches(school_id, category_id, match_date);
CREATE INDEX idx_match_appearances_school_match ON match_appearances(school_id, match_id);
CREATE INDEX idx_match_appearances_school_player ON match_appearances(school_id, player_id, season_id);
CREATE INDEX idx_parent_links_school_parent ON parent_player_links(school_id, parent_user_id);
CREATE INDEX idx_parent_links_school_player ON parent_player_links(school_id, player_id);
