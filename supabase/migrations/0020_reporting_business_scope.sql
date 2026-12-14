-- Report reads use the existing restrictive fact policies. Only historical
-- roster projections and approved administrator counters require a definer.
CREATE FUNCTION public.academy_reporting_players(school uuid, categories uuid[], subjects uuid[])
RETURNS TABLE(id uuid,school_id uuid,category_id uuid,first_name text,last_name text,
  dominant_foot text,"position" text,joined_date date,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 WITH allowed AS (
   SELECT c.id FROM public.categories c
   WHERE c.school_id=school AND c.id=ANY(categories)
     AND public.academy_business_row_allowed(school,'player',c.id)
 ), history AS (
   SELECT h.player_id,h.category_id FROM public.player_category_history h WHERE h.school_id=school AND h.player_id=ANY(subjects) AND h.category_id IN (SELECT id FROM allowed)
   UNION SELECT a.player_id,a.category_id FROM public.attendance_records a WHERE a.school_id=school AND a.player_id=ANY(subjects) AND a.category_id IN (SELECT id FROM allowed)
   UNION SELECT a.player_id,a.category_id FROM public.match_appearances a WHERE a.school_id=school AND a.player_id=ANY(subjects) AND a.category_id IN (SELECT id FROM allowed)
   UNION SELECT e.player_id,e.category_id FROM public.player_evaluations e WHERE e.school_id=school AND e.player_id=ANY(subjects) AND e.category_id IN (SELECT id FROM allowed)
   UNION SELECT d.player_id,d.category_id FROM public.development_plans d WHERE d.school_id=school AND d.player_id=ANY(subjects) AND d.category_id IN (SELECT id FROM allowed)
   UNION SELECT d.player_id,d.category_id FROM public.event_discipline d WHERE d.school_id=school AND d.player_id=ANY(subjects) AND d.category_id IN (SELECT id FROM allowed)
   UNION SELECT b.player_id,b.category_id FROM public.semester_baselines b WHERE b.school_id=school AND b.player_id=ANY(subjects) AND b.category_id IN (SELECT id FROM allowed)
   UNION SELECT e.player_id,e.category_id FROM public.periodic_player_evaluations e WHERE e.school_id=school AND e.player_id=ANY(subjects) AND e.category_id IN (SELECT id FROM allowed)
   UNION SELECT m.player_id,r.category_id
     FROM public.training_roster_members m JOIN public.training_roster_revisions r
     ON (r.training_id,r.version,r.school_id)=(m.training_id,m.version,m.school_id)
     WHERE m.school_id=school AND m.player_id=ANY(subjects) AND r.category_id IN (SELECT id FROM allowed)
 ), visible AS (
   SELECT DISTINCT h.player_id FROM history h JOIN allowed a ON a.id=h.category_id WHERE h.player_id=ANY(subjects)
 )
 SELECT p.id,p.school_id,
   CASE WHEN public.academy_business_row_allowed(school,'player',p.category_id) THEN p.category_id END,
   p.first_name,p.last_name,p.dominant_foot,p.position,p.joined_date,p.status
 FROM public.players p WHERE p.school_id=school
   AND (p.category_id IN (SELECT a.id FROM allowed a) OR p.id IN (SELECT v.player_id FROM visible v))
$$;

CREATE FUNCTION public.academy_dashboard_coaches(school uuid,categories uuid[], assigned_only boolean)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT count(DISTINCT r.user_id)::int
 FROM public.school_membership_roles r
 JOIN public.school_memberships m ON (m.school_id,m.user_id)=(r.school_id,r.user_id)
 JOIN public.users u ON u.id=r.user_id
 JOIN academy_business_private.request_scope sc
   ON sc.school_id=r.school_id AND sc.backend_pid=pg_backend_pid()
   AND sc.transaction_id=pg_current_xact_id_if_assigned()
 WHERE session_user='academy_business_runtime' AND r.school_id=school
   AND r.status='active' AND m.status='active' AND u.active
   AND r.role IN ('HEAD_COACH','ASSISTANT_COACH')
   AND sc.effective_role IN ('SCHOOL_ADMIN','HEAD_COACH','ASSISTANT_COACH')
   AND ((NOT assigned_only AND sc.effective_role='SCHOOL_ADMIN') OR EXISTS (
     SELECT 1 FROM public.school_coach_assignments a
     WHERE (a.school_id,a.user_id,a.assignment_role)=(r.school_id,r.user_id,r.role)
       AND a.category_id=ANY(categories) AND public.academy_business_row_allowed(school,'player',a.category_id)
   ))
$$;

CREATE FUNCTION public.academy_dashboard_aggregate(from_day date,to_day date)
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
 ), scoped_users AS (
   SELECT u.* FROM public.users u, allowed a WHERE a.school_id IS NULL OR a.school_id=u.school_id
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
             (SELECT role, COUNT(*) AS count FROM scoped_users GROUP BY role) AS roles)) FROM scoped_users) AS users,
         (SELECT COUNT(*)::int FROM scoped_players WHERE status = 'active') AS "activePlayers",
         (SELECT COUNT(*)::int FROM scoped_users WHERE active AND role IN ('HEAD_COACH', 'ASSISTANT_COACH')) AS "activeCoaches",
         (SELECT COUNT(*)::int FROM scoped_categories) AS categories,
         (SELECT COUNT(*)::int FROM scoped_training_sessions WHERE status = 'completed' AND session_date BETWEEN from_day::date AND to_day::date) AS "completedTrainings",
         (SELECT COUNT(*)::int FROM scoped_matches WHERE status = 'completed' AND match_date BETWEEN from_day::date AND to_day::date) AS "completedMatches"
 WHERE EXISTS (SELECT 1 FROM allowed)
$$;

DO $$
DECLARE signature text; grantee text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['academy_reporting_players(uuid,uuid[],uuid[])',
   'academy_dashboard_coaches(uuid,uuid[],boolean)','academy_dashboard_aggregate(date,date)'] LOOP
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
