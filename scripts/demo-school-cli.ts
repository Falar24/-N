import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import pg, { type Client } from 'pg';
import { accounts, makeManifest, schoolId, seed, zagrebDate } from './demo-school-data.ts';
import { checkAppAccounts, inspectIdentity, manageData, verifyAuthInDatabase } from './demo-school-db.ts';

type Action = 'seed' | 'remove';
type AuthAdmin = ReturnType<typeof createClient>['auth']['admin'];
type AuthIds = Record<string, string>;
type AuthUser = { id: string; email?: string; app_metadata: Record<string, unknown> };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const lockKey = createHash('sha256').update(schoolId).digest().readBigInt64BE().toString();

export function projectConfig(env: NodeJS.ProcessEnv) {
  const ref = env.DEMO_SUPABASE_PROJECT_REF ?? '';
  if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error('Zadajte očekivani DEMO_SUPABASE_PROJECT_REF.');
  const url = `https://${ref}.supabase.co`;
  if (env.SUPABASE_URL?.replace(/\/$/, '') !== url) throw new Error('SUPABASE_URL pripada drugom projektu.');
  let dbUrl: URL;
  try {
    dbUrl = new URL(env.DEMO_ADMIN_DATABASE_URL ?? '');
  } catch {
    throw new Error('Potreban je DEMO_ADMIN_DATABASE_URL.');
  }
  const user = decodeURIComponent(dbUrl.username);
  const direct = dbUrl.hostname === `db.${ref}.supabase.co` && user === 'postgres';
  const sessionPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(dbUrl.hostname) && user === `postgres.${ref}`;
  if ((!direct && !sessionPooler) || (dbUrl.port && dbUrl.port !== '5432') || dbUrl.pathname !== '/postgres' ||
      dbUrl.search || dbUrl.hash || !['postgres:', 'postgresql:'].includes(dbUrl.protocol)) {
    throw new Error('Odbijena je vlasnička veza. Očekuje se PostgreSQL port 5432 i identitet odabranog projekta.');
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Potreban je SUPABASE_SERVICE_ROLE_KEY.');
  return { ref, url, connectionString: dbUrl.toString(), key: env.SUPABASE_SERVICE_ROLE_KEY };
}

export function assertAuthUser(user: AuthUser, account: typeof accounts[number], expectedId: string, date: string) {
  if (!uuid.test(expectedId) || user.id !== expectedId || user.email !== account.email ||
      user.app_metadata.school_id !== schoolId || user.app_metadata.role !== account.role ||
      user.app_metadata.demo_school_seed !== schoolId || user.app_metadata.demo_school_date !== date) {
    throw new Error('Nesklad identiteta Supabase Auth računa.');
  }
}

export async function discover(db: Client, admin: AuthAdmin, date: string): Promise<AuthIds> {
  const res = await db.query<{ id: string; email: string }>(
    "SELECT id, email FROM auth.users WHERE lower(email) = ANY($1::text[]) OR raw_app_meta_data->>'school_id' = $2",
    [accounts.map(account => account.email), schoolId],
  );
  const ids: AuthIds = {};
  for (const row of res.rows) {
    const account = accounts.find(candidate => candidate.email === row.email);
    if (!account || ids[account.email]) throw new Error('Neočekivan demonstracijski Auth račun.');
    const { data, error } = await admin.getUserById(row.id);
    if (error || !data.user) throw new Error('Auth API nije potvrdio račun iz provjerene baze.');
    assertAuthUser(data.user, account, row.id, date);
    ids[account.email] = row.id;
  }
  await verifyAuthInDatabase(db, ids, date);
  return ids;
}

export async function provisionMissing(
  auth: Pick<AuthAdmin, 'createUser'>, ids: AuthIds, passwords: Array<string | undefined>, date: string,
) {
  const missing = accounts.filter(account => !ids[account.email]);
  for (const [index, account] of missing.entries()) {
    const { data, error } = await auth.createUser({
      email: account.email, password: passwords[index], email_confirm: true,
      user_metadata: { first_name: account.firstName, last_name: account.lastName },
      app_metadata: { school_id: schoolId, role: account.role, demo_school_seed: schoolId, demo_school_date: date },
    });
    if (error || !data.user) throw new Error('Auth kreiranje nije potvrđeno. Ponovno pokrenite dry-run s istim datumom.');
    assertAuthUser(data.user, account, data.user.id, date);
    ids[account.email] = data.user.id;
  }
}

export async function deleteDemoAuth(auth: Pick<AuthAdmin, 'deleteUser' | 'getUserById'>, ids: AuthIds, date: string) {
  for (const account of accounts) {
    const authId = ids[account.email];
    if (!authId) continue;
    const { data, error } = await auth.getUserById(authId);
    if (error || !data.user) throw new Error('Auth račun više nije potvrđen. Ponovite dry-run.');
    assertAuthUser(data.user, account, authId, date);
    const deleted = await auth.deleteUser(authId);
    if (deleted.error) throw new Error('Auth uklanjanje nije potvrđeno. Ponovite dry-run pa uklanjanje.');
  }
}

export async function transaction<T>(db: Client, run: () => Promise<T>, commit: boolean) {
  await db.query('BEGIN');
  try {
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    await db.query("SET LOCAL lock_timeout = '2s'");
    await db.query("SET LOCAL statement_timeout = '25s'");
    const result = await run();
    await db.query(commit ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export function parseArgs(args: string[]) {
  const options = new Map<string, string>();
  for (const arg of args) {
    const match = /^--(dry-run|apply|date|confirm|offline|manifest)(?:=(.+))?$/.exec(arg);
    if (!match || options.has(match[1]) || Boolean(match[2]) !== ['date', 'confirm'].includes(match[1])) {
      throw new Error('Upotrijebite --dry-run, --dry-run --offline ili --apply --confirm=PROJEKT/UUID uz opcionalni --date=GGGG-MM-DD.');
    }
    options.set(match[1], match[2] ?? '');
  }
  const apply = options.has('apply');
  if (apply && (options.has('dry-run') || options.has('offline')) || apply !== options.has('confirm')) {
    throw new Error('Stvarno izvršavanje zahtijeva --apply i --confirm=PROJEKT/UUID.');
  }
  if (options.has('manifest') && !options.has('offline')) throw new Error('Upotrijebite --offline --manifest za JSON plan.');
  return { apply, manifest: options.has('manifest'), offline: options.has('offline'), confirmation: options.get('confirm'), date: options.get('date') ?? zagrebDate() };
}

async function run(action: Action, args: string[], env: NodeJS.ProcessEnv) {
  const options = parseArgs(args);
  const expected = makeManifest(options.date);
  if (options.manifest) {
    console.log(JSON.stringify({ schoolId, seed, date: options.date, accounts, tables: expected }, null, 2));
    return;
  }
  console.log(`UUID škole ${schoolId}, skup ${seed}, operativni datum ${options.date}`);
  console.table(Object.fromEntries(Object.entries(expected).map(([table, rows]) => [table, rows.length]).concat([['auth.users', 5]])));
  if (options.offline) return;
  const config = projectConfig(env);
  if (options.apply && options.confirmation !== `${config.ref}/${schoolId}`) {
    throw new Error('Potvrda ne odgovara točnom projektu i UUID-u škole.');
  }
  // Existing postgres login, with TLS verification enabled. Use session pooling for the advisory lock.
  const db = new pg.Client({ connectionString: config.connectionString, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10000 });
  const auth = createClient(config.url, config.key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10000) }) },
  }).auth.admin;
  try {
    await db.connect();
    const identity = await db.query(`
      SELECT current_user = 'postgres' AND exists (
        SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolbypassrls OR rolsuper)) AS allowed,
        pg_try_advisory_lock($1::bigint) AS locked`, [lockKey]);
    if (!identity.rows[0].allowed) throw new Error('Potrebna je postojeća vlasnička uloga postgres.');
    if (!identity.rows[0].locked) throw new Error('Drugi postupak već obrađuje demonstracijsku školu.');
    // Confirm Auth credentials even when there are no demo accounts to look up.
    const probe = await auth.getUserById(schoolId);
    if (probe.error?.status !== 404 || probe.error.code !== 'user_not_found') {
      throw new Error('Auth API nije potvrdio slobodan rezervirani UUID ili nije dostupan.');
    }
    let ids = await discover(db, auth, options.date);
    const observe = (apply: boolean, lockAuth = true) => manageData(
      db, action, makeManifest(options.date, ids), options.date, apply, ids, lockAuth,
    );
    const before = await transaction(db, () => observe(false), false);
    console.log('Trenutačni zapisi');
    console.table({ ...before, 'auth.users': Object.keys(ids).length });
    if (!options.apply) return;

    if (action === 'seed' && Object.keys(ids).length !== accounts.length) {
      if (!Object.keys(ids).length && options.date !== zagrebDate()) {
        throw new Error('Operativni datum prvog popunjavanja mora biti današnji datum u Zagrebu.');
      }
      const missing = accounts.filter(account => !ids[account.email]);
      const passwords = missing.map(account => env[`DEMO_PASSWORD_${accounts.indexOf(account) + 1}`]);
      if (passwords.some(value => !value || value.length < 16) || new Set(passwords).size !== passwords.length) {
        throw new Error('Nedostajući demo računi zahtijevaju različite lozinke s najmanje 16 znakova.');
      }
      await transaction(db, async () => {
        await observe(false, false);
        if (await inspectIdentity(db)) throw new Error('Postojeća škola ima nepotpune Auth račune.');
        await provisionMissing(auth, ids, passwords, options.date);
      }, false);
      ids = await discover(db, auth, options.date);
    }
    await transaction(db, () => observe(true), true);
    if (action === 'remove' && Object.keys(ids).length) {
      await transaction(db, async () => {
        // Recheck the whole application domain and hold its locks through the Auth calls.
        await observe(false, false);
        if (await inspectIdentity(db)) throw new Error('Škola još postoji.');
        await checkAppAccounts(db, ids, true);
        await deleteDemoAuth(auth, ids, options.date);
      }, false);
    }
    console.log(action === 'seed' ? 'Popunjavanje je dovršeno.' : 'Uklanjanje je dovršeno.');
  } finally {
    await db.end().catch(() => undefined);
  }
}

export async function main(action: Action) {
  try {
    await run(action, process.argv.slice(2), process.env);
  } catch (error) {
    // Driver and provider errors can include connection details and row content.
    const safe = error instanceof Error && (error as { code?: string }).code === undefined &&
      /^(Upotrijebite|Stvarno|Operativni|Zadajte|SUPABASE_URL|Potreban je|Odbijena|Potvrda|Potrebna je|Drugi postupak|Auth |Neočekivan|Nesklad|Nedostaje|Nedostajući|Zapisi izvan|Veze izvan|Nepotpun|Postojeća|Škola)/u.test(error.message);
    console.error(safe ? (error as Error).message : 'Administrativni postupak nije dovršen. Provjerite vezu, ovlasti i shemu te ponovite dry-run.');
    process.exitCode = 1;
  }
}
