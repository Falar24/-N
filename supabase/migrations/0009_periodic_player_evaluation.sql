CREATE TABLE public.category_evaluation_frequency (
  school_id uuid NOT NULL,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('training', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'semester', 'on_demand')),
  PRIMARY KEY (school_id, category_id),
  FOREIGN KEY (category_id, school_id, season_id) REFERENCES public.categories(id, school_id, season_id) ON DELETE CASCADE
);

CREATE TABLE public.periodic_player_evaluations (
  id uuid PRIMARY KEY,
  school_id uuid NOT NULL,
  season_id uuid NOT NULL,
  category_id uuid NOT NULL,
  semester_kind text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('periodic', 'final', 'extraordinary')),
  player_id uuid NOT NULL,
  evaluator_user_id uuid NOT NULL REFERENCES public.users(id),
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  evaluation_date date NOT NULL CHECK (evaluation_date >= period_start),
  technical_rating smallint NOT NULL CHECK (technical_rating BETWEEN 1 AND 10),
  tactical_rating smallint NOT NULL CHECK (tactical_rating BETWEEN 1 AND 10),
  physical_rating smallint NOT NULL CHECK (physical_rating BETWEEN 1 AND 10),
  mental_rating smallint NOT NULL CHECK (mental_rating BETWEEN 1 AND 10),
  overall_rating numeric(4,2) GENERATED ALWAYS AS (
    (technical_rating + tactical_rating + physical_rating + mental_rating) / 4.0
  ) STORED,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (category_id, school_id, season_id) REFERENCES public.categories(id, school_id, season_id),
  FOREIGN KEY (school_id, season_id, semester_kind) REFERENCES public.season_semesters(school_id, season_id, kind),
  FOREIGN KEY (player_id, school_id) REFERENCES public.players(id, school_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX one_periodic_assessment_per_period ON public.periodic_player_evaluations
  (school_id, season_id, semester_kind, player_id, period_start, period_end) WHERE kind = 'periodic';
CREATE UNIQUE INDEX one_final_assessment_per_semester ON public.periodic_player_evaluations
  (school_id, season_id, semester_kind, player_id) WHERE kind = 'final';
CREATE INDEX periodic_assessment_by_player ON public.periodic_player_evaluations(school_id, player_id, evaluation_date);
CREATE INDEX periodic_assessment_by_category ON public.periodic_player_evaluations(school_id, category_id, semester_kind, period_end);

CREATE FUNCTION public.validate_periodic_assessment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  semester public.season_semesters%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.seasons s WHERE s.id = NEW.season_id AND s.school_id = NEW.school_id FOR SHARE;
  SELECT * INTO semester FROM public.season_semesters s WHERE s.school_id = NEW.school_id
    AND s.season_id = NEW.season_id AND s.kind = NEW.semester_kind;
  IF NEW.period_start < semester.start_date OR NEW.period_end > semester.end_date
    OR (NEW.kind = 'final' AND (NEW.period_start <> semester.start_date OR NEW.period_end <> semester.end_date)) THEN
    RAISE EXCEPTION 'Evaluation period is outside the configured half-season' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.players p WHERE p.id = NEW.player_id
      AND p.school_id = NEW.school_id AND p.joined_date <= NEW.period_end
      AND ((p.category_id = NEW.category_id AND NOT EXISTS (
        SELECT 1 FROM public.player_category_history h WHERE h.player_id = p.id AND h.school_id = p.school_id
          AND h.category_id = NEW.category_id
      )) OR EXISTS (
        SELECT 1 FROM public.player_category_history h WHERE h.player_id = p.id AND h.school_id = p.school_id
          AND h.category_id = NEW.category_id AND h.season_id = NEW.season_id
          AND h.valid_from <= NEW.period_end AND (h.valid_to IS NULL OR h.valid_to >= NEW.period_start)
      ))
  ) THEN
    RAISE EXCEPTION 'Player does not belong to this category in the period' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_periodic_assessment BEFORE INSERT ON public.periodic_player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.validate_periodic_assessment();

CREATE FUNCTION public.protect_assessed_semester_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (NEW.start_date, NEW.end_date) IS DISTINCT FROM (OLD.start_date, OLD.end_date)
    AND EXISTS (SELECT 1 FROM public.periodic_player_evaluations e WHERE e.school_id = OLD.school_id
      AND e.season_id = OLD.season_id AND e.semester_kind = OLD.kind) THEN
    RAISE EXCEPTION 'Half-season has confirmed assessments' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
-- Runs after the existing BEFORE trigger that locks the owning season.
CREATE TRIGGER zz_protect_assessed_semester_dates BEFORE UPDATE OF start_date, end_date ON public.season_semesters
  FOR EACH ROW EXECUTE FUNCTION public.protect_assessed_semester_dates();

REVOKE EXECUTE ON FUNCTION public.validate_periodic_assessment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.protect_assessed_semester_dates() FROM PUBLIC;
ALTER TABLE public.category_evaluation_frequency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.periodic_player_evaluations ENABLE ROW LEVEL SECURITY;
CREATE POLICY evaluation_frequency_staff_read ON public.category_evaluation_frequency FOR SELECT
  USING (public.is_coach_assigned_to_category(school_id, category_id));
CREATE POLICY periodic_eval_admin_read ON public.periodic_player_evaluations FOR SELECT
  USING (public.is_school_admin(school_id));
-- The staff API checks category membership and serves coach reads; parents have no direct read policy.
