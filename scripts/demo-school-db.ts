import type { Client } from 'pg';
import { accounts, schoolId, schoolName, type DemoRow, type Manifest } from './demo-school-data.ts';

export const order = [
  'schools', 'users', 'seasons', 'categories', 'season_semesters', 'category_evaluation_frequency',
  'coach_category_assignments', 'players', 'player_category_history', 'parent_player_links', 'development_plans',
  'training_sessions', 'training_roster_revisions', 'training_roster_members', 'attendance_records',
  'tournaments', 'tournament_players', 'matches', 'match_appearances', 'event_discipline',
  'player_evaluations', 'semester_baselines', 'periodic_player_evaluations',
] as const;

const quote = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
const publicTable = (table: string) => 'public.' + quote(table);
const temp = (table: string) => 'pg_temp.' + quote('demo_' + table);
const equal = (keys: string[], lhs: string, rhs: string) =>
  keys.map(key => `${lhs}.${quote(key)} = ${rhs}.${quote(key)}`).join(' AND ');

type Relation = { schema: string; name: string };
type ForeignKey = { schema: string; child: string; parent: string; childKeys: string[]; parentKeys: string[] };
type Column = { name: string; generated: boolean; expression: string | null };

export async function inspectIdentity(db: Client) {
  const school = await db.query(
    'SELECT id, name, is_demo FROM public.schools WHERE id = $1 OR lower(name) = lower($2)', [schoolId, schoolName],
  );
  for (const row of school.rows) {
    if (row.id !== schoolId || row.name !== schoolName || row.is_demo !== true) {
      throw new Error('Nesklad UUID-a, naziva ili oznake demonstracijske škole.');
    }
  }
  return school.rowCount === 1;
}

// Includes tables outside public when they reference a table in the manifest.
async function foreignKeys(db: Client, parentSchema = 'public', parentTables: readonly string[] = order) {
  const result = await db.query<ForeignKey>(`
    SELECT n.nspname AS schema, child.relname AS child, parent.relname AS parent,
           array_agg(ca.attname::text ORDER BY k.ord) AS "childKeys",
           array_agg(pa.attname::text ORDER BY k.ord) AS "parentKeys"
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace
    JOIN pg_class parent ON parent.oid = c.confrelid
    JOIN pg_namespace pn ON pn.oid = parent.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY AS k(ck, pk, ord)
    JOIN pg_attribute ca ON ca.attrelid = child.oid AND ca.attnum = k.ck
    JOIN pg_attribute pa ON pa.attrelid = parent.oid AND pa.attnum = k.pk
    WHERE c.contype = 'f' AND pn.nspname = $2 AND parent.relname = ANY($1)
    GROUP BY c.oid, n.nspname, child.relname, parent.relname`, [parentTables, parentSchema]);
  return result.rows;
}

async function scopedTables(db: Client) {
  const result = await db.query<Relation>(`
    SELECT n.nspname AS schema, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'school_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);
  return result.rows;
}

async function primaryKey(db: Client, table: string) {
  const result = await db.query<{ name: string }>(`
    SELECT a.attname AS name FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.conrelid = $1::regclass AND c.contype = 'p' ORDER BY k.ord`, [publicTable(table)]);
  if (!result.rows.length) throw new Error(`Nedostaje primarni ključ: ${table}`);
  return result.rows.map(row => row.name);
}

async function stage(db: Client, table: string, rows: DemoRow[], date: string) {
  const { rows: columns } = await db.query<Column>(`
    SELECT a.attname AS name, a.attgenerated <> '' AS generated, pg_get_expr(d.adbin, d.adrelid) AS expression
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [publicTable(table)]);
  const names = new Set(columns.map(column => column.name));
  const fields = [...new Set(rows.flatMap(row => Object.keys(row)))];
  for (const column of ['created_at', 'updated_at', 'changed_at']) {
    if (names.has(column) && !fields.includes(column)) fields.push(column);
  }
  for (const field of fields) {
    if (!names.has(field) || columns.some(column => column.name === field && column.generated)) {
      throw new Error(`Nesklad sheme: ${table}.${field}`);
    }
  }
  const literalDefault = /^(?:true|false|[0-9]+|''::text|'\{\}'::text\[\]|'\[\]'::jsonb|'parent'::text)$/;
  for (const column of columns) {
    if (column.expression && !column.generated && !fields.includes(column.name) && !literalDefault.test(column.expression)) {
      throw new Error(`Nesklad sheme: neočekivana zadana vrijednost ${table}.${column.name}`);
    }
  }
  const normalized = rows.map(row => {
    const result = { ...row };
    for (const column of ['created_at', 'updated_at', 'changed_at']) {
      if (names.has(column)) result[column] = `${date}T00:00:00Z`;
    }
    return result;
  });
  const sqlFields = fields.map(quote).join(', ');
  await db.query(`CREATE TEMP TABLE ${quote('demo_' + table)} (LIKE ${publicTable(table)}
    INCLUDING DEFAULTS INCLUDING GENERATED) ON COMMIT DROP`);
  await db.query(`INSERT INTO ${temp(table)} (${sqlFields}) SELECT ${sqlFields}
    FROM jsonb_populate_recordset(NULL::${publicTable(table)}, $1::jsonb)`, [JSON.stringify(normalized)]);
  return columns.filter(column => !column.generated).map(column => quote(column.name)).join(', ');
}

export async function checkAppAccounts(db: Client, authIds: Record<string, string>, absent: boolean) {
  const { rows } = await db.query(`
    SELECT id, school_id, auth_user_id, email, role, is_demo
    FROM public.users WHERE id = ANY($1::uuid[]) OR lower(email) = ANY($2::text[])
       OR auth_user_id = ANY($3::uuid[]) OR school_id = $4`,
  [accounts.map(account => account.id), accounts.map(account => account.email), Object.values(authIds), schoolId]);
  for (const row of rows) {
    const account = accounts.find(candidate => candidate.id === row.id);
    if (absent || !account || row.school_id !== schoolId || !row.is_demo ||
        row.email !== account.email || row.role !== account.role || row.auth_user_id !== authIds[account.email]) {
      throw new Error('Neočekivan aplikacijski račun ili veza Supabase Auth računa.');
    }
  }
}

export async function verifyAuthInDatabase(db: Client, authIds: Record<string, string>, date: string) {
  const { rows } = await db.query(`
    SELECT id, email, raw_app_meta_data FROM auth.users
    WHERE id = ANY($1::uuid[]) OR lower(email) = ANY($2::text[])
       OR raw_app_meta_data->>'school_id' = $3`,
  [Object.values(authIds), accounts.map(account => account.email), schoolId]);
  if (rows.length !== Object.keys(authIds).length) throw new Error('Nesklad Auth projekta ili broja računa.');
  for (const row of rows) {
    const account = accounts.find(candidate => candidate.email === row.email);
    if (!account || row.id !== authIds[row.email] || row.raw_app_meta_data?.school_id !== schoolId ||
        row.raw_app_meta_data?.role !== account.role || row.raw_app_meta_data?.demo_school_seed !== schoolId ||
        row.raw_app_meta_data?.demo_school_date !== date) {
      throw new Error('Nesklad identiteta Supabase Auth računa.');
    }
  }
}

export async function checkExternalAuthLinks(db: Client, ids: Record<string, string>) {
  for (const { schema, child, childKeys, parentKeys } of await foreignKeys(db, 'auth', ['users'])) {
    if (schema === 'auth') continue; // Auth owns its sessions, identities and factors.
    const relation = `${quote(schema)}.${quote(child)}`;
    await db.query('LOCK TABLE ' + relation + ' IN SHARE ROW EXCLUSIVE MODE');
    const joined = childKeys.map((key, index) => `c.${quote(key)} = u.${quote(parentKeys[index])}`).join(' AND ');
    const result = await db.query(`SELECT count(*)::int AS total FROM ${relation} c
      JOIN auth.users u ON ${joined} WHERE u.id = ANY($1::uuid[])`, [Object.values(ids)]);
    if (result.rows[0].total) throw new Error(`Veze izvan manifesta (${schema}.${child} → auth.users): ${result.rows[0].total}.`);
  }
}

export async function manageData(
  db: Client, action: 'seed' | 'remove', manifest: Manifest, date: string, apply: boolean,
  authIds: Record<string, string>, lockAuth = true,
) {
  // The caller holds the session lock. Table locks block concurrent application writes
  // during the catalog/current-state checks and the data transaction.
  await db.query('LOCK TABLE ' + order.map(publicTable).join(', ') + ' IN SHARE ROW EXCLUSIVE MODE');
  const foreign = await foreignKeys(db);
  const scoped = await scopedTables(db);
  const relations = [...new Set([
    ...scoped.map(row => `${quote(row.schema)}.${quote(row.name)}`),
    ...foreign.map(row => `${quote(row.schema)}.${quote(row.child)}`),
  ])].sort();
  if (relations.length) await db.query('LOCK TABLE ' + relations.join(', ') + ' IN SHARE ROW EXCLUSIVE MODE');
  if (lockAuth) await db.query('LOCK TABLE auth.users IN SHARE MODE');
  await verifyAuthInDatabase(db, authIds, date);
  const exists = await inspectIdentity(db);
  await checkAppAccounts(db, authIds, !exists);
  const known = new Map<string, { keys: string[]; columns: string }>();
  const counts: Record<string, number> = {};
  for (const table of order) {
    const rows = manifest[table];
    const keys = await primaryKey(db, table);
    const columns = await stage(db, table, rows, date);
    known.set(table, { keys, columns });
    const domain = table === 'schools' ? 'r.id = $1' : 'r.school_id = $1';
    const { rows: observed } = await db.query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE m.${quote(keys[0])} IS NULL OR to_jsonb(m) <> to_jsonb(r))::int AS unexpected
      FROM ${publicTable(table)} r LEFT JOIN ${temp(table)} m ON ${equal(keys, 'r', 'm')}
      WHERE ${domain} OR m.${quote(keys[0])} IS NOT NULL`, [schoolId]);
    const { total, unexpected } = observed[0];
    counts[table] = total;
    if (unexpected || total !== (exists ? rows.length : 0)) {
      throw new Error(`Nesklad manifesta (${table}): pronađeno ${total}, očekivano ${exists ? rows.length : 0}, izvan manifesta ili promijenjeno ${unexpected}.`);
    }
  }
  for (const relation of scoped) {
    if (known.has(relation.name)) continue;
    const { rows } = await db.query(
      `SELECT count(*)::int AS total FROM ${publicTable(relation.name)} WHERE school_id::text = $1`, [schoolId],
    );
    if (rows[0].total) throw new Error(`Zapisi izvan manifesta (${relation.name}): ${rows[0].total}.`);
  }
  for (const { schema, child, parent, childKeys, parentKeys } of foreign) {
    const matched = childKeys.map((key, index) => `c.${quote(key)} = p.${quote(parentKeys[index])}`).join(' AND ');
    const childManifest = schema === 'public' && known.get(child);
    const exception = childManifest ? `WHERE NOT EXISTS (
      SELECT 1 FROM ${temp(child)} e WHERE ${equal(childManifest.keys, 'c', 'e')})` : '';
    const result = await db.query(`SELECT count(*)::int AS total FROM ${quote(schema)}.${quote(child)} c
      JOIN ${temp(parent)} p ON ${matched} ${exception}`);
    if (result.rows[0].total) throw new Error(`Veze izvan manifesta (${schema}.${child} → ${parent}): ${result.rows[0].total}.`);
  }
  if (action === 'remove') {
    await checkExternalAuthLinks(db, authIds);
    const triggers = await db.query(`
      SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT t.tgisinternal AND n.nspname = 'public' AND c.relname = ANY($1) AND (t.tgtype & 8) <> 0`, [order]);
    if (triggers.rows.length) throw new Error('Nesklad sheme: pronađen je dodatni okidač brisanja.');
  }
  if (!apply || (action === 'seed' ? exists : !exists)) return counts;
  if (action === 'seed' && Object.keys(authIds).length !== accounts.length) throw new Error('Nedostaju Auth računi.');
  for (const table of action === 'seed' ? order : [...order].reverse()) {
    const { keys, columns } = known.get(table)!;
    if (action === 'seed' && table === 'semester_baselines') {
      // The application trigger creates precisely these rows.
      const result = await db.query(`SELECT count(*)::int AS total FROM ${publicTable(table)} r
        JOIN ${temp(table)} m ON ${equal(keys, 'r', 'm')} WHERE to_jsonb(r) = to_jsonb(m)`);
      if (result.rows[0].total !== manifest[table].length) throw new Error('Nesklad početnih evaluacija.');
      continue;
    }
    const result = action === 'seed'
      ? await db.query(`INSERT INTO ${publicTable(table)} (${columns}) SELECT ${columns} FROM ${temp(table)}`)
      : await db.query(`DELETE FROM ${publicTable(table)} r USING ${temp(table)} m
        WHERE ${equal(keys, 'r', 'm')} AND to_jsonb(r) = to_jsonb(m)`);
    if (result.rowCount !== manifest[table].length) throw new Error(`Nepotpun upis ili brisanje: ${table}.`);
  }
  for (const table of order) {
    const { keys } = known.get(table)!;
    const result = await db.query(`SELECT count(*)::int AS total FROM ${publicTable(table)} r
      JOIN ${temp(table)} m ON ${equal(keys, 'r', 'm')} ${action === 'seed' ? 'WHERE to_jsonb(r) = to_jsonb(m)' : ''}`);
    if (result.rows[0].total !== (action === 'seed' ? manifest[table].length : 0)) {
      throw new Error(`Nesklad manifesta nakon upisa ili brisanja: ${table}.`);
    }
  }
  return counts;
}
