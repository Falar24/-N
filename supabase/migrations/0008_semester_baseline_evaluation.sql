ALTER TABLE public.seasons ADD CONSTRAINT semester_season_school UNIQUE (id, school_id);

CREATE TABLE public.season_semesters (
  school_id uuid NOT NULL,
  season_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('autumn', 'spring')),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  PRIMARY KEY (school_id, season_id, kind),
  FOREIGN KEY (season_id, school_id) REFERENCES public.seasons(id, school_id) ON DELETE CASCADE
);

CREATE TABLE public.semester_baselines (
  school_id uuid NOT NULL,
  season_id uuid NOT NULL,
  kind text NOT NULL,
  player_id uuid NOT NULL,
  category_id uuid NOT NULL,
  training_id uuid NOT NULL,
  evaluation_id uuid NOT NULL UNIQUE REFERENCES public.player_evaluations(id),
  training_date date NOT NULL,
  technical_rating smallint NOT NULL CHECK (technical_rating BETWEEN 1 AND 10),
  tactical_rating smallint NOT NULL CHECK (tactical_rating BETWEEN 1 AND 10),
  physical_rating smallint NOT NULL CHECK (physical_rating BETWEEN 1 AND 10),
  mental_rating smallint NOT NULL CHECK (mental_rating BETWEEN 1 AND 10),
  overall_rating numeric(4,2) NOT NULL CHECK (overall_rating BETWEEN 1 AND 10),
  sport_adjustment numeric(4,2) NOT NULL,
  history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(history) = 'array'),
  PRIMARY KEY (school_id, season_id, kind, player_id),
  FOREIGN KEY (school_id, season_id, kind) REFERENCES public.season_semesters(school_id, season_id, kind),
  FOREIGN KEY (player_id, school_id) REFERENCES public.players(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (training_id, school_id, category_id, season_id)
    REFERENCES public.training_sessions(id, school_id, category_id, season_id)
);
CREATE INDEX semester_baselines_by_player ON public.semester_baselines(school_id, player_id, season_id);

CREATE FUNCTION public.validate_semester_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  season_start date;
  season_end date;
BEGIN
  SELECT s.start_date, s.end_date INTO season_start, season_end FROM public.seasons s
    WHERE s.id = NEW.season_id AND s.school_id = NEW.school_id FOR UPDATE;
  IF NEW.start_date < season_start OR NEW.end_date > season_end THEN
    RAISE EXCEPTION 'Semester dates must be inside the season' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.season_semesters s WHERE s.school_id = NEW.school_id
    AND s.season_id = NEW.season_id AND s.kind <> NEW.kind
    AND s.start_date <= NEW.end_date AND NEW.start_date <= s.end_date) THEN
    RAISE EXCEPTION 'Semesters cannot overlap' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.start_date, NEW.end_date) IS DISTINCT FROM (OLD.start_date, OLD.end_date)
    AND EXISTS (SELECT 1 FROM public.semester_baselines b WHERE b.school_id = OLD.school_id
      AND b.season_id = OLD.season_id AND b.kind = OLD.kind) THEN
    RAISE EXCEPTION 'Semester has confirmed baselines' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_semester_dates BEFORE INSERT OR UPDATE ON public.season_semesters
  FOR EACH ROW EXECUTE FUNCTION public.validate_semester_dates();

CREATE FUNCTION public.protect_semester_season_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.season_semesters s WHERE s.school_id = OLD.school_id
    AND s.season_id = OLD.id AND (s.start_date < NEW.start_date OR s.end_date > NEW.end_date)) THEN
    RAISE EXCEPTION 'Season dates must include its semesters' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_semester_season_dates BEFORE UPDATE OF start_date, end_date ON public.seasons
  FOR EACH ROW EXECUTE FUNCTION public.protect_semester_season_dates();

CREATE FUNCTION public.capture_semester_baseline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  fixture public.training_sessions%ROWTYPE;
  semester_kind text;
  classified text;
BEGIN
  IF NEW.training_id IS NULL OR NEW.rating_scale <> 10 THEN RETURN NEW; END IF;
  SELECT * INTO fixture FROM public.training_sessions t WHERE t.id = NEW.training_id FOR SHARE;
  PERFORM 1 FROM public.seasons s WHERE s.id = NEW.season_id FOR SHARE;
  SELECT s.kind INTO semester_kind FROM public.season_semesters s WHERE s.school_id = NEW.school_id
    AND s.season_id = NEW.season_id AND fixture.session_date BETWEEN s.start_date AND s.end_date;
  IF semester_kind IS NULL THEN RETURN NEW; END IF;
  SELECT d.status INTO classified FROM public.event_discipline d WHERE d.school_id = NEW.school_id
    AND d.event_type = 'training' AND d.event_id = NEW.training_id AND d.player_id = NEW.player_id;
  IF fixture.status = 'cancelled' OR NOT COALESCE(
    classified IN ('on_time', 'late_excused', 'late_unexcused'),
    EXISTS (SELECT 1 FROM public.attendance_records a WHERE a.school_id = NEW.school_id
      AND a.training_session_id = NEW.training_id AND a.player_id = NEW.player_id AND a.status IN ('present', 'late'))
  ) THEN
    RAISE EXCEPTION 'Training evaluation requires confirmed attendance' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.semester_baselines (school_id, season_id, kind, player_id, category_id,
    training_id, evaluation_id, training_date, technical_rating, tactical_rating, physical_rating, mental_rating, overall_rating, sport_adjustment)
  VALUES (NEW.school_id, NEW.season_id, semester_kind, NEW.player_id, NEW.category_id,
    NEW.training_id, NEW.id, fixture.session_date,
    NEW.technical_rating, NEW.tactical_rating, NEW.physical_rating, NEW.mental_rating, NEW.overall_rating, NEW.comment_adjustment)
  ON CONFLICT (school_id, season_id, kind, player_id) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_semester_baseline AFTER INSERT ON public.player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.capture_semester_baseline();

CREATE FUNCTION public.protect_baseline_training_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.session_date IS DISTINCT FROM OLD.session_date AND EXISTS (
    SELECT 1 FROM public.semester_baselines b WHERE b.training_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Baseline training date is fixed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_baseline_training_date BEFORE UPDATE OF session_date ON public.training_sessions
  FOR EACH ROW EXECUTE FUNCTION public.protect_baseline_training_date();

REVOKE EXECUTE ON FUNCTION public.validate_semester_dates() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.protect_semester_season_dates() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.capture_semester_baseline() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.protect_baseline_training_date() FROM PUBLIC;

ALTER TABLE public.season_semesters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.semester_baselines ENABLE ROW LEVEL SECURITY;
CREATE POLICY semester_school_read ON public.season_semesters FOR SELECT
  USING (public.is_school_admin(school_id) OR (
    public.current_app_school_id() = school_id AND public.current_app_user_role() IN ('HEAD_COACH', 'ASSISTANT_COACH')
  ));
CREATE POLICY baseline_school_read ON public.semester_baselines FOR SELECT
  USING (public.is_school_admin(school_id));
-- All writes and category-scoped coach reads use the authorized application API.
