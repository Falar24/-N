import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { RepositoryError } from '../src/server/db/repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  MatchStatus,
  TrainingFocus,
  TrainingStatus,
  UserRole,
} from '../src/shared/types.ts';

async function startTestServer() {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const { app } = createApp(repo);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    store,
    repo,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function api(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function login(baseUrl: string, email: string, password: string): Promise<string> {
  const res = await api(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Expected login success for ${email}, got ${res.status}`);
  return res.json.token as string;
}

/**
 * Transactional stateful mock PostgreSQL pool that supports real BEGIN / COMMIT / ROLLBACK
 * snapshots to prove PostgresRepository performs full pre-validation & atomic rollback
 * with zero partial writes.
 */
function createTransactionalMockPgPool() {
  const schoolAId = crypto.randomUUID();
  const schoolBId = crypto.randomUUID();
  const seasonAId = crypto.randomUUID();
  const seasonBId = crypto.randomUUID();
  const catU11Id = crypto.randomUUID();
  const catU13Id = crypto.randomUUID();
  const catBU15Id = crypto.randomUUID();
  const coachId = crypto.randomUUID();
  const playerU11Id = crypto.randomUUID();
  const playerU13Id = crypto.randomUUID();
  const playerSchoolBId = crypto.randomUUID();
  const trainingU11ExistingId = crypto.randomUUID();
  const trainingU11CleanId = crypto.randomUUID();
  const matchU11ExistingId = crypto.randomUUID();
  const matchU11CleanId = crypto.randomUUID();
  const now = new Date().toISOString();

  interface DbState {
    players: Array<Record<string, unknown>>;
    categories: Array<Record<string, unknown>>;
    seasons: Array<Record<string, unknown>>;
    users: Array<Record<string, unknown>>;
    coachAssignments: Array<Record<string, unknown>>;
    playerHistory: Array<Record<string, unknown>>;
    trainings: Array<Record<string, unknown>>;
    attendanceRecords: Array<Record<string, unknown>>;
    matches: Array<Record<string, unknown>>;
    matchAppearances: Array<Record<string, unknown>>;
  }

  let state: DbState = {
    seasons: [
      { id: seasonAId, school_id: schoolAId, name: '2026/27' },
      { id: seasonBId, school_id: schoolBId, name: '2026/27' },
    ],
    categories: [
      { id: catU11Id, school_id: schoolAId, season_id: seasonAId, name: 'U11', age_group: 'U11', active: true, created_at: now, updated_at: now },
      { id: catU13Id, school_id: schoolAId, season_id: seasonAId, name: 'U13', age_group: 'U13', active: true, created_at: now, updated_at: now },
      { id: catBU15Id, school_id: schoolBId, season_id: seasonBId, name: 'U15 Jug', age_group: 'U15', active: true, created_at: now, updated_at: now },
    ],
    users: [
      { id: coachId, school_id: schoolAId, first_name: 'Ivan', last_name: 'Trener', email: 'ivan@test.hr', role: UserRole.HEAD_COACH, active: true },
    ],
    coachAssignments: [
      { school_id: schoolAId, category_id: catU11Id, user_id: coachId, assignment_role: CoachAssignmentRole.HEAD_COACH },
    ],
    players: [
      { id: playerU11Id, school_id: schoolAId, category_id: catU11Id, first_name: 'Luka', last_name: 'Prvi', date_of_birth: '2016-01-01', gender: 'M', position: 'MF', dominant_foot: 'right', joined_date: '2026-08-01', status: 'active', notes: '', is_demo: false, created_at: now, updated_at: now },
      { id: playerU13Id, school_id: schoolAId, category_id: catU13Id, first_name: 'Marko', last_name: 'Drugi', date_of_birth: '2014-01-01', gender: 'M', position: 'FW', dominant_foot: 'left', joined_date: '2026-08-01', status: 'active', notes: '', is_demo: false, created_at: now, updated_at: now },
      { id: playerSchoolBId, school_id: schoolBId, category_id: catBU15Id, first_name: 'Toni', last_name: 'Jug', date_of_birth: '2012-01-01', gender: 'M', position: 'DF', dominant_foot: 'right', joined_date: '2026-08-01', status: 'active', notes: '', is_demo: false, created_at: now, updated_at: now },
    ],
    playerHistory: [
      { id: crypto.randomUUID(), school_id: schoolAId, player_id: playerU11Id, category_id: catU11Id, season_id: seasonAId, valid_from: '2026-08-01', valid_to: null, notes: 'Init', created_at: now },
    ],
    trainings: [
      { id: trainingU11ExistingId, school_id: schoolAId, category_id: catU11Id, season_id: seasonAId, coach_id: coachId, title: 'Trening 1', session_date: '2026-11-28', start_time: '18:00', end_time: '19:15', location: 'Teren 1', focus_area: TrainingFocus.TECHNICAL, status: TrainingStatus.COMPLETED, notes: '', is_demo: false, created_at: now, updated_at: now },
      { id: trainingU11CleanId, school_id: schoolAId, category_id: catU11Id, season_id: seasonAId, coach_id: coachId, title: 'Trening 2', session_date: '2026-12-03', start_time: '18:00', end_time: '19:15', location: 'Teren 1', focus_area: TrainingFocus.TACTICAL, status: TrainingStatus.SCHEDULED, notes: '', is_demo: false, created_at: now, updated_at: now },
    ],
    attendanceRecords: [
      { id: crypto.randomUUID(), school_id: schoolAId, training_session_id: trainingU11ExistingId, player_id: playerU11Id, category_id: catU11Id, season_id: seasonAId, status: AttendanceStatus.PRESENT, absence_reason: AbsenceReason.NONE, training_rating: 4, notes: 'Početni zapis', recorded_by_user_id: coachId, created_at: now, updated_at: now },
    ],
    matches: [
      { id: matchU11ExistingId, school_id: schoolAId, category_id: catU11Id, season_id: seasonAId, coach_id: coachId, opponent: 'NK Test 1', competition: 'Liga', match_date: '2026-11-22', kickoff_time: '10:00', location: 'Stadion', is_home: true, status: MatchStatus.COMPLETED, goals_for: 2, goals_against: 1, notes: '', is_demo: false, created_at: now, updated_at: now },
      { id: matchU11CleanId, school_id: schoolAId, category_id: catU11Id, season_id: seasonAId, coach_id: coachId, opponent: 'NK Test 2', competition: 'Liga', match_date: '2026-12-06', kickoff_time: '11:00', location: 'Stadion', is_home: false, status: MatchStatus.SCHEDULED, goals_for: null, goals_against: null, notes: '', is_demo: false, created_at: now, updated_at: now },
    ],
    matchAppearances: [
      { id: crypto.randomUUID(), school_id: schoolAId, match_id: matchU11ExistingId, player_id: playerU11Id, category_id: catU11Id, season_id: seasonAId, played: true, started: true, minutes_played: 50, goals: 1, assists: 0, yellow_cards: 0, red_cards: 0, notes: 'Početni nastup', recorded_by_user_id: coachId, created_at: now, updated_at: now },
    ],
  };

  let snapshot: DbState | null = null;
  let rollbackCount = 0;
  let commitCount = 0;

  const exec = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: unknown[] = []
  ): Promise<QueryResult<R>> => {
    const sql = text.replace(/\s+/g, ' ').trim();
    let rows: Array<Record<string, unknown>> = [];

    if (sql === 'BEGIN') {
      snapshot = structuredClone(state);
    } else if (sql === 'COMMIT') {
      snapshot = null;
      commitCount += 1;
    } else if (sql === 'ROLLBACK') {
      if (snapshot) {
        state = snapshot;
        snapshot = null;
      }
      rollbackCount += 1;
    } else if (sql.startsWith('SELECT * FROM public.training_sessions WHERE id = $1 LIMIT 1')) {
      rows = state.trainings.filter((t) => t.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.matches WHERE id = $1 LIMIT 1')) {
      rows = state.matches.filter((m) => m.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT id, school_id, category_id FROM public.players WHERE id = $1 LIMIT 1')) {
      rows = state.players
        .filter((p) => p.id === values[0])
        .slice(0, 1)
        .map((p) => ({ id: p.id, school_id: p.school_id, category_id: p.category_id }));
    } else if (sql.startsWith('SELECT * FROM public.players WHERE id = $1 LIMIT 1')) {
      rows = state.players.filter((p) => p.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT * FROM public.categories WHERE id = $1 LIMIT 1')) {
      rows = state.categories.filter((c) => c.id === values[0]).slice(0, 1);
    } else if (sql.startsWith('SELECT 1 FROM public.attendance_records WHERE training_session_id = $1 AND player_id = $2 AND school_id = $3')) {
      rows = state.attendanceRecords.some(
        (r) =>
          r.training_session_id === values[0] &&
          r.player_id === values[1] &&
          r.school_id === values[2]
      )
        ? [{ '?column?': 1 }]
        : [];
    } else if (sql.startsWith('SELECT 1 FROM public.match_appearances WHERE match_id = $1 AND player_id = $2 AND school_id = $3')) {
      rows = state.matchAppearances.some(
        (r) => r.match_id === values[0] && r.player_id === values[1] && r.school_id === values[2]
      )
        ? [{ '?column?': 1 }]
        : [];
    } else if (sql.startsWith('INSERT INTO public.attendance_records')) {
      const existing = state.attendanceRecords.find(
        (r) => r.training_session_id === values[2] && r.player_id === values[3]
      );
      if (existing) {
        existing.status = values[6];
        existing.absence_reason = values[7];
        existing.training_rating = values[8];
        existing.notes = values[9];
        existing.recorded_by_user_id = values[10];
        existing.updated_at = new Date().toISOString();
      } else {
        state.attendanceRecords.push({
          id: values[0],
          school_id: values[1],
          training_session_id: values[2],
          player_id: values[3],
          category_id: values[4],
          season_id: values[5],
          status: values[6],
          absence_reason: values[7],
          training_rating: values[8],
          notes: values[9],
          recorded_by_user_id: values[10],
          created_at: now,
          updated_at: now,
        });
      }
    } else if (sql.startsWith("UPDATE public.training_sessions SET status = 'completed'")) {
      const tr = state.trainings.find((t) => t.id === values[0]);
      if (tr) {
        tr.status = TrainingStatus.COMPLETED;
        tr.updated_at = new Date().toISOString();
        rows = [tr];
      }
    } else if (sql.startsWith('INSERT INTO public.match_appearances')) {
      const existing = state.matchAppearances.find(
        (r) => r.match_id === values[2] && r.player_id === values[3]
      );
      if (existing) {
        existing.played = values[6];
        existing.started = values[7];
        existing.minutes_played = values[8];
        existing.goals = values[9];
        existing.assists = values[10];
        existing.yellow_cards = values[11];
        existing.red_cards = values[12];
        existing.notes = values[13];
        existing.recorded_by_user_id = values[14];
        existing.updated_at = new Date().toISOString();
      } else {
        state.matchAppearances.push({
          id: values[0],
          school_id: values[1],
          match_id: values[2],
          player_id: values[3],
          category_id: values[4],
          season_id: values[5],
          played: values[6],
          started: values[7],
          minutes_played: values[8],
          goals: values[9],
          assists: values[10],
          yellow_cards: values[11],
          red_cards: values[12],
          notes: values[13],
          recorded_by_user_id: values[14],
          created_at: now,
          updated_at: now,
        });
      }
    } else if (sql.startsWith('UPDATE public.matches SET')) {
      const m = state.matches.find((item) => item.id === values[0]);
      if (m) {
        if (sql.includes("status = 'completed'")) m.status = MatchStatus.COMPLETED;
        rows = [m];
      }
    } else if (sql.startsWith('UPDATE public.player_category_history')) {
      for (const h of state.playerHistory) {
        if (h.player_id === values[1] && h.school_id === values[2] && h.valid_to === null) {
          h.valid_to = values[0];
        }
      }
    } else if (sql.startsWith('INSERT INTO public.player_category_history')) {
      state.playerHistory.push({
        id: values[0],
        school_id: values[1],
        player_id: values[2],
        category_id: values[3],
        season_id: values[4],
        valid_from: values[5],
        valid_to: null,
        notes: values[6],
        created_at: now,
      });
    } else if (sql.startsWith('UPDATE public.players SET category_id = $2')) {
      const p = state.players.find((item) => item.id === values[0]);
      if (p) {
        p.category_id = values[1];
        rows = [p];
      }
    } else if (sql.startsWith('SELECT * FROM public.attendance_records WHERE training_session_id = $1 AND school_id = $2')) {
      rows = state.attendanceRecords.filter(
        (r) => r.training_session_id === values[0] && r.school_id === values[1]
      );
    } else if (sql.startsWith('SELECT * FROM public.attendance_records WHERE training_session_id = ANY($1::uuid[])')) {
      const tids = values[0] as string[];
      rows = state.attendanceRecords.filter((r) => tids.includes(String(r.training_session_id)));
    } else if (sql.startsWith('SELECT training_session_id, player_id, status, training_rating FROM public.attendance_records')) {
      const tids = values[0] as string[];
      rows = state.attendanceRecords
        .filter((r) => tids.includes(String(r.training_session_id)))
        .map((r) => ({
          training_session_id: r.training_session_id,
          player_id: r.player_id,
          status: r.status,
          training_rating: r.training_rating,
        }));
    } else if (sql.startsWith('SELECT * FROM public.match_appearances WHERE match_id = $1 AND school_id = $2')) {
      rows = state.matchAppearances.filter(
        (r) => r.match_id === values[0] && r.school_id === values[1]
      );
    } else if (sql.startsWith('SELECT * FROM public.match_appearances WHERE match_id = ANY($1::uuid[])')) {
      const mids = values[0] as string[];
      rows = state.matchAppearances.filter((r) => mids.includes(String(r.match_id)));
    } else if (sql.startsWith('SELECT id, category_id, school_id FROM public.players WHERE category_id = ANY($1::uuid[])')) {
      const cids = values[0] as string[];
      rows = state.players
        .filter((p) => cids.includes(String(p.category_id)) && (p.status === 'active' || p.status === 'injured'))
        .map((p) => ({ id: p.id, category_id: p.category_id, school_id: p.school_id }));
    } else if (sql.startsWith('SELECT p.* FROM public.players p WHERE p.school_id = $1')) {
      rows = state.players.filter((p) => {
        if (p.school_id !== values[0]) return false;
        if (sql.includes('attendance_records')) {
          return (
            p.category_id === values[1] ||
            state.attendanceRecords.some(
              (r) => r.training_session_id === values[2] && r.player_id === p.id
            )
          );
        }
        return (
          p.category_id === values[1] ||
          state.matchAppearances.some((r) => r.match_id === values[2] && r.player_id === p.id)
        );
      });
    } else if (sql.startsWith('SELECT c.id, c.name, c.age_group, c.season_id, s.name AS season_name FROM public.categories')) {
      const ids = values[0] as string[];
      rows = state.categories
        .filter((c) => ids.includes(String(c.id)))
        .map((c) => ({
          id: c.id,
          name: c.name,
          age_group: c.age_group,
          season_id: c.season_id,
          season_name: state.seasons.find((s) => s.id === c.season_id)?.name ?? '',
        }));
    } else if (sql.startsWith('SELECT id, name, age_group FROM public.categories WHERE id = ANY($1::uuid[])')) {
      const ids = values[0] as string[];
      rows = state.categories
        .filter((c) => ids.includes(String(c.id)))
        .map((c) => ({ id: c.id, name: c.name, age_group: c.age_group }));
    } else if (sql.startsWith('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])')) {
      const ids = values[0] as string[];
      rows = state.seasons
        .filter((s) => ids.includes(String(s.id)))
        .map((s) => ({ id: s.id, name: s.name }));
    } else if (sql.startsWith('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])')) {
      const ids = values[0] as string[];
      rows = state.users
        .filter((u) => ids.includes(String(u.id)))
        .map((u) => ({ id: u.id, first_name: u.first_name, last_name: u.last_name }));
    } else if (sql.startsWith('SELECT cca.category_id, cca.assignment_role, u.id AS user_id')) {
      rows = [];
    } else if (sql.startsWith('SELECT h.*, c.name AS category_name')) {
      const pids = values[0] as string[];
      rows = state.playerHistory
        .filter((h) => pids.includes(String(h.player_id)))
        .map((h) => ({
          ...h,
          category_name: state.categories.find((c) => c.id === h.category_id)?.name ?? '',
          age_group: state.categories.find((c) => c.id === h.category_id)?.age_group ?? '',
          season_name: state.seasons.find((s) => s.id === h.season_id)?.name ?? '',
        }));
    } else {
      throw new Error(`Unhandled mock PG SQL: ${sql}`);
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

  const pool: PgConnectionLike = {
    query: exec,
    connect: async () => client,
    end: async () => undefined,
  };

  return {
    pool,
    ids: {
      schoolAId,
      schoolBId,
      catU11Id,
      catU13Id,
      catBU15Id,
      coachId,
      playerU11Id,
      playerU13Id,
      playerSchoolBId,
      trainingU11ExistingId,
      trainingU11CleanId,
      matchU11ExistingId,
      matchU11CleanId,
    },
    getState: () => state,
    getCounters: () => ({ rollbackCount, commitCount }),
  };
}

// ============================================================================
// ZADATAK 1 & ZADATAK 2: Attendance & Match Appearances Security Tests
// ============================================================================

test('Phase 1 Security (1): Allowed access on own assigned category for attendance and match appearances', async () => {
  const ctx = await startTestServer();
  try {
    const headToken = await login(ctx.baseUrl, 'glavni.trener@demo-skola.hr', 'DemoPass2026!');

    const attRes = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            status: AttendanceStatus.PRESENT,
            training_rating: 5,
            notes: 'Odličan rad na treningu',
          },
        ],
      },
    });
    assert.equal(attRes.status, 200);
    assert.equal(attRes.json.training.status, TrainingStatus.COMPLETED);

    const matchRes = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: headToken,
      body: {
        goals_for: 3,
        goals_against: 1,
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            played: true,
            started: true,
            minutes_played: 60,
            goals: 2,
            assists: 1,
          },
        ],
      },
    });
    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.json.match.status, MatchStatus.COMPLETED);
    assert.equal(matchRes.json.match.goals_for, 3);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (2): Forbidden 403 when coach accesses unassigned category', async () => {
  const ctx = await startTestServer();
  try {
    const headToken = await login(ctx.baseUrl, 'glavni.trener@demo-skola.hr', 'DemoPass2026!');
    const assistantToken = await login(ctx.baseUrl, 'pomocni.trener@demo-skola.hr', 'DemoPass2026!');

    // Head coach is NOT assigned to U13
    const headU13Att = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u13-1/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        entries: [{ player_id: 'player-demo-5', status: AttendanceStatus.PRESENT }],
      },
    });
    assert.equal(headU13Att.status, 403);

    // Assistant coach is NOT assigned to U9
    const asstU9Att = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u9-1/attendance', {
      method: 'POST',
      token: assistantToken,
      body: {
        entries: [{ player_id: 'player-demo-1', status: AttendanceStatus.PRESENT }],
      },
    });
    assert.equal(asstU9Att.status, 403);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (3): Cross-school isolation enforced on attendance, appearances, and category change', async () => {
  const ctx = await startTestServer();
  try {
    const adminAToken = await login(ctx.baseUrl, 'admin@demo-skola.hr', 'DemoPass2026!');
    const adminBToken = await login(ctx.baseUrl, 'admin@demo-jug.hr', 'DemoPass2026!');
    const superToken = await login(ctx.baseUrl, 'superadmin@academy-platform.hr', 'SuperAdmin2026!');

    // School B admin cannot access School A training, match, or player
    const crossTraining = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: adminBToken,
      body: {
        entries: [{ player_id: 'player-demo-3', status: AttendanceStatus.PRESENT }],
      },
    });
    assert.equal(crossTraining.status, 403);

    const crossMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: adminBToken,
      body: {
        entries: [{ player_id: 'player-demo-3', played: true }],
      },
    });
    assert.equal(crossMatch.status, 403);

    const crossChangeCat = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: adminBToken,
      body: { new_category_id: 'cat-demo-b-26-u15' },
    });
    assert.equal(crossChangeCat.status, 403);

    // School A admin cannot inject School B player into School A training/match
    const injectPlayerBAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: adminAToken,
      body: {
        entries: [{ player_id: 'player-demo-b-1', status: AttendanceStatus.PRESENT }],
      },
    });
    assert.equal(injectPlayerBAtt.status, 403);

    const injectPlayerBMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: adminAToken,
      body: {
        entries: [{ player_id: 'player-demo-b-1', played: true }],
      },
    });
    assert.equal(injectPlayerBMatch.status, 403);

    // Even SUPERADMIN cannot transfer a player from School A to a category in School B
    const superCrossCat = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: superToken,
      body: { new_category_id: 'cat-demo-b-26-u15' },
    });
    assert.equal(superCrossCat.status, 403);
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (4 & 5): Multiple HEAD_COACHes of same category & multi-category transfer permissions', async () => {
  const ctx = await startTestServer();
  try {
    const adminToken = await login(ctx.baseUrl, 'admin@demo-skola.hr', 'DemoPass2026!');
    const head1Token = await login(ctx.baseUrl, 'glavni.trener@demo-skola.hr', 'DemoPass2026!');

    // Create a second HEAD_COACH assigned to BOTH U9 and U11 (same as head1, not U13)
    const createSecondHead = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        first_name: 'Luka',
        last_name: 'Drugi Glavni',
        email: 'glavni.trener.2@demo-skola.hr',
        password: 'CoachPassword2026!',
        role: UserRole.HEAD_COACH,
        category_assignments: [
          { category_id: 'cat-demo-a-26-u9', assignment_role: CoachAssignmentRole.HEAD_COACH },
          { category_id: 'cat-demo-a-26-u11', assignment_role: CoachAssignmentRole.HEAD_COACH },
        ],
      },
    });
    assert.equal(createSecondHead.status, 201);
    const head2Token = await login(ctx.baseUrl, 'glavni.trener.2@demo-skola.hr', 'CoachPassword2026!');

    // Both HEAD_COACHes have equal authority on U11 attendance & match appearances
    const head1Att = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: head1Token,
      body: { entries: [{ player_id: 'player-demo-3', status: AttendanceStatus.PRESENT, training_rating: 4 }] },
    });
    assert.equal(head1Att.status, 200);

    const head2Att = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: head2Token,
      body: { entries: [{ player_id: 'player-demo-4', status: AttendanceStatus.LATE, training_rating: 3 }] },
    });
    assert.equal(head2Att.status, 200);

    const head2Match = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: head2Token,
      body: { entries: [{ player_id: 'player-demo-3', played: true, minutes_played: 50 }] },
    });
    assert.equal(head2Match.status, 200);

    // HEAD_COACH #2 CAN transfer player-demo-1 from U9 -> U11 (assigned to BOTH source U9 and target U11)
    const allowedTransfer = await api(ctx.baseUrl, '/api/players/player-demo-1/change-category', {
      method: 'POST',
      token: head2Token,
      body: {
        new_category_id: 'cat-demo-a-26-u11',
        effective_date: '2026-12-01',
        notes: 'Prijelaz unutar dodijeljenih kategorija',
      },
    });
    assert.equal(allowedTransfer.status, 200);
    assert.equal(allowedTransfer.json.player.category_id, 'cat-demo-a-26-u11');

    // HEAD_COACH #1 CAN transfer player-demo-1 back U11 -> U9 (also assigned to BOTH)
    const allowedTransferBack = await api(ctx.baseUrl, '/api/players/player-demo-1/change-category', {
      method: 'POST',
      token: head1Token,
      body: {
        new_category_id: 'cat-demo-a-26-u9',
        effective_date: '2026-12-02',
      },
    });
    assert.equal(allowedTransferBack.status, 200);
    assert.equal(allowedTransferBack.json.player.category_id, 'cat-demo-a-26-u9');

    // HEAD_COACH #1 and #2 CANNOT transfer U11 player -> unassigned U13 (403)
    const blockedTargetTransfer1 = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: head1Token,
      body: { new_category_id: 'cat-demo-a-26-u13' },
    });
    assert.equal(blockedTargetTransfer1.status, 403);

    const blockedTargetTransfer2 = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: head2Token,
      body: { new_category_id: 'cat-demo-a-26-u13' },
    });
    assert.equal(blockedTargetTransfer2.status, 403);

    // HEAD_COACH #1 CANNOT transfer player FROM unassigned U13 -> assigned U11 (403)
    const blockedSourceTransfer = await api(ctx.baseUrl, '/api/players/player-demo-5/change-category', {
      method: 'POST',
      token: head1Token,
      body: { new_category_id: 'cat-demo-a-26-u11' },
    });
    assert.equal(blockedSourceTransfer.status, 403);

    // Verify player-demo-3 and player-demo-5 categories remained untouched
    const p3 = await api(ctx.baseUrl, '/api/players/player-demo-3', { token: adminToken });
    const p5 = await api(ctx.baseUrl, '/api/players/player-demo-5', { token: adminToken });
    assert.equal(p3.json.player.category_id, 'cat-demo-a-26-u11');
    assert.equal(p5.json.player.category_id, 'cat-demo-a-26-u13');
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (6 & 7): ASSISTANT_COACH and PARENT role boundaries across all 3 endpoints', async () => {
  const ctx = await startTestServer();
  try {
    const assistantToken = await login(ctx.baseUrl, 'pomocni.trener@demo-skola.hr', 'DemoPass2026!');
    const parentToken = await login(ctx.baseUrl, 'roditelj@demo-skola.hr', 'DemoPass2026!');
    const adminToken = await login(ctx.baseUrl, 'admin@demo-skola.hr', 'DemoPass2026!');
    const superToken = await login(ctx.baseUrl, 'superadmin@academy-platform.hr', 'SuperAdmin2026!');

    // ASSISTANT_COACH CAN record attendance & match appearances on assigned U11
    const asstAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: assistantToken,
      body: { entries: [{ player_id: 'player-demo-3', status: AttendanceStatus.PRESENT }] },
    });
    assert.equal(asstAtt.status, 200);

    const asstMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: assistantToken,
      body: { entries: [{ player_id: 'player-demo-3', played: true }] },
    });
    assert.equal(asstMatch.status, 200);

    // ASSISTANT_COACH CANNOT change category even between assigned U11 and assigned U13 (403)
    const asstChangeCat = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: assistantToken,
      body: { new_category_id: 'cat-demo-a-26-u13' },
    });
    assert.equal(asstChangeCat.status, 403);

    // PARENT is forbidden (403) on all 3 endpoints, even for their own linked child player-demo-3
    const parentAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: parentToken,
      body: { entries: [{ player_id: 'player-demo-3', status: AttendanceStatus.PRESENT }] },
    });
    assert.equal(parentAtt.status, 403);

    const parentMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: parentToken,
      body: { entries: [{ player_id: 'player-demo-3', played: true }] },
    });
    assert.equal(parentMatch.status, 403);

    const parentChangeCat = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: parentToken,
      body: { new_category_id: 'cat-demo-a-26-u13' },
    });
    assert.equal(parentChangeCat.status, 403);

    // SCHOOL_ADMIN and SUPERADMIN CAN transfer between any categories of the same school
    const adminTransfer = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: adminToken,
      body: { new_category_id: 'cat-demo-a-26-u13', effective_date: '2026-12-03' },
    });
    assert.equal(adminTransfer.status, 200);
    assert.equal(adminTransfer.json.player.category_id, 'cat-demo-a-26-u13');

    const superTransfer = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: superToken,
      body: { new_category_id: 'cat-demo-a-26-u11', effective_date: '2026-12-04' },
    });
    assert.equal(superTransfer.status, 200);
    assert.equal(superTransfer.json.player.category_id, 'cat-demo-a-26-u11');
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (8, 9 & 10): Parameter manipulation, mixed batches, and ZERO partial writes on rejection', async () => {
  const ctx = await startTestServer();
  try {
    const headToken = await login(ctx.baseUrl, 'glavni.trener@demo-skola.hr', 'DemoPass2026!');
    const adminToken = await login(ctx.baseUrl, 'admin@demo-skola.hr', 'DemoPass2026!');

    // Training train-demo-a-26-u11-2 starts scheduled with 0 attendance records
    const beforeTraining = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      token: headToken,
    });
    assert.equal(beforeTraining.status, 200);
    assert.equal(beforeTraining.json.training.status, TrainingStatus.SCHEDULED);
    assert.equal(
      beforeTraining.json.roster.filter((r: { record: unknown }) => r.record !== null).length,
      0
    );

    // Mixed batch: valid U11 player-demo-3 + unauthorized U13 player-demo-5 (+ manipulated school_id/category_id fields)
    const mixedAttRes = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        school_id: 'school-demo-b',
        category_id: 'cat-demo-a-26-u13',
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            status: AttendanceStatus.PRESENT,
            training_rating: 5,
            notes: 'Valjani unos u mješovitom paketu',
          },
          {
            player_id: 'player-demo-5', // U13 player injected into U11 training
            status: AttendanceStatus.PRESENT,
            training_rating: 4,
          },
        ],
      },
    });
    assert.equal(mixedAttRes.status, 403);

    // Also try injecting U9 player-demo-1 (even though head coach IS assigned to U9, player is NOT in U11!)
    const otherAssignedCatAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: adminToken,
      body: {
        mark_completed: true,
        entries: [
          { player_id: 'player-demo-3', status: AttendanceStatus.PRESENT },
          { player_id: 'player-demo-1', status: AttendanceStatus.PRESENT }, // U9 player injected into U11 training
        ],
      },
    });
    assert.equal(otherAssignedCatAtt.status, 403);

    // Verify ZERO partial writes: player-demo-3 has NO record, training status is STILL scheduled!
    const afterTraining = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      token: headToken,
    });
    assert.equal(afterTraining.status, 200);
    assert.equal(afterTraining.json.training.status, TrainingStatus.SCHEDULED);
    assert.equal(
      afterTraining.json.roster.filter((r: { record: unknown }) => r.record !== null).length,
      0
    );

    // Match match-demo-a-26-u11-2 starts scheduled with null score and 0 appearances
    const beforeMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      token: headToken,
    });
    assert.equal(beforeMatch.status, 200);
    assert.equal(beforeMatch.json.match.status, MatchStatus.SCHEDULED);
    assert.equal(beforeMatch.json.match.goals_for, null);
    assert.equal(
      beforeMatch.json.roster.filter((r: { appearance: unknown }) => r.appearance !== null).length,
      0
    );

    // Mixed match batch: valid U11 player-demo-3 + invalid U9 player-demo-1 (+ score & mark_completed)
    const mixedMatchRes = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: headToken,
      body: {
        school_id: 'school-demo-b',
        category_id: 'cat-demo-a-26-u9',
        goals_for: 5,
        goals_against: 0,
        mark_completed: true,
        entries: [
          { player_id: 'player-demo-3', played: true, started: true, minutes_played: 60, goals: 2 },
          { player_id: 'player-demo-1', played: true, started: true, minutes_played: 60, goals: 1 },
        ],
      },
    });
    assert.equal(mixedMatchRes.status, 403);

    // Verify ZERO partial writes on match: 0 appearances, goals_for/against still null, status still scheduled!
    const afterMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      token: headToken,
    });
    assert.equal(afterMatch.status, 200);
    assert.equal(afterMatch.json.match.status, MatchStatus.SCHEDULED);
    assert.equal(afterMatch.json.match.goals_for, null);
    assert.equal(afterMatch.json.match.goals_against, null);
    assert.equal(
      afterMatch.json.roster.filter((r: { appearance: unknown }) => r.appearance !== null).length,
      0
    );
  } finally {
    await ctx.close();
  }
});

test('Phase 1 Security (11 & 12): Allow editing existing historical records after category transfer, block creating new unauthorized ones', async () => {
  const ctx = await startTestServer();
  try {
    const adminToken = await login(ctx.baseUrl, 'admin@demo-skola.hr', 'DemoPass2026!');
    const headToken = await login(ctx.baseUrl, 'glavni.trener@demo-skola.hr', 'DemoPass2026!');

    // Transfer player-demo-3 from U11 -> U13 via School Admin
    // Note: player-demo-3 ALREADY has:
    // - attendance on train-demo-a-26-u11-1 (att-demo-4)
    // - appearance on match-demo-a-26-u11-1 (mapp-demo-2)
    // And does NOT have:
    // - attendance on train-demo-a-26-u11-2
    // - appearance on match-demo-a-26-u11-2
    const transferRes = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token: adminToken,
      body: { new_category_id: 'cat-demo-a-26-u13', effective_date: '2026-12-02' },
    });
    assert.equal(transferRes.status, 200);
    assert.equal(transferRes.json.player.category_id, 'cat-demo-a-26-u13');

    // (11) Editing EXISTING historical attendance record on train-demo-a-26-u11-1 MUST succeed (200)
    const editHistoricalAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-1/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        entries: [
          {
            player_id: 'player-demo-3',
            status: AttendanceStatus.LATE,
            training_rating: 4,
            notes: 'Ažurirani povijesni zapis nakon prelaska u U13',
          },
        ],
      },
    });
    assert.equal(editHistoricalAtt.status, 200);
    const updatedAttRow = editHistoricalAtt.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-3'
    );
    assert.equal(updatedAttRow.record.status, AttendanceStatus.LATE);
    assert.equal(updatedAttRow.record.training_rating, 4);
    assert.equal(updatedAttRow.record.notes, 'Ažurirani povijesni zapis nakon prelaska u U13');

    // (11) Editing EXISTING historical match appearance on match-demo-a-26-u11-1 MUST succeed (200)
    const editHistoricalMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-1/appearances', {
      method: 'POST',
      token: headToken,
      body: {
        entries: [
          {
            player_id: 'player-demo-3',
            played: true,
            started: true,
            minutes_played: 60,
            goals: 2,
            assists: 1,
            notes: 'Ažurirani povijesni nastup nakon prelaska u U13',
          },
        ],
      },
    });
    assert.equal(editHistoricalMatch.status, 200);
    const updatedMatchRow = editHistoricalMatch.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-3'
    );
    assert.equal(updatedMatchRow.appearance.goals, 2);
    assert.equal(updatedMatchRow.appearance.notes, 'Ažurirani povijesni nastup nakon prelaska u U13');

    // (12) Creating NEW attendance on train-demo-a-26-u11-2 (where player-demo-3 had NO record) MUST FAIL 403
    const newUnauthorizedAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        mark_completed: true,
        entries: [
          { player_id: 'player-demo-4', status: AttendanceStatus.PRESENT }, // valid U11
          { player_id: 'player-demo-3', status: AttendanceStatus.PRESENT }, // now U13, no existing record!
        ],
      },
    });
    assert.equal(newUnauthorizedAtt.status, 403);

    // Ensure zero partial writes on train-demo-a-26-u11-2
    const checkCleanAtt = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      token: headToken,
    });
    assert.equal(checkCleanAtt.json.training.status, TrainingStatus.SCHEDULED);
    assert.equal(
      checkCleanAtt.json.roster.filter((r: { record: unknown }) => r.record !== null).length,
      0
    );

    // (12) Creating NEW appearance on match-demo-a-26-u11-2 (where player-demo-3 had NO appearance) MUST FAIL 403
    const newUnauthorizedMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      method: 'POST',
      token: headToken,
      body: {
        goals_for: 2,
        goals_against: 0,
        mark_completed: true,
        entries: [
          { player_id: 'player-demo-4', played: true, minutes_played: 50 }, // valid U11
          { player_id: 'player-demo-3', played: true, minutes_played: 50 }, // now U13, no existing appearance!
        ],
      },
    });
    assert.equal(newUnauthorizedMatch.status, 403);

    // Ensure zero partial writes on match-demo-a-26-u11-2
    const checkCleanMatch = await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
      token: headToken,
    });
    assert.equal(checkCleanMatch.json.match.status, MatchStatus.SCHEDULED);
    assert.equal(checkCleanMatch.json.match.goals_for, null);
    assert.equal(
      checkCleanMatch.json.roster.filter((r: { appearance: unknown }) => r.appearance !== null).length,
      0
    );
  } finally {
    await ctx.close();
  }
});

// ============================================================================
// PostgresRepository Transactional Defense-in-Depth Verification
// ============================================================================

test('Phase 1 Security (PG Repository): Atomic validation, transaction ROLLBACK on mixed batches, historical edits & cross-school protection', async () => {
  const mock = createTransactionalMockPgPool();
  const repo = new PostgresRepository(mock.pool);
  const { ids } = mock;

  // 1. Mixed batch in upsertTrainingAttendance throws RepositoryError(403) and triggers ROLLBACK with zero writes
  await assert.rejects(
    () =>
      repo.upsertTrainingAttendance(ids.trainingU11CleanId, {
        recorded_by_user_id: ids.coachId,
        mark_completed: true,
        entries: [
          {
            player_id: ids.playerU11Id,
            status: AttendanceStatus.PRESENT,
            absence_reason: AbsenceReason.NONE,
            training_rating: 5,
            notes: 'Valjan igrač',
          },
          {
            player_id: ids.playerU13Id,
            status: AttendanceStatus.PRESENT,
            absence_reason: AbsenceReason.NONE,
            training_rating: 4,
            notes: 'Neovlašten U13 igrač',
          },
        ],
      }),
    (err: unknown) => err instanceof RepositoryError && err.status === 403
  );
  assert.equal(mock.getCounters().rollbackCount, 1);
  assert.equal(
    mock.getState().attendanceRecords.filter((r) => r.training_session_id === ids.trainingU11CleanId).length,
    0
  );
  assert.equal(
    mock.getState().trainings.find((t) => t.id === ids.trainingU11CleanId)?.status,
    TrainingStatus.SCHEDULED
  );

  // 2. Mixed batch in upsertMatchAppearances throws RepositoryError(403) and triggers ROLLBACK with zero writes
  await assert.rejects(
    () =>
      repo.upsertMatchAppearances(ids.matchU11CleanId, {
        recorded_by_user_id: ids.coachId,
        goals_for: 3,
        goals_against: 0,
        mark_completed: true,
        entries: [
          {
            player_id: ids.playerU11Id,
            played: true,
            started: true,
            minutes_played: 60,
            goals: 2,
            assists: 0,
            yellow_cards: 0,
            red_cards: 0,
            notes: '',
          },
          {
            player_id: ids.playerSchoolBId,
            played: true,
            started: true,
            minutes_played: 60,
            goals: 1,
            assists: 0,
            yellow_cards: 0,
            red_cards: 0,
            notes: '',
          },
        ],
      }),
    (err: unknown) => err instanceof RepositoryError && err.status === 403
  );
  assert.equal(mock.getCounters().rollbackCount, 2);
  assert.equal(
    mock.getState().matchAppearances.filter((a) => a.match_id === ids.matchU11CleanId).length,
    0
  );
  assert.equal(
    mock.getState().matches.find((m) => m.id === ids.matchU11CleanId)?.status,
    MatchStatus.SCHEDULED
  );

  // 3. Cross-school changePlayerCategory throws RepositoryError(403) and rolls back
  await assert.rejects(
    () =>
      repo.changePlayerCategory(ids.playerU11Id, {
        new_category_id: ids.catBU15Id,
        effective_date: '2026-12-03',
      }),
    (err: unknown) => err instanceof RepositoryError && err.status === 403
  );
  assert.equal(mock.getCounters().rollbackCount, 3);
  assert.equal(
    mock.getState().players.find((p) => p.id === ids.playerU11Id)?.category_id,
    ids.catU11Id
  );

  // 4. Transfer playerU11Id -> catU13Id, then:
  //    - editing existing historical attendance & match appearance succeeds
  //    - creating new unauthorized attendance & match appearance fails with 403 + ROLLBACK
  const moved = await repo.changePlayerCategory(ids.playerU11Id, {
    new_category_id: ids.catU13Id,
    effective_date: '2026-12-03',
  });
  assert.equal(moved?.category_id, ids.catU13Id);

  const histAttRes = await repo.upsertTrainingAttendance(ids.trainingU11ExistingId, {
    recorded_by_user_id: ids.coachId,
    mark_completed: false,
    entries: [
      {
        player_id: ids.playerU11Id,
        status: AttendanceStatus.LATE,
        absence_reason: AbsenceReason.NONE,
        training_rating: 3,
        notes: 'PG povijesno ažuriranje',
      },
    ],
  });
  assert.equal(
    histAttRes?.roster.find((r) => r.player_id === ids.playerU11Id)?.record?.notes,
    'PG povijesno ažuriranje'
  );

  const histMatchRes = await repo.upsertMatchAppearances(ids.matchU11ExistingId, {
    recorded_by_user_id: ids.coachId,
    mark_completed: false,
    entries: [
      {
        player_id: ids.playerU11Id,
        played: true,
        started: true,
        minutes_played: 55,
        goals: 2,
        assists: 1,
        yellow_cards: 0,
        red_cards: 0,
        notes: 'PG povijesni nastup',
      },
    ],
  });
  assert.equal(
    histMatchRes?.roster.find((r) => r.player_id === ids.playerU11Id)?.appearance?.goals,
    2
  );

  await assert.rejects(
    () =>
      repo.upsertTrainingAttendance(ids.trainingU11CleanId, {
        recorded_by_user_id: ids.coachId,
        mark_completed: true,
        entries: [
          {
            player_id: ids.playerU11Id,
            status: AttendanceStatus.PRESENT,
            absence_reason: AbsenceReason.NONE,
            training_rating: 5,
            notes: 'Novi neovlašteni zapis',
          },
        ],
      }),
    (err: unknown) => err instanceof RepositoryError && err.status === 403
  );

  await assert.rejects(
    () =>
      repo.upsertMatchAppearances(ids.matchU11CleanId, {
        recorded_by_user_id: ids.coachId,
        mark_completed: true,
        entries: [
          {
            player_id: ids.playerU11Id,
            played: true,
            started: true,
            minutes_played: 60,
            goals: 1,
            assists: 0,
            yellow_cards: 0,
            red_cards: 0,
            notes: 'Novi neovlašteni nastup',
          },
        ],
      }),
    (err: unknown) => err instanceof RepositoryError && err.status === 403
  );
  assert.equal(mock.getCounters().rollbackCount, 5);
});
