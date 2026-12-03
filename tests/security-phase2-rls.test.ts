import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../src/server/app.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { RepositoryError } from '../src/server/db/repository.ts';
import { hashPassword } from '../src/server/security/auth.ts';
import {
  AttendanceStatus,
  CoachAssignmentRole,
  TrainingFocus,
  TrainingStatus,
  MatchStatus,
  UserRole,
} from '../src/shared/types.ts';

interface RecordedSql {
  text: string;
  values: unknown[];
}

interface MockFixture {
  schoolAId: string;
  seasonAId: string;
  catA1Id: string;
  trainingA1Id: string;
  matchA1Id: string;
  playerA1Id: string;
  users: Record<
    'superadmin' | 'admin' | 'headCoach' | 'assistantCoach' | 'parent',
    {
      id: string;
      auth_user_id: string | null;
      email: string;
      password: string;
      role: UserRole;
      first_name: string;
      last_name: string;
    }
  >;
}

function createDualPoolFixture(options: { rejectRlsOnMutation?: boolean } = {}): {
  fixture: MockFixture;
  systemPool: PgConnectionLike;
  runtimePool: PgConnectionLike;
  systemQueries: RecordedSql[];
  runtimeQueries: RecordedSql[];
  clearLogs: () => void;
} {
  const schoolAId = '10000000-0000-4000-8000-000000000001';
  const seasonAId = '20000000-0000-4000-8000-000000000001';
  const catA1Id = '30000000-0000-4000-8000-000000000001';
  const trainingA1Id = '40000000-0000-4000-8000-000000000001';
  const matchA1Id = '50000000-0000-4000-8000-000000000001';
  const playerA1Id = '60000000-0000-4000-8000-000000000001';

  const now = '2026-09-01T10:00:00.000Z';

  const users: MockFixture['users'] = {
    superadmin: {
      id: '70000000-0000-4000-8000-000000000001',
      auth_user_id: '80000000-0000-4000-8000-000000000001',
      email: 'super@phase2.test',
      password: 'Password123!',
      role: UserRole.SUPERADMIN,
      first_name: 'Ana',
      last_name: 'Super',
    },
    admin: {
      id: '70000000-0000-4000-8000-000000000002',
      auth_user_id: '80000000-0000-4000-8000-000000000002',
      email: 'admin@phase2.test',
      password: 'Password123!',
      role: UserRole.SCHOOL_ADMIN,
      first_name: 'Ivan',
      last_name: 'Admin',
    },
    headCoach: {
      id: '70000000-0000-4000-8000-000000000003',
      auth_user_id: '80000000-0000-4000-8000-000000000003',
      email: 'head@phase2.test',
      password: 'Password123!',
      role: UserRole.HEAD_COACH,
      first_name: 'Marko',
      last_name: 'Glavni',
    },
    assistantCoach: {
      id: '70000000-0000-4000-8000-000000000004',
      auth_user_id: null,
      email: 'assist@phase2.test',
      password: 'Password123!',
      role: UserRole.ASSISTANT_COACH,
      first_name: 'Luka',
      last_name: 'Pomocni',
    },
    parent: {
      id: '70000000-0000-4000-8000-000000000005',
      auth_user_id: '80000000-0000-4000-8000-000000000005',
      email: 'parent@phase2.test',
      password: 'Password123!',
      role: UserRole.PARENT,
      first_name: 'Petra',
      last_name: 'Roditelj',
    },
  };

  const userRows = Object.values(users).map((u) => ({
    id: u.id,
    auth_user_id: u.auth_user_id,
    school_id: schoolAId,
    first_name: u.first_name,
    last_name: u.last_name,
    email: u.email,
    password_hash: hashPassword(u.password),
    role: u.role,
    active: true,
    is_demo: false,
    created_at: now,
    updated_at: now,
  }));

  const schoolRow = {
    id: schoolAId,
    name: 'NK Faza Dva',
    short_name: 'NKFD',
    logo: null,
    address: '',
    city: 'Zagreb',
    country: 'HR',
    contact_email: 'info@phase2.test',
    phone: '',
    active: true,
    is_demo: false,
    created_at: now,
    updated_at: now,
  };

  const seasonRow = {
    id: seasonAId,
    school_id: schoolAId,
    name: '2026/27',
    start_date: '2026-08-01',
    end_date: '2027-06-30',
    is_current: true,
    active: true,
    created_at: now,
    updated_at: now,
  };

  const categoryRow = {
    id: catA1Id,
    school_id: schoolAId,
    season_id: seasonAId,
    name: 'U13 A',
    age_group: 'U13',
    active: true,
    created_at: now,
    updated_at: now,
  };

  const playerRow = {
    id: playerA1Id,
    school_id: schoolAId,
    category_id: catA1Id,
    first_name: 'Borna',
    last_name: 'Igrac',
    date_of_birth: '2014-05-12',
    gender: 'M',
    position: 'MF',
    dominant_foot: 'right',
    joined_date: '2026-09-01',
    status: 'active',
    notes: '',
    is_demo: false,
    created_at: now,
    updated_at: now,
  };

  let trainingRow = {
    id: trainingA1Id,
    school_id: schoolAId,
    category_id: catA1Id,
    season_id: seasonAId,
    coach_id: users.headCoach.id,
    title: 'Trening U13',
    session_date: '2026-09-10',
    start_time: '17:00',
    end_time: '18:30',
    location: 'Teren 1',
    focus_area: TrainingFocus.TECHNICAL,
    status: TrainingStatus.SCHEDULED as TrainingStatus,
    notes: '',
    is_demo: false,
    created_at: now,
    updated_at: now,
  };

  let matchRow: {
    id: string;
    school_id: string;
    category_id: string;
    season_id: string;
    coach_id: string;
    opponent: string;
    competition: string;
    match_date: string;
    kickoff_time: string;
    location: string;
    is_home: boolean;
    status: MatchStatus;
    goals_for: number | null;
    goals_against: number | null;
    notes: string;
    is_demo: boolean;
    created_at: string;
    updated_at: string;
  } = {
    id: matchA1Id,
    school_id: schoolAId,
    category_id: catA1Id,
    season_id: seasonAId,
    coach_id: users.headCoach.id,
    opponent: 'NK Rival',
    competition: 'Liga',
    match_date: '2026-09-12',
    kickoff_time: '10:00',
    location: 'Glavni teren',
    is_home: true,
    status: MatchStatus.SCHEDULED,
    goals_for: null,
    goals_against: null,
    notes: '',
    is_demo: false,
    created_at: now,
    updated_at: now,
  };

  const revoked = new Set<string>();
  const systemQueries: RecordedSql[] = [];
  const runtimeQueries: RecordedSql[] = [];

  const systemExec = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: unknown[] = []
  ): Promise<QueryResult<R>> => {
    const sql = text.replace(/\s+/g, ' ').trim();
    systemQueries.push({ text: sql, values });
    let rows: Array<Record<string, unknown>> = [];

    if (sql === 'SELECT 1') {
      rows = [{ '?column?': 1 }];
    } else if (sql.startsWith('SELECT 1 FROM public.revoked_tokens WHERE jti = $1')) {
      rows = revoked.has(String(values[0])) ? [{ '?column?': 1 }] : [];
    } else if (sql.startsWith('INSERT INTO public.revoked_tokens')) {
      revoked.add(String(values[0]));
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.users WHERE id = $1 LIMIT 1')) {
      rows = userRows.filter((u) => u.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.users WHERE LOWER(email) = $1 LIMIT 1')) {
      const target = String(values[0]).toLowerCase();
      rows = userRows.filter((u) => u.email.toLowerCase() === target).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.schools WHERE id = $1 LIMIT 1')) {
      rows = values[0] === schoolAId ? [schoolRow] : [];
    } else {
      throw new Error(`Unexpected business query executed on systemPool: ${sql}`);
    }

    return { rows: rows as R[], rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
  };

  const runtimeExec = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: unknown[] = []
  ): Promise<QueryResult<R>> => {
    const sql = text.replace(/\s+/g, ' ').trim();
    runtimeQueries.push({ text: sql, values });
    let rows: Array<Record<string, unknown>> = [];

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      rows = [];
    } else if (sql.startsWith("SELECT set_config('request.jwt.claims'")) {
      rows = [{ set_config: String(values[0] ?? '') }];
    } else if (sql === 'SET LOCAL ROLE authenticated') {
      rows = [];
    } else if (sql.startsWith('SELECT cca.category_id, c.name AS category_name')) {
      const uid = String(values[0]);
      if (uid === users.headCoach.id || uid === users.assistantCoach.id) {
        rows = [
          {
            category_id: catA1Id,
            category_name: categoryRow.name,
            season_id: seasonAId,
            season_name: seasonRow.name,
            assignment_role:
              uid === users.headCoach.id
                ? CoachAssignmentRole.HEAD_COACH
                : CoachAssignmentRole.ASSISTANT_COACH,
          },
        ];
      }
    } else if (sql.startsWith('SELECT category_id FROM public.coach_category_assignments')) {
      const uid = String(values[0]);
      if (uid === users.headCoach.id || uid === users.assistantCoach.id) {
        rows = [{ category_id: catA1Id }];
      }
    } else if (sql.startsWith('SELECT player_id FROM public.parent_player_links')) {
      const uid = String(values[0]);
      if (uid === users.parent.id) {
        rows = [{ player_id: playerA1Id }];
      }
    } else if (sql.startsWith('SELECT p.id AS player_id, p.first_name')) {
      const uid = String(values[0]);
      if (uid === users.parent.id) {
        rows = [
          {
            player_id: playerA1Id,
            first_name: playerRow.first_name,
            last_name: playerRow.last_name,
            category_name: categoryRow.name,
            season_name: seasonRow.name,
          },
        ];
      }
    } else if (sql.startsWith('SELECT p.* FROM public.players p WHERE p.school_id = $1 AND (')) {
      rows = [playerRow];
    } else if (sql.startsWith('SELECT p.* FROM public.players p LEFT JOIN public.categories')) {
      rows = [playerRow];
    } else if (sql.startsWith('SELECT p.* FROM public.parent_player_links')) {
      rows = [playerRow];
    } else if (sql.startsWith('SELECT c.id, c.name, c.age_group, c.season_id')) {
      rows = [
        {
          id: catA1Id,
          name: categoryRow.name,
          age_group: categoryRow.age_group,
          season_id: seasonAId,
          season_name: seasonRow.name,
        },
      ];
    } else if (sql.startsWith('SELECT h.*, c.name AS category_name')) {
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.categories WHERE')) {
      rows = [categoryRow];
    } else if (sql.startsWith('SELECT id, name FROM public.seasons')) {
      rows = [{ id: seasonAId, name: seasonRow.name }];
    } else if (sql.startsWith('SELECT id, name, age_group FROM public.categories')) {
      rows = [{ id: catA1Id, name: categoryRow.name, age_group: categoryRow.age_group }];
    } else if (sql.startsWith('SELECT id, first_name, last_name, email, role FROM public.get_school_staff_profiles')) {
      const reqIds = (values[0] as string[]) ?? [];
      rows = userRows
        .filter((u) => reqIds.includes(u.id) && u.role !== UserRole.PARENT)
        .map((u) => ({
          id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
          email: u.email,
          role: u.role,
        }));
    } else if (sql.startsWith('SELECT id, first_name, last_name, email, role FROM public.users')) {
      const reqIds = (values[0] as string[]) ?? [];
      rows = userRows
        .filter((u) => reqIds.includes(u.id))
        .map((u) => ({
          id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
          email: u.email,
          role: u.role,
        }));
    } else if (sql.startsWith('SELECT id, first_name, last_name FROM public.users')) {
      const reqIds = (values[0] as string[]) ?? [];
      rows = userRows
        .filter((u) => reqIds.includes(u.id))
        .map((u) => ({
          id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
        }));
    } else if (sql.startsWith('SELECT category_id, user_id, assignment_role FROM public.coach_category_assignments')) {
      rows = [
        { category_id: catA1Id, user_id: users.headCoach.id, assignment_role: CoachAssignmentRole.HEAD_COACH },
        { category_id: catA1Id, user_id: users.assistantCoach.id, assignment_role: CoachAssignmentRole.ASSISTANT_COACH },
      ];
    } else if (sql.startsWith('SELECT cca.category_id, cca.assignment_role, u.id AS user_id')) {
      rows = [
        {
          category_id: catA1Id,
          assignment_role: CoachAssignmentRole.HEAD_COACH,
          user_id: users.headCoach.id,
          first_name: users.headCoach.first_name,
          last_name: users.headCoach.last_name,
          email: users.headCoach.email,
        },
      ];
    } else if (sql.startsWith('SELECT category_id, COUNT(*)::int AS player_count')) {
      rows = [{ category_id: catA1Id, player_count: 1 }];
    } else if (sql.startsWith('SELECT * FROM public.training_sessions WHERE id = $1 LIMIT 1')) {
      rows = values[0] === trainingA1Id ? [trainingRow] : [];
    } else if (sql.startsWith('SELECT * FROM public.training_sessions WHERE')) {
      rows = [trainingRow];
    } else if (sql.startsWith('SELECT training_session_id, player_id, status, training_rating')) {
      rows = [];
    } else if (sql.startsWith('SELECT id, category_id, school_id FROM public.players')) {
      rows = [{ id: playerA1Id, category_id: catA1Id, school_id: schoolAId }];
    } else if (sql.startsWith('SELECT DISTINCT user_id FROM (')) {
      rows = [{ user_id: users.headCoach.id }, { user_id: users.assistantCoach.id }];
    } else if (sql.startsWith('SELECT * FROM public.players WHERE id = $1 LIMIT 1')) {
      rows = values[0] === playerA1Id ? [playerRow] : [];
    } else if (sql.startsWith('SELECT id, school_id, category_id FROM public.players WHERE id = $1')) {
      rows = values[0] === playerA1Id ? [{ id: playerA1Id, school_id: schoolAId, category_id: catA1Id }] : [];
    } else if (sql.startsWith('SELECT * FROM public.attendance_records')) {
      rows = [];
    } else if (sql.startsWith('INSERT INTO public.attendance_records')) {
      if (options.rejectRlsOnMutation) {
        const pgErr = new Error('new row violates row-level security policy for table "attendance_records"') as Error & {
          code: string;
        };
        pgErr.code = '42501';
        throw pgErr;
      }
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.complete_training_session_from_attendance')) {
      trainingRow = { ...trainingRow, status: TrainingStatus.COMPLETED };
      rows = [trainingRow];
    } else if (sql.startsWith('UPDATE public.training_sessions SET status')) {
      trainingRow = { ...trainingRow, status: TrainingStatus.COMPLETED };
      rows = [trainingRow];
    } else if (sql.startsWith('SELECT * FROM public.matches WHERE id = $1 LIMIT 1')) {
      rows = values[0] === matchA1Id ? [matchRow] : [];
    } else if (sql.startsWith('SELECT * FROM public.match_appearances')) {
      rows = [];
    } else if (sql.startsWith('INSERT INTO public.match_appearances')) {
      if (options.rejectRlsOnMutation) {
        const pgErr = new Error('new row violates row-level security policy for table "match_appearances"') as Error & {
          code: string;
        };
        pgErr.code = '42501';
        throw pgErr;
      }
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.complete_match_from_appearances')) {
      matchRow = {
        ...matchRow,
        goals_for: (values[1] as number | null) ?? matchRow.goals_for,
        goals_against: (values[2] as number | null) ?? matchRow.goals_against,
        status: values[3] ? MatchStatus.COMPLETED : matchRow.status,
      };
      rows = [matchRow];
    } else if (sql.startsWith('UPDATE public.matches SET')) {
      matchRow = { ...matchRow, status: MatchStatus.COMPLETED };
      rows = [matchRow];
    } else if (sql.startsWith('SELECT ar.id, ar.training_session_id')) {
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.player_evaluations')) {
      rows = [];
    } else if (sql.startsWith('SELECT * FROM public.development_plans')) {
      rows = [];
    } else if (sql.startsWith('SELECT ma.*, m.opponent')) {
      rows = [];
    } else {
      throw new Error(`Unhandled runtimePool SQL query: ${sql}`);
    }

    return { rows: rows as R[], rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
  };

  const makePool = (exec: typeof systemExec): PgConnectionLike => {
    const client = { query: exec, release: () => undefined } as unknown as PoolClient;
    return {
      query: exec,
      connect: async () => client,
      end: async () => undefined,
    };
  };

  return {
    fixture: { schoolAId, seasonAId, catA1Id, trainingA1Id, matchA1Id, playerA1Id, users },
    systemPool: makePool(systemExec),
    runtimePool: makePool(runtimeExec),
    systemQueries,
    runtimeQueries,
    clearLogs: () => {
      systemQueries.length = 0;
      runtimeQueries.length = 0;
    },
  };
}

async function withServer(
  repo: PostgresRepository,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const { app } = createApp(repo);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Server bind failed');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('Phase 2 (C+B+D): strict pool separation keeps health/auth on systemPool and all business traffic on runtimePool under RLS', async () => {
  const { fixture, systemPool, runtimePool, systemQueries, runtimeQueries, clearLogs } =
    createDualPoolFixture();
  const repo = new PostgresRepository(systemPool, {
    runtimePool,
    requireRlsContext: true,
  });

  await withServer(repo, async (baseUrl) => {
    // 1. /api/health uses ONLY systemPool
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(systemQueries.length, 1);
    assert.equal(systemQueries[0].text, 'SELECT 1');
    assert.equal(runtimeQueries.length, 0);

    clearLogs();

    // 2. Login uses systemPool for user/school lookup, then runtimePool with RLS for toPublicUser
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fixture.users.headCoach.email,
        password: fixture.users.headCoach.password,
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };

    assert.ok(systemQueries.some((q) => q.text.includes('FROM public.users WHERE LOWER(email)')));
    assert.ok(systemQueries.some((q) => q.text.includes('FROM public.schools WHERE id = $1')));
    assert.equal(runtimeQueries[0]?.text, 'BEGIN');
    assert.ok(runtimeQueries[1]?.text.startsWith("SELECT set_config('request.jwt.claims'"));
    assert.equal(runtimeQueries[2]?.text, 'SET LOCAL ROLE authenticated');
    assert.equal(runtimeQueries[runtimeQueries.length - 1]?.text, 'COMMIT');

    clearLogs();

    // 3. Authenticated business query (GET /api/players) runs business queries ONLY on runtimePool inside RLS tx
    const playersRes = await fetch(`${baseUrl}/api/players`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(playersRes.status, 200);

    // systemPool received ONLY auth middleware checks, never players/categories queries
    assert.equal(
      systemQueries.some((q) => q.text.includes('public.players') || q.text.includes('public.categories')),
      false
    );

    const claimsQuery = runtimeQueries.find((q) => q.text.startsWith("SELECT set_config('request.jwt.claims'"));
    assert.ok(claimsQuery);
    const claims = JSON.parse(String(claimsQuery.values[0]));
    assert.equal(claims.sub, fixture.users.headCoach.auth_user_id);
    assert.equal(claims.role, 'authenticated');
    assert.equal(claims.app_user_id, fixture.users.headCoach.id);
    assert.equal(claims.app_school_id, fixture.schoolAId);
    assert.equal(claims.app_role, UserRole.HEAD_COACH);
    assert.ok(runtimeQueries.some((q) => q.text === 'SET LOCAL ROLE authenticated'));
    assert.ok(runtimeQueries.some((q) => q.text === 'COMMIT'));

    clearLogs();

    // 4. Logout revokes JTI exclusively on systemPool
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);
    assert.ok(systemQueries.some((q) => q.text.includes('INSERT INTO public.revoked_tokens')));
    assert.equal(runtimeQueries.length, 0);
  });
});

test('Phase 2: fail-closed 401 when repository business methods are invoked without RLS context', async () => {
  const { fixture, systemPool, runtimePool, systemQueries, runtimeQueries } = createDualPoolFixture();
  const repo = new PostgresRepository(systemPool, {
    runtimePool,
    requireRlsContext: true,
  });

  await assert.rejects(
    () => repo.listPlayers(fixture.schoolAId, { assignedCatIds: null }),
    (err) => err instanceof RepositoryError && err.status === 401
  );
  await assert.rejects(
    () => repo.getCategoryDetailsById(fixture.catA1Id),
    (err) => err instanceof RepositoryError && err.status === 401
  );
  await assert.rejects(
    () => repo.getTrainingAttendance(fixture.trainingA1Id),
    (err) => err instanceof RepositoryError && err.status === 401
  );

  // Zero queries hit either DB pool when RLS context is missing
  assert.equal(systemQueries.length, 0);
  assert.equal(runtimeQueries.length, 0);
});

test('Phase 2: JWT claims sub resolves to auth_user_id when linked or app user id fallback, across all 5 roles', async () => {
  const { fixture, systemPool, runtimePool, runtimeQueries, clearLogs } = createDualPoolFixture();
  const repo = new PostgresRepository(systemPool, {
    runtimePool,
    requireRlsContext: true,
  });

  await withServer(repo, async (baseUrl) => {
    for (const user of Object.values(fixture.users)) {
      clearLogs();
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: user.password }),
      });
      assert.equal(loginRes.status, 200);

      const claimsQuery = runtimeQueries.find((q) => q.text.startsWith("SELECT set_config('request.jwt.claims'"));
      assert.ok(claimsQuery, `Missing JWT claims query for role ${user.role}`);
      const claims = JSON.parse(String(claimsQuery.values[0]));
      assert.equal(claims.role, 'authenticated');
      assert.equal(claims.sub, user.auth_user_id ?? user.id);
      assert.equal(claims.app_user_id, user.id);
      assert.equal(claims.app_school_id, fixture.schoolAId);
      assert.equal(claims.app_role, user.role);
    }
  });
});

test('Phase 2: non-admin roles use get_school_staff_profiles RPC and ASSISTANT_COACH uses security-definer completion RPCs', async () => {
  const { fixture, systemPool, runtimePool, runtimeQueries, clearLogs } = createDualPoolFixture();
  const repo = new PostgresRepository(systemPool, {
    runtimePool,
    requireRlsContext: true,
  });

  await withServer(repo, async (baseUrl) => {
    // 1. ASSISTANT_COACH listing trainings & categories uses get_school_staff_profiles RPC (not public.users)
    const assistLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fixture.users.assistantCoach.email,
        password: fixture.users.assistantCoach.password,
      }),
    });
    const assistToken = ((await assistLogin.json()) as { token: string }).token;

    clearLogs();
    const trRes = await fetch(`${baseUrl}/api/trainings`, {
      headers: { Authorization: `Bearer ${assistToken}` },
    });
    assert.equal(trRes.status, 200);
    assert.ok(runtimeQueries.some((q) => q.text.includes('public.get_school_staff_profiles')));
    assert.equal(
      runtimeQueries.some((q) => q.text.includes('FROM public.users')),
      false
    );

    // 2. ASSISTANT_COACH saving attendance with mark_completed=true calls complete_training_session_from_attendance
    clearLogs();
    const attRes = await fetch(`${baseUrl}/api/trainings/${fixture.trainingA1Id}/attendance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${assistToken}`,
      },
      body: JSON.stringify({
        mark_completed: true,
        entries: [
          {
            player_id: fixture.playerA1Id,
            status: AttendanceStatus.PRESENT,
            training_rating: 5,
            notes: 'Odlično',
          },
        ],
      }),
    });
    assert.equal(attRes.status, 200);
    assert.ok(
      runtimeQueries.some((q) => q.text.includes('public.complete_training_session_from_attendance')),
      'ASSISTANT_COACH should complete training via SECURITY DEFINER RPC under strict RLS'
    );

    // 3. ASSISTANT_COACH saving match appearances with mark_completed=true calls complete_match_from_appearances
    clearLogs();
    const matchRes = await fetch(`${baseUrl}/api/matches/${fixture.matchA1Id}/appearances`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${assistToken}`,
      },
      body: JSON.stringify({
        goals_for: 3,
        goals_against: 1,
        mark_completed: true,
        entries: [
          {
            player_id: fixture.playerA1Id,
            played: true,
            started: true,
            minutes_played: 60,
            goals: 1,
            assists: 1,
            yellow_cards: 0,
            red_cards: 0,
            notes: '',
          },
        ],
      }),
    });
    assert.equal(matchRes.status, 200);
    assert.ok(
      runtimeQueries.some((q) => q.text.includes('public.complete_match_from_appearances')),
      'ASSISTANT_COACH should complete match via SECURITY DEFINER RPC under strict RLS'
    );

    // 4. PARENT portal hydration uses get_school_staff_profiles and runs cleanly on runtimePool
    const parentLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fixture.users.parent.email,
        password: fixture.users.parent.password,
      }),
    });
    const parentToken = ((await parentLogin.json()) as { token: string }).token;

    clearLogs();
    const parentChildrenRes = await fetch(`${baseUrl}/api/parent/children`, {
      headers: { Authorization: `Bearer ${parentToken}` },
    });
    assert.equal(parentChildrenRes.status, 200);
    assert.equal(
      runtimeQueries.some((q) => q.text.includes('FROM public.users')),
      false
    );
  });
});

test('Phase 2: SQLSTATE 42501 RLS violation translates to HTTP 403 and triggers ROLLBACK on runtimePool', async () => {
  const { fixture, systemPool, runtimePool, runtimeQueries, clearLogs } = createDualPoolFixture({
    rejectRlsOnMutation: true,
  });
  const repo = new PostgresRepository(systemPool, {
    runtimePool,
    requireRlsContext: true,
  });

  await withServer(repo, async (baseUrl) => {
    const headLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fixture.users.headCoach.email,
        password: fixture.users.headCoach.password,
      }),
    });
    const headToken = ((await headLogin.json()) as { token: string }).token;

    clearLogs();
    const res = await fetch(`${baseUrl}/api/trainings/${fixture.trainingA1Id}/attendance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${headToken}`,
      },
      body: JSON.stringify({
        entries: [
          {
            player_id: fixture.playerA1Id,
            status: AttendanceStatus.PRESENT,
            training_rating: 4,
            notes: '',
          },
        ],
      }),
    });

    assert.equal(res.status, 403);
    const insertIdx = runtimeQueries.findIndex((q) => q.text.includes('INSERT INTO public.attendance_records'));
    assert.ok(insertIdx > 0);
    const postInsertQueries = runtimeQueries.slice(insertIdx + 1).map((q) => q.text);
    assert.ok(postInsertQueries.includes('ROLLBACK'));
    assert.equal(postInsertQueries.includes('COMMIT'), false);
  });
});
