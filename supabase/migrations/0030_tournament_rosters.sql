-- Applied inside migrate.ts's transaction. NULL teams identifies v10 records.
ALTER TABLE public.tournaments
  ADD COLUMN teams jsonb CHECK (jsonb_typeof(teams)='array' AND jsonb_array_length(teams)>0),
  ADD COLUMN revision integer NOT NULL DEFAULT 0,
  ALTER COLUMN duration_minutes DROP NOT NULL,
  ALTER COLUMN participant_count DROP NOT NULL,
  ADD CONSTRAINT tournament_format CHECK (
    (teams IS NULL AND duration_minutes IS NOT NULL AND participant_count IS NOT NULL)
    OR (teams IS NOT NULL AND duration_minutes IS NULL AND participant_count IS NULL AND placement IS NULL)
  );
ALTER TABLE public.tournament_players
  ADD COLUMN team_id text,
  ADD COLUMN invited boolean NOT NULL DEFAULT true,
  ADD COLUMN played boolean NOT NULL DEFAULT false,
  ADD COLUMN rating smallint CHECK (rating BETWEEN 1 AND 10),
  ADD CONSTRAINT tournament_participation CHECK
    ((NOT played OR invited) AND (rating IS NULL OR played) AND (team_id IS NOT NULL OR (invited AND NOT played)));

-- Retain the existing composite foreign keys, primary key and manager-only policies.
GRANT INSERT (teams,revision), UPDATE (teams,revision) ON public.tournaments TO academy_business_runtime;
GRANT INSERT (team_id,invited,played,rating) ON public.tournament_players TO academy_business_runtime;

CREATE FUNCTION public.check_tournament_team() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE roster jsonb;
BEGIN
  SELECT teams INTO STRICT roster FROM public.tournaments WHERE id=NEW.tournament_id FOR SHARE;
  IF (roster IS NULL) <> (NEW.team_id IS NULL) OR
     (roster IS NOT NULL AND NOT roster @> jsonb_build_array(jsonb_build_object('id',NEW.team_id))) THEN
    RAISE EXCEPTION 'Invalid tournament team' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tournament_team BEFORE INSERT OR UPDATE ON public.tournament_players
  FOR EACH ROW EXECUTE FUNCTION public.check_tournament_team();

CREATE FUNCTION public.check_legacy_tournament_event() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.tournament_id IS NOT NULL AND EXISTS
    (SELECT FROM public.tournaments WHERE id=NEW.tournament_id AND teams IS NOT NULL) THEN
    RAISE EXCEPTION 'Use the tournament roster' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER legacy_tournament_evaluation BEFORE INSERT ON public.player_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.check_legacy_tournament_event();
CREATE TRIGGER legacy_tournament_match BEFORE INSERT ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.check_legacy_tournament_event();
REVOKE EXECUTE ON FUNCTION public.check_tournament_team(), public.check_legacy_tournament_event() FROM PUBLIC;

GRANT UPDATE (team_id,invited,played,rating) ON public.tournament_players TO academy_business_runtime;
CREATE POLICY roster_manager ON public.tournament_players FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,true));
CREATE POLICY roster_manager_limit ON public.tournament_players AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,true));

CREATE OR REPLACE VIEW academy_parent.tournaments WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.category_id,x.season_id,x.name,x.organizer,x.start_date,x.end_date,x.participant_count,x.duration_minutes,x.placement,x.status,''::text AS notes,''::text AS location,x.teams,x.revision
 FROM public.tournaments x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (EXISTS (SELECT 1 FROM public.tournament_players p WHERE (p.school_id,p.tournament_id,p.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.player_evaluations e WHERE (e.school_id,e.tournament_id,e.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.event_discipline d WHERE d.event_type='tournament' AND (d.school_id,d.event_id,d.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.match_appearances a JOIN public.matches m ON (m.school_id,m.id)=(a.school_id,a.match_id)
        WHERE (m.school_id,m.tournament_id,a.player_id)=(x.school_id,x.id,l.player_id))));
CREATE OR REPLACE VIEW academy_parent.tournament_players WITH (security_barrier=true) AS
 SELECT x.tournament_id,x.player_id,x.school_id,x.category_id,x.season_id,x.team_id,x.invited,x.played,x.rating
 FROM public.tournament_players x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
