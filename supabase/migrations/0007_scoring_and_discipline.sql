ALTER TABLE public.player_evaluations
  ADD COLUMN rating_scale smallint NOT NULL DEFAULT 5 CHECK (rating_scale IN (5, 10)),
  ADD COLUMN training_id uuid,
  ADD COLUMN original_scores jsonb;
ALTER TABLE public.player_evaluations
  DROP CONSTRAINT IF EXISTS player_evaluations_technical_rating_check,
  DROP CONSTRAINT IF EXISTS player_evaluations_tactical_rating_check,
  DROP CONSTRAINT IF EXISTS player_evaluations_physical_rating_check,
  DROP CONSTRAINT IF EXISTS player_evaluations_mental_rating_check,
  DROP CONSTRAINT IF EXISTS player_evaluations_overall_rating_check,
  DROP CONSTRAINT IF EXISTS chk_player_evaluations_overall_rating_range,
  DROP CONSTRAINT evaluation_one_event,
  ALTER COLUMN base_rating TYPE numeric(4,2),
  ALTER COLUMN overall_rating TYPE numeric(4,2),
  ALTER COLUMN comment_adjustment TYPE numeric(4,2),
  ADD CONSTRAINT evaluation_rating_scale CHECK (
    technical_rating BETWEEN 1 AND rating_scale AND tactical_rating BETWEEN 1 AND rating_scale
    AND physical_rating BETWEEN 1 AND rating_scale AND mental_rating BETWEEN 1 AND rating_scale
    AND overall_rating BETWEEN 1 AND rating_scale
  ),
  ADD CONSTRAINT evaluation_one_scoring_event CHECK (num_nonnulls(match_id, tournament_id, training_id) <= 1);

ALTER TABLE public.attendance_records ADD COLUMN rating_scale smallint NOT NULL DEFAULT 5 CHECK (rating_scale IN (5, 10)),
  ADD COLUMN original_training_rating smallint CHECK (original_training_rating BETWEEN 1 AND 5),
  DROP CONSTRAINT IF EXISTS attendance_records_training_rating_check,
  ADD CONSTRAINT attendance_rating_scale CHECK (training_rating BETWEEN 1 AND rating_scale);

ALTER TABLE public.training_sessions ADD CONSTRAINT discipline_training_scope UNIQUE (id, school_id, category_id, season_id);
ALTER TABLE public.player_evaluations ADD CONSTRAINT evaluation_training_scope FOREIGN KEY
  (training_id, school_id, category_id, season_id) REFERENCES public.training_sessions(id, school_id, category_id, season_id);
CREATE UNIQUE INDEX one_evaluation_per_training_player ON public.player_evaluations(training_id, player_id) WHERE training_id IS NOT NULL;

CREATE TABLE public.scoring_rule_versions (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  effective_on date NOT NULL,
  created_by uuid NOT NULL REFERENCES public.users(id),
  late_cap smallint NOT NULL CHECK (late_cap BETWEEN 1 AND 10),
  late_deduction numeric(2,1) NOT NULL CHECK (late_deduction BETWEEN 0 AND 3 AND mod(late_deduction * 2, 1) = 0),
  absence_score numeric(2,1) NOT NULL CHECK (absence_score BETWEEN 0 AND 1 AND mod(absence_score * 2, 1) = 0),
  late_discipline smallint NOT NULL CHECK (late_discipline BETWEEN 0 AND 100),
  UNIQUE (school_id, effective_on),
  UNIQUE (id, school_id)
);

CREATE TABLE public.event_discipline (
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  player_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('training', 'match', 'tournament')),
  event_id uuid NOT NULL,
  event_date date NOT NULL,
  training_id uuid GENERATED ALWAYS AS (CASE WHEN event_type = 'training' THEN event_id END) STORED,
  match_id uuid GENERATED ALWAYS AS (CASE WHEN event_type = 'match' THEN event_id END) STORED,
  tournament_id uuid GENERATED ALWAYS AS (CASE WHEN event_type = 'tournament' THEN event_id END) STORED,
  rule_id uuid,
  rules_pinned boolean NOT NULL DEFAULT false,
  expected boolean NOT NULL,
  status text CHECK (status IN ('on_time', 'late_excused', 'late_unexcused', 'absent_excused', 'absent_unexcused')),
  late_minutes smallint CHECK (late_minutes > 0),
  reason text NOT NULL,
  reason_code text CHECK (reason_code IN ('illness', 'injury', 'approved')),
  CHECK (reason_code IS NULL OR status IS NOT DISTINCT FROM 'absent_excused'),
  changed_by uuid NOT NULL REFERENCES public.users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history) = 'array'),
  PRIMARY KEY (school_id, event_type, event_id, player_id),
  CHECK (status IS DISTINCT FROM 'absent_unexcused' OR expected),
  CHECK (late_minutes IS NULL OR coalesce(status IN ('late_excused', 'late_unexcused'), false)),
  FOREIGN KEY (player_id, school_id) REFERENCES public.players(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (rule_id, school_id) REFERENCES public.scoring_rule_versions(id, school_id),
  FOREIGN KEY (training_id, school_id, category_id, season_id) REFERENCES public.training_sessions(id, school_id, category_id, season_id) ON DELETE CASCADE,
  FOREIGN KEY (match_id, school_id, category_id, season_id) REFERENCES public.matches(id, school_id, category_id, season_id) ON DELETE CASCADE,
  FOREIGN KEY (tournament_id, school_id, category_id, season_id) REFERENCES public.tournaments(id, school_id, category_id, season_id) ON DELETE CASCADE
);
CREATE INDEX discipline_by_player ON public.event_discipline(school_id, player_id, event_date);

CREATE FUNCTION public.validate_discipline_player() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'player_evaluations' THEN
    IF TG_OP = 'UPDATE' AND NEW.training_id IS DISTINCT FROM OLD.training_id THEN
      RAISE EXCEPTION 'Evaluation training is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.training_id IS NULL THEN RETURN NEW; END IF;
  ELSE
    IF NEW.event_type = 'match' AND EXISTS (SELECT 1 FROM public.matches m
      WHERE m.id = NEW.event_id AND m.tournament_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Use the tournament as a whole' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.players p WHERE p.id = NEW.player_id
      AND p.school_id = NEW.school_id AND p.category_id = NEW.category_id
    UNION ALL
    SELECT 1 FROM public.player_category_history h WHERE h.player_id = NEW.player_id
      AND h.school_id = NEW.school_id AND h.category_id = NEW.category_id AND h.season_id = NEW.season_id
  ) THEN
    RAISE EXCEPTION 'Player does not belong to the event category' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_training_evaluation BEFORE INSERT OR UPDATE OF training_id, school_id, player_id, category_id, season_id
  ON public.player_evaluations FOR EACH ROW EXECUTE FUNCTION public.validate_discipline_player();
CREATE TRIGGER validate_discipline_scope BEFORE INSERT OR UPDATE OF event_id, event_type, school_id, player_id, category_id, season_id
  ON public.event_discipline FOR EACH ROW EXECUTE FUNCTION public.validate_discipline_player();
REVOKE EXECUTE ON FUNCTION public.validate_discipline_player() FROM PUBLIC;

ALTER TABLE public.scoring_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_discipline ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoring_rule_read ON public.scoring_rule_versions FOR SELECT USING (public.is_school_admin(school_id));
CREATE POLICY discipline_staff_read ON public.event_discipline FOR SELECT
  USING (public.is_coach_assigned_to_category(school_id, category_id));
-- Writes go through the application server, which validates role, dates and audit fields.

CREATE FUNCTION public.protect_server_sports_ratings() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF NEW.rating_scale = 10 OR (TG_OP = 'UPDATE' AND OLD.rating_scale = 10) THEN
      RAISE EXCEPTION 'Sports ratings on the 1–10 scale require the application server' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_evaluation_ratings BEFORE INSERT OR UPDATE ON public.player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.protect_server_sports_ratings();
CREATE TRIGGER protect_training_ratings BEFORE INSERT OR UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.protect_server_sports_ratings();
-- Parent-facing routes return a filtered projection. Direct table reads would expose reasons and notes.
CREATE POLICY attendance_private_columns ON public.attendance_records AS RESTRICTIVE FOR SELECT
  USING (public.current_app_user_role() IS DISTINCT FROM 'PARENT');
CREATE POLICY evaluations_private_columns ON public.player_evaluations AS RESTRICTIVE FOR SELECT
  USING (public.current_app_user_role() IS DISTINCT FROM 'PARENT');
