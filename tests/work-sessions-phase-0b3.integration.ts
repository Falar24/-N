import assert from 'node:assert/strict';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createBusinessContextRouter, sequentialBusinessClient } from '../src/server/routes/business-context-api.ts';
import { createApp } from '../src/server/app.ts';
import { createPgPool } from '../src/server/db/postgres.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { EnvSupabaseAuthProvider } from '../src/server/security/supabase-auth.ts';

const id = (value: number) => `12345678-0000-0000-0000-${value.toString().padStart(12, '0')}`;
const schoolA = id(1), schoolB = id(2), schoolC = id(3), platform = id(4);
const people = ['single', 'multi', 'global', 'empty', 'disabled', 'unlinked', 'unknown', 'inactiveSchool'] as const;
type Person = typeof people[number];
const userId = (name: Person) => id(10 + people.indexOf(name));
const authId = (name: Person) => id(30 + people.indexOf(name));
const email = (name: Person) => `${name.toLowerCase()}@example.invalid`;
const testPassword = 'synthetic-only-password';
const signingKey = randomUUID();
const now = () => Math.floor(Date.now() / 1000);

function signature(message: string) {
  return createHmac('sha256', signingKey).update(message).digest('base64url');
}

interface Proof {
  person: Person;
  session: string;
  authenticatedAt: number;
}

function token(proof: Proof, expires = now() + 600) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const encoded = part({ typ: 'JWT', alg: 'HS256' }) + '.' + part({
    sub: authId(proof.person), role: 'authenticated', session_id: proof.session,
    iat: now(), exp: expires, amr: [{ method: 'password', timestamp: proof.authenticatedAt }],
    app_metadata: { role: 'SUPERADMIN', school_id: schoolC },
  });
  return encoded + '.' + signature(encoded);
}

function verifySyntheticToken(value: string) {
  const [header, payload, expected] = value.split('.');
  if (!header || !payload || !expected) return;
  const signed = Buffer.from(signature(header + '.' + payload));
  const supplied = Buffer.from(expected);
  if (signed.length !== supplied.length || !timingSafeEqual(signed, supplied)) return;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (claims.exp <= now()) return;
  return people.find((person) => authId(person) === claims.sub);
}

function authUser(person: Person) {
  return { id: authId(person), aud: 'authenticated', role: 'authenticated', email: email(person) };
}

test(`HTTP and transactional security on PostgreSQL 17 (${process.env.PHASE_0B4_HISTORY ?? '0B.3'}; simulated Auth)`, async (t) => {
  const database = process.env.LOCAL_WORK_SESSION_TEST_URL ?? '';
  assert.match(database, /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/postgres$/);
  const pool = createPgPool(database);
  t.after(() => pool.end());

  for (const [school, name] of [[schoolA, 'School A'], [schoolB, 'School B'], [schoolC, 'School C'], [platform, 'Platform Administration']]) {
    await pool.query('INSERT INTO public.schools(id,name,short_name) VALUES($1,$2,$2)', [school, name]);
  }
  for (const person of people.filter((name) => name !== 'unknown')) {
    const school = person === 'global' ? platform : person === 'inactiveSchool' ? schoolC : schoolA;
    const role = person === 'global' ? 'SUPERADMIN' : person === 'inactiveSchool' || person === 'multi' ? 'SCHOOL_ADMIN' : 'PARENT';
    await pool.query(
      `INSERT INTO public.users(id,auth_user_id,school_id,first_name,last_name,email,role,active)
       VALUES($1,$2,$3,'Synthetic','User',$4,$5,$6)`,
      [userId(person), person === 'unlinked' ? null : authId(person), school, email(person), role, person !== 'disabled'],
    );
  }
  await pool.query('UPDATE public.schools SET active = false WHERE id = $1', [schoolB]);
  for (const migration of ['0012_multi_school_backfill.sql', '0013_work_session_security.sql']) {
    await pool.query('BEGIN;\n' + await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8') + '\nCOMMIT;');
  }
  await pool.query('UPDATE public.schools SET active = false WHERE id = $1', [schoolC]);
  await pool.query("UPDATE public.school_memberships SET status = 'inactive' WHERE user_id = $1", [userId('empty')]);
  await pool.query("INSERT INTO public.school_membership_roles (school_id,user_id,role) VALUES($1,$2,'HEAD_COACH')", [schoolA, userId('multi')]);
  await pool.query("INSERT INTO public.school_memberships VALUES($1,$2,'active')", [schoolB, userId('multi')]);
  await pool.query("INSERT INTO public.school_membership_roles (school_id,user_id,role) VALUES($1,$2,'ASSISTANT_COACH')", [schoolB, userId('multi')]);
  await pool.query('UPDATE public.schools SET active = true WHERE id = $1', [schoolB]);

  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows: [acl] } = await pool.query(
      `SELECT has_table_privilege($1, 'public.user_auth_security', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS state,
        has_table_privilege($1, 'public.work_session_security_events', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS audit,
        has_function_privilege($1, 'public.advance_work_session_credentials(uuid,boolean)', 'EXECUTE') AS rotate,
        has_function_privilege($1, 'public.invalidate_changed_work_session_identity()', 'EXECUTE') AS trigger,
        has_sequence_privilege($1, 'public.work_session_security_events_id_seq', 'SELECT,USAGE,UPDATE') AS seq`,
      [role],
    );
    assert.deepEqual(acl, { state: false, audit: false, rotate: false, trigger: false, seq: false });
  }

  const proofs = new Map<string, Proof>();
  const supabase = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    const deny = () => {
      res.statusCode = 401;
      res.end(JSON.stringify({ message: 'invalid synthetic credential' }));
    };
    if (req.url?.startsWith('/auth/v1/token') && req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString();
      const body = JSON.parse(raw);
      const person = people.find((candidate) => email(candidate) === body.email);
      if (!person || body.password !== testPassword) return deny();

      const proof = { person, session: randomUUID(), authenticatedAt: now() };
      const accessToken = token(proof);
      proofs.set(accessToken, proof);
      return res.end(JSON.stringify({
        access_token: accessToken, refresh_token: 'synthetic-refresh', token_type: 'bearer',
        expires_in: 600, user: authUser(person),
      }));
    }
    const person = verifySyntheticToken(req.headers.authorization?.replace(/^Bearer /, '') ?? '');
    if (req.url === '/auth/v1/user' && person) return res.end(JSON.stringify(authUser(person)));
    return deny();
  }).listen(0, '127.0.0.1');
  t.after(() => { supabase.close(); });
  await new Promise<void>((resolve) => supabase.once('listening', resolve));
  const provider = new EnvSupabaseAuthProvider({
    SUPABASE_URL: `http://127.0.0.1:${(supabase.address() as AddressInfo).port}`, SUPABASE_ANON_KEY: 'synthetic',
  });

  async function serve(active: boolean, businessPool?: ReturnType<typeof createPgPool>) {
    process.env.ENABLE_LOCAL_WORK_SESSIONS = String(active);
    const { app } = createApp(new PostgresRepository(pool), { supabaseAuth: provider, workSessionPool: pool, businessPool });
    const server = app.listen(0, '127.0.0.1');
    t.after(() => { server.close(); });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const legacy = await serve(false);
  const base = await serve(true);
  process.env.NODE_ENV = 'production';
  assert.throws(() => createApp(undefined, { supabaseAuth: provider, workSessionPool: pool }), /outside production/);
  process.env.NODE_ENV = 'test';

  const request = async (path: string, method = 'GET', accessToken?: string, data?: object, protocol = true, origin = base) => {
    const headers: Record<string, string> = {};
    if (protocol) headers['X-Work-Session-Protocol'] = '1';
    if (accessToken) headers.Authorization = 'Bearer ' + accessToken;
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + '/api' + path, { method, headers, body: data ? JSON.stringify(data) : undefined });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  };
  const login = (person: Person, origin = base) =>
    request('/auth/login', 'POST', undefined, { email: email(person), password: testPassword }, origin === base, origin);
  const me = (accessToken: string) => request('/auth/me', 'GET', accessToken);
  const select = (accessToken: string, expectedVersion: string, selection: object) =>
    request('/me/context', 'PUT', accessToken, { expectedVersion, ...selection });
  const switchTo = (accessToken: string, expectedVersion: string, schoolId: string, role: string) =>
    select(accessToken, expectedVersion, { kind: 'school', schoolId, role });
  const error = (response: { status: number; body: { error: string } }, status: number, code: string) => {
    assert.equal(response.status, status);
    assert.equal(response.body.error, code);
  };

  // The browser receives a short HttpOnly cookie and can restore from a fresh page
  // with no stored identifiers. The bearer-only protocol remains available.
  const browserHeaders = { 'X-Work-Session-Protocol': '1', 'X-Work-Session-Transport': 'cookie' };
  const cookieLogin = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { ...browserHeaders, 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ email: email('single'), password: testPassword }),
  });
  assert.equal(cookieLogin.status, 200);
  const cookieValue = cookieLogin.headers.get('set-cookie')!;
  assert.match(cookieValue, /HttpOnly/i);
  assert.match(cookieValue, /SameSite=Strict/i);
  assert.match(cookieValue, /Max-Age=\d+/i);
  const loginSnapshot = await cookieLogin.json();
  assert.equal(loginSnapshot.token, undefined);
  assert.equal(loginSnapshot.refreshToken, undefined);
  const cookie = cookieValue.split(';')[0];
  const browserMe = async (headers: Record<string, string> = {}) => {
    const response = await fetch(base + '/api/auth/me', { headers: { ...browserHeaders, Cookie: cookie, ...headers } });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await browserMe()).body.sessionId, loginSnapshot.sessionId);
  error(await browserMe({ Origin: 'https://other.invalid' }), 403, 'BROWSER_SESSION_FORBIDDEN');
  error(await browserMe({ 'X-Work-Session-Id': randomUUID() }), 409, 'STALE_CONTEXT');
  const cookieLogout = await fetch(base + '/api/auth/logout', {
    method: 'POST', headers: { ...browserHeaders, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: loginSnapshot.contextVersion }),
  });
  assert.equal(cookieLogout.status, 200);
  assert.match(cookieLogout.headers.get('set-cookie') ?? '', /Expires=Thu, 01 Jan 1970/i);
  error(await browserMe(), 401, 'SESSION_INVALID');

  const legacyLogin = await login('single', legacy);
  assert.equal(legacyLogin.status, 200);
  assert.ok(legacyLogin.body.school);
  error(await request('/auth/me', 'GET', legacyLogin.body.token, undefined, false), 426, 'WORK_SESSION_PROTOCOL_REQUIRED');
  error(await me(legacyLogin.body.token), 401, 'LOGIN_REQUIRED');

  const single = (await login('single')).body;
  assert.deepEqual(single.context, { kind: 'school', schoolId: schoolA, role: 'PARENT' });
  assert.equal(single.contextVersion, '1');
  assert.equal(single.refreshToken, 'synthetic-refresh');
  assert.equal(legacyLogin.body.refreshToken, undefined);
  error(await login('disabled'), 403, 'IDENTITY_INACTIVE');
  error(await login('unlinked'), 401, 'IDENTITY_NOT_LINKED');
  error(await login('unknown'), 401, 'IDENTITY_NOT_LINKED');
  assert.equal((await pool.query('SELECT auth_user_id FROM public.users WHERE id=$1', [userId('unlinked')])).rows[0].auth_user_id, null);
  assert.equal((await login('empty')).body.context, null);
  assert.equal((await login('inactiveSchool')).body.contexts.schools.length, 0);

  const first = (await login('multi')).body;
  const second = (await login('multi')).body;
  assert.equal(first.context, null);
  assert.equal(first.contexts.schools.length, 3);
  assert.notEqual(first.sessionId, second.sessionId);
  error(await switchTo(first.token, '0', schoolB, 'HEAD_COACH'), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await switchTo(first.token, '0', schoolC, 'SCHOOL_ADMIN'), 403, 'CONTEXT_NOT_AVAILABLE');
  const competing = await Promise.all([
    switchTo(first.token, '0', schoolA, 'HEAD_COACH'),
    switchTo(first.token, '0', schoolB, 'ASSISTANT_COACH'),
  ]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [200, 409]);
  error(competing.find((response) => response.status === 409)!, 409, 'STALE_CONTEXT');
  const chosen = competing.find((response) => response.status === 200)!.body;
  const refreshed = token(proofs.get(first.token)!, now() + 601);
  assert.notEqual(refreshed, first.token);
  assert.deepEqual((await me(refreshed)).body.context, chosen.context);
  assert.equal((await request('/me/contexts', 'GET', refreshed)).body.sessionId, first.sessionId);
  assert.equal((await me(second.token)).body.context, null);
  error(await request('/players', 'GET', refreshed), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
  error(await request('/users', 'POST', refreshed, {}), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
  error(await request('/auth/logout', 'POST', refreshed, { expectedVersion: '0' }), 409, 'STALE_CONTEXT');

  await pool.query(
    "UPDATE public.school_membership_roles SET status = 'inactive' WHERE school_id=$1 AND user_id=$2 AND role=$3",
    [chosen.context.schoolId, userId('multi'), chosen.context.role],
  );
  const invalidated = (await me(refreshed)).body;
  assert.equal(invalidated.context, null);
  assert.equal(invalidated.contextVersion, '2');
  error(await switchTo(first.token, '1', schoolA, 'SCHOOL_ADMIN'), 409, 'STALE_CONTEXT');
  await pool.query("UPDATE public.school_memberships SET status = 'inactive' WHERE school_id=$1 AND user_id=$2", [schoolB, userId('multi')]);
  error(await switchTo(second.token, '0', schoolB, 'ASSISTANT_COACH'), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await request('/auth/logout', 'POST', refreshed, { expectedVersion: '2' })).status, 200);
  error(await me(token(proofs.get(first.token)!, now() + 602)), 401, 'SESSION_INVALID');
  assert.equal((await me(second.token)).status, 200);

  const global = (await login('global')).body;
  assert.deepEqual(global.context, { kind: 'system', role: 'SUPERADMIN' });
  error(await select(global.token, '1', { kind: 'school_administration', schoolId: schoolA }), 400, 'INVALID_CONTEXT_SELECTION');
  error(await select(single.token, '1', { kind: 'school_administration', schoolId: schoolA, reason: 'SCHOOL_SETTINGS' }), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.deepEqual((await select(global.token, '1', {
    kind: 'school_administration', schoolId: schoolA, reason: 'MEMBERSHIP_ADMINISTRATION',
  })).body.context, { kind: 'school_administration', schoolId: schoolA, role: 'SUPERADMIN' });
  error(await request('/players', 'GET', global.token), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
  await pool.query("INSERT INTO public.school_memberships VALUES($1,$2,'active')", [schoolA, userId('global')]);
  await pool.query("INSERT INTO public.school_membership_roles(school_id,user_id,role) VALUES($1,$2,'HEAD_COACH')", [schoolA, userId('global')]);
  assert.equal((await switchTo(global.token, '2', schoolA, 'HEAD_COACH')).body.context.role, 'HEAD_COACH');

  error(await me('invalid'), 401, 'INVALID_ACCESS_TOKEN');
  error(await me(token(proofs.get(single.token)!, now() - 1)), 401, 'INVALID_ACCESS_TOKEN');
  error(await me(single.token.slice(0, -3) + 'abc'), 401, 'INVALID_ACCESS_TOKEN');
  await pool.query('SELECT public.advance_work_session_credentials($1, true)', [userId('single')]);
  error(await me(token(proofs.get(single.token)!)), 401, 'FRESH_AUTH_REQUIRED');
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const restricted = (await login('single')).body;
  assert.equal(restricted.mustChangePassword, true);
  assert.equal(restricted.context, null);
  error(await switchTo(restricted.token, '0', schoolA, 'PARENT'), 403, 'PASSWORD_CHANGE_REQUIRED');

  const third = (await login('multi')).body;
  await pool.query('UPDATE public.users SET active = false WHERE id=$1', [userId('multi')]);
  error(await me(second.token), 403, 'IDENTITY_INACTIVE');
  error(await me(third.token), 403, 'IDENTITY_INACTIVE');
  await pool.query('UPDATE public.users SET active = true WHERE id=$1', [userId('multi')]);
  error(await me(token(proofs.get(third.token)!)), 401, 'FRESH_AUTH_REQUIRED');
  assert.equal((await pool.query('SELECT count(*)::int AS num FROM public.work_sessions WHERE user_id=$1 AND revoked_at IS NULL', [userId('multi')])).rows[0].num, 0);
  const events = (await pool.query('SELECT action, outcome, reason FROM public.work_session_security_events')).rows;
  assert.ok(events.some((event) => event.reason === 'STALE_CONTEXT' && event.outcome === 'denied'));
  assert.ok(events.some((event) => event.action === 'school_administration' && event.reason === 'MEMBERSHIP_ADMINISTRATION'));
  assert.ok(events.some((event) => event.action === 'context_invalidated'));
  assert.ok(events.some((event) => event.action === 'revoke_sessions'));
  assert.ok(!JSON.stringify(events).includes(testPassword));
  if (!process.env.PHASE_0B4_HISTORY) return;

  // Plain PostgreSQL records the bootstrap superuser as grantor. Model the
  // Supabase catalog row only in this disposable local test database.
  await pool.query(`
    CREATE ROLE academy_business_runtime NOLOGIN NOINHERIT;
    CREATE ROLE supabase_admin NOLOGIN;
    GRANT academy_business_runtime TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
    UPDATE pg_auth_members SET grantor='supabase_admin'::regrole
    WHERE roleid='academy_business_runtime'::regrole AND member='postgres'::regrole;
  `);
  for (const migration of ['0014_business_context.sql', '0015_administrator_invariants.sql', '0016_administration_master_data.sql', '0017_training_business_scope.sql', '0018_evaluation_business_scope.sql', '0019_competition_business_scope.sql', '0020_reporting_business_scope.sql', '0021_parent_business_scope.sql', '0022_business_authorization_consolidation.sql', '0023_school_membership_administration.sql', '0024_school_invitation_lifecycle.sql', '0025_system_administration.sql', '0026_administration_consolidation.sql', '0027_work_scope_revision.sql', '0028_system_administration_directory.sql',
    '0029_production_work_sessions.sql', '0030_tournament_rosters.sql', '0031_historical_training_metadata.sql',
    '0032_controlled_training_deletion.sql', '0033_dashboard_record_availability.sql', '0034_restrict_legacy_table_privileges.sql', '0035_invitation_identity_resolution.sql']) {
    await pool.query('BEGIN;\n' + await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8') + '\nCOMMIT;');
  }
  await pool.query('ALTER ROLE academy_business_runtime LOGIN');
  const runtimeUrl = new URL(database);
  runtimeUrl.username = 'academy_business_runtime';
  const runtime = createPgPool(runtimeUrl.toString(), true);
  t.after(() => runtime.end());
  const business = await serve(true, runtime);
  const unsafeBusiness = await serve(true, pool);
  // Protocol negotiation alone says nothing about authorization.
  error(await request('/players', 'GET', undefined, undefined, false, business), 426, 'WORK_SESSION_PROTOCOL_REQUIRED');
  const anonymous = await fetch(business + '/api/players', { headers: {
    'X-Work-Session-Protocol': '1', 'X-Work-Session-Id': randomUUID(), 'X-Context-Version': '1',
  } });
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error, 'INVALID_ACCESS_TOKEN');
  for (const role of ['anon', 'authenticated', 'academy_business_runtime']) {
    const { rows } = await pool.query(`SELECT has_table_privilege($1,'public.players','TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege($1,'public.players','REFERENCES') AS dangerous`, [role]);
    assert.equal(rows[0].dangerous, false);
  }
  const categoryHead = id(101), categoryAssistant = id(102), categoryOther = id(103);
  const seasonA = id(111), seasonB = id(112);
  for (const [season, school] of [[seasonA, schoolA], [seasonB, schoolB]]) {
    await pool.query(
      `INSERT INTO public.seasons (id, school_id, name, start_date, end_date) VALUES ($1,$2,'2026/27','2026-08-01','2027-07-01')`,
      [season, school],
    );
  }
  for (const [category, school, season] of [[categoryHead, schoolA, seasonA], [categoryAssistant, schoolA, seasonA], [categoryOther, schoolB, seasonB]]) {
    await pool.query(
      `INSERT INTO public.categories(id,school_id,season_id,name,age_group) VALUES ($1::uuid,$2,$3,$1::uuid::text,'U11')`,
      [category, school, season],
    );
  }
  await pool.query("UPDATE public.school_membership_roles SET status='active' WHERE school_id=$1 AND user_id=$2 AND role='HEAD_COACH'",
    [schoolA, userId('multi')]);
  await pool.query(
    `INSERT INTO public.school_coach_assignments (school_id,category_id,user_id,assignment_role)
     VALUES($1,$2,$3,'HEAD_COACH'), ($1,$2,$4,'HEAD_COACH')`, [schoolA, categoryHead, userId('global'), userId('multi')],
  );
  for (const [school, person, role] of [[schoolA, 'global', 'ASSISTANT_COACH'], [schoolB, 'multi', 'SCHOOL_ADMIN']] as const) {
    await pool.query('INSERT INTO public.school_membership_roles (school_id,user_id,role) VALUES($1,$2,$3)', [school, userId(person), role]);
  }
  await pool.query(
    `INSERT INTO public.school_coach_assignments (school_id,category_id,user_id,assignment_role)
     VALUES($1,$2,$3,'ASSISTANT_COACH')`, [schoolA, categoryAssistant, userId('global')],
  );
  await pool.query("UPDATE public.school_memberships SET status = 'active' WHERE school_id=$1 AND user_id=$2", [schoolB, userId('multi')]);

  async function inContext(path: string, accessToken: string, workSessionId: string, contextVersion: string,
    method = 'GET', body?: object, origin = business) {
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json',
        'X-Work-Session-Protocol': '1', 'X-Work-Session-Id': workSessionId, 'X-Context-Version': contextVersion,
      },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  }
  const coachContext = (await me(global.token)).body;
  assert.equal(coachContext.context.role, 'HEAD_COACH');
  const coachGet = (path: string, version = coachContext.contextVersion) =>
    inContext(path, global.token, global.sessionId, version);
  const categories = await coachGet('/categories');
  assert.equal(categories.status, 200, JSON.stringify(categories.body));
  assert.deepEqual(categories.body.categories.map((row: { id: string }) => row.id), [categoryHead]);
  assert.equal(categories.body.categories[0].head_coaches.length, 2);
  error(await coachGet('/categories/' + categoryAssistant), 404, 'CATEGORY_NOT_FOUND');
  error(await coachGet('/categories/' + categoryOther), 404, 'CATEGORY_NOT_FOUND');
  error(await coachGet('/seasons?schoolId=' + schoolB), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await coachGet('/parent/reports/options'), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await coachGet('/players')).status, 200);
  error(await inContext('/schools/current', global.token, global.sessionId, coachContext.contextVersion,
    'GET', undefined, unsafeBusiness), 503, 'BUSINESS_RUNTIME_UNSAFE');

  const assistantContext = (await switchTo(global.token, coachContext.contextVersion, schoolA, 'ASSISTANT_COACH')).body;
  error(await coachGet('/categories'), 409, 'STALE_CONTEXT');
  assert.deepEqual((await coachGet('/categories', assistantContext.contextVersion)).body.categories.map(
    (row: { id: string }) => row.id,
  ), [categoryAssistant]);
  error(await inContext('/schools/' + schoolA, global.token, global.sessionId, assistantContext.contextVersion,
    'PATCH', { name: 'Denied' }), 403, 'CONTEXT_NOT_AVAILABLE');

  const systemContext = (await select(global.token, assistantContext.contextVersion, {
    kind: 'school_administration', schoolId: schoolA, reason: 'SCHOOL_SETTINGS',
  })).body;
  const edited = await inContext('/schools/' + schoolA, global.token, global.sessionId, systemContext.contextVersion,
    'PATCH', { name: 'Updated school', active: false });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.school.name, 'Updated school');
  assert.equal(edited.body.school.active, true);
  error(await inContext('/schools/' + schoolB, global.token, global.sessionId, systemContext.contextVersion,
    'PATCH', { name: 'Wrong school' }), 404, 'SCHOOL_NOT_FOUND');

  // RLS cannot be established by caller-supplied JWT settings.
  const unbound = await runtime.connect();
  try {
    await unbound.query('BEGIN');
    await unbound.query("SELECT set_config('request.jwt.claims', $1, true)",
      [JSON.stringify({ sub: authId('global'), role: 'authenticated' })]);
    assert.deepEqual((await unbound.query('SELECT id FROM public.categories')).rows, []);
    assert.deepEqual((await unbound.query('SELECT public.academy_business_category_details($1) AS details', [categoryOther])).rows,
      [{ details: null }]);
    assert.deepEqual((await unbound.query('SELECT id FROM public.players')).rows, []);
  } finally {
    await unbound.query('ROLLBACK');
    unbound.release();
  }
  for (const role of ['anon', 'authenticated', 'service_role', 'academy_runtime']) {
    if (!(await pool.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) continue;
    const rights = (await pool.query(
      `SELECT has_function_privilege($1, 'public.bind_academy_business_scope(uuid,uuid,uuid,bigint,bigint,bigint,boolean)', 'EXECUTE') AS bind,
        has_function_privilege($1, 'public.academy_business_category_details(uuid)', 'EXECUTE') AS details`, [role],
    )).rows[0];
    assert.deepEqual(rights, { bind: false, details: false });
  }

  // Put the assistant context back and hold its authorized transaction open.
  // Revoking its assignment must wait for that transaction to finish.
  const restored = (await switchTo(global.token, systemContext.contextVersion, schoolA, 'ASSISTANT_COACH')).body;
  const connection = await runtime.connect();
  const proof = proofs.get(global.token)!;
  await connection.query('BEGIN');
  try {
    await connection.query('SELECT * FROM public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,false)',
      [authId('global'), proof.session, global.sessionId, restored.contextVersion, proof.authenticatedAt, now() + 120]);
    let revoked = false;
    const revocation = pool.query(
      "DELETE FROM public.school_coach_assignments WHERE user_id=$1 AND assignment_role='ASSISTANT_COACH'",
      [userId('global')],
    ).then(() => { revoked = true; });
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(revoked, false);
    await connection.query('COMMIT');
    await revocation;
  } finally {
    await connection.query('ROLLBACK');
    connection.release();
  }
  assert.deepEqual((await coachGet('/categories', restored.contextVersion)).body.categories, []);

  const administrative = (await select(global.token, restored.contextVersion, {
    kind: 'school_administration', schoolId: schoolA, reason: 'SCHOOL_SETTINGS',
  })).body;
  const mutation = await runtime.connect();
  let selected = false;
  let nextContext: Promise<{ status: number; body: any }> | undefined;
  try {
    await mutation.query('BEGIN');
    await mutation.query('SELECT * FROM public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,true)',
      [authId('global'), proof.session, global.sessionId, administrative.contextVersion, proof.authenticatedAt, now() + 120]);
    await mutation.query('UPDATE public.schools SET city = $1 WHERE id = $2', ['Scoped write', schoolA]);
    nextContext = switchTo(global.token, administrative.contextVersion, schoolA, 'HEAD_COACH')
      .then((response) => { selected = true; return response; });
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(selected, false);
    await mutation.query('COMMIT');
  } finally {
    await mutation.query('ROLLBACK');
    mutation.release();
  }
  assert.equal((await nextContext)?.status, 200);
  assert.equal((await pool.query('SELECT city FROM public.schools WHERE id=$1', [schoolA])).rows[0].city, 'Scoped write');
  error(await inContext('/schools/' + schoolA, global.token, global.sessionId, administrative.contextVersion,
    'PATCH', { city: 'Stale write' }), 409, 'STALE_CONTEXT');

  await pool.query('UPDATE academy_business_private.administrator_invariants SET enabled=true');
  await assert.rejects(pool.query('DELETE FROM public.global_user_roles WHERE user_id=$1', [userId('global')]),
    { code: '23514', message: 'LAST_GLOBAL_ADMINISTRATOR' });
  await assert.rejects(pool.query(
    "UPDATE public.school_memberships SET status='inactive' WHERE school_id=$1 AND user_id=$2", [schoolB, userId('multi')],
  ), { code: '23514', message: 'LAST_SCHOOL_ADMINISTRATOR' });
  await assert.rejects(pool.query('UPDATE public.users SET active=false WHERE id=$1', [userId('multi')]),
    { code: '23514', message: 'LAST_SCHOOL_ADMINISTRATOR' });
  await pool.query("INSERT INTO public.school_membership_roles(school_id,user_id,role) VALUES($1,$2,'SCHOOL_ADMIN')",
    [schoolA, userId('global')]);
  const attempts = await Promise.allSettled([userId('global'), userId('multi')].map((actor) => pool.query(
    "UPDATE public.school_membership_roles SET status='inactive' WHERE school_id=$1 AND user_id=$2 AND role='SCHOOL_ADMIN'",
    [schoolA, actor],
  )));
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((attempt) => attempt.status === 'rejected' &&
    attempt.reason.message === 'LAST_SCHOOL_ADMINISTRATOR').length, 1);

  // The new master-data routes keep system administration separate from sport.
  const current = (await me(global.token)).body;
  const system = (await select(global.token, current.contextVersion, { kind: 'system' })).body;
  const sys = (route: string, method = 'GET', body?: object) =>
    inContext(route, global.token, global.sessionId, system.contextVersion, method, body);
  const schools = await sys('/schools');
  assert.equal(schools.status, 200);
  assert.deepEqual(new Set(schools.body.schools.map((school: { id: string }) => school.id)),
    new Set([schoolA, schoolB, schoolC]));
  error(await sys('/players'), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await sys('/schools', 'POST', { name: 'No administrator' }), 403, 'MEMBERSHIP_REAUTH_REQUIRED');
  await pool.query('UPDATE public.users SET active=false WHERE id=$1', [userId('inactiveSchool')]);
  error(await sys('/schools/' + schoolC + '/status', 'PATCH', { active: true }), 409, 'LAST_SCHOOL_ADMINISTRATOR');
  assert.equal((await sys('/schools/' + schoolB + '/status', 'PATCH', { active: false })).body.school.active, false);
  assert.equal((await sys('/schools/' + schoolB + '/status', 'PATCH', { active: true })).body.school.active, true);

  const admin = (await select(global.token, system.contextVersion, {
    kind: 'school_administration', schoolId: schoolA, reason: 'SCHOOL_SETTINGS',
  })).body;
  const schoolAdmin = (route: string, method = 'GET', body?: object) =>
    inContext(route, global.token, global.sessionId, admin.contextVersion, method, body);
  const logo = 'data:image/png;base64,AAAA';
  assert.equal((await schoolAdmin('/schools/' + schoolA + '/logo', 'POST', { logo })).body.school.logo, logo);
  assert.equal((await schoolAdmin('/schools/' + schoolA + '/logo', 'POST', { logo: null })).body.school.logo, null);
  error(await schoolAdmin('/schools/' + schoolB + '/logo', 'POST', { logo }), 404, 'SCHOOL_NOT_FOUND');

  const newSeason = await schoolAdmin('/seasons', 'POST', {
    name: '2027/28', start_date: '2027-08-01', end_date: '2028-07-01', is_current: true,
  });
  assert.equal(newSeason.status, 201);
  const secondSeason = await schoolAdmin('/seasons/' + seasonA, 'PATCH', { is_current: true });
  assert.equal(secondSeason.status, 200);
  assert.equal((await schoolAdmin('/seasons')).body.seasons.filter((season: { is_current: boolean }) => season.is_current).length, 1);
  error(await schoolAdmin('/seasons/' + seasonB, 'PATCH', { active: false }), 404, 'SEASON_NOT_FOUND');

  const newCategory = await schoolAdmin('/categories', 'POST', { name: 'New category', age_group: 'U12', season_id: seasonA });
  assert.equal(newCategory.status, 201);
  const categoryId = newCategory.body.category.id;
  assert.equal((await schoolAdmin('/categories/' + categoryId, 'PATCH', { age_group: 'U13' })).body.category.age_group, 'U13');
  error(await schoolAdmin('/categories/' + categoryId, 'PATCH', { season_id: seasonB }), 404, 'SEASON_NOT_FOUND');
  error(await schoolAdmin('/categories/' + categoryId, 'PATCH', { head_coach_ids: [] }), 409,
    'COACH_ASSIGNMENTS_REQUIRE_MEMBERSHIP_WORKFLOW');
  error(await schoolAdmin('/players'), 403, 'CONTEXT_NOT_AVAILABLE');
  await pool.query("UPDATE public.school_membership_roles SET status='active' WHERE school_id=$1 AND user_id=$2 AND role='SCHOOL_ADMIN'",
    [schoolA, userId('multi')]);
  // The earlier deactivation set a second-resolution authentication fence.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const semesterLogin = await login('multi');
  assert.equal(semesterLogin.status, 200, semesterLogin.body.error);
  const semesterUser = semesterLogin.body;
  const selectedSemesterContext = await switchTo(semesterUser.token, semesterUser.contextVersion, schoolA, 'SCHOOL_ADMIN');
  assert.equal(selectedSemesterContext.status, 200, selectedSemesterContext.body.error);
  const semesterContext = selectedSemesterContext.body;
  const semesterApi = (route: string, method = 'GET', body?: object) =>
    inContext(route, semesterUser.token, semesterUser.sessionId, semesterContext.contextVersion, method, body);
  const semesterDates = { start_date: '2026-09-01', end_date: '2027-01-15' };
  const semesterRoute = '/seasons/' + seasonA + '/semesters';
  const savedSemester = await semesterApi(semesterRoute + '/autumn', 'PATCH', semesterDates);
  assert.equal(savedSemester.status, 200, savedSemester.body.error);
  assert.equal((await semesterApi(semesterRoute)).body.semesters[0].end_date, semesterDates.end_date);
  error(await schoolAdmin(semesterRoute + '/autumn', 'PATCH', semesterDates), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await semesterApi('/seasons/' + seasonB + '/semesters/autumn', 'PATCH', semesterDates), 404, 'SEASON_NOT_FOUND');

  await pool.query('CREATE TABLE public.test_public_grant (id integer); GRANT SELECT ON public.test_public_grant TO PUBLIC');
  try {
    error(await schoolAdmin('/seasons'), 503, 'BUSINESS_RUNTIME_UNSAFE');
  } finally {
    await pool.query('DROP TABLE public.test_public_grant');
  }
  await assert.rejects(runtime.query('SELECT public.is_head_coach_assigned_to_category($1,$2)', [schoolA, categoryHead]),
    { code: '42501' });


  // Use a regular school role for individual players, never the system role.
  const coach = (await switchTo(global.token, admin.contextVersion, schoolA, 'HEAD_COACH')).body;
  const coachApi = (route: string, method = 'GET', body?: object) =>
    inContext(route, global.token, global.sessionId, coach.contextVersion, method, body);
  const player = await coachApi('/players', 'POST', {
    first_name: 'Synthetic', last_name: 'Player', date_of_birth: '2015-03-10',
    category_id: categoryHead, position: 'MF', dominant_foot: 'both',
    joined_date: '2026-09-10', status: 'active',
  });
  assert.equal(player.status, 201, JSON.stringify(player.body));
  const playerId = player.body.player.id;
  assert.equal(player.body.player.history.length, 1);
  const originalPlan = await coachApi('/development-plans', 'POST', {
    player_id: playerId, title: 'Synthetic goal', target_date: '2026-12-01', focus_area: 'tactical', progress_percent: 30,
  });
  assert.equal(originalPlan.status, 201, JSON.stringify(originalPlan.body));
  const planId = originalPlan.body.plan.id;

  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryId, effective_date: '2026-10-01' }), 404, 'CATEGORY_NOT_FOUND');
  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryOther, effective_date: '2026-10-01' }), 404, 'CATEGORY_NOT_FOUND');
  assert.equal((await coachApi('/players/' + playerId, 'PATCH', { status: 'injured' })).body.player.status, 'injured');
  await pool.query(
    `INSERT INTO public.school_coach_assignments (school_id,category_id,user_id,assignment_role)
     VALUES($1,$2,$3,'HEAD_COACH')`, [schoolA, categoryId, userId('global')],
  );
  const cookieRuntimeLogin = await fetch(business + '/api/auth/login', {
    method: 'POST', headers: { ...browserHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email('global'), password: testPassword }),
  });
  const cookieRuntime = cookieRuntimeLogin.headers.get('set-cookie')!.split(';')[0];
  const browserBusiness = { ...browserHeaders, Cookie: cookieRuntime, 'Content-Type': 'application/json' };
  const before = await cookieRuntimeLogin.json();
  const coachSelection = await fetch(business + '/api/me/context', {
    method: 'PUT', headers: browserBusiness, body: JSON.stringify({
      expectedVersion: before.contextVersion, kind: 'school', schoolId: schoolA, role: 'HEAD_COACH',
    }),
  });
  assert.equal(coachSelection.status, 200);
  const browserChosen = await coachSelection.json();
  const coachBrowserHeaders = { ...browserBusiness, 'X-Work-Session-Id': browserChosen.sessionId, 'X-Context-Version': browserChosen.contextVersion };
  const bootstrap = await fetch(business + '/api/schools/current', { headers: coachBrowserHeaders });
  assert.equal(bootstrap.status, 200);
  const scopeRevision = bootstrap.headers.get('X-Work-Scope');
  assert.match(scopeRevision ?? '', /^[a-f0-9]{64}$/);

  const moved = await coachApi('/players/' + playerId + '/change-category', 'POST', {
    new_category_id: categoryId, effective_date: '2026-10-01',
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.player.id, playerId);
  assert.deepEqual(moved.body.player.history.map((item: { category_id: string; valid_to: string | null }) =>
    [item.category_id, item.valid_to]), [[categoryHead, '2026-10-01'], [categoryId, null]]);
  await pool.query("DELETE FROM public.school_coach_assignments WHERE user_id=$1 AND category_id=$2 AND assignment_role='HEAD_COACH'",
    [userId('global'), categoryHead]);
  const oldScope = await fetch(business + '/api/categories', {
    headers: { ...coachBrowserHeaders, 'X-Work-Scope': scopeRevision! },
  });
  assert.equal(oldScope.status, 409);
  assert.equal((await oldScope.json()).error, 'STALE_CONTEXT');
  const renewed = await fetch(business + '/api/schools/current', { headers: coachBrowserHeaders });
  assert.equal(renewed.status, 200);
  assert.notEqual(renewed.headers.get('X-Work-Scope'), scopeRevision);
  assert.deepEqual((await coachApi('/players/' + playerId)).body.player.history.map((item: { category_id: string }) =>
    item.category_id), [categoryId]);
  assert.equal((await coachApi('/players/' + playerId + '/scoring')).status, 200);

  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryId, effective_date: 'bad-date' }), 400, 'INVALID_EFFECTIVE_DATE');
  error(await coachApi('/players/' + playerId, 'PATCH', { status: 'invalid' }), 400, 'INVALID_PLAYER_STATUS');

  const day = '2026-10-10';
  const eventInput = { title: 'Synthetic training', category_id: categoryId, session_date: day, start_time: '18:00', end_time: '19:00', focus_area: 'technical' };
  const creation = await coachApi('/trainings', 'POST', eventInput);
  assert.equal(creation.status, 201, creation.body.error);
  const eventId = creation.body.training.id;
  const eventPath = '/trainings/' + eventId;
  assert.equal((await coachApi(eventPath)).body.training.id, eventId);
  assert.equal((await coachApi('/trainings')).body.total, 1);
  assert.equal((await coachApi(eventPath, 'PATCH', { title: 'Scoped training' })).body.training.title, 'Scoped training');
  error(await coachApi(eventPath, 'PATCH', { focus_area: 'invalid' }), 400, 'INVALID_TRAINING_FOCUS');
  error(await coachApi('/trainings', 'POST', { ...eventInput, category_id: categoryOther }), 404, 'CATEGORY_NOT_FOUND');
  const separateAdmin = (await login('global')).body;
  const separateContext = (await select(separateAdmin.token, separateAdmin.contextVersion, {
    kind: 'school_administration', schoolId: schoolA, reason: 'SCHOOL_SETTINGS',
  })).body;
  for (const path of [eventPath, eventPath + '/roster']) {
    error(await inContext(path, separateAdmin.token, separateAdmin.sessionId, separateContext.contextVersion),
      403, 'CONTEXT_NOT_AVAILABLE');
  }
  const foreignTraining = id(151);
  await pool.query(`INSERT INTO public.training_sessions (id,school_id,category_id,season_id,coach_id,title,
    session_date,start_time,end_time,focus_area,status) VALUES ($1,$2,$3,$4,$5,'Foreign','2026-10-10','18:00','19:00','technical','scheduled')`,
    [foreignTraining, schoolB, categoryOther, seasonB, userId('multi')]);
  error(await coachApi('/trainings/' + foreignTraining), 404, 'TRAINING_NOT_FOUND');

  const emptyCategory = id(163);
  await pool.query("INSERT INTO public.categories(id,school_id,season_id,name,age_group) VALUES($1,$2,$3,'Empty','U13')",
    [emptyCategory, schoolA, seasonA]);
  for (const assignedCategory of [emptyCategory, categoryAssistant]) {
    await pool.query("INSERT INTO public.school_coach_assignments(school_id,category_id,user_id,assignment_role) VALUES($1,$2,$3,'HEAD_COACH')",
      [schoolA, assignedCategory, userId('global')]);
  }
  const emptyTraining = await coachApi('/trainings', 'POST', { ...eventInput, category_id: emptyCategory, title: 'Unknown roster' });
  assert.equal(emptyTraining.status, 201);
  assert.equal(emptyTraining.body.training.attendance_summary.total_players, null);
  const emptyAttendance = await coachApi('/trainings/' + emptyTraining.body.training.id + '/attendance');
  assert.equal(emptyAttendance.body.coverage.expected, null);

  const alternate = await coachApi('/players', 'POST', {
    first_name: 'Synthetic', last_name: 'Alternate', date_of_birth: '2015-03-10',
    category_id: categoryAssistant, position: 'MF', dominant_foot: 'both',
    joined_date: '2026-10-05', status: 'active',
  });
  assert.equal(alternate.status, 201);
  const alternateId = alternate.body.player.id;
  const rosterPath = eventPath + '/roster';
  const firstRoster = await coachApi(rosterPath, 'POST', { version: 0, playerIds: [playerId, alternateId] });
  assert.equal(firstRoster.status, 200, firstRoster.body.error);
  assert.equal(firstRoster.body.confirmed.version, 1);
  assert.equal(firstRoster.body.confirmed.confirmedBy, userId('global'));
  const competed = await Promise.all(['One', 'Two'].map((reason) => coachApi(rosterPath, 'POST', {
    version: 1, playerIds: [playerId, alternateId], reason,
  })));
  assert.deepEqual(competed.map((item) => item.status).sort(), [200, 409]);
  assert.equal((await coachApi(rosterPath)).body.history.length, 2);
  error(await coachApi(eventPath, 'DELETE'), 409, 'TRAINING_HAS_PROTECTED_RECORDS');

  const attend = eventPath + '/attendance';
  const rows = (items: { player_id: string; status: string; training_rating?: number }[]) => ({ entries: items });
  const marked = { player_id: playerId, status: 'present', training_rating: 8 };
  error(await coachApi(attend, 'POST', rows([marked, { player_id: id(999), status: 'present' }])), 403, 'PLAYER_OUTSIDE_TRAINING');
  assert.equal((await pool.query('SELECT count(*)::int AS num FROM public.attendance_records WHERE training_session_id=$1', [eventId])).rows[0].num, 0);
  const attendance = await coachApi(attend, 'POST', rows([marked]));
  assert.equal(attendance.status, 200, attendance.body.error);
  assert.deepEqual(attendance.body.coverage, { expected: 2, recorded: 1, outside: 0 });
  error(await coachApi(rosterPath, 'POST', { version: 2, playerIds: [alternateId], reason: 'Existing evidence' }),
    409, 'ROSTER_HAS_PLAYER_RECORDS');
  const parallel = await Promise.all([
    coachApi(rosterPath, 'POST', { version: 2, playerIds: [playerId], reason: 'Remove unrecorded player' }),
    coachApi(attend, 'POST', rows([{ player_id: alternateId, status: 'present' }])),
  ]);
  assert.ok((parallel[0].status === 200 && parallel[1].status === 403) ||
    (parallel[0].status === 409 && parallel[1].status === 200), JSON.stringify(parallel));
  const history = await coachApi('/players/' + playerId + '/attendance');
  assert.equal(history.body.history[0].training_rating, 8);

  const historicalLogin = (await login('multi')).body;
  const historicalCoach = (await switchTo(historicalLogin.token, historicalLogin.contextVersion, schoolA, 'HEAD_COACH')).body;
  const historicalApi = (route: string, method = 'GET', body?: object) =>
    inContext(route, historicalLogin.token, historicalLogin.sessionId, historicalCoach.contextVersion, method, body);
  const oldEvent = await historicalApi('/trainings', 'POST', { ...eventInput, category_id: categoryHead, session_date: '2026-09-20' });
  assert.equal(oldEvent.status, 201, oldEvent.body.error);
  const oldAttendance = '/trainings/' + oldEvent.body.training.id + '/attendance';
  assert.equal((await historicalApi(oldAttendance, 'POST', rows([marked]))).status, 200);
  error(await historicalApi('/players/' + playerId), 404, 'PLAYER_NOT_FOUND');
  const historicRecords = (await historicalApi('/players/' + playerId + '/attendance')).body.history;
  assert.deepEqual(historicRecords.map((record: { category_id: string }) => record.category_id), [categoryHead]);

  const oldRule = id(161);
  await pool.query(`INSERT INTO public.scoring_rule_versions
    (id,school_id,effective_on,created_by,late_cap,late_deduction,absence_score,late_discipline)
    VALUES($1,$2,'2026-08-01',$3,8,1,1,10)`, [oldRule, schoolA, userId('multi')]);
  const future = new Date(Date.now() + 172800000).toISOString().slice(0, 10);
  const newRules = await semesterApi('/scoring/rules', 'POST', {
    effective_on: future, late_cap: 9, late_deduction: 1, absence_score: 1, late_discipline: 10,
  });
  assert.equal(newRules.status, 201, newRules.body.error);
  assert.equal((await semesterApi('/scoring/rules')).body.rules.length, 2);
  error(await coachApi('/scoring/rules'), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await coachApi('/scoring/events/match/' + eventId), 404, 'EVENT_NOT_FOUND');
  error(await coachApi('/scoring/events/tournament/' + eventId, 'POST', {}), 404, 'EVENT_NOT_FOUND');
  const discipline = await coachApi('/scoring/events/training/' + eventId, 'POST', {
    player_id: playerId, status: 'late_unexcused', expected: true, late_minutes: 10,
  });
  assert.equal(discipline.status, 200, discipline.body.error);
  // Attendance had already pinned the default rules for this event/player.
  assert.equal(discipline.body.record.rule_id, null);
  const classifiedRecords = (await coachApi('/scoring/events/training/' + eventId)).body.records;
  assert.equal(classifiedRecords.find((row: { player_id: string }) => row.player_id === playerId).late_minutes, 10);
  const assistantTraining = await coachApi('/trainings', 'POST', { ...eventInput, title: 'Assistant reporting' });
  assert.equal(assistantTraining.status, 201);
  await pool.query(`INSERT INTO public.school_coach_assignments (school_id,category_id,user_id,assignment_role)
     VALUES($1,$2,$3,'ASSISTANT_COACH')`, [schoolA, categoryId, userId('global')]);
  const assistantSession = (await switchTo(global.token, coach.contextVersion, schoolA, 'ASSISTANT_COACH')).body;
  const assistantApi = (route: string, method = 'GET', body?: object) =>
    inContext(route, global.token, global.sessionId, assistantSession.contextVersion, method, body);
  assert.equal((await assistantApi(rosterPath)).body.canConfirm, false);
  error(await assistantApi(rosterPath, 'POST', { version: 3, playerIds: [playerId] }), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await assistantApi(eventPath, 'PATCH', { title: 'Denied' }), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await assistantApi('/scoring/events/training/' + eventId, 'POST',
    { player_id: playerId, status: 'absent_excused', expected: true }), 403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
  const assistantAttendance = await assistantApi('/trainings/' + assistantTraining.body.training.id + '/attendance', 'POST',
    { ...rows([marked]), mark_completed: true });
  assert.equal(assistantAttendance.status, 200, assistantAttendance.body.error);
  assert.equal(assistantAttendance.body.training.status, 'completed');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows: [acl] } = await pool.query(
      `SELECT has_table_privilege($1, 'public.training_roster_revisions', 'INSERT,SELECT') AS roster,
        has_function_privilege($1,'public.academy_confirm_training_roster(uuid,integer,uuid[],text)','EXECUTE') AS confirm`, [role]);
    assert.deepEqual(acl, { roster: false, confirm: false });
  }


  const baselineRatings = { technical_rating: 9, tactical_rating: 8, physical_rating: 9, mental_rating: 8 };
  const oldTrainingId = oldEvent.body.training.id;
  const oldEditor = '/trainings/' + oldTrainingId + '/evaluation-editor';
  const eventEditor = eventPath + '/evaluation-editor';
  const evaluate = (trainingId: string, player = playerId) => ({
    ...baselineRatings, player_id: player, training_id: trainingId, evaluation_date: day, period_label: 'Detail',
  });
  assert.deepEqual((await historicalApi(oldAttendance)).body.suggestions[playerId], { rating: 6, source: 'default', hasBaseline: false });
  assert.equal((await historicalApi(oldEditor)).body.players.find((row: { id: string }) => row.id === playerId).baseline, null);
  const oldDetail = await historicalApi('/evaluations', 'POST', evaluate(oldTrainingId));
  assert.equal(oldDetail.status, 201, JSON.stringify(oldDetail.body));
  assert.equal(oldDetail.body.evaluation.evaluation_date, '2026-09-20');
  assert.equal(oldDetail.body.evaluation.overall_rating, 8.5);
  assert.equal(oldDetail.body.evaluation.player_last_name, 'Player');
  assert.equal(oldDetail.body.evaluation.evaluator_name, 'Synthetic User');
  const currentDetail = await semesterApi('/evaluations', 'POST', evaluate(eventId));
  assert.equal(currentDetail.status, 201, JSON.stringify(currentDetail.body));
  const matchId = id(205), matchEvaluationId = id(206);
  await pool.query(`INSERT INTO public.matches(id,school_id,category_id,season_id,coach_id,opponent,match_date,kickoff_time,status)
    VALUES($1,$2,$3,$4,$5,'Synthetic opponent','2026-09-20','14:00','completed')`,
    [matchId, schoolA, categoryHead, seasonA, userId('multi')]);
  await pool.query(`INSERT INTO public.player_evaluations(id,school_id,player_id,category_id,season_id,evaluator_user_id,
    evaluation_date,period_label,technical_rating,tactical_rating,physical_rating,mental_rating,base_rating,overall_rating,match_id,rating_scale)
    VALUES($1,$2,$3,$4,$5,$6,'2026-09-20','Synthetic match',9,9,9,9,9,9,$7,10)`,
    [matchEvaluationId, schoolA, playerId, categoryHead, seasonA, userId('multi'), matchId]);
  assert.equal((await historicalApi('/evaluations/' + matchEvaluationId, 'PATCH', { notes: 'Recorded' })).status, 200);
  const legacyStaff = await login('multi', legacy);
  assert.equal(legacyStaff.status, 200, JSON.stringify(legacyStaff.body));
  const legacyEvaluations = await fetch(legacy + '/api/evaluations?playerId=' + playerId,
    { headers: { Authorization: 'Bearer ' + legacyStaff.body.token } });
  assert.equal(legacyEvaluations.status, 200);
  assert.ok((await legacyEvaluations.json()).evaluations.some((row: { id: string }) => row.id === matchEvaluationId));
  const matchInput = { category_id: categoryId, opponent: 'Synthetic opponent', match_date: day, kickoff_time: '18:00' };
  const createdMatch = await semesterApi('/matches', 'POST', matchInput);
  assert.equal(createdMatch.status, 201, JSON.stringify(createdMatch.body));
  const matchPath = '/matches/' + createdMatch.body.match.id;
  assert.equal((await assistantApi(matchPath)).body.match.opponent, matchInput.opponent);
  error(await assistantApi(matchPath, 'PATCH', { opponent: 'Denied' }), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await historicalApi(matchPath), 404, 'Match not found');
  error(await semesterApi('/matches', 'POST', { ...matchInput, category_id: categoryOther }), 404, 'Category not found');
  const appearance = { player_id: playerId, played: true, goals: 0 };
  assert.equal((await assistantApi(matchPath + '/appearances', 'POST', { entries: [appearance, { ...appearance, player_id: id(999) }] })).status, 404);
  assert.equal((await pool.query('SELECT 1 FROM public.match_appearances WHERE match_id=$1', [createdMatch.body.match.id])).rowCount, 0);
  const completed = await assistantApi(matchPath + '/appearances', 'POST', {
    entries: [appearance], goals_for: 2, goals_against: 0, mark_completed: true,
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  const matchHistory = await assistantApi('/players/' + playerId + '/matches');
  assert.equal(matchHistory.status, 200, JSON.stringify(matchHistory.body));
  assert.equal(matchHistory.body.summary.appearances, 1);
  assert.ok(matchHistory.body.history[0].unknown_stats.includes('minutes_played'));
  assert.equal((await semesterApi('/scoring/events/match/' + createdMatch.body.match.id, 'POST', {
    player_id: playerId, status: 'on_time', expected: true,
  })).status, 200);
  const ratedMatch = await assistantApi('/evaluations', 'POST', { ...baselineRatings, player_id: playerId,
    match_id: createdMatch.body.match.id, evaluation_date: day, period_label: 'Match' });
  assert.equal(ratedMatch.status, 201, JSON.stringify(ratedMatch.body));
  const scoringHistory = await assistantApi('/players/' + playerId + '/scoring');
  assert.ok(scoringHistory.body.events.some((event: { event_id: string }) => event.event_id === createdMatch.body.match.id));

  const tournamentInput = { category_id: categoryId, name: 'Synthetic tournament', start_date: day, end_date: day,
    participant_count: 4, duration_minutes: 20, status: 'completed', player_ids: [playerId] };
  error(await assistantApi('/tournaments', 'POST', tournamentInput), 403, 'CONTEXT_NOT_AVAILABLE');
  const tournament = await semesterApi('/tournaments', 'POST', tournamentInput);
  assert.equal(tournament.status, 201, JSON.stringify(tournament.body));
  const tournamentId = tournament.body.tournament.id;
  assert.ok((await assistantApi('/tournaments')).body.tournaments.some((item: { id: string }) => item.id === tournamentId));
  assert.equal((await semesterApi('/tournaments/' + tournamentId, 'PATCH', { ...tournamentInput, placement: 2 })).status, 200);
  const tournamentMatch = await semesterApi('/matches', 'POST', { ...matchInput, tournament_id: tournamentId, stage: 'final' });
  assert.equal(tournamentMatch.status, 201, JSON.stringify(tournamentMatch.body));
  const ratedTournament = await assistantApi('/evaluations', 'POST', { ...baselineRatings, player_id: playerId,
    tournament_id: tournamentId, evaluation_date: day, period_label: 'Tournament' });
  assert.equal(ratedTournament.status, 201, JSON.stringify(ratedTournament.body));
  error(await assistantApi('/evaluations', 'POST', { ...baselineRatings, player_id: playerId,
    match_id: tournamentMatch.body.match.id, evaluation_date: day, period_label: 'Tournament match' }), 404, 'EVENT_NOT_FOUND');

  const oldEvaluationId = oldDetail.body.evaluation.id;
  const currentEvaluationId = currentDetail.body.evaluation.id;
  assert.equal((await pool.query('SELECT count(*)::int AS num FROM public.semester_baselines WHERE player_id=$1', [playerId])).rows[0].num, 1);
  assert.equal((await assistantApi(eventEditor)).body.players.find((row: { id: string }) => row.id === playerId).baseline, null);
  assert.equal((await assistantApi(eventEditor)).body.canCorrect, false);
  assert.equal((await historicalApi(oldEditor)).body.canCorrect, true);
  error(await assistantApi('/evaluations/' + oldEvaluationId, 'PATCH', { notes: 'Out of scope' }), 404, 'EVALUATION_NOT_FOUND');
  error(await assistantApi('/evaluations/' + currentEvaluationId, 'PATCH', { notes: 'Different author' }), 403, 'ASSISTANT_EVALUATION_OWNER_REQUIRED');
  error(await assistantApi('/players/' + playerId + '/semester-progress?seasonId=' + seasonB), 404, 'SEASON_NOT_FOUND');
  error(await assistantApi('/evaluations?playerId=' + id(999)), 404, 'PLAYER_NOT_FOUND');
  error(await assistantApi('/evaluations', 'POST', evaluate(foreignTraining)), 404, 'TRAINING_NOT_FOUND');
  error(await assistantApi('/evaluations', 'POST', evaluate(eventId, id(999))), 403, 'PLAYER_OUTSIDE_TRAINING');
  error(await historicalApi('/evaluations', 'POST', { ...evaluate(oldTrainingId), match_id: id(990) }), 400, 'INVALID_EVALUATION_EVENT');
  error(await historicalApi('/evaluations', 'POST', { ...evaluate(oldTrainingId), tournament_id: id(990) }), 400, 'INVALID_EVALUATION_EVENT');
  error(await historicalApi('/evaluations/' + oldEvaluationId, 'PATCH', { technical_rating: 11 }), 400, 'INVALID_EVALUATION_RATINGS');
  const assistantOwn = await assistantApi('/evaluations', 'POST', evaluate(assistantTraining.body.training.id));
  assert.equal(assistantOwn.status, 201, JSON.stringify(assistantOwn.body));
  assert.equal((await assistantApi('/evaluations/' + assistantOwn.body.evaluation.id, 'PATCH', { notes: 'Own note' })).body.evaluation.notes, 'Own note');
  const parallelDetail = await Promise.all([1, 2].map(() => historicalApi('/evaluations', 'POST', evaluate(oldTrainingId))));
  assert.deepEqual(parallelDetail.map((result) => result.status), [409, 409]);

  const oldProgress = await historicalApi('/players/' + playerId + '/semester-progress?seasonId=' + seasonA);
  assert.equal(oldProgress.status, 200, JSON.stringify(oldProgress.body));
  const progress = oldProgress.body.progress[0];
  assert.equal(progress.count, 1);
  assert.equal(progress.latest.overall_rating, 8.5);
  assert.deepEqual(progress.averageAbilities, baselineRatings);
  assert.equal(progress.baseline.evaluation_id, oldEvaluationId);
  assert.equal((await assistantApi('/players/' + playerId + '/semester-progress')).body.progress.length, 0);
  assert.deepEqual((await historicalApi('/players/' + playerId + '/evaluations')).body.evaluations.map((row: { id: string }) => row.id).sort(),
    [oldEvaluationId, matchEvaluationId].sort());
  assert.deepEqual((await historicalApi('/evaluations?playerId=' + playerId)).body.evaluations.map((row: { id: string }) => row.id).sort(),
    [oldEvaluationId, matchEvaluationId].sort());

  const baselineCorrectionPath = oldEditor + '/' + playerId + '/baseline';
  const correctedRatings = { ...baselineRatings, technical_rating: 7 };
  error(await assistantApi(eventEditor + '/' + playerId + '/baseline', 'PATCH', { ratings: correctedRatings, reason: 'Denied' }),
    403, 'CONTEXT_NOT_AVAILABLE');
  error(await historicalApi(oldEditor + '/' + id(999) + '/baseline', 'PATCH', { ratings: correctedRatings, reason: 'Denied' }),
    403, 'PLAYER_OUTSIDE_TRAINING');
  const correction = await historicalApi(baselineCorrectionPath, 'PATCH', { ratings: correctedRatings, reason: 'Synthetic correction' });
  assert.equal(correction.status, 200, JSON.stringify(correction.body));
  assert.equal(correction.body.baseline.overall_rating, 8);
  assert.deepEqual(correction.body.baseline.history[0].previous, baselineRatings);
  assert.equal(correction.body.baseline.history[0].changed_by, userId('multi'));
  assert.equal(correction.body.baseline.history[0].reason, 'Synthetic correction');
  assert.equal((await historicalApi('/players/' + playerId + '/semester-progress')).body.progress[0].latest.overall_rating, 8.5);
  const concurrentCorrections = await Promise.all([6, 8].map((technical_rating) =>
    historicalApi(baselineCorrectionPath, 'PATCH', { ratings: { ...baselineRatings, technical_rating }, reason: 'Concurrent correction' })));
  assert.deepEqual(concurrentCorrections.map((result) => result.status), [200, 200]);
  const finalCorrection = (await historicalApi(oldEditor)).body.players.find((row: { id: string }) => row.id === playerId).baseline;
  assert.equal(finalCorrection.history.length, 3);
  assert.deepEqual(finalCorrection.history[2].previous, finalCorrection.history[1].ratings);
  assert.equal((await historicalApi('/players/' + playerId + '/semester-progress')).body.progress[0].baseline.history.length, 0);

  const freeEvaluation = { ...baselineRatings, player_id: playerId, evaluation_date: day, period_label: 'Standalone' };
  const standalone = await assistantApi('/evaluations', 'POST', freeEvaluation);
  assert.equal(standalone.status, 201, JSON.stringify(standalone.body));
  assert.equal(standalone.body.evaluation.category_id, categoryId);
  error(await historicalApi('/evaluations', 'POST', freeEvaluation), 404, 'PLAYER_NOT_FOUND');
  const historicScaleId = id(208);
  await pool.query(`INSERT INTO public.player_evaluations(id,school_id,player_id,category_id,season_id,evaluator_user_id,
    evaluation_date,period_label,technical_rating,tactical_rating,physical_rating,mental_rating,base_rating,overall_rating,rating_scale)
    VALUES($1,$2,$3,$4,$5,$6,'2026-09-20','Synthetic 1–5 scale',4,4,4,4,4,4,5)`,
    [historicScaleId, schoolA, playerId, categoryHead, seasonA, userId('multi')]);
  const normalized = (await historicalApi('/players/' + playerId + '/evaluations')).body.evaluations
    .find((row: { id: string }) => row.id === historicScaleId);
  assert.equal(normalized.overall_rating, 7.75);
  assert.equal(normalized.rating_scale, 5);
  const revision = await historicalApi('/evaluations/' + historicScaleId, 'PATCH', baselineRatings);
  assert.equal(revision.status, 200, JSON.stringify(revision.body));
  assert.equal(revision.body.evaluation.overall_rating, 8.5);
  assert.equal(revision.body.evaluation.original_scores.overall_rating, 4);
  assert.equal(revision.body.evaluation.original_scores.rating_scale, 5);

  const planPath = '/development-plans/' + planId;
  assert.equal((await historicalApi('/players/' + playerId + '/development-plans')).body.plans[0].id, planId);
  assert.equal((await historicalApi('/development-plans?playerId=' + playerId)).body.plans[0].player_last_name, 'Player');
  error(await historicalApi(planPath, 'PATCH', { progress_percent: 40 }), 403, 'DEVELOPMENT_PLAN_NOT_EDITABLE');
  error(await assistantApi('/development-plans', 'POST', { player_id: playerId, title: 'Denied', target_date: day }),
    403, 'CONTEXT_NOT_AVAILABLE');
  const achieved = await semesterApi(planPath, 'PATCH', { status: 'achieved' });
  assert.equal(achieved.status, 200, JSON.stringify(achieved.body));
  assert.equal(achieved.body.plan.progress_percent, 100);

  const frequencyPath = '/categories/' + categoryHead + '/evaluation-frequency';
  assert.equal((await historicalApi(frequencyPath)).body.frequency, 'monthly');
  error(await historicalApi(frequencyPath, 'PATCH', { frequency: 'weekly' }), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await semesterApi(frequencyPath, 'PATCH', { frequency: 'weekly' })).body.frequency, 'weekly');
  error(await semesterApi('/categories/' + categoryOther + '/evaluation-frequency'), 404, 'CATEGORY_NOT_FOUND');

  const periodicPath = '/categories/' + categoryHead + '/periodic-evaluations';
  const currentPeriodicPath = '/categories/' + categoryId + '/periodic-evaluations';
  const period = { period_start: '2026-09-14', period_end: '2026-09-20' };
  const periodic = { ...period, kind: 'periodic', semester_kind: 'autumn', player_id: playerId, ratings: baselineRatings,
    evaluation_date: period.period_end };
  error(await historicalApi(periodicPath, 'POST', { ...periodic, player_id: id(999) }), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await historicalApi(periodicPath, 'POST', { entries: [periodic, { ...periodic, player_id: id(999) }] }),
    400, 'INVALID_INDIVIDUAL_RECORD');
  const periodicRace = await Promise.all([1, 2].map(() => historicalApi(periodicPath, 'POST', periodic)));
  assert.deepEqual(periodicRace.map((result) => result.status).sort(), [201, 409], JSON.stringify(periodicRace));
  const confirmed = periodicRace.find((result) => result.status === 201)!.body.assessment;
  assert.equal(confirmed.overall_rating, 8.5);
  const query = '?' + new URLSearchParams({ ...period, kind: 'periodic', semester_kind: 'autumn' });
  const workspace = await historicalApi(periodicPath + query);
  assert.equal(workspace.status, 200, JSON.stringify(workspace.body));
  assert.equal(workspace.body.roster.find((row: { id: string }) => row.id === playerId).saved.id, confirmed.id);
  const laterPeriod = { period_start: '2026-10-05', period_end: '2026-10-11' };
  const laterAssessment = await assistantApi(currentPeriodicPath, 'POST',
    { ...periodic, ...laterPeriod, evaluation_date: laterPeriod.period_end });
  assert.equal(laterAssessment.status, 201, JSON.stringify(laterAssessment.body));
  assert.deepEqual((await historicalApi('/players/' + playerId + '/semester-progress')).body.assessments.map((row: { id: string }) => row.id),
    [confirmed.id]);
  assert.deepEqual((await assistantApi('/players/' + playerId + '/semester-progress')).body.assessments.map((row: { id: string }) => row.id),
    [laterAssessment.body.assessment.id]);
  const final = { ...periodic, kind: 'final', period_start: semesterDates.start_date, period_end: semesterDates.end_date };
  assert.equal((await historicalApi(periodicPath, 'POST', final)).status, 201);
  assert.equal((await assistantApi(currentPeriodicPath, 'POST', final)).status, 409);

  // The same subject in a different active school and the global administrator
  // cannot use the evaluation routes or narrow the scope with filter UUIDs.
  const secondSchool = (await login('multi')).body;
  const secondSchoolContext = (await switchTo(secondSchool.token, secondSchool.contextVersion, schoolB, 'SCHOOL_ADMIN')).body;
  error(await inContext('/players/' + playerId + '/evaluations', secondSchool.token, secondSchool.sessionId,
    secondSchoolContext.contextVersion), 404, 'PLAYER_NOT_FOUND');
  error(await inContext('/evaluations/' + oldEvaluationId, secondSchool.token, secondSchool.sessionId,
    secondSchoolContext.contextVersion, 'PATCH', { notes: 'Denied' }), 404, 'EVALUATION_NOT_FOUND');
  error(await inContext(oldEditor, separateAdmin.token, separateAdmin.sessionId, separateContext.contextVersion), 403, 'CONTEXT_NOT_AVAILABLE');
  const platformLogin = (await login('global')).body;
  const platformContext = (await select(platformLogin.token, platformLogin.contextVersion, { kind: 'system' })).body;
  error(await inContext('/evaluations', platformLogin.token, platformLogin.sessionId, platformContext.contextVersion), 403, 'CONTEXT_NOT_AVAILABLE');
  const parentLogin = (await login('single')).body;
  error(await inContext('/players/' + playerId + '/development-plans', parentLogin.token, parentLogin.sessionId, parentLogin.contextVersion),
    403, 'CONTEXT_NOT_AVAILABLE');

  const rlsSession = await runtime.connect();
  const assistantProof = proofs.get(global.token)!;
  try {
    await rlsSession.query('BEGIN');
    await rlsSession.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,true)',
      [authId('global'), assistantProof.session, global.sessionId, assistantSession.contextVersion, assistantProof.authenticatedAt, now() + 120]);
    assert.deepEqual((await rlsSession.query('SELECT id FROM public.player_evaluations WHERE id=ANY($1::uuid[])',
      [[oldEvaluationId, currentEvaluationId]])).rows, [{ id: currentEvaluationId }]);
    assert.equal((await rlsSession.query("UPDATE public.player_evaluations SET notes='Denied' WHERE id=$1", [currentEvaluationId])).rowCount, 0);
    assert.deepEqual((await rlsSession.query("SELECT id FROM public.academy_individual_identities(ARRAY[$1::uuid],'evaluation')", [oldEvaluationId])).rows, []);
    assert.deepEqual((await rlsSession.query("SELECT id FROM public.academy_assessment_roster($1,$2,$3,'autumn')",
      [schoolA, categoryHead, seasonA])).rows, []);
    assert.deepEqual((await rlsSession.query("SELECT public.academy_baseline_history($1,$2,'autumn',$3) AS history",
      [schoolA, seasonA, playerId])).rows, [{ history: [] }]);
    assert.deepEqual((await rlsSession.query('SELECT player_id FROM public.academy_correct_training_baseline($1,$2,$3::smallint[],$4)',
      [eventId, playerId, [8, 8, 8, 8], 'Denied'])).rows, []);

    await rlsSession.query('SAVEPOINT history_tampering');
    await assert.rejects(rlsSession.query("UPDATE public.player_evaluations SET original_scores='{}' WHERE id=$1",
      [standalone.body.evaluation.id]), { code: '42501' });
    await rlsSession.query('ROLLBACK TO SAVEPOINT history_tampering');

    const batchGood = id(200), batchDenied = id(201);
    await rlsSession.query('SAVEPOINT assessment_batch');
    await assert.rejects(rlsSession.query(
      `INSERT INTO public.periodic_player_evaluations(id,school_id,season_id,category_id,semester_kind,kind,player_id,evaluator_user_id,
       period_start,period_end,evaluation_date,technical_rating,tactical_rating,physical_rating,mental_rating)
       VALUES ($1,$3,$4,$5,'autumn','extraordinary',$6,$8,'2026-10-05','2026-10-11','2026-10-11',8,8,8,8),
              ($2,$3,$4,$5,'autumn','extraordinary',$7,$8,'2026-10-05','2026-10-11','2026-10-11',8,8,8,8)`,
      [batchGood, batchDenied, schoolA, seasonA, categoryId, playerId, id(999), userId('global')]), { code: '42501' });
    await rlsSession.query('ROLLBACK TO SAVEPOINT assessment_batch');
    assert.deepEqual((await rlsSession.query('SELECT id FROM public.periodic_player_evaluations WHERE id=ANY($1::uuid[])',
      [[batchGood, batchDenied]])).rows, []);
  } finally {
    await rlsSession.query('ROLLBACK');
    rlsSession.release();
  }

  for (const role of ['anon', 'authenticated', 'service_role', 'academy_runtime']) {
    if (!(await pool.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) continue;
    const { rows } = await pool.query(`
      SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
             has_function_privilege($1,p.oid,'EXECUTE') AS callable
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY($2)
    `, [role, ['academy_individual_identities', 'academy_assessment_roster', 'academy_assessment_member',
      'academy_evaluation_training_player', 'academy_evaluation_editor_role', 'academy_correct_training_baseline',
      'academy_lock_individual_write', 'academy_plan_subject', 'academy_baseline_history', 'academy_individual_scope',
      'capture_semester_baseline', 'validate_periodic_assessment', 'validate_semester_dates', 'protect_assessed_semester_dates',
      'validate_match_event_player', 'validate_discipline_player', 'protect_baseline_training_date', 'protect_semester_season_dates']]);
    assert.equal(rows.length, 18);
    for (const definition of rows) {
      assert.equal(definition.owner, 'postgres');
      assert.equal(definition.prosecdef, true);
      assert.deepEqual(definition.proconfig, ['search_path=""']);
      assert.equal(definition.callable, false);
    }
  }
  await assert.rejects(runtime.query('SELECT history FROM public.semester_baselines'), { code: '42501' });
  await assert.rejects(runtime.query("UPDATE public.semester_baselines SET technical_rating=7"), { code: '42501' });

  const newPlayer = await semesterApi('/players', 'POST', {
    first_name: 'Synthetic', last_name: 'Reference race', date_of_birth: '2015-03-10',
    category_id: categoryId, position: 'MF', dominant_foot: 'both', joined_date: '2026-09-10', status: 'active',
  });
  assert.equal(newPlayer.status, 201);
  const referencePlayer = newPlayer.body.player.id;
  const referenceEvents = await Promise.all(['Reference before', 'Reference after'].map((title) =>
    semesterApi('/trainings', 'POST', { ...eventInput, title })));
  assert.deepEqual(referenceEvents.map((result) => result.status), [201, 201]);
  const referenceIds = referenceEvents.map((result) => result.body.training.id);
  for (const trainingId of referenceIds) {
    const marked = await assistantApi('/trainings/' + trainingId + '/attendance', 'POST',
      rows([{ player_id: referencePlayer, status: 'present', training_rating: 6 }]));
    assert.equal(marked.status, 200);
  }
  const referenceRace = await Promise.all(referenceIds.map((trainingId) =>
    assistantApi('/evaluations', 'POST', evaluate(trainingId, referencePlayer))));
  assert.deepEqual(referenceRace.map((result) => result.status), [201, 201], JSON.stringify(referenceRace));
  const reference = (await pool.query('SELECT evaluation_id FROM public.semester_baselines WHERE player_id=$1', [referencePlayer])).rows;
  assert.equal(reference.length, 1);
  assert.ok(referenceRace.some((result) => result.body.evaluation.id === reference[0].evaluation_id));
  const referenceEvent = referenceRace.find((result) => result.body.evaluation.id === reference[0].evaluation_id)!.body.evaluation.training_id;
  assert.equal((await semesterApi('/trainings/' + referenceEvent + '/evaluation-editor/' + referencePlayer + '/baseline',
    'PATCH', { ratings: correctedRatings, reason: 'Visible to managers only' })).status, 200);
  const assistantReference = (await assistantApi('/trainings/' + referenceEvent + '/evaluation-editor')).body.players
    .find((row: { id: string }) => row.id === referencePlayer).baseline;
  assert.equal(assistantReference.overall_rating, 8);
  assert.deepEqual(assistantReference.history, []);

  // Every report, including each binary export, binds the current context.
  const aggregate = await inContext('/dashboard/advanced', platformLogin.token, platformLogin.sessionId, platformContext.contextVersion);
  assert.equal(aggregate.status, 200, JSON.stringify(aggregate.body));
  assert.equal(aggregate.body.scope.schoolId, null);
  assert.ok(aggregate.body.global.schools.total >= 2);
  assert.equal(aggregate.body.history, null);
  const localAggregate = await inContext('/dashboard', separateAdmin.token, separateAdmin.sessionId, separateContext.contextVersion);
  assert.equal(localAggregate.status, 200, JSON.stringify(localAggregate.body));
  assert.equal(localAggregate.body.total_schools, 1);
  error(await inContext('/analytics', platformLogin.token, platformLogin.sessionId, platformContext.contextVersion),
    403, 'CONTEXT_NOT_AVAILABLE');
  error(await inContext('/reports/metadata', separateAdmin.token, separateAdmin.sessionId, separateContext.contextVersion),
    403, 'CONTEXT_NOT_AVAILABLE');
  for (const route of ['/dashboard', '/dashboard/advanced', '/dashboard/advanced/calendar', '/dashboard/advanced/obligations',
    '/reports/metadata', '/reports/preview']) {
    const response = await historicalApi(route);
    assert.equal(response.status, 200, JSON.stringify({ route, body: response.body }));
  }
  const isolated = await historicalApi('/analytics?categoryId=' + categoryId);
  assert.equal(isolated.status, 403);
  const oldAnalytics = await historicalApi('/analytics?categoryId=' + categoryHead + '&playerId=' + playerId);
  assert.equal(oldAnalytics.status, 200, JSON.stringify(oldAnalytics.body));
  assert.ok(oldAnalytics.body.analytics.details.player_profile);
  assert.equal(oldAnalytics.body.analytics.details.player_profile.id, playerId);
  assert.equal((await historicalApi('/analytics?seasonId=' + seasonA + '&statSource=periodic&statSemester=autumn')).status, 200);

  const configuration = {
    template: 'category', language: 'hr', categoryId: categoryHead, periods: [{ kind: 'all' }],
    tables: true, charts: true, title: '', conclusion: '', recommendations: '',
    sections: ['overview', 'training', 'attendance', 'scoring', 'progress', 'results', 'players'],
  };
  error(await historicalApi('/analytics?schoolId=' + schoolB), 403, 'CONTEXT_NOT_AVAILABLE');
  const deniedReport = await historicalApi('/reports/generate', 'POST',
    { configuration: { ...configuration, categoryId: categoryId } });
  assert.equal(deniedReport.status, 403);
  const parentTemplate = await historicalApi('/reports/generate', 'POST',
    { configuration: { ...configuration, template: 'parent', playerId, sections: ['profile'] } });
  assert.equal(parentTemplate.status, 200);
  const generated = await historicalApi('/reports/generate', 'POST', { configuration });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  const reportRevision = generated.body.document.revision;
  const exportRequest = (route: string, contextVersion = historicalCoach.contextVersion, payload = { configuration, revision: reportRevision }) =>
    fetch(business + '/api' + route, {
      method: 'POST', body: JSON.stringify(payload),
      headers: { Authorization: 'Bearer ' + historicalLogin.token, 'Content-Type': 'application/json',
        'X-Work-Session-Protocol': '1', 'X-Work-Session-Id': historicalLogin.sessionId, 'X-Context-Version': contextVersion },
    });
  assert.equal((await exportRequest('/reports/validate-print')).status, 204);
  const csv = await exportRequest('/reports/generated-csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
  const xlsx = await exportRequest('/reports/generated-xlsx');
  assert.equal(xlsx.status, 200);
  assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const staleExport = await exportRequest('/reports/generated-xlsx', undefined, { configuration, revision: '0'.repeat(64) });
  assert.equal(staleExport.status, 409);
  const legacyCsv = await fetch(business + '/api/reports/csv?categoryId=' + categoryHead, {
    headers: { Authorization: 'Bearer ' + historicalLogin.token, 'X-Work-Session-Protocol': '1',
      'X-Work-Session-Id': historicalLogin.sessionId, 'X-Context-Version': historicalCoach.contextVersion },
  });
  assert.equal(legacyCsv.status, 200);
  assert.match(legacyCsv.headers.get('content-type') ?? '', /text\/csv/);

  const scopedReporting = await runtime.connect();
  try {
    await scopedReporting.query('BEGIN');
    const reportProof = proofs.get(historicalLogin.token)!;
    await scopedReporting.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,false)',
      [authId('multi'), reportProof.session, historicalLogin.sessionId, historicalCoach.contextVersion,
        reportProof.authenticatedAt, now() + 120]);
    assert.deepEqual((await scopedReporting.query('SELECT * FROM public.academy_reporting_players($1,$2,$3)',
      [schoolB, [categoryOther], [playerId]])).rows, []);
    assert.deepEqual((await scopedReporting.query("SELECT * FROM public.academy_dashboard_aggregate('2026-01-01','2026-12-31')")).rows, []);
    await assert.rejects(scopedReporting.query('SELECT id FROM public.users'), { code: '42501' });
  } finally {
    await scopedReporting.query('ROLLBACK');
    scopedReporting.release();
  }

  // The evaluation write holds the existing assignment and context locks.
  const historicalProof = proofs.get(historicalLogin.token)!;
  const concurrentEvaluation = await runtime.connect();
  const beginHistoricalWrite = async () => {
    await concurrentEvaluation.query('BEGIN');
    await concurrentEvaluation.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,true)',
      [authId('multi'), historicalProof.session, historicalLogin.sessionId, historicalCoach.contextVersion,
        historicalProof.authenticatedAt, now() + 120]);
    assert.equal((await concurrentEvaluation.query("UPDATE public.player_evaluations SET notes='Serialized' WHERE id=$1",
      [oldEvaluationId])).rowCount, 1);
  };
  try {
    await beginHistoricalWrite();
    let revoked = false;
    const revocation = pool.query(`
      DELETE FROM public.school_coach_assignments WHERE school_id=$1 AND category_id=$2 AND user_id=$3 AND assignment_role='HEAD_COACH'
    `, [schoolA, categoryHead, userId('multi')]).then(() => { revoked = true; });
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(revoked, false);
    await concurrentEvaluation.query('COMMIT');
    await revocation;
    assert.equal((await exportRequest('/reports/generated-xlsx')).status, 403);
    error(await historicalApi('/evaluations/' + oldEvaluationId, 'PATCH', { notes: 'Revoked' }), 404, 'EVALUATION_NOT_FOUND');
    await pool.query(`
      INSERT INTO public.school_coach_assignments(school_id,category_id,user_id,assignment_role) VALUES($1,$2,$3,'HEAD_COACH')
    `, [schoolA, categoryHead, userId('multi')]);

    await beginHistoricalWrite();
    let selected = false;
    const switching = switchTo(historicalLogin.token, historicalCoach.contextVersion, schoolB, 'SCHOOL_ADMIN')
      .then((response) => { selected = true; return response; });
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(selected, false);
    await concurrentEvaluation.query('COMMIT');
    assert.equal((await switching).status, 200);
    assert.equal((await exportRequest('/reports/validate-print')).status, 409);
    error(await historicalApi('/evaluations/' + oldEvaluationId, 'PATCH', { notes: 'Stale' }), 409, 'STALE_CONTEXT');
  } finally {
    await concurrentEvaluation.query('ROLLBACK');
    concurrentEvaluation.release();
  }
  const evaluationAudit = await pool.query(`
    SELECT DISTINCT action,outcome FROM academy_business_private.administration_events
    WHERE action IN ('evaluation_create','evaluation_update','plan_create','plan_update','baseline_correct',
      'evaluation_frequency','periodic_evaluation_create') ORDER BY action,outcome
  `);
  assert.equal(evaluationAudit.rows.filter((row) => row.outcome === 'success').length, 7);
  assert.ok(evaluationAudit.rows.some((row) => row.action === 'periodic_evaluation_create' && row.outcome === 'denied'));

  const globalDashboard = () => inContext('/dashboard/advanced', platformLogin.token, platformLogin.sessionId, platformContext.contextVersion);
  const countsBefore = (await globalDashboard()).body.global;
  const secondChild = referencePlayer;
  const otherChild = id(241);
  await pool.query(`INSERT INTO public.players(id,school_id,category_id,first_name,last_name,date_of_birth,gender,position,dominant_foot,joined_date,status)
    VALUES($1,$2,$3,'Second school','Child','2015-04-04','M','MF','both','2026-09-10','active')`, [otherChild, schoolB, categoryOther]);
  await pool.query("INSERT INTO public.school_memberships(school_id,user_id,status) VALUES($1,$2,'active')", [schoolB, userId('single')]);
  await pool.query(`INSERT INTO public.school_membership_roles(school_id,user_id,role)
    VALUES($1,$3,'HEAD_COACH'),($1,$3,'ASSISTANT_COACH'),($2,$3,'PARENT'),($2,$3,'HEAD_COACH')`, [schoolA, schoolB, userId('single')]);
  await pool.query(`INSERT INTO public.school_coach_assignments(school_id,category_id,user_id,assignment_role)
    VALUES($1,$2,$3,'HEAD_COACH')`, [schoolA, categoryId, userId('single')]);
  await pool.query(`INSERT INTO public.school_parent_links(school_id,parent_user_id,player_id)
    VALUES($1,$3,$4),($1,$3,$5),($2,$3,$6)`, [schoolA, schoolB, userId('single'), playerId, secondChild, otherChild]);
  await pool.query('INSERT INTO public.parent_player_links(school_id,parent_user_id,player_id) VALUES($1,$2,$3),($1,$2,$4)',
    [schoolA, userId('single'), playerId, alternateId]);
  const countsAfter = (await globalDashboard()).body.global;
  assert.equal(Number(countsAfter.users.active), Number(countsBefore.users.active));
  assert.equal(countsAfter.activeCoaches, countsBefore.activeCoaches + 1);
  assert.equal(Number(countsAfter.users.byRole.HEAD_COACH), Number(countsBefore.users.byRole.HEAD_COACH) + 1);
  assert.equal(Number(countsAfter.users.byRole.ASSISTANT_COACH), Number(countsBefore.users.byRole.ASSISTANT_COACH) + 1);
  const schoolBSystemLogin = (await login('global')).body;
  const schoolBSystem = (await select(schoolBSystemLogin.token, schoolBSystemLogin.contextVersion,
    { kind: 'school_administration', schoolId: schoolB, reason: 'SCHOOL_SETTINGS' })).body;
  const schoolBCounts = await inContext('/dashboard/advanced', schoolBSystemLogin.token, schoolBSystemLogin.sessionId, schoolBSystem.contextVersion);
  assert.equal(schoolBCounts.status, 200);
  assert.equal(Number(schoolBCounts.body.global.users.active), 2);
  assert.equal(Number(schoolBCounts.body.global.users.byRole.PARENT), 1);

  await pool.query("UPDATE public.players SET notes='PRIVATE_PLAYER_NOTE' WHERE id=$1", [playerId]);
  await pool.query("UPDATE public.player_category_history SET notes='PRIVATE_HISTORY_NOTE' WHERE player_id=$1", [playerId]);
  await pool.query("UPDATE public.attendance_records SET notes='PRIVATE_ATTENDANCE_NOTE' WHERE player_id=$1", [playerId]);
  await pool.query("UPDATE public.player_evaluations SET notes='PRIVATE_EVALUATION_NOTE',remark_tags=ARRAY['WORK_ETHIC','PRIVATE_IMPORTED_TAG'] WHERE player_id=$1", [playerId]);
  await pool.query("UPDATE public.event_discipline SET reason='PRIVATE_REASON' WHERE player_id=$1", [playerId]);
  await pool.query('SELECT public.advance_work_session_credentials($1,false)', [userId('single')]);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const family = (await login('single')).body;
  const familyA = await switchTo(family.token, family.contextVersion, schoolA, 'PARENT');
  assert.equal(familyA.status, 200, JSON.stringify(familyA.body));
  const familyApi = (route: string, method = 'GET', body?: object, version = familyA.body.contextVersion) =>
    inContext(route, family.token, family.sessionId, version, method, body);
  const childrenA = await familyApi('/parent/children');
  assert.equal(childrenA.status, 200, JSON.stringify(childrenA.body));
  assert.deepEqual(childrenA.body.children.map((child: { player: { id: string } }) => child.player.id).sort(), [playerId, secondChild].sort());
  assert.doesNotMatch(JSON.stringify(childrenA.body), /PRIVATE_|absence_reason|original_scores|evaluator_user_id/);
  assert.match(JSON.stringify(childrenA.body), /WORK_ETHIC/);
  const directParent = await runtime.connect();
  try {
    await directParent.query('BEGIN');
    const familyProof = proofs.get(family.token)!;
    await directParent.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,false)',
      [authId('single'), familyProof.session, family.sessionId, familyA.body.contextVersion, familyProof.authenticatedAt, now() + 120]);
    assert.deepEqual((await directParent.query('SELECT id FROM public.players WHERE id=$1', [playerId])).rows, []);
    assert.deepEqual((await directParent.query('SELECT id FROM academy_parent.players ORDER BY id')).rows
      .map((row) => row.id), [playerId, secondChild].sort());
    assert.deepEqual((await directParent.query('SELECT DISTINCT reason FROM academy_parent.event_discipline')).rows, [{ reason: '' }]);
    await assert.rejects(directParent.query('SELECT * FROM public.school_parent_links'), { code: '42501' });
  } finally {
    await directParent.query('ROLLBACK');
    directParent.release();
  }
  const parentDashboard = await familyApi('/dashboard');
  assert.equal(parentDashboard.body.linked_children_count, 2);
  const child = await familyApi('/parent/children/' + playerId);
  assert.equal(child.status, 200, JSON.stringify(child.body));
  error(await familyApi('/parent/children/' + alternateId), 403, 'CHILD_NOT_AVAILABLE');
  error(await familyApi('/parent/children/' + otherChild), 403, 'CHILD_NOT_AVAILABLE');
  for (const suffix of ['', '/attendance', '/evaluations', '/development-plans', '/matches', '/scoring']) {
    const shared = await familyApi('/players/' + playerId + suffix);
    assert.equal(shared.status, 200, JSON.stringify({ suffix, body: shared.body }));
    assert.doesNotMatch(JSON.stringify(shared.body), /PRIVATE_|absence_reason|original_scores|evaluator_user_id|late_minutes/);
    error(await familyApi('/players/' + alternateId + suffix), 403, 'CHILD_NOT_AVAILABLE');
  }
  error(await familyApi('/analytics'), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await familyApi('/dashboard/advanced'), 403, 'CONTEXT_NOT_AVAILABLE');
  const options = await familyApi('/parent/reports/options?playerId=' + playerId);
  assert.equal(options.status, 200, JSON.stringify(options.body));
  assert.equal(options.body.selected, playerId);
  const parentConfig = { template: 'parent', playerId, language: 'hr', periods: [{ kind: 'all' }],
    tables: true, charts: true, title: '', conclusion: '', recommendations: '',
    sections: ['profile', 'attendanceSummary', 'scoring', 'parentDiscipline', 'abilities', 'progress', 'parentMatches'] };
  const familyReport = await familyApi('/parent/reports/generate', 'POST', { configuration: parentConfig });
  assert.equal(familyReport.status, 200, JSON.stringify(familyReport.body));
  assert.doesNotMatch(JSON.stringify(familyReport.body), /PRIVATE_|Second school|absence_reason|late_minutes/);
  const exportFamily = (suffix: string, version = familyA.body.contextVersion) => fetch(business + '/api/parent/reports/' + suffix, {
    method: 'POST', headers: { Authorization: 'Bearer ' + family.token, 'Content-Type': 'application/json',
      'X-Work-Session-Protocol': '1', 'X-Work-Session-Id': family.sessionId, 'X-Context-Version': version },
    body: JSON.stringify({ configuration: parentConfig, revision: familyReport.body.document.revision }),
  });
  assert.equal((await exportFamily('validate-print')).status, 204);
  const parentCsv = await exportFamily('generated-csv');
  assert.equal(parentCsv.status, 200);
  assert.doesNotMatch(await parentCsv.text(), /PRIVATE_|Second school/);
  const parentExcel = await exportFamily('generated-xlsx');
  assert.equal(parentExcel.status, 200);
  assert.equal(Buffer.from(await parentExcel.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const staffParentReport = await semesterApi('/reports/generate', 'POST',
    { configuration: { ...parentConfig, title: 'Family summary' } });
  assert.equal(staffParentReport.status, 200, JSON.stringify(staffParentReport.body));
  assert.equal(staffParentReport.body.document.title, 'Family summary');
  assert.doesNotMatch(JSON.stringify(staffParentReport.body), /PRIVATE_/);
  error(await familyApi('/reports/generate', 'POST', { configuration: parentConfig }), 403, 'CONTEXT_NOT_AVAILABLE');

  const familyB = await switchTo(family.token, familyA.body.contextVersion, schoolB, 'PARENT');
  assert.equal(familyB.status, 200);
  const childrenB = await familyApi('/parent/children', 'GET', undefined, familyB.body.contextVersion);
  assert.deepEqual(childrenB.body.children.map((item: { player: { id: string } }) => item.player.id), [otherChild]);
  assert.equal((await exportFamily('validate-print')).status, 409);
  assert.equal((await exportFamily('generated-xlsx', familyB.body.contextVersion)).status, 403);
  const familyCoach = await switchTo(family.token, familyB.body.contextVersion, schoolA, 'HEAD_COACH');
  assert.equal(familyCoach.status, 200);
  error(await familyApi('/parent/children', 'GET', undefined, familyCoach.body.contextVersion), 403, 'CONTEXT_NOT_AVAILABLE');
  const parentAgain = await switchTo(family.token, familyCoach.body.contextVersion, schoolA, 'PARENT');
  assert.equal(parentAgain.status, 200);
  await pool.query('DELETE FROM public.school_parent_links WHERE school_id=$1 AND parent_user_id=$2 AND player_id=$3',
    [schoolA, userId('single'), playerId]);
  assert.equal((await exportFamily('generated-csv', parentAgain.body.contextVersion)).status, 403);
  error(await familyApi('/parent/children/' + playerId, 'GET', undefined, parentAgain.body.contextVersion), 403, 'CHILD_NOT_AVAILABLE');


  // Protect the complete excuse, including reason-only and duration-only edits.
  const protectedTrainingId = assistantTraining.body.training.id;
  const protectedAttendance = '/trainings/' + protectedTrainingId + '/attendance';
  const trainingClassification = '/scoring/events/training/' + protectedTrainingId;
  const matchClassification = '/scoring/events/match/' + createdMatch.body.match.id;
  const lateness = { player_id: playerId, expected: true, status: 'late_excused', late_minutes: 5, reason: 'Approved delay' };
  const authorizedTrainingClassification = await semesterApi(trainingClassification, 'POST', lateness);
  assert.equal(authorizedTrainingClassification.status, 200);
  assert.equal((await semesterApi(matchClassification, 'POST', lateness)).status, 200);
  for (const route of [trainingClassification, matchClassification]) {
    error(await assistantApi(route, 'POST', { ...lateness, reason: 'Replaced reason' }), 403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
    error(await assistantApi(route, 'POST', { ...lateness, late_minutes: 10 }), 403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
    assert.equal((await assistantApi(route, 'POST', lateness)).status, 200);
  }
  const illness = { player_id: playerId, status: 'absent', absence_reason: 'illness' };
  assert.equal((await semesterApi(protectedAttendance, 'POST', { entries: [illness] })).status, 200);
  error(await assistantApi(protectedAttendance, 'POST', { entries: [{ ...illness, absence_reason: 'injury' }] }),
    403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
  error(await assistantApi(protectedAttendance, 'POST', { entries: [{ ...illness, absence_reason: 'other' }] }),
    403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
  assert.equal((await assistantApi(protectedAttendance, 'POST', { entries: [{ player_id: playerId, status: 'absent' }] })).status, 200);
  assert.equal((await pool.query('SELECT absence_reason FROM public.attendance_records WHERE training_session_id=$1 AND player_id=$2',
    [protectedTrainingId, playerId])).rows[0].absence_reason, 'illness');

  const assistantDirect = await runtime.connect();
  try {
    await assistantDirect.query('BEGIN');
    const proof = proofs.get(global.token)!;
    await assistantDirect.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,true)',
      [authId('global'), proof.session, global.sessionId, assistantSession.contextVersion, proof.authenticatedAt, now() + 120]);
    await assistantDirect.query('SAVEPOINT direct_discipline');
    await assert.rejects(assistantDirect.query("UPDATE public.attendance_records SET absence_reason='injury' WHERE training_session_id=$1 AND player_id=$2",
      [protectedTrainingId, playerId]), { code: '42501', message: 'EXCUSED_CLASSIFICATION_FORBIDDEN' });
    await assistantDirect.query('ROLLBACK TO SAVEPOINT direct_discipline');
    await assert.rejects(assistantDirect.query(`UPDATE public.event_discipline d SET reason='Unauthorized reason',
      history=d.history || jsonb_build_array(jsonb_build_object('expected',d.expected,'status',d.status,'late_minutes',d.late_minutes,
        'reason',d.reason,'reason_code',d.reason_code,'changed_by',d.changed_by,'changed_at',d.changed_at))
      WHERE event_type='match' AND event_id=$1 AND player_id=$2`,
      [createdMatch.body.match.id, playerId]), { code: '42501', message: 'EXCUSED_CLASSIFICATION_FORBIDDEN' });
  } finally {
    await assistantDirect.query('ROLLBACK');
    assistantDirect.release();
  }

  // The documented business inventory matches the actual router registrations.
  // Training and competition share one pair of public scoring paths.
  const inventory = await readFile(new URL('../docs/multi-school-business-inventory.md', import.meta.url), 'utf8');
  const inventorySection = (heading: string) => inventory.split(heading)[1].split('\n## ')[0];
  const documented = (heading: string) => new Set([...inventorySection(heading)
    .matchAll(/^- `(GET|POST|PATCH|DELETE) (\/[^ `]+)`$/gm)].map((match) => match[1] + ' ' + match[2]));
  const mounted = new Set<string>();
  for (const layer of createBusinessContextRouter(runtime, provider).stack) {
    if (!layer.route) continue;
    const route = layer.route as typeof layer.route & { path: string | string[]; methods: Record<string, boolean> };
    const paths = [route.path].flat();
    for (const [method, enabled] of Object.entries(route.methods)) {
      if (enabled) for (const path of paths) mounted.add(method.toUpperCase() + ' ' + path);
    }
  }
  const configured = new Set([
    ...documented('## Potpuno prilagođene poslovne rute (99)'),
    ...documented('## Sistemska administracija 0B.5.3'),
  ]);
  assert.equal(configured.size, 99);
  assert.deepEqual(mounted, configured);
  assert.equal(documented('## Blokirane poslovne rute iz inventara (0)').size, 0);

  // A protected source with RLS disabled, or spurious grants on a private
  // relation, makes the application reject otherwise valid requests.
  await pool.query('ALTER TABLE public.school_parent_links DISABLE ROW LEVEL SECURITY');
  try {
    error(await assistantApi('/players'), 503, 'BUSINESS_RUNTIME_UNSAFE');
  } finally {
    await pool.query('ALTER TABLE public.school_parent_links ENABLE ROW LEVEL SECURITY');
  }
  const toggleSupabaseSetOption = (enabled: boolean) => pool.query(`
    UPDATE pg_auth_members SET set_option=$1
    WHERE roleid='academy_business_runtime'::regrole AND member='postgres'::regrole
      AND grantor='supabase_admin'::regrole
  `, [enabled]);
  await toggleSupabaseSetOption(true);
  try {
    error(await assistantApi('/players'), 503, 'BUSINESS_RUNTIME_UNSAFE');
  } finally {
    await toggleSupabaseSetOption(false);
  }
  assert.equal((await assistantApi('/players')).status, 200);

  await pool.query('GRANT SELECT ON academy_business_private.request_scope TO academy_business_runtime');
  try {
    error(await assistantApi('/players'), 503, 'BUSINESS_RUNTIME_UNSAFE');
  } finally {
    await pool.query('REVOKE SELECT ON academy_business_private.request_scope FROM academy_business_runtime');
  }
  await pool.query("ALTER VIEW academy_parent.player_evaluations SET (security_barrier=false)");
  try {
    error(await assistantApi('/players'), 503, 'BUSINESS_RUNTIME_UNSAFE');
  } finally {
    await pool.query("ALTER VIEW academy_parent.player_evaluations SET (security_barrier=true)");
  }


  const scopedRoutines = await pool.query(`
    SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig,
      EXISTS(SELECT 1 FROM pg_roles r
        WHERE r.rolname IN ('anon','authenticated','service_role','academy_runtime')
          AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS legacy_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND (starts_with(p.proname,'academy_') OR p.proname IN (
      'bind_academy_business_scope','seal_academy_business_scope','audit_academy_administration'))
  `);
  assert.ok(scopedRoutines.rows.length > 30);
  for (const routine of scopedRoutines.rows) {
    assert.equal(routine.owner, 'postgres', routine.proname);
    assert.equal(routine.prosecdef, true, routine.proname);
    assert.deepEqual(routine.proconfig, ['search_path=""'], routine.proname);
    assert.equal(routine.legacy_execute, false, routine.proname);
  }

  const drainConnection = await runtime.connect();
  try {
    await drainConnection.query('BEGIN');
    const scopedClient = sequentialBusinessClient(drainConnection);
    const failed = Promise.all([scopedClient.query('SELECT 1 / 0'), scopedClient.query('SELECT pg_sleep(0.02)')]);
    await assert.rejects(failed, { code: '22012' });
    await scopedClient.close();
    await assert.rejects(scopedClient.query('SELECT 1'), /transaction client is closed/);
    await drainConnection.query('ROLLBACK');
    assert.equal((await drainConnection.query('SELECT 1 AS number')).rows[0].number, 1);
  } finally { drainConnection.release(); }

  // Ensure the same physical connection cannot reuse a committed scope.
  const reused = await runtime.connect();
  try {
    await reused.query('BEGIN');
    await reused.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,false)',
      [authId('global'), proof.session, global.sessionId, assistantSession.contextVersion, proof.authenticatedAt, now() + 120]);
    assert.ok((await reused.query('SELECT id FROM public.players')).rowCount);
    await reused.query('SELECT public.seal_academy_business_scope()');
    assert.deepEqual((await reused.query('SELECT id FROM public.players')).rows, []);
    await assert.rejects(reused.query('SELECT public.bind_academy_business_scope($1,$2,$3,$4,$5,$6,false)',
      [authId('global'), proof.session, global.sessionId, assistantSession.contextVersion, proof.authenticatedAt, now() + 120]),
    { code: '42501', message: 'CONTEXT_ALREADY_BOUND' });
    await reused.query('ROLLBACK');
    assert.deepEqual((await reused.query('SELECT id FROM public.players')).rows, []);
  } finally { reused.release(); }
  await pool.query(`INSERT INTO academy_business_private.request_scope
    (backend_pid, transaction_id, effective_role, category_ids, school_write)
    VALUES (-1, pg_current_xact_id(), 'SEALED', '{}', false)`);
  await pool.query('SELECT academy_business_private.prune_closed_backends()');
  assert.equal((await pool.query('SELECT 1 FROM academy_business_private.request_scope WHERE backend_pid=-1')).rowCount, 0);
  assert.equal((await pool.query(`SELECT count(*)::int AS num FROM academy_business_private.administration_events
    WHERE actor_id=$1 AND action='player_move' AND outcome='denied'`, [userId('global')])).rows[0].num, 3);

  // New requests use only the selected school; existing identities are reused.
  const legacyUsersBefore = (await pool.query('SELECT id,school_id,role,active FROM public.users ORDER BY id')).rows;
  await pool.query("INSERT INTO public.school_memberships(school_id,user_id,status) VALUES($1,$2,'active')", [schoolB, userId('global')]);
  // A fresh local app instance gives this scenario an independent login
  // rate-limit bucket while sharing the same real test database and Auth stub.
  const membershipAuthOrigin = await serve(true, runtime);
  const loginFor = async (person: Person) => {
    const response = await request('/auth/login', 'POST', undefined,
      { email: email(person), password: testPassword }, true, membershipAuthOrigin);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const membershipSession = async (person: Person, school: string, role: string) => {
    const session = await loginFor(person);
    const selection = await switchTo(session.token, session.contextVersion, school, role);
    assert.equal(selection.status, 200, JSON.stringify(selection.body));
    return { ...session, contextVersion: selection.body.contextVersion };
  };
  const adminB = await membershipSession('multi', schoolB, 'SCHOOL_ADMIN');
  const adminBGet = (route: string) => inContext(route, adminB.token, adminB.sessionId, adminB.contextVersion);
  const patchMembership = async (who: typeof adminB, member: string, body: object, stepUp?: string) => {
    const response = await fetch(business + '/api/users/' + member, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + who.token, 'Content-Type': 'application/json',
        'X-Work-Session-Protocol': '1', 'X-Work-Session-Id': who.sessionId, 'X-Context-Version': who.contextVersion,
        ...(stepUp ? { 'X-Work-Session-Reauth': stepUp } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const usersB = await adminBGet('/users');
  assert.equal(usersB.status, 200, JSON.stringify(usersB.body));
  assert.deepEqual(new Set(usersB.body.users.map((user: { id: string }) => user.id)),
    new Set([userId('multi'), userId('single'), userId('global')]));
  assert.ok(usersB.body.users.every((user: { school_id: string }) => user.school_id === schoolB));
  error(await inContext('/users', platformLogin.token, platformLogin.sessionId, platformContext.contextVersion), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await inContext('/users', separateAdmin.token, separateAdmin.sessionId, separateContext.contextVersion), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await patchMembership(adminB, userId('empty'), { action: 'grant_role', role: 'HEAD_COACH' }), 404, 'SCHOOL_MEMBER_NOT_FOUND');
  error(await patchMembership(adminB, userId('global'), { action: 'grant_role', role: 'SUPERADMIN' }), 400, 'INVALID_SCHOOL_ROLE');
  error(await patchMembership(adminB, userId('global'), { action: 'grant_role', role: 'HEAD_COACH', school_id: schoolA }),
    400, 'INVALID_MEMBERSHIP_CHANGE');
  error(await patchMembership(adminB, userId('global'), { password: 'synthetic', active: false }), 400, 'INVALID_MEMBERSHIP_CHANGE');

  const target = userId('global');
  for (const role of ['HEAD_COACH', 'ASSISTANT_COACH', 'PARENT']) {
    assert.equal((await patchMembership(adminB, target, { action: 'grant_role', role })).status, 200);
  }
  const coachAssignment = { action: 'set_coach_assignment', role: 'HEAD_COACH', category_id: categoryOther, assigned: true };
  error(await patchMembership(adminB, target, { ...coachAssignment, category_id: categoryHead }), 404, 'CATEGORY_NOT_FOUND');
  assert.equal((await patchMembership(adminB, target, coachAssignment)).status, 200);
  assert.equal((await patchMembership(adminB, target, { ...coachAssignment, role: 'ASSISTANT_COACH' })).status, 200);
  assert.equal((await patchMembership(adminB, userId('single'), coachAssignment)).status, 200);
  const coachCounts = await pool.query(`
    SELECT count(*)::int AS num FROM public.school_coach_assignments
    WHERE school_id=$1 AND category_id=$2 AND assignment_role='HEAD_COACH'
  `, [schoolB, categoryOther]);
  assert.equal(coachCounts.rows[0].num, 2);

  const coachB = await membershipSession('global', schoolB, 'HEAD_COACH');
  const memberGet = (who: typeof adminB, route: string) => inContext(route, who.token, who.sessionId, who.contextVersion);
  assert.deepEqual((await memberGet(coachB, '/categories')).body.categories.map((row: { id: string }) => row.id), [categoryOther]);
  error(await memberGet(coachB, '/users'), 403, 'CONTEXT_NOT_AVAILABLE');
  error(await patchMembership(coachB, target, { action: 'grant_role', role: 'SCHOOL_ADMIN' }), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await patchMembership(adminB, target, { action: 'revoke_role', role: 'HEAD_COACH' })).status, 200);
  error(await memberGet(coachB, '/categories'), 403, 'CONTEXT_NOT_AVAILABLE');
  const assistantB = await membershipSession('global', schoolB, 'ASSISTANT_COACH');
  assert.deepEqual((await memberGet(assistantB, '/categories')).body.categories.map((row: { id: string }) => row.id), [categoryOther]);
  assert.equal((await patchMembership(adminB, target, { action: 'grant_role', role: 'HEAD_COACH' })).status, 200);
  const regranted = await membershipSession('global', schoolB, 'HEAD_COACH');
  assert.deepEqual((await memberGet(regranted, '/categories')).body.categories, []);
  assert.equal((await patchMembership(adminB, target, coachAssignment)).status, 200);
  assert.deepEqual((await memberGet(regranted, '/categories')).body.categories.map((row: { id: string }) => row.id), [categoryOther]);
  assert.equal((await patchMembership(adminB, target, { ...coachAssignment, assigned: false })).status, 200);
  assert.deepEqual((await memberGet(regranted, '/categories')).body.categories, []);

  const setParent = { action: 'set_parent_link', player_id: otherChild, linked: true, relationship: 'guardian' };
  error(await patchMembership(adminB, target, { ...setParent, player_id: playerId }), 404, 'PLAYER_NOT_FOUND');
  const linkedParent = await patchMembership(adminB, target, setParent);
  assert.equal(linkedParent.status, 200, JSON.stringify(linkedParent.body));
  assert.deepEqual(linkedParent.body.user.parent_links, [{ player_id: otherChild, relationship: 'guardian' }]);
  const parentB = await membershipSession('global', schoolB, 'PARENT');
  assert.equal((await memberGet(parentB, '/parent/children/' + otherChild)).status, 200);
  assert.equal((await patchMembership(adminB, target, { action: 'set_parent_link', player_id: otherChild, linked: false })).status, 200);
  error(await memberGet(parentB, '/parent/children/' + otherChild), 403, 'CHILD_NOT_AVAILABLE');
  const oldParentB = await membershipSession('single', schoolB, 'PARENT');
  const parentsOtherSchool = await membershipSession('single', schoolA, 'PARENT');
  assert.equal((await patchMembership(adminB, userId('single'), { action: 'deactivate_membership' })).status, 200);
  error(await memberGet(oldParentB, '/parent/children'), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await memberGet(parentsOtherSchool, '/parent/children')).status, 200);
  error(await patchMembership(adminB, userId('single'), { action: 'grant_role', role: 'PARENT' }), 409, 'SCHOOL_MEMBERSHIP_INACTIVE');

  const grantAdmin = { action: 'grant_role', role: 'SCHOOL_ADMIN' };
  error(await patchMembership(adminB, target, grantAdmin), 403, 'MEMBERSHIP_REAUTH_REQUIRED');
  error(await patchMembership(adminB, target, grantAdmin, adminB.token), 403, 'MEMBERSHIP_REAUTH_REQUIRED');
  error(await patchMembership(adminB, target, grantAdmin, (await loginFor('global')).token), 403, 'MEMBERSHIP_REAUTH_REQUIRED');
  const freshGrant = (await loginFor('multi')).token;
  const grantedAdmin = await patchMembership(adminB, target, grantAdmin, freshGrant);
  assert.equal(grantedAdmin.status, 200, JSON.stringify(grantedAdmin.body));
  const revokeAdmin = { action: 'revoke_role', role: 'SCHOOL_ADMIN' };
  error(await patchMembership(adminB, target, revokeAdmin, freshGrant), 403, 'MEMBERSHIP_REAUTH_REQUIRED');
  error(await patchMembership(adminB, target, { action: 'deactivate_membership' }), 403, 'MEMBERSHIP_REAUTH_REQUIRED');

  // The new route protects the last administrator even while the older global
  // activation guard is deliberately dormant.
  await pool.query('UPDATE academy_business_private.administrator_invariants SET enabled=false');
  const peerB = await membershipSession('global', schoolB, 'SCHOOL_ADMIN');
  const leftProof = (await loginFor('multi')).token;
  const rightProof = (await loginFor('global')).token;
  const race = await Promise.all([
    patchMembership(adminB, userId('multi'), revokeAdmin, leftProof),
    patchMembership(peerB, target, revokeAdmin, rightProof),
  ]);
  assert.deepEqual(race.map((response) => response.status).sort(), [200, 409], JSON.stringify(race));
  assert.equal(race.find((response) => response.status === 409)?.body.error, 'LAST_SCHOOL_ADMINISTRATOR');
  const demoted = race[0].status === 200 ? adminB : peerB;
  const survivor = race[0].status === 200 ? peerB : adminB;
  error(await memberGet(demoted, '/users'), 403, 'CONTEXT_NOT_AVAILABLE');
  assert.equal((await memberGet(survivor, '/users')).status, 200);
  const winner = race[0].status === 200 ? target : userId('multi');
  error(await patchMembership(survivor, winner, { action: 'deactivate_membership' },
    (await loginFor(winner === target ? 'global' : 'multi')).token), 409, 'LAST_SCHOOL_ADMINISTRATOR');
  assert.deepEqual((await pool.query('SELECT id,school_id,role,active FROM public.users ORDER BY id')).rows, legacyUsersBefore);

  const membershipAudit = (await pool.query(`
    SELECT target_id,action,change FROM public.membership_audit_events WHERE school_id=$1 ORDER BY id
  `, [schoolB])).rows;
  assert.ok(membershipAudit.some((event) => event.target_id === target && event.action === 'set_parent_link'
    && event.change.after.parent_links.some((link: { relationship: string }) => link.relationship === 'guardian')));
  assert.ok(membershipAudit.some((event) => event.action === 'deactivate_membership' && event.change.after.membership_status === 'inactive'));
  assert.doesNotMatch(JSON.stringify(membershipAudit), /example\.invalid|access_token|password|auth_session/);


});
