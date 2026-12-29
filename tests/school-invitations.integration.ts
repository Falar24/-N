import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import express from 'express';
import test from 'node:test';
import { createPgPool } from '../src/server/db/postgres.ts';
import { createBusinessContextRouter } from '../src/server/routes/business-context-api.ts';
import type { SupabaseAuthProvider, VerifiedSupabaseToken } from '../src/server/security/supabase-auth.ts';

test('invitation lifecycle on PostgreSQL 17.12', async (t) => {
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
  for (const name of (await readdir(migrations)).sort().filter((file) => /^00(1[2-9]|2[0-9]|3[0-5])_/.test(file))) {
    await pool.query('BEGIN;\n' + await readFile(new URL(name, migrations), 'utf8') + '\nCOMMIT;');
  }
  await pool.query('ALTER ROLE academy_business_runtime LOGIN');
  const url = new URL(local); url.username = 'academy_business_runtime';
  const runtime = createPgPool(url.toString(), true);
  t.after(() => runtime.end());
  const sessionId = randomUUID(), authSession = randomUUID();
  await pool.query(`INSERT INTO public.work_sessions(id,user_id,auth_session_id,credential_version,context_version,school_id,school_role,expires_at)
     VALUES($1,$2,$3,0,1,$4,'SCHOOL_ADMIN',now()+interval '1 hour')`, [sessionId, admin, authSession, school]);

  const proof = (authUserId: string, email: string, id = randomUUID(), emailConfirmed = true): VerifiedSupabaseToken => ({
    authUserId, email, emailConfirmed, invited: false, tokenJti: id, workSession: {
      id, passwordAuthenticatedAt: Math.floor(Date.now()/1000), expiresAt: Math.floor(Date.now()/1000)+600,
    },
  });
  const authTokens = new Map([
    ['admin', proof(adminAuth,'admin@example.invalid',authSession)],
    ['existing', proof(existingAuth,'parent@example.invalid')],
    ['new', proof(freshAuth,'new@example.invalid')],
    ['unconfirmed', proof(freshAuth,'new@example.invalid',undefined,false)],
  ]);
  const sent: string[] = [];
  const auth: SupabaseAuthProvider = {
    isEnabled: () => true, canProvisionUsers: () => false,
    verifyAccessToken: async (token) => authTokens.get(token) ?? null,
    signInWithPassword: async () => null,
    createAuthUser: async () => { throw new Error('Unexpected account provisioning'); },
    updateAuthUser: async () => { throw new Error('Unexpected account mutation'); },
    deleteAuthUser: async () => { throw new Error('Unexpected account deletion'); },
    sendAccountInvitation: async (email) => {
      assert.ok((await pool.query("SELECT 1 FROM public.school_invitations WHERE email=$1 AND status='pending'", [email])).rowCount);
      sent.push(email); return sent.length === 1 ? 'unavailable' : 'sent';
    },
  };
  const app = express(); app.use(express.json(), createBusinessContextRouter(runtime, auth));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server,'listening');
  const request = async (path: string, actor: string, body?: object) => {
    const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: {
        'X-Work-Session-Protocol':'1','X-Work-Session-Id':sessionId,'X-Context-Version':'1',
        'Content-Type':'application/json', Authorization:'Bearer '+actor,
      },
    });
    return { status: response.status, body: await response.json() };
  };
  const season = randomUUID(), category = randomUUID(), child = randomUUID();
  await pool.query("INSERT INTO public.seasons(id,school_id,name,start_date,end_date) VALUES($1,$2,'Test','2026-01-01','2026-12-31')", [season,school]);
  await pool.query("INSERT INTO public.categories(id,school_id,season_id,name,age_group) VALUES($1,$2,$3,'Test','U12')",[category,school,season]);
  await pool.query(`INSERT INTO public.players(id,school_id,category_id,first_name,last_name,date_of_birth,gender,position,dominant_foot,joined_date,status)
     VALUES($1,$2,$3,'Synthetic','Child','2015-04-04','M','MF','both','2026-01-01','active')`,[child,school,category]);
  assert.equal((await request('/invitations','admin',{
    email:'protected@example.invalid',roles:['SCHOOL_ADMIN'],
  })).status,403);
  const first = await request('/invitations','admin',{email:' Parent@EXAMPLE.INVALID ',roles:['PARENT']});
  assert.equal(first.status,201,JSON.stringify(first.body));
  assert.equal(first.body.authDelivery,'unavailable');
  const issued = first.body.invitation;
  assert.equal(Date.parse(issued.expires_at)-Date.parse(issued.issued_at),7*86400000);
  assert.equal((await request('/invitations','admin',{email:'parent@example.invalid',roles:['PARENT']})).status,409);
  assert.equal((await request('/invitations','existing')).status,403);
  const replacement = await request('/invitations/'+issued.id+'/resend','admin',{});
  assert.equal(replacement.body.authDelivery,'sent');
  assert.equal(replacement.status,201,JSON.stringify(replacement.body));
  assert.equal((await request('/invitations/accept','existing',{token:first.body.token})).status,404);
  assert.equal((await request('/invitations/accept','new',{token:replacement.body.token})).status,404);
  const race = await Promise.all([1,2].map(() => request('/invitations/accept','existing',{token:replacement.body.token})));
  assert.deepEqual(race.map((response) => response.status).sort(),[200,404]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM public.school_memberships WHERE user_id=$1',[existing])).rows[0].n,2);
  const newInvite = await request('/invitations','admin',{email:'new@example.invalid',roles:['PARENT','HEAD_COACH'],
    coaching_assignments:[{category_id:category,role:'HEAD_COACH'}],parent_links:[{player_id:child,relationship:'guardian'}]});
  assert.equal(newInvite.status,201);
  assert.equal((await request('/invitations/accept','unconfirmed',{token:newInvite.body.token})).status,401);
  const selection = { invitation_id:newInvite.body.invitation.id, first_name:'New', last_name:'Parent' };
  authTokens.set('callback', { ...authTokens.get('new')!, workSession:undefined });
  assert.equal((await request('/invitations/lookup','unconfirmed',{})).status,401);
  const second = randomUUID();
  await pool.query(`INSERT INTO public.school_invitations(id,school_id,email,issued_by,secret_hash)
    SELECT $1,$2,'new@example.invalid',id,repeat('b',64) FROM public.users WHERE email='other@example.invalid'`,[second,otherSchool]);
  await pool.query("INSERT INTO public.school_invitation_roles VALUES ($1,$2,'PARENT')",[otherSchool,second]);
  assert.deepEqual((await request('/invitations/lookup','callback',{})).body.invitations,
    [{id:selection.invitation_id,school:'School A'},{id:second,school:'School B'}]);
  assert.equal((await request('/invitations/accept','callback',selection)).status,401);
  assert.equal((await request('/invitations/accept','existing',selection)).status,404);
  assert.equal((await request('/invitations/accept','new',{...selection, token:newInvite.body.token})).status,400);
  assert.equal((await request('/invitations/accept','new',selection)).status,200);
  assert.equal((await request('/invitations/accept','new',selection)).status,404);
  assert.deepEqual((await request('/invitations/lookup','new',{})).body.invitations,[{id:second,school:'School B'}]);
  assert.equal((await request('/invitations/accept','new',{invitation_id:second})).status,200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM public.users WHERE auth_user_id=$1',[freshAuth])).rows[0].n,1);
  const { rows: [activation] } = await pool.query(`
    SELECT (SELECT count(*)::int FROM public.school_coach_assignments WHERE user_id=u.id AND category_id=$2) AS assignments,
           (SELECT count(*)::int FROM public.school_parent_links WHERE parent_user_id=u.id AND player_id=$3) AS links
    FROM public.users u WHERE u.auth_user_id=$1`,[freshAuth,category,child]);
  assert.deepEqual(activation,{ assignments:1, links:1 });
  const declined = await request('/invitations','admin',{email:'new@example.invalid',roles:['HEAD_COACH']});
  assert.equal((await request('/invitations/decline','new',{token:declined.body.token})).status,200);
  const revoked = await request('/invitations','admin',{email:'new@example.invalid',roles:['HEAD_COACH']});
  assert.equal((await request('/invitations/'+revoked.body.invitation.id+'/revoke','admin',{})).status,200);
  assert.equal((await request('/invitations/accept','new',{invitation_id:revoked.body.invitation.id})).status,404);
  const expiring = await request('/invitations','admin',{email:'new@example.invalid',roles:['HEAD_COACH']});
  await pool.query("UPDATE public.school_invitations SET issued_at=now()-interval '8 days' WHERE id=$1",[expiring.body.invitation.id]);
  assert.equal((await request('/invitations/accept','new',{token:expiring.body.token})).status,404);
  const listing = await request('/invitations','admin');
  assert.doesNotMatch(JSON.stringify(listing.body),/secret_hash|token/);
  assert.deepEqual(new Set(listing.body.invitations.map((i: { status: string }) => i.status)),
    new Set(['replaced','accepted','declined','revoked','expired']));
  assert.equal(sent.length,6);
  const pending = await request('/invitations','admin',{email:'parent@example.invalid',roles:['HEAD_COACH']});
  assert.equal(pending.status,201);
  const additional = await request('/invitations','admin',{email:'new@example.invalid',roles:['ASSISTANT_COACH']});
  assert.equal((await request('/invitations/accept','new',{invitation_id:additional.body.invitation.id})).status,200);
  assert.deepEqual((await pool.query(`SELECT r.role FROM public.school_membership_roles r JOIN public.users u ON r.user_id=u.id
    WHERE u.auth_user_id=$1 AND r.school_id=$2 ORDER BY r.role`,[freshAuth,school])).rows.map(r=>r.role),
    ['ASSISTANT_COACH','HEAD_COACH','PARENT']);
  const deactivation = await pool.connect();
  try {
    await deactivation.query('BEGIN');
    await deactivation.query('UPDATE public.users SET active=false WHERE id=$1',[existing]);
    const acceptance = request('/invitations/accept','existing',{token:pending.body.token});
    const { rows: [blocker] } = await deactivation.query('SELECT pg_backend_pid() AS pid');
    let waiting = false;
    for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
      const result = await pool.query(`SELECT 1 FROM pg_stat_activity
        WHERE usename='academy_business_runtime' AND $1::integer=ANY(pg_blocking_pids(pid))`, [blocker.pid]);
      waiting = Boolean(result.rowCount);
      if (!waiting) await delay(10);
    }
    await deactivation.query('COMMIT');
    assert.equal((await acceptance).status,404);
    assert.ok(waiting,'Acceptance waits for the concurrent identity deactivation');
    assert.equal((await pool.query('SELECT status FROM public.school_invitations WHERE id=$1',[pending.body.invitation.id])).rows[0].status,'pending');
  } finally {
    await deactivation.query('ROLLBACK');
    deactivation.release();
  }

  const limited = await Promise.all(Array.from({ length: 19 }, () =>
    request('/invitations/accept','new',{token:'Z'.repeat(43)})));
  assert.ok(limited.some((response) => response.status===429));
  assert.ok(limited.every((response) => [404,429].includes(response.status)));

  await assert.rejects(runtime.query('SELECT secret_hash FROM public.school_invitations'),{ code:'42501' });
});
