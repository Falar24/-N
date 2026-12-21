-- __ACTION__ / project __PROJECT_REF__ / school __SCHOOL_UUID__
-- In Supabase Dashboard verify the project reference above. Run this entire file.
-- Standard files default to DRY_RUN. Dedicated TRANSACTION_TEST files always roll back.
-- To apply a standard file, set confirmation to __PROJECT_REF__/__SCHOOL_UUID__/__ACTION__.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '60s';
SET LOCAL idle_in_transaction_session_timeout = '5s';
DO $timeouts$
BEGIN
  IF current_setting('server_version_num')::int >= 170000 THEN
    PERFORM set_config('transaction_timeout', '65s', true);
  END IF;
END
$timeouts$;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL search_path = pg_catalog, public;
DO $demo$
DECLARE
  confirmation CONSTANT text := 'DRY_RUN';
  action CONSTANT text := '__ACTION__';
  package_mode CONSTANT text := '__PACKAGE_MODE__';
  trigger_fingerprints CONSTANT jsonb := '__TRIGGER_FINGERPRINTS__';
  transaction_test CONSTANT boolean := package_mode = 'TRANSACTION_TEST';
  manifest CONSTANT jsonb := convert_from(decode('__MANIFEST_B64__', 'base64'), 'UTF8')::jsonb;
  target CONSTANT uuid := (manifest->>'schoolId')::uuid;
  original_season CONSTANT uuid := (manifest->>'initialSeasonId')::uuid;
  operation_date CONSTANT date := (manifest->>'date')::date;
  tab_order text[];
  table_name text;
  relation record;
  rejected_trigger record;
  field record;
  fk record;
  rows_json jsonb;
  fields text[];
  columns_sql text;
  input_columns text;
  keys_sql text;
  first_key text;
  predicate text;
  from_relation text;
  expected_rows int;
  actual_rows int;
  unexpected_rows int;
  changed_rows int;
  current_marker boolean;
  original_current boolean;
  was_seeded boolean;
  expected_seeded boolean;
  pass int;
  dry_run boolean := NOT transaction_test AND confirmation = 'DRY_RUN';
  counts jsonb := '{}';
BEGIN
  IF NOT dry_run AND NOT transaction_test AND confirmation <> concat(manifest->>'projectRef', '/', target, '/', action) THEN
    RAISE EXCEPTION 'Potvrda ne odgovara projektu, školi i postupku.';
  END IF;
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolbypassrls OR rolsuper)
  ) THEN
    RAISE EXCEPTION 'Potreban je postojeći administrativni SQL Editor pod korisnikom postgres.';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('football-demo-school/' || target, 0)) THEN
    RAISE EXCEPTION 'Drugi paket obrađuje istu školu.';
  END IF;
  SELECT array_agg(value ORDER BY ord) INTO tab_order
  FROM jsonb_array_elements_text(manifest->'orderedTables') WITH ORDINALITY AS t(value, ord);

  -- Lock known parent tables before inspecting FK edges. New FK DDL against
  -- these parents then has to wait. Both phases use a fixed lexical order.
  FOR table_name IN
    SELECT name FROM unnest(tab_order || ARRAY['schools', 'users']) AS t(name) ORDER BY name COLLATE "C"
  LOOP
    EXECUTE format('LOCK TABLE ONLY public.%I IN SHARE ROW EXCLUSIVE MODE', table_name);
  END LOOP;
  FOR relation IN
    SELECT n.nspname AS ns, c.relname AS rel
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname, c.relname) = ('auth', 'users')
       OR (n.nspname = 'public' AND c.relkind IN ('r','p') AND EXISTS (
         SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'school_id' AND NOT a.attisdropped))
       OR c.oid IN (
         SELECT conrelid FROM pg_constraint k JOIN pg_class p ON p.oid = k.confrelid
         JOIN pg_namespace pn ON pn.oid = p.relnamespace
         WHERE k.contype = 'f' AND pn.nspname = 'public' AND p.relname = ANY(tab_order || ARRAY['schools','users']))
    ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
  LOOP
    EXECUTE format('LOCK TABLE %I.%I IN SHARE MODE', relation.ns, relation.rel);
  END LOOP;

  SELECT s.is_demo INTO current_marker FROM public.schools s
  WHERE s.id = target AND s.name = 'NK Demo – demonstracijska škola' AND s.short_name = 'NK Demo'
    AND md5((to_jsonb(s) - ARRAY['updated_at', 'is_demo'])::text) = manifest->>'schoolFingerprint';
  IF NOT FOUND OR EXISTS (
    SELECT 1 FROM public.schools WHERE lower(name) = lower('NK Demo – demonstracijska škola') AND id <> target
  ) THEN
    RAISE EXCEPTION 'Nesklad UUID-a ili identiteta škole.';
  END IF;
  SELECT s.is_current INTO original_current FROM public.seasons s
  WHERE s.id = original_season AND s.school_id = target AND s.name = '2026/27'
    AND s.start_date = DATE '2026-08-01' AND s.end_date = DATE '2027-06-30' AND s.active
    AND md5((to_jsonb(s) - ARRAY['updated_at', 'is_current'])::text) = manifest->>'seasonFingerprint';
  IF NOT FOUND OR original_current IS DISTINCT FROM (NOT current_marker) THEN
    RAISE EXCEPTION 'Nesklad početne sezone ili oznake demonstracijske škole.';
  END IF;
  was_seeded := current_marker;
  IF transaction_test AND was_seeded = (action = 'SEED') THEN
    RAISE EXCEPTION 'TRANSACTION_TEST zahtijeva stvarnu promjenu: SEED na praznom ili REMOVE na popunjenom skupu.';
  END IF;

  IF (SELECT count(*) FROM public.users WHERE school_id = target) <> 5 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(manifest->'accounts') AS m(id uuid, "authId" uuid, email text, role text)
    LEFT JOIN public.users u ON u.id = m.id AND u.school_id = target AND u.email = m.email
      AND u.role = m.role AND u.auth_user_id = m."authId" AND u.active AND NOT u.is_demo
    LEFT JOIN auth.users a ON a.id = m."authId" AND a.email = m.email
      AND a.raw_app_meta_data->>'school_id' = target::text AND a.raw_app_meta_data->>'role' = m.role
    WHERE u.id IS NULL OR a.id IS NULL
  ) OR EXISTS (
    SELECT 1 FROM auth.users a
    WHERE (a.raw_app_meta_data->>'school_id' = target::text OR lower(a.email) IN (
      SELECT value->>'email' FROM jsonb_array_elements(manifest->'accounts')))
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(manifest->'accounts') m WHERE m->>'authId' = a.id::text)
  ) THEN
    RAISE EXCEPTION 'Nesklad aplikacijskih ili Auth identiteta.';
  END IF;

  -- Reject unknown table shapes/triggers before any application writes.
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools','users'])
      AND (c.relkind <> 'r' OR EXISTS (
        SELECT 1 FROM pg_inherits i WHERE i.inhrelid = c.oid OR i.inhparent = c.oid))
  ) OR EXISTS (
    SELECT 1 FROM pg_rules r WHERE r.schemaname = 'public' AND r.tablename = ANY(tab_order || ARRAY['schools'])
  ) THEN
    RAISE EXCEPTION 'Neočekivana struktura ili pravilo tablice.';
  END IF;

  SELECT c.relname AS table_name, t.tgname AS trigger_name, t.tgfoid::regprocedure AS function_name
  INTO rejected_trigger
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools']) AND NOT t.tgisinternal
    AND (
      t.tgenabled NOT IN ('O', 'A') OR p.pronamespace <> 'public'::regnamespace
      OR (t.tgtype & 8) <> 0 OR t.tgname NOT IN (
        'trg_' || c.relname || '_updated_at', 'validate_confirmed_training_attendance',
        'validate_periodic_assessment', 'zz_protect_assessed_semester_dates', 'validate_semester_dates',
        'protect_semester_season_dates', 'capture_semester_baseline', 'protect_baseline_training_date',
        'validate_training_evaluation', 'validate_discipline_scope', 'protect_evaluation_ratings',
        'protect_training_ratings', 'validate_tournament_invitation', 'validate_event_evaluation',
        'tournament_team', 'legacy_tournament_match', 'legacy_tournament_evaluation',
        'validate_tournament_match', 'validate_tournament_dates', 'validate_scoped_match_appearance')
    )
  ORDER BY c.relname, t.tgname LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Nedopušten aplikacijski okidač public.%.% (funkcija %).',
      rejected_trigger.table_name, rejected_trigger.trigger_name, rejected_trigger.function_name;
  END IF;

  IF transaction_test THEN
    IF current_setting('session_replication_role') <> 'origin' THEN
      RAISE EXCEPTION 'TRANSACTION_TEST: session_replication_role mora biti origin (trenutno %).',
        current_setting('session_replication_role');
    END IF;

    -- Exact bodies from Supabase migration 20260923021047_update_pgrst_watch_triggers.sql,
    -- revision bb85cc1da273b495b72a97d8f4e7f669b1fecfea of supabase/postgres.
    -- They read event catalogs and only send transactional NOTIFY messages.
    SELECT e.evtname AS trigger_name, e.evtevent AS event_name, e.evtfoid::regprocedure AS function_name
    INTO rejected_trigger
    FROM pg_event_trigger e JOIN pg_proc p ON p.oid = e.evtfoid
    JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
    WHERE e.evtenabled IN ('O', 'A')
      AND e.evtevent IN ('ddl_command_start', 'ddl_command_end', 'sql_drop', 'table_rewrite')
      -- Staging uses CREATE TABLE and CREATE TABLE AS. Include index creation
      -- from inline keys/LIKE and DROP TABLE for temporary-table cleanup.
      AND (e.evttags IS NULL OR e.evttags && ARRAY['CREATE TABLE', 'CREATE TABLE AS', 'CREATE INDEX', 'DROP TABLE'])
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES
          ('pgrst_ddl_watch', 'ddl_command_end', '342e927ea51f4d25b391b616a2fd6b469763eccdd6609d22b1c95fffbd9aca30'),
          ('pgrst_drop_watch', 'sql_drop', '26c9c125ba24344f1b88fe0621887dd5b339531b980963f15c8f20e8a0143e3e')
        ) AS audited(trigger_name, event_name, body_sha256)
        WHERE e.evtname = audited.trigger_name AND e.evtevent = audited.event_name
          AND e.evtenabled = 'O' AND e.evttags IS NULL
          AND n.nspname = 'extensions' AND p.proname = audited.trigger_name
          AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.pronargs = 0
          AND p.prorettype = 'pg_catalog.event_trigger'::regtype AND NOT p.prosecdef
          AND p.proconfig IN (ARRAY['search_path=""'], ARRAY['search_path='])
          AND encode(sha256(convert_to(btrim(replace(p.prosrc, chr(13) || chr(10), chr(10)), E' \t\n\r'),
            'UTF8')), 'hex') = audited.body_sha256
      )
    ORDER BY e.evtname LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'TRANSACTION_TEST: nedopušten globalni okidač % (događaj %, funkcija %).',
        rejected_trigger.trigger_name, rejected_trigger.event_name, rejected_trigger.function_name;
    END IF;

    SELECT c.relname AS table_name, t.tgname AS trigger_name, t.tgfoid::regprocedure AS function_name
    INTO rejected_trigger
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools']) AND NOT t.tgisinternal
      AND (
        p.proname <> CASE
          WHEN t.tgname = 'trg_' || c.relname || '_updated_at' THEN 'set_updated_at'
          WHEN t.tgname IN ('validate_tournament_invitation', 'validate_event_evaluation') THEN 'validate_match_event_player'
          WHEN t.tgname = 'tournament_team' THEN 'check_tournament_team'
          WHEN t.tgname IN ('legacy_tournament_match', 'legacy_tournament_evaluation') THEN 'check_legacy_tournament_event'
          WHEN t.tgname IN ('validate_training_evaluation', 'validate_discipline_scope') THEN 'validate_discipline_player'
          WHEN t.tgname IN ('protect_evaluation_ratings', 'protect_training_ratings') THEN 'protect_server_sports_ratings'
          WHEN t.tgname = 'zz_protect_assessed_semester_dates' THEN 'protect_assessed_semester_dates'
          ELSE t.tgname
        END
        OR l.lanname <> 'plpgsql' OR EXISTS (
          SELECT 1 FROM unnest(p.proconfig) AS config(value)
          WHERE replace(config.value, '"', '') <> 'search_path='
        )
        OR md5(btrim(replace(p.prosrc, chr(13) || chr(10), chr(10)), E' \t\n\r'))
          IS DISTINCT FROM trigger_fingerprints->>p.proname
        OR t.tgqual IS NOT NULL OR t.tgnargs <> 0
      )
    ORDER BY c.relname, t.tgname LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'TRANSACTION_TEST: nedopuštena funkcija % aplikacijskog okidača public.%.%.',
        rejected_trigger.function_name, rejected_trigger.table_name, rejected_trigger.trigger_name;
    END IF;
  END IF;

  -- Staging copies and evaluates defaults, generated expressions, checks and indexes.
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_type t ON t.oid = a.atttypid
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools'])
      AND (t.typnamespace <> 'pg_catalog'::regnamespace OR t.typtype = 'd' OR a.attidentity <> '')
  ) OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attrdef d ON d.adrelid = c.oid
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools'])
      AND pg_get_expr(d.adbin, d.adrelid) ~* '\m(nextval|setval)\M'
  ) OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL (
      SELECT pg_get_expr(d.adbin, d.adrelid) AS body FROM pg_attrdef d WHERE d.adrelid = c.oid
      UNION ALL
      SELECT pg_get_expr(k.conbin, k.conrelid) FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'c'
      UNION ALL
      SELECT pg_get_expr(i.indexprs, i.indrelid) FROM pg_index i WHERE i.indrelid = c.oid
      UNION ALL
      SELECT pg_get_expr(i.indpred, i.indrelid) FROM pg_index i WHERE i.indrelid = c.oid
    ) expressions
    CROSS JOIN LATERAL regexp_matches(expressions.body, '\m([a-z_][a-z_0-9]*)[[:space:]]*\(', 'gi') AS call(parts)
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools'])
      AND lower(call.parts[1]) NOT IN (
        'and', 'or', 'not', 'in', 'any', 'all', 'when', 'then', 'else', 'numeric', 'coalesce', 'mod', 'lower',
        'now', 'gen_random_uuid', 'length', 'char_length', 'btrim', 'jsonb_typeof', 'num_nonnulls'
      )
  ) OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_depend d ON
      (d.classid = 'pg_constraint'::regclass AND d.objid IN (SELECT oid FROM pg_constraint WHERE conrelid = c.oid AND contype = 'c'))
      OR (d.classid = 'pg_attrdef'::regclass AND d.objid IN (SELECT oid FROM pg_attrdef WHERE adrelid = c.oid))
      OR (d.classid = 'pg_class'::regclass AND d.objid IN (SELECT indexrelid FROM pg_index WHERE indrelid = c.oid))
    WHERE n.nspname = 'public' AND c.relname = ANY(tab_order || ARRAY['schools'])
      AND (
        (d.refclassid = 'pg_proc'::regclass AND EXISTS (
          SELECT 1 FROM pg_proc p WHERE p.oid = d.refobjid AND p.pronamespace <> 'pg_catalog'::regnamespace))
        OR (d.refclassid = 'pg_operator'::regclass AND EXISTS (
          SELECT 1 FROM pg_operator o WHERE o.oid = d.refobjid AND o.oprnamespace <> 'pg_catalog'::regnamespace))
        OR (d.refclassid = 'pg_opclass'::regclass AND EXISTS (
          SELECT 1 FROM pg_opclass o WHERE o.oid = d.refobjid AND o.opcnamespace <> 'pg_catalog'::regnamespace))
      )
  ) THEN
    RAISE EXCEPTION 'Paket je zaustavljen: objekt sheme izvan provjerenog skupa može imati nuspojave.';
  END IF;

  CREATE TEMP TABLE demo_table_info (
    table_name text PRIMARY KEY, columns_sql text, keys_sql text, first_key text, expected_rows int
  ) ON COMMIT DROP;

  -- Materialize typed expected rows, including known defaults and generated columns.
  FOREACH table_name IN ARRAY tab_order LOOP
    SELECT jsonb_agg(decoded.row_data ORDER BY r.pos) INTO rows_json
    FROM jsonb_array_elements(manifest->'tables'->table_name->'rows') WITH ORDINALITY AS r(row_values, pos)
    CROSS JOIN LATERAL (
      SELECT jsonb_object_agg(c.column_name, CASE WHEN jsonb_typeof(v.value) = 'object'
        THEN manifest->'strings'->((v.value->>'string')::int) ELSE v.value END) AS row_data
      FROM jsonb_array_elements_text(manifest->'tables'->table_name->'columns') WITH ORDINALITY AS c(column_name, pos)
      JOIN jsonb_array_elements(r.row_values) WITH ORDINALITY AS v(value, pos) USING (pos)
    ) decoded;
    SELECT array_agg(DISTINCT key ORDER BY key) INTO fields
    FROM jsonb_array_elements(rows_json) AS r(row_data)
    CROSS JOIN LATERAL jsonb_object_keys(r.row_data) AS j(key);
    expected_rows := jsonb_array_length(rows_json);
    columns_sql := '';
    FOR field IN
      SELECT a.attname AS name, a.attgenerated AS generated, a.attidentity AS identity,
        pg_get_expr(d.adbin, d.adrelid) AS expression
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = format('public.%I', table_name)::regclass AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum
    LOOP
      IF transaction_test AND table_name = 'semester_baselines'
        AND field.expression IS NOT NULL AND field.expression <> '''[]''::jsonb' THEN
        RAISE EXCEPTION 'TRANSACTION_TEST: neočekivana zadana vrijednost početne procjene.';
      END IF;
      IF field.identity <> '' THEN RAISE EXCEPTION 'Neočekivani identity stupac %.%', table_name, field.name; END IF;
      IF field.generated <> '' THEN
        IF NOT ((table_name = 'periodic_player_evaluations' AND field.name = 'overall_rating')
          OR (table_name = 'event_discipline' AND field.name IN ('training_id','match_id','tournament_id'))) THEN
          RAISE EXCEPTION 'Neočekivani generirani stupac %.%', table_name, field.name;
        END IF;
        CONTINUE;
      END IF;
      columns_sql := concat_ws(', ', nullif(columns_sql, ''), quote_ident(field.name));
      IF field.name IN ('created_at', 'updated_at', 'changed_at') THEN
        fields := array_append(fields, field.name);
        SELECT jsonb_agg(row_data || jsonb_build_object(field.name, operation_date || 'T00:00:00Z'))
        INTO rows_json FROM jsonb_array_elements(rows_json) AS r(row_data);
      ELSIF field.expression IS NOT NULL AND NOT (field.name = ANY(fields))
        AND field.expression !~ '^(true|false|-?[0-9]+|''''::text|''\{\}''::text\[\]|''\[\]''::jsonb|''parent''::text)$' THEN
        RAISE EXCEPTION 'Neočekivana zadana vrijednost %.%', table_name, field.name;
      END IF;
    END LOOP;

    SELECT string_agg(format('r.%1$I = m.%1$I', a.attname), ' AND ' ORDER BY k.ord),
           (array_agg(a.attname ORDER BY k.ord))[1] INTO keys_sql, first_key
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = format('public.%I', table_name)::regclass AND c.contype = 'p';
    IF keys_sql IS NULL THEN RAISE EXCEPTION 'Nedostaje primarni ključ: %', table_name; END IF;
    SELECT string_agg(quote_ident(name), ', ' ORDER BY name) INTO input_columns
    FROM (SELECT DISTINCT unnest(fields) AS name) f;
    EXECUTE format('CREATE TEMP TABLE %I (LIKE public.%I INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING INDEXES INCLUDING CONSTRAINTS) ON COMMIT DROP',
      'demo_' || table_name, table_name);
    EXECUTE format('INSERT INTO pg_temp.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1)',
      'demo_' || table_name, input_columns, input_columns, table_name) USING rows_json;
    INSERT INTO pg_temp.demo_table_info VALUES (table_name, columns_sql, keys_sql, first_key, expected_rows);
  END LOOP;

  -- Check every scoped application table, including ones outside the manifest.
  FOR relation IN
    SELECT c.relname AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'school_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relname <> 'users'
      AND NOT c.relname = ANY(tab_order)
    ORDER BY c.relname COLLATE "C"
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE school_id::text = $1::text', relation.rel)
    INTO actual_rows USING target;
    IF actual_rows <> 0 THEN RAISE EXCEPTION 'Zapisi izvan manifesta u %, broj %.', relation.rel, actual_rows; END IF;
  END LOOP;

  -- Inbound edges can cascade into another school. Check against the expected
  -- parent keys, including composite keys and foreign schemas.
  FOR fk IN
    SELECT cn.nspname AS child_schema, c.relname AS child, pn.nspname AS parent_schema, p.relname AS parent,
           string_agg(format('c.%I = p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.ord) AS joined,
           string_agg(format('c.%I IS NOT NULL', ca.attname), ' AND ' ORDER BY k.ord) AS populated
    FROM pg_constraint f
    JOIN pg_class c ON c.oid = f.conrelid JOIN pg_namespace cn ON cn.oid = c.relnamespace
    JOIN pg_class p ON p.oid = f.confrelid JOIN pg_namespace pn ON pn.oid = p.relnamespace
    CROSS JOIN LATERAL unnest(f.conkey, f.confkey) WITH ORDINALITY AS k(ck, pk, ord)
    JOIN pg_attribute ca ON ca.attrelid = c.oid AND ca.attnum = k.ck
    JOIN pg_attribute pa ON pa.attrelid = p.oid AND pa.attnum = k.pk
    WHERE f.contype = 'f'
      AND ((pn.nspname = 'public' AND p.relname = ANY(tab_order || ARRAY['schools','users']))
        OR (cn.nspname = 'public' AND c.relname = ANY(tab_order)))
    GROUP BY f.oid, cn.nspname, c.relname, pn.nspname, p.relname
  LOOP
    IF fk.parent_schema = 'public' AND fk.parent = ANY(tab_order) THEN
      predicate := '';
      IF fk.child_schema = 'public' AND fk.child = ANY(tab_order) THEN
        SELECT format('WHERE NOT EXISTS (SELECT 1 FROM pg_temp.%I m WHERE %s)',
          'demo_' || fk.child, replace(info.keys_sql, 'r.', 'c.')) INTO predicate
        FROM pg_temp.demo_table_info info WHERE info.table_name = fk.child;
      END IF;
      EXECUTE format('SELECT count(*) FROM %I.%I c JOIN pg_temp.%I p ON %s %s',
        fk.child_schema, fk.child, 'demo_' || fk.parent, fk.joined, predicate) INTO actual_rows;
      IF actual_rows <> 0 THEN
        RAISE EXCEPTION 'Ulazna veza izvan manifesta %.% → %, broj %.', fk.child_schema, fk.child, fk.parent, actual_rows;
      END IF;
    END IF;
    IF fk.parent_schema = 'public' AND fk.parent IN ('schools', 'users', 'seasons') THEN
      -- Existing identities are preserved, but foreign-school references to them
      -- make this school unsuitable as an isolated demo tenant.
      predicate := CASE WHEN fk.child_schema = 'public' AND fk.child = ANY(tab_order || ARRAY['users'])
        THEN 'AND c.school_id IS DISTINCT FROM $1' ELSE '' END;
      from_relation := CASE WHEN fk.parent = 'users'
        THEN '(SELECT * FROM public.users WHERE school_id = $1) p'
        WHEN fk.parent = 'seasons' THEN '(SELECT * FROM public.seasons WHERE id = $2 AND school_id = $1) p'
        ELSE '(SELECT * FROM public.schools WHERE id = $1) p' END;
      EXECUTE format('SELECT count(*) FROM %I.%I c JOIN %s ON %s WHERE true %s',
        fk.child_schema, fk.child, from_relation, fk.joined, predicate)
        INTO actual_rows USING target, original_season;
      IF actual_rows <> 0 THEN
        RAISE EXCEPTION 'Veza izvan škole %.% → %, broj %.', fk.child_schema, fk.child, fk.parent, actual_rows;
      END IF;
    END IF;
    IF fk.child_schema = 'public' AND fk.child = ANY(tab_order) THEN
      from_relation := NULL;
      IF fk.parent_schema = 'public' AND fk.parent = ANY(tab_order) THEN
        from_relation := format('pg_temp.%I p', 'demo_' || fk.parent);
      ELSIF fk.parent_schema = 'public' AND fk.parent = 'schools' THEN
        from_relation := '(SELECT * FROM public.schools WHERE id = $1) p';
      ELSIF fk.parent_schema = 'public' AND fk.parent = 'users' THEN
        from_relation := '(SELECT * FROM public.users WHERE school_id = $1) p';
      END IF;
      predicate := CASE WHEN from_relation IS NULL THEN '' ELSE
        format('AND NOT EXISTS (SELECT 1 FROM %s WHERE %s)', from_relation, fk.joined) END;
      EXECUTE format('SELECT count(*) FROM pg_temp.%I c WHERE %s %s',
        'demo_' || fk.child, fk.populated, predicate) INTO actual_rows USING target;
      IF actual_rows <> 0 THEN
        RAISE EXCEPTION 'Izlazna veza izvan manifesta % → %.%, broj %.', fk.child, fk.parent_schema, fk.parent, actual_rows;
      END IF;
    END IF;
  END LOOP;

  -- Keep business changes inside a savepoint even if only the DO statement is selected.
  BEGIN
    FOR pass IN 1..2 LOOP
      expected_seeded := CASE WHEN pass = 1 THEN was_seeded ELSE action = 'SEED' END;
      FOR relation IN SELECT info.* FROM pg_temp.demo_table_info info ORDER BY info.table_name COLLATE "C" LOOP
        predicate := CASE WHEN relation.table_name = 'seasons' THEN '(r.school_id = $1 AND r.id <> $2)' ELSE 'r.school_id = $1' END;
        EXECUTE format(
          'SELECT count(*), count(*) FILTER (WHERE m.%I IS NULL OR to_jsonb(m) <> to_jsonb(r))
           FROM public.%I r LEFT JOIN pg_temp.%I m ON %s WHERE %s OR m.%I IS NOT NULL',
          relation.first_key, relation.table_name, 'demo_' || relation.table_name,
          relation.keys_sql, predicate, relation.first_key)
          INTO actual_rows, unexpected_rows USING target, original_season;
        counts := counts || jsonb_build_object(relation.table_name, actual_rows);
        IF unexpected_rows <> 0 OR actual_rows <> (CASE WHEN expected_seeded THEN relation.expected_rows ELSE 0 END) THEN
          RAISE EXCEPTION 'Nesklad manifesta za % (pronađeno %, izvan manifesta ili izmijenjeno %).',
            relation.table_name, actual_rows, unexpected_rows;
        END IF;
      END LOOP;
      IF pass = 2 OR dry_run OR was_seeded = (action = 'SEED') THEN EXIT; END IF;

      IF action = 'SEED' THEN
        UPDATE public.seasons SET is_current = false WHERE id = original_season AND school_id = target AND is_current;
        IF NOT FOUND THEN RAISE EXCEPTION 'Početna sezona više nije tekuća.'; END IF;
      END IF;
      FOR relation IN
        SELECT info.* FROM pg_temp.demo_table_info info
        ORDER BY array_position(tab_order, info.table_name) * (CASE WHEN action = 'SEED' THEN 1 ELSE -1 END)
      LOOP
        IF action = 'SEED' THEN
          IF relation.table_name = 'semester_baselines' THEN CONTINUE; END IF; -- Captured by migration 0008.
          EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM pg_temp.%I',
            relation.table_name, relation.columns_sql, relation.columns_sql, 'demo_' || relation.table_name);
        ELSE
          EXECUTE format('DELETE FROM public.%I r USING pg_temp.%I m
            WHERE r.school_id = $1 AND %s AND to_jsonb(r) = to_jsonb(m)',
            relation.table_name, 'demo_' || relation.table_name, relation.keys_sql) USING target;
        END IF;
        GET DIAGNOSTICS changed_rows = ROW_COUNT;
        IF changed_rows <> relation.expected_rows THEN RAISE EXCEPTION 'Nepotpuna izmjena: %.', relation.table_name; END IF;
      END LOOP;
      IF action = 'REMOVE' THEN
        UPDATE public.seasons SET is_current = true WHERE id = original_season AND school_id = target AND NOT is_current;
        IF NOT FOUND THEN RAISE EXCEPTION 'Vraćanje početne sezone nije uspjelo.'; END IF;
      END IF;
      UPDATE public.schools SET is_demo = (action = 'SEED') WHERE id = target AND is_demo = was_seeded;
      IF NOT FOUND OR NOT EXISTS (
        SELECT 1 FROM public.schools s WHERE s.id = target AND s.is_demo = (action = 'SEED')
          AND md5((to_jsonb(s) - ARRAY['updated_at', 'is_demo'])::text) = manifest->>'schoolFingerprint'
      ) OR NOT EXISTS (
        SELECT 1 FROM public.seasons s WHERE s.id = original_season AND s.school_id = target
          AND s.is_current = (action = 'REMOVE')
          AND md5((to_jsonb(s) - ARRAY['updated_at', 'is_current'])::text) = manifest->>'seasonFingerprint'
      ) THEN
        RAISE EXCEPTION 'Nesklad nakon izmjene oznake škole i početne sezone.';
      END IF;
      SET CONSTRAINTS ALL IMMEDIATE;
    END LOOP;
    IF transaction_test THEN
      RAISE EXCEPTION USING ERRCODE = 'PDT01', MESSAGE = 'Poništenje uspješnog transakcijskog testa.';
    END IF;
  EXCEPTION WHEN SQLSTATE 'PDT01' THEN
    IF NOT transaction_test THEN RAISE; END IF;
  END;
  CREATE TEMP TABLE demo_editor_report ON COMMIT DROP AS
    SELECT action AS operation, package_mode AS mode, dry_run AS preview,
      transaction_test AS rollback_expected, was_seeded AS initially_seeded,
      CASE WHEN dry_run THEN false ELSE was_seeded <> (action = 'SEED') END AS changes_exercised,
      tab AS table_name, jsonb_array_length(manifest->'tables'->tab->'rows') AS planned,
      (counts->>tab)::int AS found
    FROM unnest(tab_order) AS item(tab);
  RAISE NOTICE '%, dry-run %, zapisi po tablicama: %', action, dry_run, counts;
END
$demo$;
SELECT * FROM pg_temp.demo_editor_report ORDER BY table_name;
__END_TRANSACTION__;
