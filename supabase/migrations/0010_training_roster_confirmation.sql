-- Each confirmation is an immutable revision. The highest version is current.
CREATE TABLE public.training_roster_revisions (
  training_id uuid NOT NULL,
  school_id uuid NOT NULL,
  category_id uuid NOT NULL,
  season_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  reason text CHECK (char_length(reason) <= 1000),
  CHECK (version = 1 OR coalesce(char_length(btrim(reason)), 0) > 0),
  PRIMARY KEY (training_id, version),
  UNIQUE (training_id, version, school_id),
  FOREIGN KEY (training_id, school_id, category_id, season_id)
    REFERENCES public.training_sessions(id, school_id, category_id, season_id) ON DELETE RESTRICT,
  -- The confirmer may later transfer schools. The server validates current authorization on write.
  FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON DELETE RESTRICT
);

CREATE TABLE public.training_roster_members (
  training_id uuid NOT NULL,
  version integer NOT NULL,
  school_id uuid NOT NULL,
  player_id uuid NOT NULL,
  PRIMARY KEY (training_id, version, player_id),
  FOREIGN KEY (training_id, version, school_id)
    REFERENCES public.training_roster_revisions(training_id, version, school_id) ON DELETE RESTRICT,
  FOREIGN KEY (player_id, school_id) REFERENCES public.players(id, school_id) ON DELETE RESTRICT
);
CREATE INDEX training_roster_members_player_school_idx ON public.training_roster_members(player_id, school_id);

ALTER TABLE public.training_roster_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_roster_members ENABLE ROW LEVEL SECURITY;
-- Access is through the tenant-scoped API and its server database credentials.
CREATE POLICY training_roster_revisions_server_only ON public.training_roster_revisions
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY training_roster_members_server_only ON public.training_roster_members
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.training_roster_revisions, public.training_roster_members FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.training_roster_revisions, public.training_roster_members TO service_role;

CREATE OR REPLACE FUNCTION public.validate_discipline_player() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  roster_version integer;
  roster_training_id uuid;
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
  -- A training snapshot governs only its own event. Serialize evidence against confirmation.
  IF TG_TABLE_NAME = 'player_evaluations' THEN
    roster_training_id := NEW.training_id;
  ELSIF NEW.event_type = 'training' THEN
    roster_training_id := NEW.event_id;
  END IF;
  IF roster_training_id IS NOT NULL THEN
    PERFORM 1 FROM public.training_sessions WHERE id = roster_training_id AND school_id = NEW.school_id FOR KEY SHARE;
    SELECT max(version) INTO roster_version FROM public.training_roster_revisions
      WHERE training_id = roster_training_id AND school_id = NEW.school_id;
    IF roster_version IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM public.training_roster_members WHERE training_id = roster_training_id
        AND version = roster_version AND school_id = NEW.school_id AND player_id = NEW.player_id) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Player is outside the confirmed training roster' USING ERRCODE = '23514';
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

CREATE FUNCTION public.validate_confirmed_training_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  roster_version integer;
BEGIN
  PERFORM 1 FROM public.training_sessions WHERE id = NEW.training_session_id AND school_id = NEW.school_id FOR KEY SHARE;
  SELECT max(version) INTO roster_version FROM public.training_roster_revisions
    WHERE training_id = NEW.training_session_id AND school_id = NEW.school_id;
  IF roster_version IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.training_roster_members WHERE training_id = NEW.training_session_id
      AND school_id = NEW.school_id AND version = roster_version AND player_id = NEW.player_id
  ) THEN
    RAISE EXCEPTION 'Player is outside the confirmed training roster' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_confirmed_training_attendance BEFORE INSERT OR UPDATE OF training_session_id, player_id, school_id
  ON public.attendance_records FOR EACH ROW EXECUTE FUNCTION public.validate_confirmed_training_attendance();
REVOKE EXECUTE ON FUNCTION public.validate_confirmed_training_attendance() FROM PUBLIC;
