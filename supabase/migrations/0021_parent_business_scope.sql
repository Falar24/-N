CREATE SCHEMA academy_parent;
REVOKE ALL ON SCHEMA academy_parent FROM PUBLIC;
GRANT USAGE ON SCHEMA academy_parent TO academy_business_runtime;

-- Lock the link rows during each parent request, including export generation.
CREATE FUNCTION public.academy_parent_children(actor uuid,school uuid)
RETURNS SETOF uuid LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
 SELECT l.player_id FROM public.school_parent_links l
 JOIN academy_business_private.request_scope sc ON sc.school_id=l.school_id AND sc.actor_id=l.parent_user_id
 WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
   AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.effective_role='PARENT'
   AND l.parent_user_id=actor AND l.school_id=school
 ORDER BY l.player_id FOR SHARE OF l
$$;
CREATE FUNCTION public.academy_reporting_actor()
RETURNS TABLE(first_name text,last_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT u.first_name,u.last_name FROM public.users u
 JOIN academy_business_private.request_scope sc ON sc.actor_id=u.id
 WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
   AND sc.transaction_id=pg_current_xact_id_if_assigned()
   AND sc.effective_role IN ('PARENT','SCHOOL_ADMIN','HEAD_COACH','ASSISTANT_COACH')
$$;

-- Security barriers prevent a caller-supplied predicate from running on hidden rows.
CREATE VIEW academy_parent.linked WITH (security_barrier=true) AS
 SELECT l.school_id,l.player_id
 FROM public.school_parent_links l JOIN academy_business_private.request_scope sc
   ON (sc.school_id,sc.actor_id)=(l.school_id,l.parent_user_id)
 WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
   AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.effective_role='PARENT';
CREATE VIEW academy_parent.child_categories WITH (security_barrier=true) AS
 SELECT p.school_id,p.id AS player_id,p.category_id FROM public.players p
 JOIN academy_parent.linked l ON (l.school_id,l.player_id)=(p.school_id,p.id)
 UNION
 SELECT h.school_id,h.player_id,h.category_id FROM public.player_category_history h
 JOIN academy_parent.linked l ON (l.school_id,l.player_id)=(h.school_id,h.player_id);
CREATE VIEW academy_parent.players WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.category_id,x.first_name,x.last_name,x.date_of_birth,x.gender,x.position,x.dominant_foot,x.joined_date,x.status,''::text AS notes
 FROM public.players x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.id));
CREATE VIEW academy_parent.player_category_history WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.player_id,x.category_id,x.season_id,x.valid_from,x.valid_to,x.created_at,''::text AS notes
 FROM public.player_category_history x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.categories WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.season_id,x.name,x.age_group,x.active,x.created_at,x.updated_at
 FROM public.categories x WHERE EXISTS (SELECT 1 FROM academy_parent.child_categories l WHERE l.school_id=x.school_id AND (l.category_id=x.id));
CREATE VIEW academy_parent.seasons WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.name,x.start_date,x.end_date,x.is_current,x.active,x.created_at,x.updated_at
 FROM public.seasons x WHERE EXISTS (SELECT 1 FROM academy_parent.child_categories l WHERE l.school_id=x.school_id AND (EXISTS (SELECT 1 FROM public.categories c WHERE c.id=l.category_id AND c.school_id=x.school_id AND c.season_id=x.id)));
CREATE VIEW academy_parent.season_semesters WITH (security_barrier=true) AS
 SELECT x.school_id,x.season_id,x.kind,x.start_date,x.end_date
 FROM public.season_semesters x WHERE EXISTS (SELECT 1 FROM academy_parent.child_categories l WHERE l.school_id=x.school_id AND (EXISTS (SELECT 1 FROM public.categories c WHERE c.id=l.category_id AND c.school_id=x.school_id AND c.season_id=x.season_id)));
CREATE VIEW academy_parent.training_sessions WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.category_id,x.season_id,x.title,x.session_date,x.start_time,x.end_time,x.focus_area,x.status,''::text AS notes, ''::text AS location
 FROM public.training_sessions x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (
   EXISTS (SELECT 1 FROM public.training_roster_members m WHERE m.school_id=x.school_id AND m.training_id=x.id AND m.player_id=l.player_id)
   OR EXISTS (SELECT 1 FROM public.attendance_records a WHERE a.school_id=x.school_id AND a.training_session_id=x.id AND a.player_id=l.player_id)
   OR EXISTS (SELECT 1 FROM public.player_category_history h WHERE h.school_id=x.school_id AND h.player_id=l.player_id
        AND h.category_id=x.category_id AND h.season_id=x.season_id AND h.valid_from<=x.session_date
        AND (h.valid_to IS NULL OR h.valid_to>=x.session_date))
   OR EXISTS (SELECT 1 FROM public.players p WHERE p.id=l.player_id AND p.school_id=x.school_id
        AND p.category_id=x.category_id AND p.joined_date<=x.session_date)));
CREATE VIEW academy_parent.attendance_records WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.training_session_id,x.player_id,x.category_id,x.season_id,x.status,x.training_rating,x.rating_scale,''::text AS absence_reason,''::text AS notes
 FROM public.attendance_records x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.player_evaluations WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.player_id,x.category_id,x.season_id,x.evaluation_date,x.period_label,x.technical_rating,x.tactical_rating,x.physical_rating,x.mental_rating,x.base_rating,x.comment_adjustment,x.remark_tags,x.overall_rating,x.strengths,x.improvement_areas,x.rating_scale,x.training_id,x.match_id,x.tournament_id,x.created_at,x.updated_at,''::text AS notes,concat_ws(' ',u.first_name,u.last_name) AS evaluator_name
 FROM public.player_evaluations x LEFT JOIN public.users u ON u.id=x.evaluator_user_id WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.development_plans WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.player_id,x.category_id,x.season_id,x.title,x.focus_area,x.target_date,x.status,x.progress_percent,x.goal_description,x.action_steps,x.coach_feedback,x.created_at,x.updated_at,concat_ws(' ',u.first_name,u.last_name) AS created_by_name
 FROM public.development_plans x LEFT JOIN public.users u ON u.id=x.created_by_user_id WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.match_appearances WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.match_id,x.player_id,x.category_id,x.season_id,x.played,x.started,x.minutes_played,x.goals,x.assists,x.yellow_cards,x.red_cards,x.unknown_stats,''::text AS notes
 FROM public.match_appearances x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.matches WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.category_id,x.season_id,x.opponent,x.competition,x.match_date,x.kickoff_time,x.is_home,x.status,x.goals_for,x.goals_against,x.tournament_id,x.competition_type,x.stage,x.duration_minutes,x.penalties_for,x.penalties_against,''::text AS notes,''::text AS location
 FROM public.matches x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (EXISTS (SELECT 1 FROM public.match_appearances a WHERE (a.school_id,a.match_id,a.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.player_evaluations e WHERE (e.school_id,e.match_id,e.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.event_discipline d WHERE d.event_type='match' AND (d.school_id,d.event_id,d.player_id)=(x.school_id,x.id,l.player_id))));
CREATE VIEW academy_parent.tournaments WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.category_id,x.season_id,x.name,x.organizer,x.start_date,x.end_date,x.participant_count,x.duration_minutes,x.placement,x.status,''::text AS notes,''::text AS location
 FROM public.tournaments x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (EXISTS (SELECT 1 FROM public.tournament_players p WHERE (p.school_id,p.tournament_id,p.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.player_evaluations e WHERE (e.school_id,e.tournament_id,e.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.event_discipline d WHERE d.event_type='tournament' AND (d.school_id,d.event_id,d.player_id)=(x.school_id,x.id,l.player_id))
   OR EXISTS (SELECT 1 FROM public.match_appearances a JOIN public.matches m ON (m.school_id,m.id)=(a.school_id,a.match_id)
        WHERE (m.school_id,m.tournament_id,a.player_id)=(x.school_id,x.id,l.player_id))));
CREATE VIEW academy_parent.tournament_players WITH (security_barrier=true) AS
 SELECT x.tournament_id,x.player_id,x.school_id,x.category_id,x.season_id
 FROM public.tournament_players x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.semester_baselines WITH (security_barrier=true) AS
 SELECT x.school_id,x.season_id,x.kind,x.player_id,x.category_id,x.training_id,x.evaluation_id,x.training_date,x.technical_rating,x.tactical_rating,x.physical_rating,x.mental_rating,x.overall_rating,x.sport_adjustment,'[]'::jsonb AS history
 FROM public.semester_baselines x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.periodic_player_evaluations WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.season_id,x.category_id,x.semester_kind,x.kind,x.player_id,x.period_start,x.period_end,x.evaluation_date,x.technical_rating,x.tactical_rating,x.physical_rating,x.mental_rating,x.overall_rating,x.created_at,''::text AS notes
 FROM public.periodic_player_evaluations x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.event_discipline WITH (security_barrier=true) AS
 SELECT x.school_id,x.category_id,x.season_id,x.player_id,x.event_type,x.event_id,x.event_date,x.expected,x.status,x.rule_id,x.rules_pinned,''::text AS reason,'[]'::jsonb AS history
 FROM public.event_discipline x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
CREATE VIEW academy_parent.scoring_rule_versions WITH (security_barrier=true) AS
 SELECT x.id,x.school_id,x.effective_on,x.late_cap,x.late_deduction,x.absence_score,x.late_discipline
 FROM public.scoring_rule_versions x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (true));
CREATE VIEW academy_parent.training_roster_revisions WITH (security_barrier=true) AS
 SELECT r.training_id,r.version,r.school_id,r.category_id,r.season_id
 FROM public.training_roster_revisions r
 JOIN academy_parent.training_sessions t ON (t.id,t.school_id,t.category_id,t.season_id)=(r.training_id,r.school_id,r.category_id,r.season_id)
 WHERE r.version=(SELECT max(x.version) FROM public.training_roster_revisions x
   WHERE (x.training_id,x.school_id)=(r.training_id,r.school_id));
CREATE VIEW academy_parent.training_roster_members WITH (security_barrier=true) AS
 SELECT x.training_id,x.version,x.school_id,x.player_id
 FROM public.training_roster_members x WHERE EXISTS (SELECT 1 FROM academy_parent.linked l WHERE l.school_id=x.school_id AND (l.player_id=x.player_id));
GRANT SELECT ON ALL TABLES IN SCHEMA academy_parent TO academy_business_runtime;

DO $$
DECLARE signature text; grantee text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['academy_parent_children(uuid,uuid)','academy_reporting_actor()'] LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',signature);
   FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','academy_runtime'] LOOP
     IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=grantee) THEN
       EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',signature,grantee);
     END IF;
   END LOOP;
   EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO academy_business_runtime',signature);
 END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.academy_dashboard_aggregate(from_day date,to_day date)
RETURNS TABLE(schools json, users json,"activePlayers" integer,"activeCoaches" integer,categories integer,
  "completedTrainings" integer,"completedMatches" integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 WITH allowed AS (
   SELECT sc.school_id FROM academy_business_private.request_scope sc
   WHERE session_user='academy_business_runtime' AND sc.backend_pid=pg_backend_pid()
     AND sc.transaction_id=pg_current_xact_id_if_assigned() AND sc.effective_role IN ('SYSTEM_GLOBAL','SUPERADMIN')
 ), scoped_schools AS (
   SELECT s.* FROM public.schools s, allowed a WHERE a.school_id IS NULL OR a.school_id=s.id
 ), school_roles AS (
   SELECT DISTINCT r.user_id,r.role
   FROM public.school_membership_roles r JOIN public.school_memberships m USING(school_id,user_id)
   JOIN public.schools s ON s.id=m.school_id CROSS JOIN allowed a
   WHERE (a.school_id IS NULL OR a.school_id=m.school_id) AND s.active AND r.status='active' AND m.status='active'
 ), effective_roles AS (
   SELECT * FROM school_roles
   UNION
   SELECT g.user_id,g.role FROM public.global_user_roles g CROSS JOIN allowed a WHERE a.school_id IS NULL
 ), scoped_users AS (
   SELECT u.id,u.created_at,
     u.active AND EXISTS (SELECT 1 FROM effective_roles r WHERE r.user_id=u.id) AS active
   FROM public.users u CROSS JOIN allowed a
   WHERE a.school_id IS NULL OR EXISTS (SELECT 1 FROM public.school_memberships m WHERE m.school_id=a.school_id AND m.user_id=u.id)
 ), scoped_players AS (
   SELECT p.status FROM public.players p, allowed a WHERE a.school_id IS NULL OR a.school_id=p.school_id
 ), scoped_categories AS (
   SELECT 1 FROM public.categories c, allowed a WHERE a.school_id IS NULL OR a.school_id=c.school_id
 ), scoped_training_sessions AS (
   SELECT t.status,t.session_date FROM public.training_sessions t, allowed a WHERE a.school_id IS NULL OR a.school_id=t.school_id
 ), scoped_matches AS (
   SELECT m.status,m.match_date FROM public.matches m, allowed a WHERE a.school_id IS NULL OR a.school_id=m.school_id
 )
 SELECT
         (SELECT json_build_object('total', COUNT(*), 'active', COUNT(*) FILTER (WHERE active),
           'inactive', COUNT(*) FILTER (WHERE NOT active), 'registered', COUNT(*) FILTER
           (WHERE (created_at AT TIME ZONE 'Europe/Zagreb')::date BETWEEN from_day::date AND to_day::date)) FROM scoped_schools) AS schools,
         (SELECT json_build_object('active', COUNT(*) FILTER (WHERE active), 'inactive', COUNT(*) FILTER (WHERE NOT active),
           'registered', COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/Zagreb')::date BETWEEN from_day::date AND to_day::date),
           'byRole', (SELECT COALESCE(json_object_agg(role, count), '{}'::json) FROM
             (SELECT r.role,COUNT(DISTINCT r.user_id) AS count FROM effective_roles r JOIN scoped_users u ON u.id=r.user_id WHERE u.active GROUP BY r.role) AS roles)) FROM scoped_users) AS users,
         (SELECT COUNT(*)::int FROM scoped_players WHERE status = 'active') AS "activePlayers",
         (SELECT COUNT(DISTINCT u.id)::int FROM scoped_users u JOIN effective_roles r ON r.user_id=u.id WHERE u.active AND r.role IN ('HEAD_COACH','ASSISTANT_COACH')) AS "activeCoaches",
         (SELECT COUNT(*)::int FROM scoped_categories) AS categories,
         (SELECT COUNT(*)::int FROM scoped_training_sessions WHERE status = 'completed' AND session_date BETWEEN from_day::date AND to_day::date) AS "completedTrainings",
         (SELECT COUNT(*)::int FROM scoped_matches WHERE status = 'completed' AND match_date BETWEEN from_day::date AND to_day::date) AS "completedMatches"
 WHERE EXISTS (SELECT 1 FROM allowed)
$$;

-- The source link table retains its RLS and has no direct runtime grant.
CREATE POLICY academy_parent_link_read_limit ON public.school_parent_links
AS RESTRICTIVE FOR SELECT TO academy_business_runtime USING (
  role='PARENT' AND parent_user_id=public.academy_training_actor()
  AND public.academy_business_row_allowed(school_id,'school')
);
