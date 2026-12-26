import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import express from 'express';
import test from 'node:test';
import { createPgPool } from '../src/server/db/postgres.ts';
import { createWorkSessionRouter } from '../src/server/routes/work-session-api.ts';
import { WorkSessions } from '../src/server/security/work-sessions.ts';
import { createBusinessContextRouter } from '../src/server/routes/business-context-api.ts';
import type { SupabaseAuthProvider, VerifiedSupabaseToken } from '../src/server/security/supabase-auth.ts';

test('system administration on PostgreSQL 17.12', async (t) => {
  const local = process.env.LOCAL_WORK_SESSION_TEST_URL ?? '';
  assert.match(local, /^postgresql:\/\/postgres@127\.0\.0\.1:\d+\/postgres$/);
  const pool = createPgPool(local);
  t.after(() => pool.end());
  const school = randomUUID(), otherSchool = randomUUID(), admin = randomUUID(), existing = randomUUID();
  const adminAuth = randomUUID(), existingAuth = randomUUID(), freshAuth = randomUUID();
  await pool.query("INSERT INTO public.schools(id,name,short_name) VALUES($1,'School A','A'),($2,'School B','B')", [school, otherSchool]);
  await pool.query(`INSERT INTO public.users(id,auth_user_id,school_id,first_name,last_name,email,role)
     VALUES($1,$2,$3,'School','Admin','admin@example.invalid','SCHOOL_ADMIN'),
       ($4,$5,$6,'Existing','Parent','parent@example.invalid','PARENT')`, [admin, adminAuth, school, existing, existingAuth, otherSchool]);
  const platformSchool = randomUUID();
  await pool.query("INSERT INTO public.schools(id,name,short_name) VALUES($1,'Platform Administration','System')", [platformSchool]);
  await pool.query(`INSERT INTO public.users(auth_user_id,school_id,first_name,last_name,email,role)
     VALUES($1,$2,'Global','Admin','global@example.invalid','SUPERADMIN'),
           ($3,$4,'Other','Admin','other@example.invalid','SCHOOL_ADMIN')`,
     [randomUUID(), platformSchool, randomUUID(), otherSchool]);
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).sort().filter((file) => /^00(1[2-9]|2[0-9]|3[0-4])_/.test(file))) {
    await pool.query('BEGIN;\n' + await readFile(new URL(name, migrations), 'utf8') + '\nCOMMIT;');
  }
  await pool.query('ALTER ROLE academy_business_runtime LOGIN');
  const url = new URL(local); url.username = 'academy_business_runtime';
  const runtime = createPgPool(url.toString(), true);
  t.after(() => runtime.end());
  const { rows: [global] } = await pool.query("SELECT id,auth_user_id FROM public.users WHERE email='global@example.invalid'");
  const base = randomUUID(), appSession = randomUUID();
  await pool.query(`INSERT INTO public.work_sessions(id,user_id,auth_session_id,credential_version,context_version,system_context,created_at,expires_at)
    VALUES($1,$2,$3,0,1,true,now()-interval '10 seconds',now()+interval '1 hour')`, [appSession,global.id,base]);
  const tokens = new Map<string, VerifiedSupabaseToken>();
  function token(subject: string, session: string, email: string, confirmed = true) {
    tokens.set(session, { authUserId: subject, email, emailConfirmed: confirmed, tokenJti: session, workSession: {
      id: session, passwordAuthenticatedAt: Math.floor(Date.now()/1000), expiresAt: Math.floor(Date.now()/1000)+600,
    }});
    return session;
  }
  token(global.auth_user_id,base,'global@example.invalid');
  const stepUp = async () => {
    const id = randomUUID();
    await pool.query(`INSERT INTO public.work_sessions(user_id,auth_session_id,credential_version,expires_at)
      VALUES($1,$2,0,now()+interval '1 hour')`, [global.id,id]);
    return token(global.auth_user_id,id,'global@example.invalid');
  };
  const accounts = new Map<string,{ id: string; password: string }>();
  let vendorFails = false;
  let losePasswordResponse = false;
  const auth: SupabaseAuthProvider = {
    isEnabled: () => true, canProvisionUsers: () => true,
    verifyAccessToken: async (value) => tokens.get(value) ?? null,
    signInWithPassword: async (email,password) => {
      const account = accounts.get(email);
      return account?.password === password ? { accessToken: 'unused', authUserId: account.id, email } : null;
    },
    createAuthUser: async (params) => {
      assert.equal(params.emailConfirmed,false);
      assert.equal(params.active,false);
      assert.ok(!accounts.has(params.email));
      const id = randomUUID();
      accounts.set(params.email,{id,password:params.password});
      return {authUserId:id};
    },
    updateAuthUser: async (id, params) => {
      if (vendorFails) throw new Error('test vendor outage');
      const account = [...accounts.values()].find((item) => item.id === id);
      if (account && params.password) {
        account.password = params.password;
        if (losePasswordResponse) throw new Error('test response lost after Auth update');
      }
    },
    deleteAuthUser: async (id) => {
      for (const [email, account] of accounts) if (account.id === id) accounts.delete(email);
    },
  };
  const app = express();
  app.use(express.json(), createWorkSessionRouter(new WorkSessions(pool),auth,createBusinessContextRouter(runtime,auth)));
  const server = app.listen(0,'127.0.0.1');
  t.after(() => { server.close(); });
  await once(server,'listening');
  const request = async (path: string, body: object, proof?: string, actor: string = base, session: string = appSession) => {
    const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, {
      method:'POST', body:JSON.stringify(body), headers:{
        'X-Work-Session-Protocol':'1','X-Work-Session-Id':session,'X-Context-Version':'1',
        'Content-Type':'application/json', Authorization:'Bearer '+actor,
        ...(proof ? { 'X-Work-Session-Reauth':proof } : {}),
      },
    });
    return { status:response.status, body:await response.json() };
  };
  const read = async (path: string, subject: string = base, session: string = appSession) => {
    const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, { headers: {
      'X-Work-Session-Protocol':'1','X-Work-Session-Id':session,'X-Context-Version':'1', Authorization:'Bearer '+subject,
    }});
    return { status:response.status, body:await response.json() };
  };
  const directory = await read('/system/users');
  assert.equal(directory.status,200);
  assert.ok(directory.body.users.some((entry: { email: string; memberships: unknown[] }) =>
    entry.email === 'admin@example.invalid' && entry.memberships.length === 1));
  assert.doesNotMatch(JSON.stringify(directory.body), /auth_user_id|password_hash|player_id|date_of_birth/);
  const category = randomUUID(), season = randomUUID();
  await pool.query("INSERT INTO public.seasons(id,school_id,name,start_date,end_date) VALUES($1,$2,'Synthetic season','2026-01-01','2026-12-31')", [season,school]);
  await pool.query("INSERT INTO public.categories(id,school_id,season_id,name,age_group) VALUES($1,$2,$3,'Synthetic category','U12')", [category,school,season]);
  const assignmentOptions = await read('/system/enrollment-categories');
  assert.equal(assignmentOptions.status,200);
  assert.deepEqual(assignmentOptions.body.categories,[{id:category,school_id:school,name:'Synthetic category',season_name:'Synthetic season'}]);
  assert.equal((await read('/players')).status,403);
  const localSession = randomUUID(), localAuthSession = randomUUID();
  await pool.query(`INSERT INTO public.work_sessions(id,user_id,auth_session_id,credential_version,context_version,school_id,school_role,expires_at)
    VALUES($1,$2,$3,0,1,$4,'SCHOOL_ADMIN',now()+interval '1 hour')`, [localSession,admin,localAuthSession,school]);
  const localToken = token(adminAuth,localAuthSession,'admin@example.invalid');
  assert.equal((await read('/system/users',localToken,localSession)).status,403);
  assert.equal((await read('/system/enrollment-categories',localToken,localSession)).status,403);
  const localMembers = await read('/users',localToken,localSession);
  assert.equal(localMembers.status,200);
  assert.ok(localMembers.body.users.every((member: { school_id: string }) => member.school_id===school));
  await assert.rejects(runtime.query("SELECT public.academy_system_administration_directory('users')"), {code:'42501'});
  const first = { first_name:'Test', last_name:'Owner', email:'new-owner@example.invalid', password:'temporary-test-1234' };
  const newSchool = { name:'Synthetic School',short_name:'Synthetic',administrator:first };
  assert.equal((await request('/schools',newSchool)).status,403);
  const proof = await stepUp();
  const created = await request('/schools',newSchool,proof);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const createdSchool = created.body.school_id;
  assert.equal((await read('/system/users')).body.users.find((entry: { id: string }) => entry.id === created.body.id).account_status,
    'password_change_required');
  assert.equal((await request('/schools',newSchool,proof)).status,403);
  assert.equal((await pool.query('SELECT active FROM public.schools WHERE id=$1',[createdSchool])).rows[0].active,false);

  // Password authentication must occur strictly after the provisioning second.
  await delay(1050);
  const subject = accounts.get(first.email)!.id;
  const actor = token(subject,randomUUID(),first.email);
  const change = { currentPassword:first.password,newPassword:'replacement-test-1234' };
  const unconfirmed = token(subject,randomUUID(),first.email,false);
  assert.equal((await request('/auth/change-initial-password',change,undefined,unconfirmed)).status,401);
  const pending = await new WorkSessions(pool).operate(tokens.get(actor)!,{action:'login'});
  assert.ok('mustChangePassword' in pending && pending.mustChangePassword);
  assert.ok('contexts' in pending && pending.contexts.schools.length === 0);
  losePasswordResponse = true;
  assert.equal((await request('/auth/change-initial-password',change,undefined,actor)).status,500);
  assert.equal((await pool.query('SELECT must_change_password FROM public.user_auth_security WHERE user_id=$1',[created.body.id])).rows[0].must_change_password,true);
  losePasswordResponse = false;
  assert.equal((await request('/auth/change-initial-password',{
    currentPassword:change.newPassword,newPassword:'second-replacement-test-1234',
  },undefined,actor)).status,200);
  assert.equal((await pool.query('SELECT active FROM public.schools WHERE id=$1',[createdSchool])).rows[0].active,true);
  assert.equal((await request('/system/users/'+created.body.id+'/deactivate',{},await stepUp())).body.error,'LAST_SCHOOL_ADMINISTRATOR');

  assert.equal((await request('/system/users/'+global.id+'/revoke-global',{},await stepUp())).body.error,'LAST_GLOBAL_ADMINISTRATOR');

  const enrollment = { school_id:school,roles:['HEAD_COACH'] };
  const staff = { ...first,email:'staff@example.invalid',enrollments:[enrollment,{school_id:otherSchool,roles:['PARENT']}] };
  const duplicate = await request('/users',{...staff,email:'PARENT@example.invalid'},await stepUp());
  assert.equal(duplicate.status,409);
  const bad = await request('/users',{...staff,enrollments:[{
    ...enrollment,coaching_assignments:[{category_id:randomUUID(),role:'HEAD_COACH'}],
  }]},await stepUp());
  assert.equal(bad.status,409,JSON.stringify(bad.body));
  assert.equal(accounts.has(staff.email),false);
  const member = await request('/users',staff,await stepUp());
  assert.equal(member.status,201,JSON.stringify(member.body));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM public.school_memberships WHERE user_id=$1',[member.body.id])).rows[0].n,2);
  assert.equal((await request('/system/users/'+member.body.id+'/grant-school-admin',
    {school_id:createdSchool},await stepUp())).status,403);
  assert.equal((await request('/system/users/'+member.body.id+'/grant-school-admin',
    {school_id:otherSchool},await stepUp())).status,200);
  assert.equal((await request('/system/users/'+member.body.id+'/revoke-school-admin',
    {school_id:otherSchool},await stepUp())).status,200);
  assert.equal((await request('/system/users/'+global.id+'/deactivate',{},await stepUp())).status,403);
  assert.equal((await request('/system/users/'+member.body.id+'/grant-global',{},await stepUp())).status,200);
  assert.equal((await request('/system/users/'+member.body.id+'/revoke-global',{},await stepUp())).status,200);
  vendorFails = true;
  const reset = '/system/users/'+member.body.id+'/reset-password';
  assert.equal((await request(reset,{password:'new-initial-test-1234'},await stepUp())).status,503);
  const memberToken = token(accounts.get(staff.email)!.id,randomUUID(),staff.email);
  assert.equal((await request('/auth/change-initial-password',change,undefined,memberToken)).status,409);
  vendorFails = false;
  assert.equal((await request(reset,{password:'new-initial-test-1234'},await stepUp())).status,200);
  assert.equal((await request('/auth/change-initial-password',change,undefined,memberToken)).status,401);
  assert.equal((await request('/auth/change-initial-password',{ ...change,currentPassword:'new-initial-test-1234' },undefined,memberToken)).status,200);
  assert.equal((await request('/system/users/'+member.body.id+'/deactivate',{},await stepUp())).status,200);
  assert.equal((await pool.query('SELECT active FROM public.users WHERE id=$1',[member.body.id])).rows[0].active,false);
  assert.equal((await request('/system/users/'+member.body.id+'/deactivate',{},await stepUp())).status,200);

  const ownerId = created.body.id;
  assert.equal((await request('/system/users/'+ownerId+'/grant-global',{},await stepUp())).status,200);
  const ownerSession = randomUUID(), ownerAuthSession = randomUUID(), ownerStepUp = randomUUID();
  await delay(1050);
  await pool.query(`INSERT INTO public.work_sessions(id,user_id,auth_session_id,credential_version,context_version,system_context,created_at,expires_at)
    SELECT $1,user_id,$2,credential_version,1,true,now()-interval '10 seconds',now()+interval '1 hour'
    FROM public.user_auth_security WHERE user_id=$3`, [ownerSession,ownerAuthSession,ownerId]);
  await pool.query(`INSERT INTO public.work_sessions(user_id,auth_session_id,credential_version,expires_at)
    SELECT user_id,$1,credential_version,now()+interval '1 hour' FROM public.user_auth_security WHERE user_id=$2`, [ownerStepUp,ownerId]);
  token(subject,ownerAuthSession,first.email);
  token(subject,ownerStepUp,first.email);
  const [original, owner] = await Promise.all([
    request('/system/users/'+global.id+'/revoke-global',{},await stepUp()),
    request('/system/users/'+ownerId+'/revoke-global',{},ownerStepUp,ownerAuthSession,ownerSession),
  ]);
  assert.deepEqual([original.status,owner.status].sort(),[200,409],JSON.stringify({original,owner}));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM public.global_user_roles')).rows[0].n,1);
  const denied = original.status === 200
    ? await request('/users',staff)
    : await request('/users',staff,undefined,ownerAuthSession,ownerSession);
  assert.equal(denied.body.error,'STALE_CONTEXT');
});
