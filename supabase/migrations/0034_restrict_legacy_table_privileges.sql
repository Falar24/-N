-- Only application tables, only grants found in the ACL. No schema-wide
-- REVOKE, role membership changes, ownership transfers or CASCADE.
-- TRUNCATE bypasses row policies. REFERENCES and TRIGGER are schema design
-- privileges; the application only reads/writes rows and invokes existing triggers.
DO $$
DECLARE
  g record;
BEGIN
  FOR g IN
    SELECT c.relname, a.privilege_type,
      CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END AS recipient
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    LEFT JOIN pg_roles r ON r.oid=a.grantee
    WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')
      AND c.relname IN (
        'attendance_records','categories','category_evaluation_frequency','coach_category_assignments',
        'development_plans','event_discipline','global_user_roles','match_appearances','matches',
        'membership_audit_events','parent_player_links','periodic_player_evaluations','platform_administration_schools',
        'player_category_history','player_evaluations','players','revoked_tokens','schema_migrations',
        'school_coach_assignments','school_invitation_coach_assignments','school_invitation_parent_links',
        'school_invitation_roles','school_invitations','school_membership_roles','school_memberships',
        'school_parent_links','schools','scoring_rule_versions','season_semesters','seasons','semester_baselines',
        'tournament_players','tournaments','training_roster_members','training_roster_revisions','training_sessions',
        'user_auth_security','users','work_session_security_events','work_sessions')
      AND a.grantee<>c.relowner AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','academy_runtime'))
      AND a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES')
  LOOP
    EXECUTE format('REVOKE %s ON TABLE public.%I FROM %s RESTRICT',g.privilege_type,g.relname,g.recipient);
  END LOOP;
END $$;
