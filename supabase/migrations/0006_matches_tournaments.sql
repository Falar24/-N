ALTER TABLE public.categories ADD CONSTRAINT tournament_category_scope UNIQUE (id, school_id, season_id);
ALTER TABLE public.players ADD CONSTRAINT tournament_player_school UNIQUE (id, school_id);
ALTER TABLE public.matches ADD CONSTRAINT event_match_scope UNIQUE (id, school_id, category_id, season_id);

CREATE TABLE public.tournaments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  organizer text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  participant_count smallint NOT NULL CHECK (participant_count > 0),
  duration_minutes smallint NOT NULL CHECK (duration_minutes > 0),
  placement smallint CHECK (placement BETWEEN 1 AND participant_count),
  status text NOT NULL CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  notes text NOT NULL DEFAULT '',
  UNIQUE (id, school_id, category_id, season_id),
  FOREIGN KEY (category_id, school_id, season_id) REFERENCES public.categories(id, school_id, season_id)
);
CREATE INDEX tournaments_by_scope ON public.tournaments(school_id, season_id, category_id, start_date);

CREATE TABLE public.tournament_players (
  tournament_id uuid NOT NULL,
  player_id uuid NOT NULL,
  school_id uuid NOT NULL,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  PRIMARY KEY (tournament_id, player_id),
  FOREIGN KEY (tournament_id, school_id, category_id, season_id)
    REFERENCES public.tournaments(id, school_id, category_id, season_id) ON DELETE CASCADE,
  FOREIGN KEY (player_id, school_id) REFERENCES public.players(id, school_id) ON DELETE CASCADE
);

ALTER TABLE public.matches
  ADD COLUMN tournament_id uuid,
  ADD COLUMN competition_type text CHECK (competition_type IN ('league', 'cup', 'friendly', 'other')),
  ADD COLUMN stage text CHECK (stage IN ('group', 'playoff', 'round_of_16', 'quarterfinal', 'semifinal', 'third_place', 'final', 'placement')),
  ADD COLUMN duration_minutes smallint CHECK (duration_minutes > 0),
  ADD COLUMN penalties_for smallint CHECK (penalties_for >= 0),
  ADD COLUMN penalties_against smallint CHECK (penalties_against >= 0),
  ADD CONSTRAINT tournament_match_scope FOREIGN KEY (tournament_id, school_id, category_id, season_id)
    REFERENCES public.tournaments(id, school_id, category_id, season_id),
  ADD CONSTRAINT tournament_match_stage CHECK (
    (tournament_id IS NULL AND stage IS NULL)
    OR (tournament_id IS NOT NULL AND stage IS NOT NULL AND competition_type IS NULL)
  ),
  ADD CONSTRAINT match_penalty_score CHECK (
    (penalties_for IS NULL AND penalties_against IS NULL)
    OR (tournament_id IS NOT NULL AND penalties_for IS NOT NULL AND penalties_against IS NOT NULL
      AND goals_for IS NOT NULL AND goals_against = goals_for AND goals_against IS NOT NULL
      AND penalties_for <> penalties_against)
  );
ALTER TABLE public.matches ADD CONSTRAINT event_match_category_scope
  FOREIGN KEY (category_id, school_id, season_id) REFERENCES public.categories(id, school_id, season_id) NOT VALID;
CREATE INDEX tournament_matches_by_date ON public.matches(tournament_id, match_date) WHERE tournament_id IS NOT NULL;

ALTER TABLE public.player_evaluations
  ADD COLUMN match_id uuid,
  ADD COLUMN tournament_id uuid,
  ADD CONSTRAINT evaluation_one_event CHECK (num_nonnulls(match_id, tournament_id) <= 1),
  ADD CONSTRAINT evaluation_match_scope FOREIGN KEY (match_id, school_id, category_id, season_id)
    REFERENCES public.matches(id, school_id, category_id, season_id),
  ADD CONSTRAINT evaluation_tournament_scope FOREIGN KEY (tournament_id, school_id, category_id, season_id)
    REFERENCES public.tournaments(id, school_id, category_id, season_id);
CREATE UNIQUE INDEX one_evaluation_per_match_player ON public.player_evaluations(match_id, player_id) WHERE match_id IS NOT NULL;
CREATE UNIQUE INDEX one_evaluation_per_tournament_player ON public.player_evaluations(tournament_id, player_id) WHERE tournament_id IS NOT NULL;

ALTER TABLE public.match_appearances ADD COLUMN unknown_stats text[] NOT NULL DEFAULT '{}'
  CHECK (unknown_stats <@ ARRAY['minutes_played', 'goals', 'assists']::text[]);

CREATE FUNCTION public.validate_match_event_player() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'player_evaluations' THEN
    IF TG_OP = 'UPDATE' AND (NEW.match_id, NEW.tournament_id) IS DISTINCT FROM (OLD.match_id, OLD.tournament_id) THEN
      RAISE EXCEPTION 'Evaluation event is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.match_id IS NULL AND NEW.tournament_id IS NULL THEN RETURN NEW; END IF;
    IF NEW.match_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.matches m WHERE m.id = NEW.match_id AND m.tournament_id IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Evaluate the tournament as a whole' USING ERRCODE = '23514';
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
CREATE TRIGGER validate_tournament_invitation BEFORE INSERT OR UPDATE OF player_id, school_id, category_id, season_id
  ON public.tournament_players FOR EACH ROW EXECUTE FUNCTION public.validate_match_event_player();
CREATE TRIGGER validate_event_evaluation BEFORE INSERT OR UPDATE OF match_id, tournament_id, player_id, school_id, category_id, season_id
  ON public.player_evaluations FOR EACH ROW EXECUTE FUNCTION public.validate_match_event_player();

ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_players ENABLE ROW LEVEL SECURITY;
CREATE POLICY tournaments_read ON public.tournaments FOR SELECT
  USING (public.is_coach_assigned_to_category(school_id, category_id));
CREATE POLICY tournaments_write ON public.tournaments FOR ALL
  USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));
CREATE POLICY tournament_players_read ON public.tournament_players FOR SELECT
  USING (public.is_coach_assigned_to_category(school_id, category_id));
CREATE POLICY tournament_players_write ON public.tournament_players FOR ALL
  USING (public.is_head_coach_assigned_to_category(school_id, category_id))
  WITH CHECK (public.is_head_coach_assigned_to_category(school_id, category_id));

CREATE FUNCTION public.validate_tournament_match() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  event_start date;
  event_end date;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.tournament_id IS DISTINCT FROM OLD.tournament_id THEN
    RAISE EXCEPTION 'Match event is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.tournament_id IS NULL THEN RETURN NEW; END IF;
  SELECT t.start_date, t.end_date INTO event_start, event_end
    FROM public.tournaments t WHERE t.id = NEW.tournament_id FOR SHARE;
  IF NEW.match_date NOT BETWEEN event_start AND event_end THEN
    RAISE EXCEPTION 'Match date is outside the tournament' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_tournament_match BEFORE INSERT OR UPDATE OF tournament_id, match_date
  ON public.matches FOR EACH ROW EXECUTE FUNCTION public.validate_tournament_match();

CREATE FUNCTION public.validate_tournament_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.matches m WHERE m.tournament_id = NEW.id
    AND m.match_date NOT BETWEEN NEW.start_date AND NEW.end_date) THEN
    RAISE EXCEPTION 'Tournament dates must include its matches' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_tournament_dates BEFORE UPDATE OF start_date, end_date
  ON public.tournaments FOR EACH ROW EXECUTE FUNCTION public.validate_tournament_dates();

CREATE FUNCTION public.validate_scoped_match_appearance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  fixture public.matches;
BEGIN
  SELECT * INTO fixture FROM public.matches m WHERE m.id = NEW.match_id;
  IF (NEW.school_id, NEW.category_id, NEW.season_id) IS DISTINCT FROM
    (fixture.school_id, fixture.category_id, fixture.season_id) OR NOT EXISTS (
      SELECT 1 FROM public.players p WHERE p.id = NEW.player_id
        AND p.school_id = fixture.school_id AND p.category_id = fixture.category_id
      UNION ALL
      SELECT 1 FROM public.player_category_history h WHERE h.player_id = NEW.player_id
        AND h.school_id = fixture.school_id AND h.category_id = fixture.category_id AND h.season_id = fixture.season_id
    ) THEN
    RAISE EXCEPTION 'Appearance does not belong to the match scope' USING ERRCODE = '23514';
  END IF;
  IF NEW.minutes_played > fixture.duration_minutes THEN
    RAISE EXCEPTION 'Minutes exceed match duration' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_scoped_match_appearance BEFORE INSERT OR UPDATE
  ON public.match_appearances FOR EACH ROW EXECUTE FUNCTION public.validate_scoped_match_appearance();

REVOKE EXECUTE ON FUNCTION public.validate_match_event_player() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.validate_tournament_match() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.validate_tournament_dates() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.validate_scoped_match_appearance() FROM PUBLIC;
