import assert from 'node:assert/strict';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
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

  for (const migration of ['0014_business_context.sql', '0015_administrator_invariants.sql', '0016_administration_master_data.sql', '0017_training_business_scope.sql']) {
    await pool.query('BEGIN;\n' + await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8') + '\nCOMMIT;');
  }
  await pool.query('ALTER ROLE academy_business_runtime LOGIN');
  const runtimeUrl = new URL(database);
  runtimeUrl.username = 'academy_business_runtime';
  const runtime = createPgPool(runtimeUrl.toString(), true);
  t.after(() => runtime.end());
  const business = await serve(true, runtime);
  const unsafeBusiness = await serve(true, pool);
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
  error(await coachGet('/reports/generated-xlsx'), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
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
  error(await sys('/schools', 'POST', { name: 'No administrator' }), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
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
  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryId, effective_date: '2026-10-01' }), 404, 'CATEGORY_NOT_FOUND');
  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryOther, effective_date: '2026-10-01' }), 404, 'CATEGORY_NOT_FOUND');
  assert.equal((await coachApi('/players/' + playerId, 'PATCH', { status: 'injured' })).body.player.status, 'injured');
  await pool.query(
    `INSERT INTO public.school_coach_assignments (school_id,category_id,user_id,assignment_role)
     VALUES($1,$2,$3,'HEAD_COACH')`, [schoolA, categoryId, userId('global')],
  );
  const moved = await coachApi('/players/' + playerId + '/change-category', 'POST', {
    new_category_id: categoryId, effective_date: '2026-10-01',
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.player.id, playerId);
  assert.deepEqual(moved.body.player.history.map((item: { category_id: string; valid_to: string | null }) =>
    [item.category_id, item.valid_to]), [[categoryHead, '2026-10-01'], [categoryId, null]]);
  await pool.query("DELETE FROM public.school_coach_assignments WHERE user_id=$1 AND category_id=$2 AND assignment_role='HEAD_COACH'",
    [userId('global'), categoryHead]);
  assert.deepEqual((await coachApi('/players/' + playerId)).body.player.history.map((item: { category_id: string }) =>
    item.category_id), [categoryId]);
  error(await coachApi('/players/' + playerId + '/scoring'), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');

  error(await coachApi('/players/' + playerId + '/change-category', 'POST',
    { new_category_id: categoryId, effective_date: 'bad-date' }), 400, 'INVALID_EFFECTIVE_DATE');
  error(await coachApi('/players/' + playerId, 'PATCH', { status: 'invalid' }), 400, 'INVALID_PLAYER_STATUS');

  const day = '2026-10-10';
  const eventInput = { title: 'Synthetic training', category_id: categoryId, session_date: day, start_time: '18:00', end_time: '19:00' };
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
  error(await coachApi('/scoring/events/match/' + eventId), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
  error(await coachApi('/scoring/events/tournament/' + eventId, 'POST', {}), 403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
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

});
