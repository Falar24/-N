CREATE FUNCTION public.academy_competition_scope(kind text,event uuid,school uuid,category uuid,season uuid,day date DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT public.academy_training_category_scope(school,category,season) AND CASE kind
   WHEN 'match' THEN EXISTS (SELECT 1 FROM public.matches m WHERE (m.id,m.school_id,m.category_id,m.season_id)=(event,school,category,season)
     AND (day IS NULL OR (m.match_date=day AND m.tournament_id IS NULL)))
   WHEN 'tournament' THEN EXISTS (SELECT 1 FROM public.tournaments t WHERE (t.id,t.school_id,t.category_id,t.season_id)=(event,school,category,season)
     AND (day IS NULL OR t.start_date=day))
   ELSE false END
$$;

CREATE FUNCTION public.academy_lock_competition(kind text,event uuid, managers boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF kind='match' THEN
   PERFORM 1 FROM public.matches m WHERE m.id=event AND public.academy_training_write(m.school_id,m.category_id,managers) FOR UPDATE;
 ELSIF kind='tournament' THEN
   PERFORM 1 FROM public.tournaments t WHERE t.id=event AND public.academy_training_write(t.school_id,t.category_id,managers) FOR UPDATE;
 ELSE RETURN false;
 END IF;
 RETURN FOUND;
END
$$;

CREATE FUNCTION public.academy_match_roster(event uuid)
RETURNS TABLE(id uuid, first_name text, last_name text, status text, "position" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p.id,p.first_name,p.last_name,p.status,p.position
 FROM public.matches m JOIN public.players p ON p.school_id=m.school_id
 WHERE m.id=event AND public.academy_training_category_scope(m.school_id,m.category_id,m.season_id)
 AND ((p.category_id=m.category_id AND p.status IN ('active','injured')) OR EXISTS (
   SELECT 1 FROM public.match_appearances a WHERE (a.match_id,a.school_id,a.category_id,a.season_id,a.player_id)=
     (m.id,m.school_id,m.category_id,m.season_id,p.id)))
 ORDER BY p.last_name,p.first_name,p.id
$$;

CREATE FUNCTION public.academy_match_author(event uuid)
RETURNS TABLE(id uuid,first_name text,last_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT u.id,u.first_name,u.last_name FROM public.matches m JOIN public.users u ON u.id=m.coach_id
 WHERE m.id=event AND public.academy_training_category_scope(m.school_id,m.category_id,m.season_id)
$$;

CREATE FUNCTION public.academy_competition_subject(kind text,event uuid,school uuid,category uuid,season uuid,player uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT public.academy_competition_scope(kind,event,school,category,season)
 AND EXISTS (SELECT 1 FROM public.players p WHERE p.id=player AND p.school_id=school AND (
   p.category_id=category OR CASE kind WHEN 'match' THEN EXISTS (
     SELECT 1 FROM public.match_appearances a WHERE (a.match_id,a.school_id,a.category_id,a.season_id,a.player_id)=
       (event,school,category,season,player) AND a.played)
   WHEN 'tournament' THEN EXISTS (
     SELECT 1 FROM public.tournament_players t WHERE (t.tournament_id,t.school_id,t.category_id,t.season_id,t.player_id)=
       (event,school,category,season,player)) ELSE false END
   OR EXISTS (SELECT 1 FROM public.event_discipline d WHERE
     (d.event_type,d.event_id,d.school_id,d.category_id,d.season_id,d.player_id)=(kind,event,school,category,season,player))))
$$;

GRANT SELECT, INSERT (id,school_id,category_id,season_id,coach_id,opponent,competition,match_date,kickoff_time,location,is_home,status,
 goals_for,goals_against,notes,is_demo,tournament_id,competition_type,stage,duration_minutes,penalties_for,penalties_against),
 UPDATE (opponent,competition,match_date,kickoff_time,location,is_home,status,goals_for,goals_against,notes,competition_type,stage,
 duration_minutes,penalties_for,penalties_against,updated_at) ON public.matches TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,category_id,season_id,name,organizer,location,start_date,end_date,participant_count,duration_minutes,placement,status,notes),
 UPDATE (name,organizer,location,start_date,end_date,participant_count,duration_minutes,placement,status,notes)
 ON public.tournaments TO academy_business_runtime;
GRANT SELECT, INSERT (tournament_id,player_id,school_id,category_id,season_id), DELETE
 ON public.tournament_players TO academy_business_runtime;
GRANT SELECT, INSERT (id,school_id,match_id,player_id,category_id,season_id,played,started,minutes_played,goals,assists,
 yellow_cards,red_cards,notes,recorded_by_user_id,unknown_stats),
 UPDATE (played,started,minutes_played,goals,assists,yellow_cards,red_cards,notes,unknown_stats,recorded_by_user_id,updated_at)
 ON public.match_appearances TO academy_business_runtime;
GRANT INSERT (match_id,tournament_id) ON public.player_evaluations TO academy_business_runtime;

DO $$
DECLARE item record; roles text; command text;
BEGIN
 SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO roles
 FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','academy_runtime','postgres');
 FOR item IN SELECT c.relname,p.polname FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
 WHERE c.relnamespace='public'::regnamespace AND p.polroles=ARRAY[0::oid]
 AND c.relname IN ('matches','tournaments','tournament_players','match_appearances')
 LOOP
   EXECUTE format('ALTER POLICY %I ON public.%I TO %s', item.polname,item.relname,roles);
 END LOOP;
 FOR item IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
 WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('academy_competition_scope','academy_lock_competition',
 'academy_competition_subject','academy_match_roster','academy_match_author')
 LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,%s',item.signature,roles);
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO academy_business_runtime',item.signature);
 END LOOP;
 FOR item IN SELECT * FROM (VALUES
 ('matches','SELECT','public.academy_training_category_scope(school_id,category_id,season_id)'),
 ('matches','INSERT','NOT is_demo AND coach_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,true)'),
 ('matches','UPDATE','public.academy_training_write(school_id,category_id,false)'),
 ('tournaments','SELECT','public.academy_training_category_scope(school_id,category_id,season_id)'),
 ('tournaments','INSERT','public.academy_training_write(school_id,category_id,true)'),
 ('tournaments','UPDATE','public.academy_training_write(school_id,category_id,true)'),
 ('tournament_players','SELECT',$p$public.academy_competition_scope('tournament',tournament_id,school_id,category_id,season_id)$p$),
 ('tournament_players','INSERT',$p$public.academy_training_write(school_id,category_id,true)
   AND EXISTS (SELECT 1 FROM public.players p WHERE p.id=tournament_players.player_id
       AND p.school_id=tournament_players.school_id AND p.category_id=tournament_players.category_id)$p$),
 ('tournament_players','DELETE','public.academy_training_write(school_id,category_id,true)'),
 ('match_appearances','SELECT',$p$public.academy_competition_scope('match',match_id,school_id,category_id,season_id)
   AND public.academy_individual_scope(school_id,category_id,season_id,player_id)$p$),
 ('match_appearances','INSERT',$p$recorded_by_user_id=public.academy_training_actor() AND public.academy_training_write(school_id,category_id,false)
   AND public.academy_competition_scope('match',match_id,school_id,category_id,season_id)
   AND EXISTS (SELECT 1 FROM public.academy_match_roster(match_id) p WHERE p.id=player_id)$p$),
 ('match_appearances','UPDATE',$p$public.academy_training_write(school_id,category_id,false)
   AND public.academy_competition_scope('match',match_id,school_id,category_id,season_id)$p$)
 ) AS rules(relation,operation,predicate) LOOP
   command := CASE WHEN item.operation='INSERT' THEN format('WITH CHECK (%s)',item.predicate)
     WHEN item.operation='UPDATE' THEN format('USING (%s) WITH CHECK (%s%s)',item.predicate,item.predicate,
       CASE WHEN item.relation='match_appearances' THEN ' AND recorded_by_user_id=public.academy_training_actor()' ELSE '' END)
     ELSE format('USING (%s)',item.predicate) END;
   EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO academy_business_runtime %s',
     'academy_competition_'||lower(item.operation),item.relation,item.operation,command);
   EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO academy_business_runtime %s',
     'academy_competition_limit_'||lower(item.operation),item.relation,item.operation,command);
 END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.audit_academy_administration(operation text, outcome text, target_school uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF operation IS NULL OR operation NOT IN ('school_profile', 'school_logo', 'school_status',
    'season_create', 'season_update', 'semester_update', 'category_create', 'category_update',
    'player_create', 'player_update', 'player_move', 'training_create', 'training_update',
    'training_delete', 'training_roster', 'training_attendance', 'training_discipline', 'scoring_rule',
    'evaluation_create', 'evaluation_update', 'plan_create', 'plan_update', 'baseline_correct',
    'evaluation_frequency', 'periodic_evaluation_create', 'competition_write') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'INVALID_AUDIT_OPERATION';
  END IF;
  INSERT INTO academy_business_private.administration_events
    (actor_id, session_id, school_id, effective_role, action, outcome, reason)
  SELECT b.actor_id, b.session_id, coalesce(b.school_id, target_school), b.effective_role,
    operation, outcome, b.reason
  FROM academy_business_private.request_scope b
  WHERE session_user = 'academy_business_runtime' AND b.backend_pid = pg_backend_pid()
    AND b.transaction_id = pg_current_xact_id_if_assigned() AND b.school_write
    AND b.actor_id IS NOT NULL AND (b.school_id IS NOT NULL OR b.effective_role = 'SYSTEM_GLOBAL');
END;
$$;


CREATE OR REPLACE FUNCTION public.academy_individual_identities(records uuid[], resource text)
RETURNS TABLE(id uuid, first_name text, last_name text, "position" text, author_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH visible AS (
    SELECT e.id,e.school_id,e.player_id,e.evaluator_user_id AS author
    FROM public.player_evaluations e WHERE resource='evaluation' AND e.id=ANY(records)
      AND (e.match_id IS NULL OR public.academy_competition_scope('match',e.match_id,e.school_id,e.category_id,e.season_id))
      AND (e.tournament_id IS NULL OR public.academy_competition_scope('tournament',e.tournament_id,e.school_id,e.category_id,e.season_id))
      AND public.academy_individual_scope(e.school_id,e.category_id,e.season_id,e.player_id)
      AND (e.training_id IS NULL OR public.academy_training_tuple(e.training_id,e.school_id,e.category_id,e.season_id))
    UNION ALL
    SELECT d.id,d.school_id,d.player_id,d.created_by_user_id
    FROM public.development_plans d WHERE resource='plan' AND d.id=ANY(records)
      AND public.academy_individual_scope(d.school_id,d.category_id,d.season_id,d.player_id)
  )
  SELECT v.id,p.first_name,p.last_name,p.position,concat_ws(' ',u.first_name,u.last_name)
  FROM visible v JOIN public.players p ON p.id=v.player_id AND p.school_id=v.school_id
  JOIN public.users u ON u.id=v.author
$$;

CREATE OR REPLACE FUNCTION public.academy_lock_individual_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  player_category uuid;
  original jsonb;
BEGIN
  IF session_user <> 'academy_business_runtime' THEN RETURN NEW; END IF;
  IF NOT public.academy_training_write(NEW.school_id,NEW.category_id,TG_TABLE_NAME='development_plans') THEN
    RAISE EXCEPTION 'Individual write outside work context' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='player_evaluations' THEN
    IF NOT public.academy_evaluation_editor_role(NEW.school_id,NEW.evaluator_user_id) THEN
      RAISE EXCEPTION 'Evaluation outside work context' USING ERRCODE='42501';
    END IF;
    IF TG_OP='UPDATE' THEN
      original := OLD.original_scores;
      IF OLD.rating_scale=5 AND NEW.rating_scale=10 THEN
        original := coalesce(original,jsonb_build_object(
          'technical_rating',OLD.technical_rating,'tactical_rating',OLD.tactical_rating,
          'physical_rating',OLD.physical_rating,'mental_rating',OLD.mental_rating,'base_rating',OLD.base_rating,
          'overall_rating',OLD.overall_rating,'comment_adjustment',OLD.comment_adjustment,
          'remark_tags',OLD.remark_tags,'rating_scale',5));
      ELSIF NEW.rating_scale IS DISTINCT FROM OLD.rating_scale THEN
        RAISE EXCEPTION 'Invalid historical rating scale change' USING ERRCODE='42501';
      END IF;
      IF NEW.original_scores IS DISTINCT FROM original THEN
        RAISE EXCEPTION 'Historical evaluation scores are immutable' USING ERRCODE='42501';
      END IF;
    END IF;
    IF NEW.training_id IS NOT NULL THEN
      IF NOT public.academy_training_tuple(NEW.training_id,NEW.school_id,NEW.category_id,NEW.season_id)
         OR NOT public.academy_lock_training(NEW.training_id,false) THEN
        RAISE EXCEPTION 'Training outside work context' USING ERRCODE='42501';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.academy_evaluation_training_player(NEW.training_id,NEW.player_id) e WHERE e.present) THEN
        RAISE EXCEPTION 'Training evaluation requires confirmed attendance' USING ERRCODE='23514';
      END IF;
      IF TG_OP='INSERT' AND NOT public.academy_training_tuple(NEW.training_id,NEW.school_id,NEW.category_id,NEW.season_id,NEW.evaluation_date) THEN
        RAISE EXCEPTION 'Evaluation date does not match the training' USING ERRCODE='23514';
      END IF;
      IF TG_OP='UPDATE' AND NEW.evaluation_date IS DISTINCT FROM OLD.evaluation_date THEN
        RAISE EXCEPTION 'Training evaluation date is fixed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.match_id IS NOT NULL OR NEW.tournament_id IS NOT NULL THEN
      IF NOT public.academy_lock_competition(CASE WHEN NEW.match_id IS NOT NULL THEN 'match' ELSE 'tournament' END,
         coalesce(NEW.match_id,NEW.tournament_id),false) THEN
        RAISE EXCEPTION 'Competition outside work context' USING ERRCODE='42501';
      END IF;
      IF TG_OP='INSERT' AND NOT public.academy_competition_subject(
          CASE WHEN NEW.match_id IS NOT NULL THEN 'match' ELSE 'tournament' END,
          coalesce(NEW.match_id,NEW.tournament_id),NEW.school_id,NEW.category_id,NEW.season_id,NEW.player_id) THEN
        RAISE EXCEPTION 'Competition player outside work context' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='UPDATE' THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='development_plans' THEN
    IF NOT public.academy_plan_subject(NEW.school_id,NEW.player_id,NEW.category_id,TG_OP='INSERT') THEN
      RAISE EXCEPTION 'Development plan outside work context' USING ERRCODE='42501';
    END IF;
  ELSIF NOT public.academy_assessment_member(NEW.school_id,NEW.category_id,NEW.season_id,NEW.player_id,NEW.period_start,NEW.period_end) THEN
    RAISE EXCEPTION 'Assessment outside work context' USING ERRCODE='42501';
  END IF;

  SELECT p.category_id INTO player_category FROM public.players p
  WHERE p.id=NEW.player_id AND p.school_id=NEW.school_id FOR SHARE;
  IF player_category IS NULL OR (
    TG_TABLE_NAME='development_plans' AND (
      NOT public.academy_business_row_allowed(NEW.school_id,'player_write',player_category)
      OR (TG_OP='INSERT' AND player_category<>NEW.category_id)
    )
  ) OR (TG_TABLE_NAME='player_evaluations' AND player_category<>NEW.category_id) THEN
    RAISE EXCEPTION 'Player outside work context' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY academy_individual_select ON public.player_evaluations;
DROP POLICY academy_individual_insert ON public.player_evaluations;
DROP POLICY academy_individual_update ON public.player_evaluations;
DROP POLICY academy_individual_limit_select ON public.player_evaluations;
DROP POLICY academy_individual_limit_insert ON public.player_evaluations;
DROP POLICY academy_individual_limit_update ON public.player_evaluations;

DO $$
DECLARE
  rule record;
  condition text;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('player_evaluations','SELECT', $rule$
      public.academy_individual_scope(school_id,category_id,season_id,player_id)
      AND (training_id IS NULL OR public.academy_training_tuple(training_id,school_id,category_id,season_id))
      AND (match_id IS NULL OR public.academy_competition_scope('match',match_id,school_id,category_id,season_id))
      AND (tournament_id IS NULL OR public.academy_competition_scope('tournament',tournament_id,school_id,category_id,season_id)) $rule$),
    ('player_evaluations','INSERT', $rule$
      NOT is_demo AND rating_scale=10
      AND public.academy_training_write(school_id,category_id,false)
      AND public.academy_master_link(school_id,category_id,season_id,NULL)
      AND evaluator_user_id=public.academy_training_actor() $rule$),
    ('player_evaluations','UPDATE', $rule$
      public.academy_individual_scope(school_id,category_id,season_id,player_id)
      AND public.academy_training_write(school_id,category_id,false)
      AND public.academy_evaluation_editor_role(school_id,evaluator_user_id) $rule$)
  ) AS rules(relation,command,predicate)
  LOOP
    condition := CASE rule.command
      WHEN 'SELECT' THEN format('USING (%s)',rule.predicate)
      WHEN 'INSERT' THEN format('WITH CHECK (%s)',rule.predicate)
      ELSE format('USING (%s) WITH CHECK (%s)',rule.predicate,rule.predicate) END;
    EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO academy_business_runtime %s',
      'academy_individual_' || lower(rule.command),rule.relation,rule.command,condition);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO academy_business_runtime %s',
      'academy_individual_limit_' || lower(rule.command),rule.relation,rule.command,condition);
  END LOOP;
END;
$$;
DROP POLICY academy_discipline_read ON public.event_discipline;
DROP POLICY academy_discipline_insert ON public.event_discipline;
DROP POLICY academy_discipline_update ON public.event_discipline;
DROP POLICY academy_discipline_read_limit ON public.event_discipline;
DROP POLICY academy_discipline_insert_limit ON public.event_discipline;
DROP POLICY academy_discipline_update_limit ON public.event_discipline;
CREATE POLICY academy_discipline_read ON public.event_discipline FOR SELECT TO academy_business_runtime
  USING (((event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND public.academy_training_subject(event_id,player_id)) OR
    (public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id)
     AND public.academy_individual_scope(school_id,category_id,season_id,player_id))));
CREATE POLICY academy_discipline_insert ON public.event_discipline FOR INSERT TO academy_business_runtime
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
CREATE POLICY academy_discipline_update ON public.event_discipline FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END))
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
CREATE POLICY academy_discipline_read_limit ON public.event_discipline AS RESTRICTIVE FOR SELECT TO academy_business_runtime
  USING (((event_type='training' AND public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
    AND public.academy_training_subject(event_id,player_id)) OR
    (public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id)
     AND public.academy_individual_scope(school_id,category_id,season_id,player_id))));
CREATE POLICY academy_discipline_insert_limit ON public.event_discipline AS RESTRICTIVE FOR INSERT TO academy_business_runtime
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));
CREATE POLICY academy_discipline_update_limit ON public.event_discipline AS RESTRICTIVE FOR UPDATE TO academy_business_runtime
  USING (public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END))
  WITH CHECK (changed_by=public.academy_training_actor()
    AND public.academy_training_write(school_id,category_id,false)
    AND (CASE WHEN event_type='training' THEN public.academy_training_tuple(event_id,school_id,category_id,season_id,event_date)
      ELSE public.academy_competition_scope(event_type,event_id,school_id,category_id,season_id) END)
    AND (CASE WHEN event_type='training' THEN EXISTS (SELECT 1 FROM public.academy_training_player(event_id,player_id))
      ELSE public.academy_competition_subject(event_type,event_id,school_id,category_id,season_id,player_id) END)
    AND (rule_id IS NULL OR EXISTS (SELECT 1 FROM public.scoring_rule_versions r
      WHERE r.id = event_discipline.rule_id AND r.school_id = event_discipline.school_id)));

CREATE FUNCTION public.academy_protect_match_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF session_user='academy_business_runtime' AND NOT public.academy_training_write(OLD.school_id,OLD.category_id,true)
 AND ((to_jsonb(OLD)-ARRAY['status','goals_for','goals_against','penalties_for','penalties_against','updated_at'])
      IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['status','goals_for','goals_against','penalties_for','penalties_against','updated_at'])
      OR (NEW.status<>OLD.status AND (NEW.status<>'completed' OR OLD.status='cancelled'))
      OR (NEW.penalties_for IS NOT NULL AND NEW.penalties_for IS DISTINCT FROM OLD.penalties_for)
      OR (NEW.penalties_against IS NOT NULL AND NEW.penalties_against IS DISTINCT FROM OLD.penalties_against)) THEN
   RAISE EXCEPTION 'Match edit requires a manager' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END
$$;
CREATE TRIGGER academy_protect_match_update BEFORE UPDATE ON public.matches FOR EACH ROW
 EXECUTE FUNCTION public.academy_protect_match_update();
REVOKE ALL ON FUNCTION public.academy_protect_match_update() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.academy_competition_player(kind text,event uuid,player uuid)
RETURNS TABLE(id uuid,school_id uuid,category_id uuid,first_name text,last_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p.id,p.school_id,
   CASE WHEN p.category_id=e.category_id THEN e.category_id END,p.first_name,p.last_name
 FROM (
   SELECT m.school_id,m.category_id,m.season_id FROM public.matches m WHERE kind='match' AND m.id=event
   UNION ALL
   SELECT t.school_id,t.category_id,t.season_id FROM public.tournaments t WHERE kind='tournament' AND t.id=event
 ) e JOIN public.players p ON p.school_id=e.school_id AND p.id=player
 WHERE public.academy_competition_subject(kind,event,e.school_id,e.category_id,e.season_id,player)
$$;
REVOKE ALL ON FUNCTION public.academy_competition_player(text,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.academy_competition_player(text,uuid,uuid) TO academy_business_runtime;

CREATE FUNCTION public.academy_protect_competition_discipline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
 previous public.event_discipline;
BEGIN
 IF session_user <> 'academy_business_runtime' OR NEW.event_type='training' THEN RETURN NEW; END IF;
 IF NOT public.academy_competition_scope(NEW.event_type,NEW.event_id,NEW.school_id,NEW.category_id,NEW.season_id,
      CASE WHEN TG_OP='INSERT' THEN NEW.event_date ELSE NULL END)
   OR NOT public.academy_lock_competition(NEW.event_type,NEW.event_id,false) THEN
   RAISE EXCEPTION 'Discipline event outside work context' USING ERRCODE='42501';
 END IF;
 IF NOT public.academy_training_write(NEW.school_id,NEW.category_id,true) THEN
   SELECT d.* INTO previous FROM public.event_discipline d
   WHERE (d.school_id,d.event_type,d.event_id,d.player_id)=(NEW.school_id,NEW.event_type,NEW.event_id,NEW.player_id);
   IF (NEW.event_type='match' AND NEW.expected<>coalesce(previous.expected,false))
      OR coalesce(NEW.status LIKE '%\_excused',false)<>coalesce(previous.status LIKE '%\_excused',false) THEN
     RAISE EXCEPTION 'Discipline classification requires a manager' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END
$$;
CREATE TRIGGER academy_protect_competition_discipline BEFORE INSERT OR UPDATE ON public.event_discipline FOR EACH ROW
 EXECUTE FUNCTION public.academy_protect_competition_discipline();
REVOKE ALL ON FUNCTION public.academy_protect_competition_discipline() FROM PUBLIC, anon, authenticated, service_role;
