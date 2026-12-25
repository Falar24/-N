import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { createApp } from '../src/server/app.ts';
import { advancedDashboard } from '../src/server/dashboard.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { toDeterministicUuid } from '../src/server/db/seed-postgres.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { hashPassword } from '../src/server/security/auth.ts';
import type { AuthenticatedRequest } from '../src/server/middleware/security.ts';
import type { AdvancedDashboard, DashboardEvent, DashboardObligation, DashboardPage } from '../src/shared/dashboard.ts';
import type { User } from '../src/shared/types.ts';

const school = 'school-demo-a';
const category = 'cat-demo-a-26-u11';
const otherCategory = 'cat-demo-a-26-u13';
const coach = 'user-demo-head-coach-a';
const assistant = 'user-demo-assistant-coach-a';
const fixed = new Date('2026-12-10T12:00:00Z');

async function request<T = AdvancedDashboard>(repo: InMemoryRepository | PostgresRepository, user: User,
  query: Record<string, unknown> = {}, mode: 'summary' | 'calendar' | 'obligations' = 'summary', now = fixed) {
  let code = 200;
  let cache = '';
  let body: unknown;
  const response = {
    set(name: string, value: string) { if (name === 'Cache-Control') cache = value; return this; },
    status(value: number) { code = value; return this; },
    json(value: unknown) { body = value; return this; },
  } as unknown as Response;
  await advancedDashboard(repo, { query, auth: { user } } as AuthenticatedRequest, response, mode, now);
  return { code, cache, body: body as T };
}

test('dashboard authorizes staff, tenant, season and category before facts and applies assignment revocation', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const adminUser = [...store.users.values()].find((item) => item.school_id === school && item.role === 'SCHOOL_ADMIN')!;
  const parentUser = store.users.get('user-demo-parent-a')!;
  const superUser = [...store.users.values()].find((item) => item.role === 'SUPERADMIN')!;
  const head = store.users.get(coach)!;
  const helper = store.users.get(assistant)!;
  for (const mode of ['summary', 'calendar', 'obligations'] as const) {
    assert.equal((await request(repo, adminUser, { schoolId: 'school-demo-b' }, mode)).code, 403);
    assert.equal((await request(repo, parentUser, {}, mode)).code, 403);
    assert.equal((await request(repo, superUser, { categoryId: category }, mode)).code, 403);
    for (const user of [head, helper]) {
      assert.equal((await request(repo, user, { categoryId: user === head ? otherCategory : 'cat-demo-a-26-u9' }, mode)).code, 403);
      assert.equal((await request(repo, user, { categoryId: category }, mode)).cache, 'no-store');
    }
  }
  const global = (await request(repo, superUser)).body;
  assert.equal(global.global?.schools.total, store.schools.size);
  assert.equal(global.operations, null);
  assert.equal(global.history, null);
  assert.equal(global.global?.users.byRole.PARENT, 2);
  assert.doesNotMatch(JSON.stringify(global), /player-demo-|@|password_hash|first_name/);
  const original = (await request(repo, head)).body;
  assert.ok(original.categories.length > 0);
  for (const [id, assignment] of store.coachAssignments) if (assignment.user_id === coach) store.coachAssignments.delete(id);
  const revoked = (await request(repo, head)).body;
  assert.deepEqual(revoked.categories, []);
  assert.deepEqual(revoked.seasons, []);
  assert.equal(revoked.current?.activePlayers, 0);
  assert.equal(revoked.history?.attendance.rate, null);
  assert.equal((await request(repo, head, { categoryId: category })).code, 403);
});

test('dashboard bounds are Zagreb-inclusive and published history matches Analytics', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const user = store.users.get(coach)!;
  const fixture = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const categories = await repo.getAssignedCategoryIdsForCoach(coach, school);
  const season = store.seasons.get(fixture.season_id)!;
  await repo.saveSemester({ school_id: school, season_id: season.id, kind: 'autumn', start_date: season.start_date, end_date: '2027-01-31' });
  const dateFrom = season.start_date;
  const dateTo = '2026-12-31';
  const query = { categoryId: category, seasonId: season.id };
  const advanced = (await request(repo, user, { ...query, period: 'custom', dateFrom, dateTo })).body;
  const analytics = await repo.getAnalyticsOverview(school, { ...query, assignedCatIds: categories, dateFrom, dateTo });
  assert.deepEqual(advanced.history?.training, analytics.details.training);
  assert.equal(advanced.history?.attendance.rate, analytics.summary.attendance_rate);
  assert.deepEqual(advanced.history?.scores, analytics.details.dashboard.scores);
  assert.deepEqual(advanced.history?.progress, analytics.details.dashboard.progression);
  assert.deepEqual(advanced.history?.matches, analytics.details.matches);
  assert.equal(advanced.history?.activeGoals, analytics.summary.active_plans_count);
  assert.equal(advanced.history?.tournaments, analytics.details.tournaments.length);
  for (const [period, from, to] of [
    ['day', '2026-12-11', '2026-12-11'], ['week', '2026-12-07', '2026-12-13'], ['month', '2026-12-01', '2026-12-31'],
    ['semester', season.start_date, '2027-01-31'], ['season', season.start_date, season.end_date],
  ]) {
    const result = await request(repo, user, { ...query, period, ...(period === 'semester' && { semester: 'autumn' }) },
      'summary', new Date('2026-12-10T23:30:00Z'));
    assert.equal(result.body.today, '2026-12-11');
    assert.deepEqual(result.body.period, { kind: period, from, to });
  }
  for (const [dateFrom, dateTo] of [['2026-02-29', '2026-03-01'], ['2026-12-02', '2026-12-01']]) {
    assert.equal((await request(repo, user, { period: 'custom', dateFrom, dateTo })).code, 400);
  }
  const old = (await request(repo, user, { period: 'custom', dateFrom: '2025-01-01', dateTo: '2025-01-31' })).body;
  const recent = (await request(repo, user)).body;
  assert.deepEqual(old.operations, recent.operations);
  assert.equal(old.history?.scores.sport, null);
  assert.equal(old.history?.attendance.explicit_coverage, null);
});

test('calendar summaries, detail pagination, obligation filtering and legacy redaction work over HTTP', async () => {
  const store = createSeededStore();
  const now = new Date('2026-12-10T12:00:00Z');
  const template = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  for (let index = 0; index < 12; index++) store.trainingSessions.set('today-' + index, {
    ...template, id: 'today-' + index, session_date: '2026-12-10', status: 'scheduled', start_time: '18:00', end_time: '19:00',
    notes: 'PRIVATE_FIXTURE_NOTE',
  });
  const repo = new InMemoryRepository(store);
  const head = store.users.get(coach)!;
  const summary = (await request(repo, head, {}, 'summary', now)).body;
  assert.ok(summary.operations!.today.total >= 12);
  assert.equal(summary.operations!.today.items.length, 10);
  const pages = [];
  for (const page of ['1', '2', '3']) pages.push((await request<DashboardPage<DashboardEvent>>(repo, head,
    { window: 'today', page, limit: '5' }, 'calendar', now)).body);
  const todayIds = pages.flatMap((page) => page.items.map((item) => item.id));
  assert.equal(todayIds.length, pages[0].total);
  assert.equal(new Set(todayIds).size, todayIds.length);
  assert.doesNotMatch(JSON.stringify(pages), /PRIVATE_FIXTURE_NOTE/);
  const seven = (await request<DashboardPage<DashboardEvent>>(repo, head, { window: '7' }, 'calendar', now)).body;
  const thirty = (await request<DashboardPage<DashboardEvent>>(repo, head, { window: '30' }, 'calendar', now)).body;
  assert.ok(thirty.total >= seven.total && seven.total >= pages[0].total);
  const overdue = (await request<DashboardPage<DashboardObligation>>(repo, head, { status: 'OVERDUE', type: 'DEVELOPMENT_GOAL' }, 'obligations')).body;
  assert.ok(overdue.items.every((item) => item.type === 'DEVELOPMENT_GOAL' && item.status === 'OVERDUE'));
  assert.equal((await request(repo, head, { status: 'late' }, 'obligations')).code, 400);
  assert.equal((await request(repo, head, { window: '5' }, 'calendar')).code, 400);
  assert.equal((await request(repo, head, { window: '7', page: '0' }, 'calendar')).code, 400);

  const password = randomUUID();
  head.password_hash = hashPassword(password);
  const { app } = createApp(repo);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    const login = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: head.email, password }) });
    const { token } = await login.json();
    const headers = { Authorization: 'Bearer ' + token };
    const plan = [...store.developmentPlans.values()].find((item) => item.category_id === category)!;
    store.developmentPlans.set('foreign-category-goal', {
      ...plan, id: 'foreign-category-goal', category_id: otherCategory, title: 'Private historical goal',
    });
    for (const path of ['/development-plans', '/players/' + plan.player_id + '/development-plans']) {
      const result = await fetch(base + path, { headers });
      assert.equal(result.status, 200);
      const payload = await result.text();
      assert.ok(payload.includes(plan.id));
      assert.doesNotMatch(payload, /foreign-category-goal|Private historical goal/);
    }
    const patch = await fetch(base + '/development-plans/foreign-category-goal', {
      method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ progress_percent: 100 }),
    });
    assert.equal(patch.status, 403);
    assert.equal(store.developmentPlans.get('foreign-category-goal')?.progress_percent, plan.progress_percent);
    for (const path of ['/dashboard', '/dashboard/advanced', '/dashboard/advanced/calendar', '/dashboard/advanced/obligations']) {
      const response = await fetch(base + path, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(await response.text(), /head_coaches|assistant_coaches|password_hash|absence_reason|PRIVATE_FIXTURE_NOTE/);
      for (const query of ['categoryId=' + otherCategory, 'schoolId=school-demo-b']) {
        const denied = await fetch(base + path + '?' + query, { headers });
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get('cache-control'), 'no-store');
      }
      const unauthorized = await fetch(base + path);
      assert.equal(unauthorized.status, 401);
      assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
      const malformed = await fetch(base + path + '?schoolId=' + school + '&schoolId=school-demo-b', { headers });
      assert.equal(malformed.status, 400);
      assert.equal(malformed.headers.get('cache-control'), 'no-store');
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('batched PostgreSQL operational projection matches in-memory output and query count is independent of categories', async () => {
  const store = createSeededStore();
  const memory = new InMemoryRepository(store);
  const schoolId = toDeterministicUuid(school);
  const replaceSchool = <T>(row: T) => ({ ...row, school_id: schoolId });
  const categories = await memory.getDashboardCategories(school, null);
  const season = store.trainingSessions.get('train-demo-a-26-u11-1')!.season_id;
  const current = categories.filter((item) => item.season_id === season);
  const currentUser = [...store.users.values()].find((item) => item.school_id === school && item.role === 'SCHOOL_ADMIN')!;
  const facts = {
    player_category_history: store.playerHistory, training_sessions: store.trainingSessions,
    attendance_records: store.attendanceRecords, matches: store.matches, match_appearances: store.matchAppearances,
    player_evaluations: store.playerEvaluations, development_plans: store.developmentPlans,
    event_discipline: new Map(), semester_baselines: store.semesterBaselines, periodic_player_evaluations: store.periodicAssessments,
    tournaments: new Map(), season_semesters: store.semesters, scoring_rule_versions: new Map(),
  };
  let calls = 0;
  const pool = {
    async query(sql: string, values: unknown[]) {
      calls++;
      assert.equal(values[0], schoolId);
      if (sql.includes('WITH members AS')) {
        assert.match(sql, /WHERE school_id = \$1 AND category_id = \$2 AND season_id = \$3/);
        assert.deepEqual(values, [schoolId, category, season]);
        const fixture = store.trainingSessions.get('train-demo-a-26-u11-1')!;
        const membership = await memory.getTrainingAttendanceMembership(fixture);
        return { rows: [{ players: membership.players, history: membership.history.map(replaceSchool) }] };
      }
      if (sql.includes('WITH scope AS')) {
        const ids = new Set(values[1] as string[]);
        assert.ok(sql.includes('season.id = c.season_id AND season.school_id = c.school_id'));
        assert.ok(sql.includes('t.category_id = a.category_id AND t.season_id = a.season_id'));
        const selected = current.filter((item) => ids.has(item.id));
        const projection = await memory.getDashboardOperations(school, selected, String(values[2]), String(values[3]), Boolean(values[4]));
        const { frequencies, ...facts } = projection;
        return { rows: [{ ...facts, frequencies: [...frequencies].map(([category_id, frequency]) => ({ category_id, frequency })) }] };
      }
      const table = sql.includes('FROM public.tournaments t') ? 'tournaments' : (/FROM public\.(\w+) fact/.exec(sql) ?? /FROM public\.(\w+)/.exec(sql))?.[1];
      if (table === 'categories') return { rows: categories.map(replaceSchool) };
      if (table === 'seasons') return { rows: [...store.seasons.values()].filter((item) => item.school_id === school).map(replaceSchool) };
      if (table === 'users') return { rows: [{ count: 2 }] };
      if (table === 'players') return { rows: [...store.players.values()].filter((item) => item.school_id === school &&
        ((values[1] as string[]).includes(item.category_id) || (values[2] as string[]).includes(item.id))).map(replaceSchool) };
      if (table && table in facts) {
        const rows = [...facts[table as keyof typeof facts].values()] as { school_id: string; category_id?: string; season_id?: string }[];
        return { rows: rows.filter((item) => item.school_id === school &&
          (!item.category_id || (values[1] as string[]).includes(item.category_id)) &&
          (!item.season_id || ((table === 'season_semesters' ? values[1] : values[2]) as string[]).includes(item.season_id)))
          .map(replaceSchool) };
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
  } as unknown as PgConnectionLike;
  const postgres = new PostgresRepository(pool);
  for (const [mode, query] of [['calendar', { window: '30' }], ['obligations', {}]] as const) {
    for (const scope of [{ seasonId: season }, { seasonId: season, categoryId: category }]) {
      calls = 0;
      const input = { ...query, ...scope };
      assert.deepEqual(await request(postgres, replaceSchool(currentUser), input, mode), await request(memory, currentUser, input, mode));
      assert.equal(calls, 3);
    }
  }
  const fixture = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const membership = await postgres.getTrainingAttendanceMembership(replaceSchool(fixture));
  const memoryMembership = await memory.getTrainingAttendanceMembership(fixture);
  assert.deepEqual(membership.history, memoryMembership.history.map(replaceSchool));
  assert.deepEqual(membership.players, memoryMembership.players);
  const summaryCalls: number[] = [];
  for (const scope of [{ seasonId: season }, { seasonId: season, categoryId: category }]) {
    calls = 0;
    const pgResult = await request(postgres, replaceSchool(currentUser), scope);
    const memResult = await request(memory, currentUser, scope);
    assert.deepEqual({ ...pgResult.body, scope: { ...pgResult.body.scope, schoolId: school } }, memResult.body);
    summaryCalls.push(calls);
  }
  assert.deepEqual(summaryCalls, [20, 20]);

});

test('dashboard current counts use status and unique staff; operational and legacy goal counts use record categories', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const adminUser = [...store.users.values()].find((item) => item.school_id === school && item.role === 'SCHOOL_ADMIN')!;
  const head = store.users.get(coach)!;
  const helper = store.users.get(assistant)!;
  const currentSeason = [...store.seasons.values()].find((item) => item.school_id === school && item.is_current)!;
  helper.active = false;
  const current = (await request(repo, adminUser)).body.current!;
  const categoryIds = new Set([...store.categories.values()].filter((item) => item.season_id === currentSeason.id).map((item) => item.id));
  const players = [...store.players.values()].filter((item) => categoryIds.has(item.category_id));
  assert.equal(current.activeCoaches, 1);
  assert.equal(current.activePlayers, players.filter((item) => item.status === 'active').length);
  assert.equal(current.injuredPlayers, players.filter((item) => item.status === 'injured').length);
  assert.equal((await request(repo, head)).body.current?.activeCoaches, 1);
  const goal = [...store.developmentPlans.values()].find((item) => item.category_id === category)!;
  const old = [...store.categories.values()].find((item) => item.school_id === school && item.season_id !== currentSeason.id)!;
  const summarize = async () => (await request(repo, head)).body;
  const before = await summarize();
  const legacy = await repo.getDashboardSummary(head, school);
  for (const [id, scope] of [
    ['unassigned-goal', { category_id: otherCategory }],
    ['foreign-goal', { school_id: 'school-demo-b' }],
    ['ended-season-goal', { category_id: old.id, season_id: old.season_id }],
    ['mismatched-goal', { season_id: old.season_id }],
  ] as const) {
    store.developmentPlans.set(id, { ...goal, ...scope, id, status: 'active', target_date: '2026-12-09', progress_percent: 5 });
  }
  assert.deepEqual(await summarize(), before);
  assert.deepEqual(await repo.getDashboardSummary(head, school), legacy);
  const adminOld = (await request(repo, adminUser, { seasonId: old.season_id })).body;
  assert.equal(adminOld.operations?.today.total, 0);
  assert.deepEqual(adminOld.operations?.obligations, { UPCOMING: 0, OVERDUE: 0, INCOMPLETE: 0 });
  const allowed = { ...goal, id: 'open-goal', status: 'active' as const, target_date: '2026-12-09', progress_percent: 5 };
  store.developmentPlans.set(allowed.id, allowed);
  const openCount = (await summarize()).operations!.obligations.OVERDUE;
  assert.equal(openCount, before.operations!.obligations.OVERDUE + 1);
  store.developmentPlans.set(allowed.id, { ...allowed, status: 'achieved' });
  assert.equal((await summarize()).operations!.obligations.OVERDUE, openCount - 1);
});


test('dashboard rejects unsupported identifiers and invalid filters; summary agrees with paginated operational totals', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const user = store.users.get(coach)!;
  for (const mode of ['summary', 'calendar', 'obligations'] as const) {
    for (const key of ['playerId', 'trainingId', 'matchId', 'tournamentId', 'developmentPlanId']) {
      assert.equal((await request(repo, user, { [key]: 'synthetic-id' }, mode)).code, 400);
    }
  }
  for (const query of [{ period: 'unknown' }, { dateFrom: '2026-02-29' }, { dateFrom: '2026-03-01', dateTo: '2026-02-01' }]) {
    assert.equal((await request(repo, user, query)).code, 400);
  }
  for (const query of [{ page: '-1' }, { limit: '101' }, { page: '1000001' }, { window: '365' }]) {
    assert.equal((await request(repo, user, query, 'calendar')).code, 400);
  }
  for (const query of [{ status: 'invalid' }, { type: 'invalid' }, { obligationId: ['a','b'] }, { limit: ['10', '20'] }]) {
    assert.equal((await request(repo, user, query, 'obligations')).code, 400);
  }
  const template = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const training = { ...template, id: 'completed-today', session_date: '2026-12-10', start_time: '09:00',
    end_time: '10:00', status: 'completed' as const };
  store.trainingSessions.set(training.id, training);
  await repo.saveSemester({ school_id: school, season_id: training.season_id, kind: 'autumn',
    start_date: '2026-08-01', end_date: '2027-01-31' });
  await repo.saveEvaluationFrequency(school, category, training.season_id, 'training');
  const player = [...store.players.values()].find((item) => item.category_id === category && item.status === 'active')!;
  const attendance = [...store.attendanceRecords.values()][0];
  store.attendanceRecords.set('record-today', {
    ...attendance, id: 'record-today', school_id: school, category_id: category, season_id: training.season_id,
    training_session_id: training.id, player_id: player.id, status: 'present', training_rating: null,
  });
  const summary = (await request(repo, user)).body.operations!;
  const obligationId = 'TRAINING_RATING:' + training.id;
  const task = await request<DashboardPage<DashboardObligation>>(repo, user, { obligationId }, 'obligations');
  assert.deepEqual(task.body.items.map(item => item.id), [obligationId]);
  assert.equal(task.body.items[0].affectedPlayers, 1);
  assert.ok(summary.today.items.some((item) => item.type === 'PERIODIC'));
  const allToday = (await request<DashboardPage<DashboardEvent>>(repo, user, { window: 'today' }, 'calendar')).body;
  assert.ok(allToday.items.some((item) => item.type === 'PERIODIC'));
  for (const status of ['INCOMPLETE', 'UPCOMING', 'OVERDUE'] as const) {
    const { body } = await request<DashboardPage<DashboardObligation>>(repo, user, { status, limit: '1' }, 'obligations');
    assert.equal(body.total, summary.obligations[status]);
    assert.ok(body.items.every((item) => item.status === status));
  }
  for (const [window, count] of [['today', summary.today.total], ['7', summary.next7Days], ['30', summary.next30Days]] as const) {
    const { body } = await request<DashboardPage<DashboardEvent>>(repo, user, { window, limit: '1' }, 'calendar');
    assert.equal(body.total, count);
  }
});

test('attendance and dashboard use the dated roster independently of saved records', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const head = store.users.get(coach)!;
  const password = randomUUID();
  head.password_hash = hashPassword(password);
  const template = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const training = { ...template, id: 'attendance-coverage-fixture', session_date: '2026-08-01',
    status: 'completed' as const };
  store.trainingSessions.set(training.id, training);
  const membershipTemplate = [...store.playerHistory.values()][0];
  const playerTemplate = [...store.players.values()].find((item) => item.school_id === school && item.category_id === category)!;
  const recordTemplate = [...store.attendanceRecords.values()][0];

  for (const [id, player] of store.players) {
    if (player.school_id === school && player.category_id === category) store.players.delete(id);
  }
  for (const [id, entry] of store.playerHistory) {
    if (entry.school_id === school && entry.category_id === category) store.playerHistory.delete(id);
  }
  for (let index = 0; index < 25; index++) {
    const id = 'roster-' + index;
    store.players.set(id, { ...playerTemplate, id, joined_date: '2026-07-01',
      category_id: index === 0 ? otherCategory : category, status: 'active' });
    store.playerHistory.set(id, { ...membershipTemplate, id, player_id: id, school_id: school,
      category_id: category, season_id: training.season_id, valid_from: '2026-08-01', valid_to: index === 0 ? '2026-08-02' : null });
  }
  store.players.set('late-join', { ...playerTemplate, id: 'late-join', joined_date: '2026-08-02', status: 'active' });
  store.playerHistory.set('late-join', { ...membershipTemplate, id: 'late-join', player_id: 'late-join',
    school_id: school, category_id: category, season_id: training.season_id, valid_from: '2026-08-02', valid_to: null });
  for (const [id, school_id, category_id] of [['foreign', 'school-demo-b', category], ['unassigned', school, otherCategory]]) {
    store.players.set(id, { ...playerTemplate, id, school_id, category_id, joined_date: '2026-07-01' });
    store.playerHistory.set(id, { ...membershipTemplate, id, player_id: id, school_id, category_id,
      season_id: training.season_id, valid_from: '2026-07-01', valid_to: null });
  }

  const { app } = createApp(repo);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api`;
    const login = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: head.email, password }) });
    const { token } = await login.json();
    const headers = { Authorization: 'Bearer ' + token };
    for (const count of [0, 20, 25]) {
      for (let index = 0; index < count; index++) {
        const id = 'roster-' + index;
        store.attendanceRecords.set(id, { ...recordTemplate, id, player_id: id, training_session_id: training.id,
          school_id: school, category_id: category, season_id: training.season_id, status: 'present', training_rating: 6 });
      }
      const result = await fetch(base + '/trainings/' + training.id + '/attendance', { headers });
      assert.equal(result.status, 200);
      const body = await result.json();
      assert.deepEqual(body.coverage, { expected: 25, recorded: count });
      if (!count) assert.ok(!body.roster.some((item: { player_id: string }) => item.player_id === 'roster-0'));
      const scoped = { categoryId: category, seasonId: training.season_id };
      const detail = await request<DashboardPage<DashboardObligation>>(repo, head,
        { ...scoped, type: 'ATTENDANCE', limit: '100' }, 'obligations');
      const obligation = detail.body.items.find((item) => item.context.trainingId === training.id);
      if (count === 25) assert.equal(obligation, undefined);
      else assert.deepEqual([obligation?.expected, obligation?.completed, obligation?.affectedPlayers], [25, count, 25 - count]);
      const all = await request<DashboardPage<DashboardObligation>>(repo, head, { ...scoped, status: 'INCOMPLETE' }, 'obligations');
      assert.equal((await request(repo, head, scoped)).body.operations?.obligations.INCOMPLETE, all.body.total);
    }

    store.playerHistory.delete('roster-0');
    const uncertain = await request<DashboardPage<DashboardObligation>>(repo, head,
      { categoryId: category, type: 'ATTENDANCE' }, 'obligations');
    assert.deepEqual(uncertain.body.items.find((item) => item.context.trainingId === training.id)?.expected, null);
    const result = await fetch(base + '/trainings/' + training.id + '/attendance', { headers });
    assert.deepEqual((await result.json()).coverage, { expected: null, recorded: 25 });

    store.attendanceRecords.delete('roster-0');
    store.playerHistory.set('roster-0', { ...membershipTemplate, id: 'roster-0', player_id: 'roster-0',
      school_id: school, category_id: category, season_id: training.season_id, valid_from: '2026-07-01',
      valid_to: training.session_date });
    const onTransferDate = await fetch(base + '/trainings/' + training.id + '/attendance', { headers });
    assert.deepEqual((await onTransferDate.json()).coverage, { expected: 24, recorded: 24 });

    const rejected = await fetch(base + '/trainings/' + training.id + '/attendance', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: [{ player_id: 'unassigned', status: 'present' }] }),
    });
    assert.equal(rejected.status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
