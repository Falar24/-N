import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createPgPool } from '../src/server/db/postgres.ts';
import { WorkSessions } from '../src/server/security/work-sessions.ts';

test('production role works with session locks and a shared rate budget without sports access', async (t) => {
  const local = process.env.LOCAL_WORK_SESSION_TEST_URL ?? '';
  assert.match(local, /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/postgres$/);
  const owner = createPgPool(local);
  t.after(() => owner.end());
  const school = randomUUID(), subject = randomUUID(), admin = randomUUID();
  await owner.query("INSERT INTO public.schools(id,name,short_name) VALUES($1,'Synthetic school','S')", [school]);
  await owner.query(`INSERT INTO public.users(id,auth_user_id,school_id,first_name,last_name,email,role)
    VALUES($1,$2,$3,'Local','Admin','local@example.invalid','SCHOOL_ADMIN'),
    ($4,$5,$3,'Local','Global','global@example.invalid','SUPERADMIN')`,
  [admin, subject, school, randomUUID(), randomUUID()]);
  const folder = new URL('../supabase/migrations/', import.meta.url);
  for (const filename of (await readdir(folder)).sort().filter((name) => /^00(1[2-9]|2[0-9]|3[0-4])_/.test(name))) {
    await owner.query('BEGIN;\n' + await readFile(new URL(filename, folder), 'utf8') + '\nCOMMIT;');
  }
  await owner.query('ALTER ROLE academy_work_system LOGIN');
  const url = new URL(local); url.username = 'academy_work_system';
  const system = createPgPool(url.toString());
  const second = createPgPool(url.toString());
  t.after(() => system.end());
  t.after(() => second.end());
  const sessions = new WorkSessions(system, true);
  const now = Math.floor(Date.now()/1000);
  const proof = { authUserId: subject, email:'local@example.invalid', tokenJti:'synthetic',
    workSession: { id:randomUUID(), expiresAt:now+600,passwordAuthenticatedAt:now } };
  const entry = await sessions.operate(proof,{ action:'login' });
  assert.ok('context' in entry && entry.context?.role === 'SCHOOL_ADMIN');
  assert.ok('contextVersion' in entry);
  await sessions.operate(proof,{ action:'logout', expectedVersion:entry.contextVersion });
  await assert.rejects(sessions.operate(proof,{ action:'inspect' }), {code:'SESSION_INVALID'});
  await owner.query('SELECT public.advance_work_session_credentials($1,true)', [admin]);
  let updated = false;
  await sessions.changeInitialPassword({ ...proof, emailConfirmed: true }, 'initial-password', 'replacement-password', {
    isEnabled: () => true, canProvisionUsers: () => true,
    verifyAccessToken: async () => null,
    signInWithPassword: async () => ({ authUserId: subject, accessToken: 'synthetic', email: proof.email }),
    updateAuthUser: async (id, params) => { assert.equal(id, subject); assert.equal(params.password, 'replacement-password'); updated = true; },
    createAuthUser: async () => { throw new Error('unexpected create'); },
    deleteAuthUser: async () => { throw new Error('unexpected delete'); },
  });
  assert.equal(updated, true);
  assert.equal((await owner.query('SELECT must_change_password FROM public.user_auth_security WHERE user_id=$1',[admin])).rows[0].must_change_password,false);
  await assert.rejects(system.query('SELECT id FROM public.players'), {code:'42501'});
  await assert.rejects(system.query('UPDATE public.users SET id=id WHERE id=$1',[admin]), {code:'42501'});
  assert.equal((await system.query("SELECT has_function_privilege('authenticated','public.academy_consume_work_rate(text,text)','EXECUTE') AS allowed")).rows[0].allowed,false);
  const results = await Promise.all(Array.from({ length: 32 }, (_,i) => (i%2===0 ? system : second).query(
    "SELECT public.academy_consume_work_rate('login',$1) AS allowed", ['a'.repeat(64)],
  )));
  assert.equal(results.filter(({rows}) => rows[0].allowed).length,30);
});
