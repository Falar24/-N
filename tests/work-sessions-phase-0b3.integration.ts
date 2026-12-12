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

test('0B.3 HTTP and transactional security on PostgreSQL 17 with simulated Supabase Auth', async (t) => {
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

  async function serve(active: boolean) {
    process.env.ENABLE_LOCAL_WORK_SESSIONS = String(active);
    const { app } = createApp(new PostgresRepository(pool), { supabaseAuth: provider, workSessionPool: pool });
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
});
