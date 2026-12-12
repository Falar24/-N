-- Faza 0B.1. Izvršiti ručno kao jednu cjelinu u Supabase SQL Editoru.
-- Rezultat sadrži metapodatke i zbirne brojeve. Izvoz pohraniti uz ograničen pristup.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH
api_roles AS (
  SELECT oid, rolname, rolbypassrls, rolsuper FROM pg_catalog.pg_roles
  WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'postgres')
),
relations AS (
  SELECT c.oid, n.nspname AS schema_name, c.relname AS name, c.relkind,
         c.relowner, c.relrowsecurity, c.relforcerowsecurity, c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    AND (n.nspname IN ('public', 'storage', 'graphql_public')
      OR (n.nspname = 'auth' AND c.relname IN ('users', 'sessions', 'identities'))
      OR EXISTS (
        SELECT 1 FROM api_roles r
        WHERE r.rolname IN ('anon', 'authenticated')
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg_%'
          AND pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE')
          AND CASE WHEN c.relkind = 'S'
            THEN pg_catalog.has_sequence_privilege(r.oid, c.oid, 'USAGE,SELECT,UPDATE')
            ELSE pg_catalog.has_any_column_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
              OR pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE,TRUNCATE,TRIGGER')
          END
      ))
),
routines AS (
  SELECT p.oid, n.nspname AS schema_name, p.proname, p.pronargs, p.proargtypes::text AS argument_type_oids,
         p.prorettype::regtype::text AS return_type, p.proowner, p.prosecdef, p.provolatile,
         p.prokind, p.proacl,
         (SELECT split_part(value, '=', 2) FROM unnest(p.proconfig) AS setting(value)
          WHERE split_part(value, '=', 1) = 'search_path' LIMIT 1) AS function_search_path,
         l.lanname, md5(p.prosrc) AS source_fingerprint
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE n.nspname IN ('public', 'auth', 'storage', 'graphql_public')
    OR p.oid IN (SELECT evtfoid FROM pg_catalog.pg_event_trigger)
    OR p.oid IN (SELECT t.tgfoid FROM pg_catalog.pg_trigger t JOIN relations r ON r.oid = t.tgrelid)
    OR (n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%'
      AND EXISTS (
        SELECT 1 FROM api_roles r WHERE r.rolname IN ('anon', 'authenticated')
          AND pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE')
          AND pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')
      ))
),
migration_ledger AS (
  SELECT pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS present
),
demo_candidates AS (
  SELECT id FROM public.schools
  WHERE is_demo IS TRUE
    AND lower(btrim(name)) = 'nk demo – demonstracijska škola'
    AND lower(btrim(short_name)) = 'nk demo'
),
demo_identification AS (
  SELECT count(*) AS candidate_count FROM demo_candidates
),
demo AS (
  SELECT id FROM demo_candidates
  WHERE (SELECT candidate_count FROM demo_identification) = 1
),
demo_scoped_counts AS (
  SELECT 'schools' AS name, count(*) AS total FROM demo
  UNION ALL SELECT 'users', count(*) FROM public.users WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'seasons', count(*) FROM public.seasons WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'categories', count(*) FROM public.categories WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'coach_category_assignments', count(*) FROM public.coach_category_assignments WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'players', count(*) FROM public.players WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'player_category_history', count(*) FROM public.player_category_history WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'training_sessions', count(*) FROM public.training_sessions WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'attendance_records', count(*) FROM public.attendance_records WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'player_evaluations', count(*) FROM public.player_evaluations WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'development_plans', count(*) FROM public.development_plans WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'matches', count(*) FROM public.matches WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'match_appearances', count(*) FROM public.match_appearances WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'parent_player_links', count(*) FROM public.parent_player_links WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'tournaments', count(*) FROM public.tournaments WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'tournament_players', count(*) FROM public.tournament_players WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'scoring_rule_versions', count(*) FROM public.scoring_rule_versions WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'event_discipline', count(*) FROM public.event_discipline WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'season_semesters', count(*) FROM public.season_semesters WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'semester_baselines', count(*) FROM public.semester_baselines WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'category_evaluation_frequency', count(*) FROM public.category_evaluation_frequency WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'periodic_player_evaluations', count(*) FROM public.periodic_player_evaluations WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'training_roster_revisions', count(*) FROM public.training_roster_revisions WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'training_roster_members', count(*) FROM public.training_roster_members WHERE school_id IN (SELECT id FROM demo)
  UNION ALL SELECT 'linked_auth_users', count(*) FROM auth.users a
    WHERE EXISTS (SELECT 1 FROM public.users u JOIN demo d ON d.id = u.school_id WHERE u.auth_user_id = a.id)
)
SELECT jsonb_build_object(
  'postgresql', current_setting('server_version'),
  'read_only', current_setting('transaction_read_only'),
  'application_migration_ledger_exists', to_regclass('public.schema_migrations') IS NOT NULL,
  'migration_ledger_status', (SELECT CASE WHEN present THEN 'present' ELSE 'absent' END
                              FROM migration_ledger),
  'migration_ledger_warning', (SELECT CASE WHEN NOT present THEN
    'Evidencija Supabase migracija nije dostupna. Ručno primijenjene migracije provjerite prema stvarnoj strukturi baze.'
  END FROM migration_ledger),
  -- CASE odgađa parsiranje fiksnog SELECT-a dok se ne potvrdi postojanje evidencije.
  'migrations', (SELECT CASE WHEN present THEN (
    SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb)
    FROM XMLTABLE('/table/row'
      PASSING pg_catalog.query_to_xml(
        'SELECT version FROM supabase_migrations.schema_migrations', false, false, ''
      )
      COLUMNS version text PATH 'version'
    )
  ) END FROM migration_ledger),
  'schema_access', (SELECT jsonb_agg(jsonb_build_object(
    'schema', n.nspname, 'owner', pg_get_userbyid(n.nspowner), 'acl', n.nspacl,
    'role', r.rolname, 'usage', has_schema_privilege(r.oid, n.oid, 'USAGE'),
    'create', has_schema_privilege(r.oid, n.oid, 'CREATE')) ORDER BY n.nspname, r.rolname)
    FROM pg_namespace n CROSS JOIN api_roles r
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%'),
  'api_roles', (SELECT jsonb_agg(to_jsonb(r) ORDER BY rolname) FROM api_roles r),
  'relations', (SELECT jsonb_agg(to_jsonb(r) || jsonb_build_object(
    'owner', pg_get_userbyid(r.relowner),
    'grants', (SELECT jsonb_agg(jsonb_build_object(
      'role', a.rolname,
      'privileges', ARRAY(SELECT privilege FROM unnest(
        CASE WHEN r.relkind = 'S' THEN ARRAY['USAGE','SELECT','UPDATE']
          ELSE ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] END
      ) AS item(privilege)
      WHERE CASE WHEN r.relkind = 'S' THEN has_sequence_privilege(a.oid, r.oid, privilege)
        ELSE has_table_privilege(a.oid, r.oid, privilege) END)
    ) ORDER BY a.rolname) FROM api_roles a)
  ) ORDER BY schema_name, name) FROM relations r),
  'columns', (SELECT jsonb_agg(jsonb_build_object(
    'relation_oid', a.attrelid, 'position', a.attnum, 'name', a.attname,
    'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull,
    'identity', a.attidentity, 'generated', a.attgenerated, 'has_default', a.atthasdef,
    'default_fingerprint', md5(pg_get_expr(d.adbin, d.adrelid)),
    'column_acl', a.attacl,
    'effective_column_grants', (SELECT jsonb_agg(jsonb_build_object('role', ar.rolname,
      'privileges', ARRAY(SELECT privilege FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS item(privilege)
        WHERE has_column_privilege(ar.oid, a.attrelid, a.attnum, privilege)))
      ORDER BY ar.rolname) FROM api_roles ar WHERE r.relkind <> 'S')
  ) ORDER BY a.attrelid, a.attnum)
    FROM pg_attribute a JOIN relations r ON r.oid = a.attrelid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped),
  'constraints', (SELECT jsonb_agg(jsonb_build_object(
    'name', k.conname, 'relation', k.conrelid::regclass::text,
    'referenced_relation', CASE WHEN k.confrelid <> 0 THEN k.confrelid::regclass::text END,
    'type', k.contype, 'columns', k.conkey, 'referenced_columns', k.confkey,
    'on_update', k.confupdtype, 'on_delete', k.confdeltype, 'match_type', k.confmatchtype,
    'validated', k.convalidated, 'deferrable', k.condeferrable, 'initially_deferred', k.condeferred,
    'definition_fingerprint', md5(pg_get_constraintdef(k.oid))
  ) ORDER BY k.conrelid, k.conname) FROM pg_constraint k
    WHERE k.conrelid IN (SELECT oid FROM relations) OR k.confrelid IN (SELECT oid FROM relations)),
  'indexes', (SELECT jsonb_agg(jsonb_build_object(
    'relation_oid', i.indrelid, 'name', c.relname, 'keys', i.indkey,
    'unique', i.indisunique, 'primary', i.indisprimary, 'valid', i.indisvalid,
    'partial', i.indpred IS NOT NULL, 'definition_fingerprint', md5(pg_get_indexdef(i.indexrelid))
  ) ORDER BY i.indrelid, c.relname) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    JOIN relations r ON r.oid = i.indrelid),
  'policies', (SELECT jsonb_agg(jsonb_build_object(
    'schema', p.schemaname, 'relation', p.tablename, 'name', p.policyname,
    'command', p.cmd, 'mode', p.permissive, 'roles', p.roles,
    'using_fingerprint', md5(p.qual), 'check_fingerprint', md5(p.with_check)
  ) ORDER BY p.schemaname, p.tablename, p.policyname) FROM pg_policies p
    JOIN relations r ON r.schema_name = p.schemaname AND r.name = p.tablename),
  'routines', (SELECT jsonb_agg(to_jsonb(f) || jsonb_build_object('owner', pg_get_userbyid(f.proowner),
    'execute_roles', ARRAY(SELECT a.rolname FROM api_roles a
                          WHERE has_function_privilege(a.oid, f.oid, 'EXECUTE') ORDER BY a.rolname))
    ORDER BY schema_name, proname, argument_type_oids) FROM routines f),
  'triggers', (SELECT jsonb_agg(jsonb_build_object(
    'relation_oid', t.tgrelid, 'name', t.tgname, 'enabled', t.tgenabled,
    'internal', t.tgisinternal, 'function_oid', t.tgfoid, 'type_mask', t.tgtype,
    'definition_fingerprint', md5(pg_get_triggerdef(t.oid))
  ) ORDER BY t.tgrelid, t.tgname) FROM pg_trigger t JOIN relations r ON r.oid = t.tgrelid),
  'event_triggers', (SELECT jsonb_agg(jsonb_build_object(
    'name', evtname, 'event', evtevent, 'tags', evttags, 'enabled', evtenabled,
    'function_oid', evtfoid, 'owner', pg_get_userbyid(evtowner)
  ) ORDER BY evtname) FROM pg_event_trigger),
  'identity_checks', jsonb_build_object(
    'app_users', (SELECT count(*) FROM public.users),
    'auth_users', (SELECT count(*) FROM auth.users),
    'missing_auth_id', (SELECT count(*) FROM public.users WHERE auth_user_id IS NULL),
    'dangling_auth_id', (SELECT count(*) FROM public.users u LEFT JOIN auth.users a ON a.id = u.auth_user_id
                        WHERE u.auth_user_id IS NOT NULL AND a.id IS NULL),
    'auth_without_app_user', (SELECT count(*) FROM auth.users a
                             WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.auth_user_id = a.id)),
    'linked_email_mismatch', (SELECT count(*) FROM public.users u JOIN auth.users a ON a.id = u.auth_user_id
                              WHERE lower(btrim(u.email)) IS DISTINCT FROM lower(btrim(a.email))),
    'linked_unconfirmed_email', (SELECT count(*) FROM public.users u JOIN auth.users a ON a.id = u.auth_user_id
                                WHERE a.email_confirmed_at IS NULL),
    'legacy_metadata_mismatch', (SELECT count(*) FROM public.users u JOIN auth.users a ON a.id = u.auth_user_id
      WHERE (a.raw_app_meta_data ->> 'school_id') IS DISTINCT FROM u.school_id::text
         OR (a.raw_app_meta_data ->> 'role') IS DISTINCT FROM u.role),
    'app_email_collision_groups', (SELECT count(*) FROM (
      SELECT 1 FROM public.users GROUP BY lower(btrim(email)) HAVING count(*) > 1) collisions),
    'auth_email_collision_groups', (SELECT count(*) FROM (
      SELECT 1 FROM auth.users WHERE nullif(btrim(email), '') IS NOT NULL
      GROUP BY lower(btrim(email)) HAVING count(*) > 1) collisions),
    'email_matches_other_auth_id', (SELECT count(*) FROM public.users u WHERE EXISTS (
      SELECT 1 FROM auth.users a WHERE lower(btrim(a.email)) = lower(btrim(u.email))
      AND a.id IS DISTINCT FROM u.auth_user_id)),
    'active_schools_without_effective_admin', (SELECT count(*) FROM public.schools s WHERE s.active AND NOT EXISTS (
      SELECT 1 FROM public.users u JOIN auth.users a ON a.id = u.auth_user_id
      WHERE u.school_id = s.id AND u.role = 'SCHOOL_ADMIN' AND u.active
        AND (a.banned_until IS NULL OR a.banned_until <= transaction_timestamp()))),
    'coach_link_scope_mismatch', (SELECT count(*) FROM public.coach_category_assignments x
      LEFT JOIN public.users u ON u.id = x.user_id LEFT JOIN public.categories c ON c.id = x.category_id
      WHERE u.school_id IS DISTINCT FROM x.school_id OR c.school_id IS DISTINCT FROM x.school_id),
    'coach_link_role_mismatch', (SELECT count(*) FROM public.coach_category_assignments x
      LEFT JOIN public.users u ON u.id = x.user_id WHERE u.role IS DISTINCT FROM x.assignment_role),
    'parent_link_scope_or_role_mismatch', (SELECT count(*) FROM public.parent_player_links x
      LEFT JOIN public.users u ON u.id = x.parent_user_id LEFT JOIN public.players p ON p.id = x.player_id
      WHERE u.school_id IS DISTINCT FROM x.school_id OR p.school_id IS DISTINCT FROM x.school_id
        OR u.role IS DISTINCT FROM 'PARENT')
  ),
  'nk_demo_identification', (SELECT jsonb_build_object(
    'candidate_count', candidate_count,
    'status', CASE candidate_count WHEN 0 THEN 'not_found' WHEN 1 THEN 'identified' ELSE 'ambiguous' END,
    'warning', CASE
      WHEN candidate_count = 0 THEN 'NK Demo nije pronađen prema punom nazivu, kratkom nazivu i oznaci is_demo.'
      WHEN candidate_count > 1 THEN 'Više škola odgovara kriterijima za NK Demo. Brojevi nisu prikazani.'
    END
  ) FROM demo_identification),
  'nk_demo', (SELECT CASE WHEN candidate_count = 1 THEN (
    SELECT jsonb_object_agg(name, total) FROM demo_scoped_counts
  ) END FROM demo_identification)
) AS multi_school_preconditions;

ROLLBACK;
