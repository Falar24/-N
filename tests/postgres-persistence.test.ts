import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../src/server/app.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { hashPassword } from '../src/server/security/auth.ts';
import {
  DominantFoot,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  UserRole,
} from '../src/shared/types.ts';

/**
 * Stateful PostgreSQL-wire driver simulation backed by persistent row tables.
 * Two completely independent Express app + PostgresRepository instances share
 * only this database handle, verifying persistence across full app restarts
 * (schools, seasons, users, categories, players, category history, and revoked tokens).
 */
function createStatefulPgPool(): PgConnectionLike & {
  getRlsStats: () => { claimsSetCount: number; roleAuthenticatedCount: number };
} {
  let claimsSetCount = 0;
  let roleAuthenticatedCount = 0;
  const schools: Array<Record<string, unknown>> = [];
  const users: Array<Record<string, unknown>> = [];
  const seasons: Array<Record<string, unknown>> = [];
  const categories: Array<Record<string, unknown>> = [];
  const coachAssignments: Array<Record<string, unknown>> = [];
  const players: Array<Record<string, unknown>> = [];
  const playerHistory: Array<Record<string, unknown>> = [];
  const parentLinks: Array<Record<string, unknown>> = [];
  const revokedTokens: Array<{ jti: string; expires_at: Date }> = [];

  const superSchoolId = crypto.randomUUID();
  const superAdminId = crypto.randomUUID();
  const now = new Date().toISOString();

  schools.push({
    id: superSchoolId,
    name: 'Platform Administration',
    short_name: 'PLATFORM',
    logo: null,
    address: '',
    city: 'Zagreb',
    country: 'HR',
    contact_email: 'platform@academy.hr',
    phone: '',
    active: true,
    is_demo: false,
    created_at: now,
    updated_at: now,
  });

  users.push({
    id: superAdminId,
    auth_user_id: null,
    school_id: superSchoolId,
    first_name: 'Glavni',
    last_name: 'Superadmin',
    email: 'superadmin@academy.hr',
    password_hash: hashPassword('SuperSecret2026!'),
    role: UserRole.SUPERADMIN,
    active: true,
    is_demo: false,
    created_at: now,
    updated_at: now,
  });

  const exec = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: unknown[] = []
  ): Promise<QueryResult<R>> => {
    const sql = text.replace(/\s+/g, ' ').trim();
    let rows: Array<Record<string, unknown>> = [];

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      rows = [];
    } else if (sql.startsWith("SELECT set_config('request.jwt.claims'")) {
      claimsSetCount += 1;
      rows = [{ set_config: String(values[0] ?? '') }];
    } else if (sql === 'SET LOCAL ROLE authenticated') {
      roleAuthenticatedCount += 1;
      rows = [];
    } else if (sql === 'SELECT 1') {
      rows = [{ '?column?': 1 }];
    } else if (sql.startsWith('SELECT 1 FROM public.revoked_tokens WHERE jti = $1')) {
      const jti = String(values[0]);
      const found = revokedTokens.some((t) => t.jti === jti && t.expires_at.getTime() > Date.now());
      rows = found ? [{ '?column?': 1 }] : [];
    } else if (sql.startsWith('INSERT INTO public.revoked_tokens')) {
      const jti = String(values[0]);
      if (!revokedTokens.some((t) => t.jti === jti)) {
        revokedTokens.push({ jti, expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000) });
      }
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.users WHERE id = $1 LIMIT 1')) {
      rows = users.filter((u) => u.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.users WHERE LOWER(email) = $1 LIMIT 1')) {
      const target = String(values[0]).toLowerCase();
      rows = users.filter((u) => String(u.email).toLowerCase() === target).slice(0, 1);
    } else if (sql.startsWith('SELECT id FROM public.users WHERE LOWER(email) = $1 LIMIT 1')) {
      const target = String(values[0]).toLowerCase();
      rows = users
        .filter((u) => String(u.email).toLowerCase() === target)
        .slice(0, 1)
        .map((u) => ({ id: u.id }));
    } else if (sql.startsWith('SELECT cca.category_id, c.name AS category_name')) {
      rows = coachAssignments
        .filter((a) => a.user_id === values[0] && a.school_id === values[1])
        .map((a) => {
          const cat = categories.find((c) => c.id === a.category_id && c.school_id === values[1]);
          const season = seasons.find((s) => s.id === cat?.season_id);
          return {
            category_id: a.category_id,
            category_name: cat?.name ?? '',
            season_id: cat?.season_id ?? '',
            season_name: season?.name ?? '',
            assignment_role: a.assignment_role,
          };
        });
    } else if (sql.startsWith('SELECT ppl.parent_user_id')) {
      rows = parentLinks
        .filter((l) => l.parent_user_id === values[0] && l.school_id === values[1])
        .map((l) => ({
          player_id: l.player_id,
          first_name: '',
          last_name: '',
          category_name: '',
          season_name: '',
        }));
    } else if (sql.startsWith('SELECT 1 FROM public.schools WHERE id = $1 LIMIT 1')) {
      rows = schools.some((s) => s.id === values[0]) ? [{ '?column?': 1 }] : [];
    } else if (sql.startsWith('SELECT * FROM public.schools WHERE id = $1 LIMIT 1')) {
      rows = schools.filter((s) => s.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT s.*, (SELECT COUNT(*)::int FROM public.users')) {
      rows = schools.map((s) => ({
        ...s,
        user_count: users.filter((u) => u.school_id === s.id).length,
        player_count: players.filter((p) => p.school_id === s.id).length,
        category_count: categories.filter((c) => c.school_id === s.id).length,
      }));
    } else if (sql.startsWith('INSERT INTO public.schools')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        name: values[1],
        short_name: values[2],
        logo: null,
        address: values[3],
        city: values[4],
        country: values[5],
        contact_email: values[6],
        phone: values[7],
        active: true,
        is_demo: false,
        created_at: ts,
        updated_at: ts,
      };
      schools.push(row);
      rows = [row];
    } else if (sql.startsWith('INSERT INTO public.seasons')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        school_id: values[1],
        name: values.length >= 6 ? values[2] : '2026/27',
        start_date: values.length >= 6 ? values[3] : '2026-08-01',
        end_date: values.length >= 6 ? values[4] : '2027-06-30',
        is_current: values.length >= 6 ? Boolean(values[5]) : true,
        active: true,
        created_at: ts,
        updated_at: ts,
      };
      seasons.push(row);
      rows = [row];
    } else if (sql.startsWith('SELECT * FROM public.seasons WHERE school_id = $1')) {
      rows = seasons.filter((s) => s.school_id === values[0]);
    } else if (sql.startsWith('SELECT * FROM public.seasons WHERE id = $1 LIMIT 1')) {
      rows = seasons.filter((s) => s.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])')) {
      const ids = values[0] as string[];
      rows = seasons.filter((s) => ids.includes(String(s.id))).map((s) => ({ id: s.id, name: s.name }));
    } else if (sql.startsWith('INSERT INTO public.users')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        auth_user_id: values[1] ?? null,
        school_id: values[2],
        first_name: values[3],
        last_name: values[4],
        email: values[5],
        password_hash: values[6],
        role: values[7],
        active: values.length >= 9 ? Boolean(values[8]) : true,
        is_demo: false,
        created_at: ts,
        updated_at: ts,
      };
      users.push(row);
      rows = [row];
    } else if (sql.startsWith('INSERT INTO public.categories')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        school_id: values[1],
        season_id: values[2],
        name: values[3],
        age_group: values[4],
        active: Boolean(values[5]),
        created_at: ts,
        updated_at: ts,
      };
      categories.push(row);
      rows = [row];
    } else if (sql.startsWith('SELECT * FROM public.categories WHERE id = $1 LIMIT 1')) {
      rows = categories.filter((c) => c.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.categories WHERE')) {
      const schoolId = values[0];
      rows = categories.filter((c) => c.school_id === schoolId);
    } else if (sql.startsWith('SELECT c.id, c.name, c.age_group, c.season_id, s.name AS season_name FROM public.categories')) {
      const ids = values[0] as string[];
      rows = categories
        .filter((c) => ids.includes(String(c.id)))
        .map((c) => ({
          id: c.id,
          name: c.name,
          age_group: c.age_group,
          season_id: c.season_id,
          season_name: seasons.find((s) => s.id === c.season_id)?.name ?? '',
        }));
    } else if (sql.startsWith('DELETE FROM public.coach_category_assignments')) {
      rows = [];
    } else if (sql.startsWith('SELECT cca.category_id, cca.assignment_role')) {
      rows = [];
    } else if (sql.startsWith('SELECT category_id, COUNT(*)::int AS player_count FROM public.players')) {
      const ids = values[0] as string[];
      rows = ids.map((cid) => ({
        category_id: cid,
        player_count: players.filter((p) => p.category_id === cid).length,
      }));
    } else if (sql.startsWith('INSERT INTO public.players')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        school_id: values[1],
        category_id: values[2],
        first_name: values[3],
        last_name: values[4],
        date_of_birth: values[5],
        gender: values[6],
        position: values[7],
        dominant_foot: values[8],
        joined_date: values[9],
        status: values[10],
        notes: values[11],
        is_demo: false,
        created_at: ts,
        updated_at: ts,
      };
      players.push(row);
      rows = [row];
    } else if (sql.startsWith('INSERT INTO public.player_category_history')) {
      const ts = new Date().toISOString();
      const row = {
        id: values[0],
        school_id: values[1],
        player_id: values[2],
        category_id: values[3],
        season_id: values[4],
        valid_from: values[5],
        valid_to: null,
        notes: values[6],
        created_at: ts,
      };
      playerHistory.push(row);
      rows = [row];
    } else if (sql.startsWith('SELECT h.*, c.name AS category_name')) {
      const pids = values[0] as string[];
      rows = playerHistory
        .filter((h) => pids.includes(String(h.player_id)))
        .map((h) => {
          const cat = categories.find((c) => c.id === h.category_id);
          const season = seasons.find((s) => s.id === h.season_id);
          return {
            ...h,
            category_name: cat?.name ?? '',
            age_group: cat?.age_group ?? '',
            season_name: season?.name ?? '',
          };
        });
    } else if (sql.startsWith('SELECT * FROM public.players WHERE id = $1 LIMIT 1')) {
      rows = players.filter((p) => p.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT p.* FROM public.players p')) {
      rows = players.filter((p) => p.school_id === values[0]);
    } else {
      throw new Error(`Unhandled stateful SQL mock query: ${sql}`);
    }

    return {
      rows: rows as R[],
      rowCount: rows.length,
      command: 'SELECT',
      oid: 0,
      fields: [],
    };
  };

  const client = {
    query: exec,
    release: () => undefined,
  } as unknown as PoolClient;

  return {
    query: exec,
    connect: async () => client,
    end: async () => undefined,
    getRlsStats: () => ({ claimsSetCount, roleAuthenticatedCount }),
  };
}

async function bootAppServer(pool: PgConnectionLike) {
  const repo = new PostgresRepository(pool, {
    runtimePool: pool,
    requireRlsContext: true,
  });
  const { app } = createApp(repo);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind server');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('PostgreSQL repository persists schools, users, categories, players, and token revocation across full app restarts', async () => {
  const persistentDbPool = createStatefulPgPool();

  // --- Boot #1: Create school, admin, category, and player, then shut down server ---
  let createdSchoolId = '';
  let createdPlayerId = '';
  let adminToken = '';
  let superToken = '';

  const instance1 = await bootAppServer(persistentDbPool);
  try {
    const health1 = await fetch(`${instance1.baseUrl}/api/health`).then((r) => r.json());
    assert.deepEqual(health1, { status: 'ok', storage: 'database' });

    const superLogin = await fetch(`${instance1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'superadmin@academy.hr', password: 'SuperSecret2026!' }),
    });
    assert.equal(superLogin.status, 200);
    superToken = (await superLogin.json()).token as string;

    const createSchoolRes = await fetch(`${instance1.baseUrl}/api/schools`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({
        name: 'NK Trajnost Zagreb',
        short_name: 'NKTZ',
        city: 'Zagreb',
        country: 'HR',
        initial_admin: {
          first_name: 'Petra',
          last_name: 'Kovač',
          email: 'petra.kovac@nktz.hr',
          password: 'PetraPassword2026!',
        },
      }),
    });
    assert.equal(createSchoolRes.status, 201);
    const schoolData = await createSchoolRes.json();
    createdSchoolId = schoolData.school.id;

    const adminLogin = await fetch(`${instance1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'petra.kovac@nktz.hr', password: 'PetraPassword2026!' }),
    });
    assert.equal(adminLogin.status, 200);
    adminToken = (await adminLogin.json()).token as string;

    const seasonsRes = await fetch(`${instance1.baseUrl}/api/seasons`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(seasonsRes.status, 200);
    const seasonId = (await seasonsRes.json()).seasons[0].id as string;

    const catRes = await fetch(`${instance1.baseUrl}/api/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'U11 Trajni',
        age_group: 'U11',
        season_id: seasonId,
      }),
    });
    assert.equal(catRes.status, 201);
    const categoryId = (await catRes.json()).category.id as string;

    const playerRes = await fetch(`${instance1.baseUrl}/api/players`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        first_name: 'Dario',
        last_name: 'Perić',
        date_of_birth: '2015-03-11',
        gender: PlayerGender.M,
        category_id: categoryId,
        position: PlayerPosition.MF,
        dominant_foot: DominantFoot.RIGHT,
        joined_date: '2026-09-01',
        status: PlayerStatus.ACTIVE,
      }),
    });
    assert.equal(playerRes.status, 201);
    createdPlayerId = (await playerRes.json()).player.id as string;

    // Logout superadmin before restart and expect revocation to survive restart
    const logoutSuper = await fetch(`${instance1.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(logoutSuper.status, 200);

    // Confirm superToken is revoked right away and after restart too
    assert.equal(
      (await fetch(`${instance1.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${superToken}` },
      })).status,
      401
    );
  } finally {
    await instance1.close();
  }

  // --- Boot #2: Completely new Express app + new PostgresRepository instance ---
  const instance2 = await bootAppServer(persistentDbPool);
  try {
    // Re-login after restart (no in-memory state carried over; must read from Postgres pool)
    const adminRelogin = await fetch(`${instance2.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'petra.kovac@nktz.hr', password: 'PetraPassword2026!' }),
    });
    assert.equal(adminRelogin.status, 200);
    const freshToken = (await adminRelogin.json()).token as string;

    const schoolRes = await fetch(`${instance2.baseUrl}/api/schools/current`, {
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(schoolRes.status, 200);
    const schoolBody = await schoolRes.json();
    assert.equal(schoolBody.school.id, createdSchoolId);
    assert.equal(schoolBody.school.name, 'NK Trajnost Zagreb');

    const playersRes = await fetch(`${instance2.baseUrl}/api/players`, {
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(playersRes.status, 200);
    const playersBody = await playersRes.json();
    assert.equal(playersBody.players.length, 1);
    assert.equal(playersBody.players[0].id, createdPlayerId);
    assert.equal(playersBody.players[0].first_name, 'Dario');
    assert.equal(playersBody.players[0].history.length, 1);

    // Revoked superToken remains rejected after full app restart;
    // adminToken issued before restart still verifies against persisted user after restart
    const revokedSuperAfterRestart = await fetch(`${instance2.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(revokedSuperAfterRestart.status, 401);

    const preRestartAdminTokenCheck = await fetch(`${instance2.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(preRestartAdminTokenCheck.status, 200);

    const stats = persistentDbPool.getRlsStats();
    assert.ok(stats.claimsSetCount >= 8, 'Expected RLS JWT claims to be set per authenticated transaction');
    assert.equal(stats.roleAuthenticatedCount, stats.claimsSetCount);
  } finally {
    await instance2.close();
  }
});
