import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { accounts, makeManifest } from '../scripts/demo-school-data.ts';
import { makePackages, readIdentity } from '../scripts/generate-demo-school-sql.ts';

const id = (index: number) => `01234567-4321-4321-a000-${String(index).padStart(12, '0')}`;
const fixture = {
  version: 1, projectRef: 'abcdefghijklmnopqrst', date: '2026-12-11',
  schoolId: id(1), schoolFingerprint: '1'.repeat(32), initialSeasonId: id(2), seasonFingerprint: '2'.repeat(32),
  accounts: accounts.map((account, index) => ({ email: account.email, role: account.role, id: id(10 + index), authId: id(20 + index) })),
};
const after = (sql: string, before: string, subsequent: string) => {
  const offset = sql.indexOf(before);
  assert.ok(offset >= 0, before);
  assert.ok(sql.indexOf(subsequent, offset + before.length) >= 0, subsequent);
};

test('editor exports the full deterministic fixture bound to existing school, initial season and five accounts', async () => {
  const first = await makePackages(fixture);
  assert.deepEqual(await makePackages({ ...fixture, accounts: [...fixture.accounts].reverse() }), first);
  const oldFixture = makeManifest(fixture.date);
  for (const [table, rows] of Object.entries(first.manifest.tables)) {
    assert.equal(rows.length, oldFixture[table].length, table);
    assert.ok(rows.every(row => row.school_id === fixture.schoolId), table);
  }
  assert.equal(first.manifest.initialSeasonId, fixture.initialSeasonId);
  assert.equal(first.manifest.date, fixture.date);
  assert.equal(first.manifest.tables.training_roster_members.length, 1020);
  assert.equal(first.manifest.tables.matches.filter(row => row.status === 'completed' && !row.tournament_id).length, 17);
  assert.ok(first.manifest.tables.training_sessions.every(row => row.coach_id === fixture.accounts[1].id));
  assert.deepEqual(first.manifest.tables.parent_player_links.map(row => row.parent_user_id), [id(13), id(14)]);
  const other = await makePackages({ ...fixture, schoolId: id(3) });
  assert.notDeepEqual(other.manifest.tables.players.map(row => row.id), first.manifest.tables.players.map(row => row.id));
  for (const sql of [first.seed, first.remove]) {
    const encoded = /decode\('([A-Za-z0-9+/=\n]+)', 'base64'\)/.exec(sql)?.[1];
    assert.ok(encoded);
    const { tables, strings, ...identity } = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    assert.deepEqual({ ...identity, tables: undefined }, { ...first.manifest, tables: undefined });
    for (const [table, rows] of Object.entries(first.manifest.tables)) {
      const decoded = tables[table].rows.map((values: unknown[]) => Object.fromEntries(
        tables[table].columns.map((column: string, index: number) => {
          const value = values[index];
          return [column, value && typeof value === 'object' && 'string' in value
            ? strings[value.string as number] : value];
        }),
      ));
      const normalized = rows.map(row => Object.fromEntries(
        tables[table].columns.map((column: string) => [column, row[column] ?? null]),
      ));
      assert.deepEqual(decoded, normalized);
    }
    assert.ok(Buffer.byteLength(sql) < 1024 * 1024);
  }
});

test('export rejects unbound schools, identity changes, duplicate IDs and invalid operational dates', async () => {
  assert.throws(() => readIdentity({ ...fixture, schoolId: "invalid'; COMMIT;" }), /Nevaljan manifest/);
  assert.throws(() => readIdentity({ ...fixture, schoolId: fixture.initialSeasonId }), /različiti/);
  assert.throws(() => readIdentity({ ...fixture, accounts: fixture.accounts.slice(0, 4) }), /Nevaljan manifest/);
  assert.throws(() => readIdentity({ ...fixture, accounts: [{ ...fixture.accounts[0], role: 'SUPERADMIN' }, ...fixture.accounts.slice(1)] }),
    /Nedostaje potvrđen Auth identitet/);
  assert.throws(() => readIdentity({ ...fixture, accounts: [{ ...fixture.accounts[0], authId: null }, ...fixture.accounts.slice(1)] }),
    /Nedostaje potvrđen Auth identitet/);
  await assert.rejects(makePackages({ ...fixture, date: '2026-11-30' }), /Operativni datum/);
});

test('static package contract keeps guards before writes, rejects row drift, and preserves account and season anchors', async () => {
  const collection = await readFile(new URL('../scripts/collect-demo-school.sql', import.meta.url), 'utf8');
  assert.match(collection, /REPEATABLE READ READ ONLY/);
  assert.match(collection, /Europe\/Zagreb/);
  assert.doesNotMatch(collection, /\b(INSERT INTO|UPDATE public|DELETE FROM)\b/i);
  const { seed, remove, manifest } = await makePackages(fixture);
  const deletionOrder = [...manifest.orderedTables].reverse();
  assert.ok(deletionOrder.indexOf('training_roster_members') < deletionOrder.indexOf('training_roster_revisions'));
  assert.ok(deletionOrder.indexOf('semester_baselines') < deletionOrder.indexOf('player_evaluations'));
  assert.ok(deletionOrder.indexOf('player_evaluations') < deletionOrder.indexOf('training_sessions'));
  assert.ok(deletionOrder.indexOf('training_sessions') < deletionOrder.indexOf('categories'));
  assert.ok(!deletionOrder.includes('schools' as never));
  assert.ok(!deletionOrder.includes('users' as never));
  for (const sql of [seed, remove]) {
    assert.match(sql, /confirmation CONSTANT text := 'DRY_RUN'/);
    assert.match(sql, /pg_try_advisory_xact_lock/);
    after(sql, "SET LOCAL lock_timeout = '2s'", 'LOCK TABLE');
    after(sql, 'LOCK TABLE', 'Nesklad UUID-a ili identiteta škole');
    after(sql, 'objekt sheme izvan provjerenog skupa', 'INCLUDING INDEXES INCLUDING CONSTRAINTS');
    after(sql, 'INCLUDING INDEXES INCLUDING CONSTRAINTS', 'jsonb_populate_recordset');
    after(sql, 'Nesklad aplikacijskih ili Auth identiteta', 'UPDATE public.seasons SET is_current = false');
    after(sql, 'Ulazna veza izvan manifesta', 'DELETE FROM public.%I');
    after(sql, 'Izlazna veza izvan manifesta', 'DELETE FROM public.%I');
    after(sql, 'm.%I IS NULL OR to_jsonb(m) <> to_jsonb(r)', 'IF pass = 2 OR dry_run OR was_seeded');
    after(sql, 'IF pass = 2 OR dry_run OR was_seeded', 'UPDATE public.seasons SET is_current = false');
    after(sql, 'DELETE FROM public.%I', 'UPDATE public.seasons SET is_current = true');
    assert.match(sql, /WHERE r.school_id = \$1 AND %s AND to_jsonb\(r\) = to_jsonb\(m\)/);
    assert.match(sql, /array_position\(tab_order, info.table_name\) \* \(CASE WHEN action = 'SEED' THEN 1 ELSE -1 END\)/);
    assert.match(sql, /UPDATE public.schools SET is_demo = \(action = 'SEED'\) WHERE id = target/);
    assert.doesNotMatch(sql, /(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:auth\.|public\.users|public\.schools\s+WHERE)/i);
    assert.doesNotMatch(sql, /DISABLE TRIGGER|ALTER TABLE|TRUNCATE|__MANIFEST_B64__/i);
  }
});

// The package writes only manifest tables and the schools anchor. Identity
// tables can be locked and read without making their write triggers executable.
function demoWritableTriggers(sql: string, tables: string[]) {
  const writable = new Set([...tables, 'schools']);
  return [...sql.matchAll(/CREATE TRIGGER (\w+)\s+[^;]+?\bON public\.(\w+)\s+[^;]+?EXECUTE FUNCTION public\.(\w+)\(\)/g)]
    .filter(([, , relation]) => writable.has(relation));
}

test('all generated tables and required roster/evaluation triggers are present in checked-in migrations', async () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const filenames = (await readdir(dir)).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  const migrations = (await Promise.all(filenames.map(name => readFile(new URL(name, dir), 'utf8')))).join('\n');
  const { seed, manifest } = await makePackages(fixture);
  for (const table of manifest.orderedTables) {
    assert.match(migrations, new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?public\\.${table}\\s*\\(`, 'i'));
  }
  const triggers = demoWritableTriggers(migrations, manifest.orderedTables);
  assert.ok(triggers.some(([, name]) => name === 'validate_confirmed_training_attendance'));
  const fingerprints = /trigger_fingerprints CONSTANT jsonb := '([^']+)'/.exec(seed)?.[1];
  assert.ok(fingerprints);
  const knownFunctions = JSON.parse(fingerprints);
  for (const [, trigger, , routine] of triggers) {
    assert.match(knownFunctions[routine], /^[a-f0-9]{32}$/);
    if (trigger !== routine) assert.match(seed, new RegExp(`'${trigger}'`));
  }
  assert.match(seed, /ELSE t\.tgname/);
  const individualBody = [...migrations.matchAll(/CREATE (?:OR REPLACE )?FUNCTION public\.academy_lock_individual_write\(\)[^$]*\$\$([\s\S]*?)\$\$/g)].at(-1)?.[1];
  assert.ok(individualBody);
  assert.equal(knownFunctions.academy_lock_individual_write, createHash('md5').update(individualBody.trim()).digest('hex'));
  assert.match(migrations, /CREATE TRIGGER invalidate_changed_work_session_identity/);
  assert.doesNotMatch(seed, /'invalidate_changed_work_session_identity'/);
  assert.match(migrations, /training_roster_members[\s\S]+REFERENCES public.training_roster_revisions/);
});

test('previous command cannot open a live connection or invoke Auth even with a valid confirmation', () => {
  const project = fixture.projectRef;
  const legacySchool = 'c5ca9eb5-82f8-55cb-a15e-711d84094bd6';
  const env = {
    PATH: process.env.PATH, DEMO_SUPABASE_PROJECT_REF: project, SUPABASE_URL: `https://${project}.supabase.co`,
    DEMO_ADMIN_DATABASE_URL: `postgresql://postgres@db.${project}.supabase.co:5432/postgres`,
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
  };
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/remove-demo-school.ts',
    '--apply', `--confirm=${project}/${legacySchool}`, `--date=${fixture.date}`], { env, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /postojeće sučelje aplikacije/);
});

test('transaction test packages exercise the same mutation body with forced checks and two rollback boundaries', async () => {
  const { seed, remove, seedTransactionTest, removeTransactionTest } = await makePackages(fixture);
  for (const [normal, preview, action] of [
    [seed, seedTransactionTest, 'SEED'], [remove, removeTransactionTest, 'REMOVE'],
  ]) {
    assert.match(normal, /package_mode CONSTANT text := 'STANDARD'/);
    assert.match(normal, /\nCOMMIT;\n$/);
    assert.match(preview, /package_mode CONSTANT text := 'TRANSACTION_TEST'/);
    assert.match(preview, new RegExp(`action CONSTANT text := '${action}'`));
    assert.match(preview, /\nROLLBACK;\n$/);
    assert.doesNotMatch(preview, /^COMMIT;/m);
    assert.equal(preview.replace("package_mode CONSTANT text := 'TRANSACTION_TEST'", "package_mode CONSTANT text := 'STANDARD'")
      .replace(/\nROLLBACK;\n$/, '\nCOMMIT;\n'), normal);
    after(preview, 'TRANSACTION_TEST zahtijeva stvarnu promjenu', 'UPDATE public.seasons SET is_current = false');
    after(preview, 'DELETE FROM public.%I', 'SET CONSTRAINTS ALL IMMEDIATE');
    after(preview, 'SET CONSTRAINTS ALL IMMEDIATE', "RAISE EXCEPTION USING ERRCODE = 'PDT01'");
    after(preview, "EXCEPTION WHEN SQLSTATE 'PDT01'", 'ROLLBACK;');
  }
});

test('transaction test audits trigger source and blocks unknown side effects before staging or mutation', async () => {
  const { seedTransactionTest } = await makePackages(fixture);
  const fingerprints = /trigger_fingerprints CONSTANT jsonb := '([^']+)'/.exec(seedTransactionTest)?.[1];
  assert.ok(fingerprints);
  const audit = JSON.parse(fingerprints);
  for (const name of ['set_updated_at', 'capture_semester_baseline', 'validate_confirmed_training_attendance',
    'validate_periodic_assessment', 'validate_discipline_player']) assert.match(audit[name], /^[a-f0-9]{32}$/);
  for (const check of ['pg_event_trigger', 'trigger_fingerprints->>p.proname',
    "a.attidentity <> ''", 'nextval|setval', 'pg_opclass', 'pg_get_expr(k.conbin', 'objid']) {
    after(seedTransactionTest, check, 'CREATE TEMP TABLE demo_table_info');
  }
  assert.match(seedTransactionTest, /transaction_timeout', '65s'/);
  assert.match(seedTransactionTest, /statement_timeout = '60s'/);
  assert.match(seedTransactionTest, /idle_in_transaction_session_timeout = '5s'/);
});

test('transaction guard allows only the two audited Supabase event trigger definitions', async () => {
  const { seedTransactionTest, removeTransactionTest } = await makePackages(fixture);
  const ddl = '342e927ea51f4d25b391b616a2fd6b469763eccdd6609d22b1c95fffbd9aca30';
  const drop = '26c9c125ba24344f1b88fe0621887dd5b339531b980963f15c8f20e8a0143e3e';
  for (const sql of [seedTransactionTest, removeTransactionTest]) {
    const guard = /FROM pg_event_trigger e ([\s\S]*?)ORDER BY e\.evtname LIMIT 1;/.exec(sql)?.[1];
    assert.ok(guard);
    const entries = [...guard.matchAll(/\('([^']+)', '([^']+)', '([a-f0-9]{64})'\)/g)]
      .map(([, name, event, hash]) => [name, event, hash]);
    assert.deepEqual(entries, [
      ['pgrst_ddl_watch', 'ddl_command_end', ddl],
      ['pgrst_drop_watch', 'sql_drop', drop],
    ]);
    assert.match(guard, /p\.oid = e\.evtfoid/);
    const predicate = guard.split('AS audited(trigger_name, event_name, body_sha256)')[1];
    assert.deepEqual(predicate.trim().split(/\s+AND\s+/).map(part => part.replace(/\s+/g, ' ')), [
      'WHERE e.evtname = audited.trigger_name',
      'e.evtevent = audited.event_name',
      "e.evtenabled = 'O'",
      'e.evttags IS NULL',
      "n.nspname = 'extensions'",
      'p.proname = audited.trigger_name',
      "l.lanname = 'plpgsql'",
      "p.prokind = 'f'",
      'p.pronargs = 0',
      "p.prorettype = 'pg_catalog.event_trigger'::regtype",
      'NOT p.prosecdef',
      `p.proconfig IN (ARRAY['search_path=""'], ARRAY['search_path='])`,
      String.raw`encode(sha256(convert_to(btrim(replace(p.prosrc, chr(13) || chr(10), chr(10)), E' \t\n\r'), 'UTF8')), 'hex') = audited.body_sha256 )`,
    ]);
    after(sql, 'session_replication_role mora biti origin', 'FROM pg_event_trigger e');
    after(sql, 'nedopušten globalni okidač % (događaj %, funkcija %)', 'nedopuštena funkcija % aplikacijskog okidača');
    after(sql, 'nedopuštena funkcija % aplikacijskog okidača', 'CREATE TEMP TABLE demo_table_info');
  }
});

test('each application trigger keeps the function binding defined in the migrations', async () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const filenames = (await readdir(dir)).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  const migrations = (await Promise.all(filenames.map(name => readFile(new URL(name, dir), 'utf8')))).join('\n');
  const { seedTransactionTest, manifest } = await makePackages(fixture);
  const binding = /p\.proname <> CASE\s+([\s\S]*?)END\s+OR l\.lanname/.exec(seedTransactionTest)?.[1];
  assert.ok(binding);
  assert.match(binding, /WHEN t\.tgname = 'trg_' \|\| c\.relname \|\| '_updated_at' THEN 'set_updated_at'/);
  assert.match(binding, /ELSE t\.tgname/);
  const aliases = new Map<string, string>();
  for (const [, names, name, fn] of binding.matchAll(/WHEN t\.tgname (?:IN \(([^)]+)\)|= '(\w+)') THEN '(\w+)'/g)) {
    const triggers = names ? [...names.matchAll(/'(\w+)'/g)].map(([, trigger]) => trigger) : [name];
    for (const trigger of triggers) aliases.set(trigger, fn);
  }
  for (const [, trigger, , fn] of demoWritableTriggers(migrations, manifest.orderedTables)) {
    assert.equal(aliases.get(trigger) ?? trigger, fn, trigger);
  }
});

test('transaction guard checks table DDL and ignores the four extension-only Supabase triggers', async () => {
  const { seedTransactionTest, removeTransactionTest } = await makePackages(fixture);
  const production = [
    { name: 'pgrst_ddl_watch', event: 'ddl_command_end', tags: null },
    { name: 'pgrst_drop_watch', event: 'sql_drop', tags: null },
    { name: 'issue_graphql_placeholder', event: 'sql_drop', tags: ['DROP EXTENSION'] },
    { name: 'issue_pg_cron_access', event: 'ddl_command_end', tags: ['CREATE EXTENSION'] },
    { name: 'issue_pg_graphql_access', event: 'ddl_command_end', tags: ['CREATE EXTENSION'] },
    { name: 'issue_pg_net_access', event: 'ddl_command_end', tags: ['CREATE EXTENSION'] },
  ].map(trigger => ({ ...trigger, enabled: 'O' }));
  const items = (sql: string) => [...sql.matchAll(/'([^']+)'/g)].map(([, item]) => item);
  for (const sql of [seedTransactionTest, removeTransactionTest]) {
    const filter = /WHERE e\.evtenabled IN \(([^)]+)\)\s+AND e\.evtevent IN \(([^)]+)\)\s+(?:--[^\n]*\n\s*)*AND \(e\.evttags IS NULL OR e\.evttags && ARRAY\[([^\]]+)\]\)\s+AND NOT EXISTS \(/.exec(sql);
    assert.ok(filter);
    const [, modes, events, tags] = filter.map(items);
    assert.deepEqual(tags, ['CREATE TABLE', 'CREATE TABLE AS', 'CREATE INDEX', 'DROP TABLE']);
    type Trigger = (typeof production)[number];
    const relevant = (trigger: Trigger) => modes.includes(trigger.enabled) && events.includes(trigger.event)
      && (trigger.tags === null || trigger.tags.some(tag => tags.includes(tag)));
    assert.deepEqual(production.filter(relevant).map(trigger => trigger.name), ['pgrst_ddl_watch', 'pgrst_drop_watch']);

    // The four names are not exempted. If their metadata overlaps the package,
    // the trigger must be inspected just like any other relevant trigger.
    for (const trigger of production.slice(2)) {
      assert.ok(relevant({ ...trigger, tags: ['CREATE EXTENSION', 'CREATE TABLE'] }));
      assert.ok(relevant({ ...trigger, tags: null }));
      assert.doesNotMatch(sql, new RegExp(trigger.name));
    }
    for (const [event, registeredTags] of [
      ['ddl_command_start', ['CREATE TABLE']],
      ['ddl_command_end', ['CREATE TABLE AS']],
      ['ddl_command_end', ['CREATE INDEX']],
      ['sql_drop', ['DROP TABLE']],
      ['table_rewrite', null],
    ] as const) {
      assert.ok(relevant({ name: 'unknown', enabled: 'A', event, tags: registeredTags ? [...registeredTags] : null }));
    }
    assert.ok(!relevant({ ...production[0], enabled: 'D' }));
    assert.ok(!relevant({ ...production[0], enabled: 'R' }));
    const ddl = /^\s*(?:EXECUTE format\(')?((?:CREATE|ALTER|DROP|TRUNCATE|COMMENT|GRANT|REVOKE) [^\n]+)/gm;
    assert.deepEqual([...sql.matchAll(ddl)].map(([, statement]) => statement.split(' (')[0]), [
      'CREATE TEMP TABLE demo_table_info',
      'CREATE TEMP TABLE %I',
      'CREATE TEMP TABLE demo_editor_report ON COMMIT DROP AS',
    ]);
  }
});
