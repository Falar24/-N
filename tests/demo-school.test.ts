import { pairedAbilities, summarizePaired } from '../src/shared/analytics-comparison.ts';
import { buildGeneratedReport } from '../src/server/report-generator.ts';
import { formatMeasure } from '../src/shared/analytics-format.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import type { Client } from 'pg';
import { accounts, makeManifest, schoolId, schoolName, zagrebDate, type DemoRow } from '../scripts/demo-school-data.ts';
import { checkAppAccounts, inspectIdentity, manageData, order } from '../scripts/demo-school-db.ts';
import { assertAuthUser, deleteDemoAuth, discover, parseArgs, projectConfig, provisionMissing, transaction } from '../scripts/demo-school-cli.ts';
import { dashboardObligations } from '../src/server/dashboard-obligations.ts';
import { dashboardCalendar } from '../src/server/dashboard-operations-data.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { AcademyDataStore } from '../src/server/db/store.ts';
import { buildReportDocument } from '../src/server/reports.ts';
import { scoreEvent, type EventDiscipline } from '../src/shared/scoring.ts';
import type { Tournament } from '../src/shared/match-events.ts';
import { ReportType, UserRole } from '../src/shared/types.ts';

const today = '2026-12-11';
const manifest = makeManifest(today);
const expectedAuth = Object.fromEntries(accounts.map(account => [account.email, account.id]));
const withAuth = makeManifest(today, expectedAuth);

test('demonstration fixture is reproducible and has the requested season, development profiles and record counts', () => {
  assert.deepEqual(makeManifest(today), manifest);
  assert.deepEqual(new Set(order), new Set(Object.keys(manifest)));
  assert.equal(zagrebDate(new Date('2026-12-10T23:10:00Z')), today);
  assert.throws(() => makeManifest('2027-07-28'), /Operativni datum/);
  assert.deepEqual(Object.fromEntries(Object.entries(manifest).map(([table, rows]) => [table, rows.length])), {
    schools: 1, users: 5, seasons: 1, categories: 1, season_semesters: 1, category_evaluation_frequency: 1,
    coach_category_assignments: 2, players: 20, player_category_history: 20, parent_player_links: 2,
    development_plans: 20, training_sessions: 54, training_roster_revisions: 51, training_roster_members: 1020,
    attendance_records: 1017, event_discipline: 1283, player_evaluations: 210, periodic_player_evaluations: 100,
    matches: 25, match_appearances: 336, tournaments: 2, tournament_players: 28, semester_baselines: 20,
  });
  const held = manifest.training_sessions.filter(row => row.status === 'completed');
  assert.ok(held.every(row => [1, 3, 5].includes(new Date(String(row.session_date)).getUTCDay())));
  assert.equal(held.at(0)?.session_date, '2026-08-03');
  assert.equal(held.at(-1)?.session_date, '2026-11-27');
  assert.equal(manifest.periodic_player_evaluations.filter(row => row.kind === 'periodic').length, 80);
  assert.ok(manifest.semester_baselines.every(row => row.overall_rating === 6));
  assert.equal(new Set(manifest.periodic_player_evaluations.map(row => [row.player_id, row.kind, row.period_start].join('/'))).size, 100);
  const discipline = new Map(manifest.event_discipline.map(row => [`${row.event_id}/${row.player_id}`, row]));
  for (const attendance of manifest.attendance_records) {
    const classified = discipline.get(`${attendance.training_session_id}/${attendance.player_id}`)!;
    const scores = scoreEvent(attendance.training_rating as number | null,
      classified as unknown as EventDiscipline);
    if (attendance.status === 'absent') assert.equal(scores.discipline, 0);
    if (attendance.status === 'present') assert.equal(scores.discipline, 100);
    if (attendance.status === 'late' && attendance.training_rating !== null) {
      assert.ok(scores.final! <= (attendance.training_rating as number));
    }
  }
  for (const match of manifest.matches.filter(row => row.status === 'completed')) {
    const roster = manifest.match_appearances.filter(row => row.match_id === match.id);
    assert.equal(roster.length, 14);
    assert.equal(roster.filter(row => row.played).length, 10);
    assert.equal(roster.reduce((sum, row) => sum + Number(row.minutes_played), 0), 7 * Number(match.duration_minutes));
    assert.equal(roster.reduce((sum, row) => sum + Number(row.goals), 0), match.goals_for);
    assert.ok(roster.filter(row => !row.played).every(row => !row.minutes_played && !row.goals && !row.assists));
    if (!match.tournament_id) assert.equal(new Date(String(match.match_date)).getUTCDay(), 6);
  }
  assert.ok(manifest.player_evaluations.filter(row => row.match_id).every(row =>
    manifest.matches.some(match => match.id === row.match_id && match.tournament_id === null)));
});

test('generated rows feed existing analytics, reports and Dashboard projections through the in-memory repository', async () => {
  const store = new AcademyDataStore();
  function load<T>(target: Map<string, T>, rows: DemoRow[], key = 'id') {
    for (const item of rows) target.set(String(item[key]), { created_at: today, updated_at: today, remark_tags: [], strengths: '', improvement_areas: '', unknown_stats: [], ...item } as unknown as T);
  }
  load(store.schools, manifest.schools);
  load(store.seasons, manifest.seasons);
  load(store.categories, manifest.categories);
  load(store.players, manifest.players);
  load(store.playerHistory, manifest.player_category_history);
  load(store.trainingSessions, manifest.training_sessions);
  load(store.attendanceRecords, manifest.attendance_records);
  load(store.playerEvaluations, manifest.player_evaluations);
  load(store.matches, manifest.matches);
  load(store.matchAppearances, manifest.match_appearances);
  load(store.developmentPlans, manifest.development_plans);
  load(store.semesters, manifest.season_semesters, 'season_id');
  load(store.semesterBaselines, manifest.semester_baselines, 'player_id');
  load(store.periodicAssessments, manifest.periodic_player_evaluations);
  store.evaluationFrequencies.set(String(manifest.categories[0].id), 'monthly');
  for (const item of manifest.training_roster_revisions) {
    store.trainingRosterRevisions.set(String(item.training_id), [{
      version: 1, playerIds: manifest.training_roster_members.filter(row => row.training_id === item.training_id).map(row => String(row.player_id)),
      confirmedBy: String(item.confirmed_by), confirmedAt: String(item.confirmed_at), reason: null,
    }]);
  }
  const repo = new InMemoryRepository(store);
  for (const item of manifest.tournaments) await repo.saveTournament({
    ...item, player_ids: manifest.tournament_players.filter(row => row.tournament_id === item.id).map(row => row.player_id),
  } as unknown as Tournament);
  for (const item of manifest.event_discipline) await repo.saveEventDiscipline({
    ...item, rule_id: null, changed_at: today,
  } as unknown as Omit<EventDiscipline, 'history'>, null);

  const filters = { assignedCatIds: null, seasonId: String(manifest.seasons[0].id), dateFrom: '2026-08-01', dateTo: '2026-11-30' };
  const analytics = await repo.getAnalyticsOverview(schoolId, filters);
  const quality = analytics.details.attendance_quality;
  assert.equal(quality.unknown, 3);
  assert.equal(quality.explicitly_expected, 1020);
  assert.equal(quality.explicitly_expected_recorded, 1017);
  assert.equal(quality.explicit_coverage, 1017 / 1020 * 100);
  assert.equal(formatMeasure(quality.explicit_coverage, 'hr', '%'), '99,71 %');
  assert.equal(formatMeasure(99.999, 'en', '%'), '99.99%');
  assert.equal(formatMeasure(100, 'hr', '%'), '100 %');
  assert.equal(formatMeasure(null, 'hr', '%'), '—');
  const statistical = await repo.getAnalyticsOverview(schoolId, {
    ...filters, statistics: { semester: 'autumn', source: 'periodic' },
  });
  const outcomes = statistical.details.statistics!.players;
  assert.equal(outcomes.length, 20);
  assert.ok(outcomes.every(row => row.expectedTrainings === 50));
  assert.equal(outcomes.filter(row => row.knownTrainings === 49 && row.coverage === 98).length, 3);
  assert.equal(outcomes.filter(row => row.knownTrainings === 50 && row.coverage === 100).length, 17);
  const fields = ['technical_rating', 'tactical_rating', 'physical_rating', 'mental_rating'];
  const referenceProgress = (rows: DemoRow[]) => {
    const latest = new Map([...rows].sort((a, b) => String(a.evaluation_date).localeCompare(String(b.evaluation_date))
      || String(a.id).localeCompare(String(b.id))).map(row => [row.player_id, row]));
    return [...latest.values()].flatMap(row => fields.map(field => Number(row[field]) - 6))
      .reduce((sum, value) => sum + value, 0) / (4 * latest.size);
  };
  for (const [source, rows] of [
    ['periodic', manifest.periodic_player_evaluations.filter(row => row.kind === 'periodic')],
    ['final', manifest.periodic_player_evaluations.filter(row => row.kind === 'final')],
    ['match', manifest.player_evaluations.filter(row => row.match_id)],
    ['tournament', manifest.player_evaluations.filter(row => row.tournament_id)],
  ] as const) {
    const progress = analytics.details.progress.find(row => row.source === source)!;
    assert.ok(Math.abs(progress.average_ability_change - referenceProgress(rows)) < 1e-12, source);
  }
  const period = { kind: 'custom' as const, from: filters.dateFrom, to: filters.dateTo };
  const author = { id: accounts[0].id, first_name: 'Tena', last_name: 'Ogledna', school_id: schoolId,
    email: accounts[0].email, role: UserRole.SCHOOL_ADMIN, active: true, is_demo: true, created_at: today, updated_at: today };
  const generated = await Promise.all((['hr', 'en'] as const).map(language => buildGeneratedReport(repo, schoolId, author, {
    template: 'category', categoryId: String(manifest.categories[0].id), seasonId: filters.seasonId,
    language, periods: [period], sections: ['progress', 'players'], tables: true, charts: true,
    title: '', conclusion: '', recommendations: '',
  })));
  const periodicReport = generated[0].sections[0].rows.find(row => row[3] === 'Periodična');
  const periodicAnalysis = summarizePaired(pairedAbilities(analytics.details, 'latest'));
  assert.ok(Math.abs(Number(periodicReport?.[8]) - periodicAnalysis.progress!) < 1e-12);
  assert.equal(periodicReport?.[9], periodicAnalysis.count);
  const latestAll = referenceProgress([
    ...manifest.periodic_player_evaluations, ...manifest.player_evaluations.filter(row => !row.training_id),
  ]);
  assert.equal(latestAll, 1.475);
  assert.ok(Math.abs(analytics.details.dashboard.progression.average! - latestAll) < 1e-12);
  assert.equal(analytics.details.matches.regular.known_results, 17);
  assert.equal(analytics.details.matches.tournament.known_results, 7);
  const other = await repo.getAnalyticsData('other-school', { assignedCatIds: null });
  assert.equal(other.trainings.length + other.players.length + other.attendance.length, 0);
  const data = await repo.getDashboardOperations(schoolId, [...store.categories.values()], today, '2026-12-18');
  const result = dashboardObligations(data, today, new Date('2026-12-11T12:00:00Z'));
  assert.deepEqual(result.obligations.map(item => [item.type, item.status]).sort(), [
    ['ATTENDANCE', 'INCOMPLETE'], ['DEVELOPMENT_GOAL', 'OVERDUE'], ['DEVELOPMENT_GOAL', 'UPCOMING'],
    ['TRAINING_RATING', 'INCOMPLETE'], ['TRAINING_STATUS', 'INCOMPLETE'],
  ]);
  assert.equal(dashboardCalendar(data, result.evaluationEvents).filter(item => item.date > today && ['TRAINING', 'MATCH'].includes(item.type)).length, 3);
  const report = await buildReportDocument(repo, schoolId, { ...filters, type: ReportType.ATTENDANCE, language: 'hr' });
  assert.ok(report.sections.some(section => section.rows.length >= 20));
  const names = [...manifest.players].sort((a, b) => String(a.last_name).localeCompare(String(b.last_name), 'hr') ||
    String(a.first_name).localeCompare(String(b.first_name), 'hr')).map(row => `${row.first_name} ${row.last_name}`);
  assert.deepEqual(report.rows.map(row => row[0]), names);
  for (const document of generated) {
    const sorted = [...manifest.players].sort((a, b) => String(a.last_name).localeCompare(String(b.last_name), document.language) ||
      String(a.first_name).localeCompare(String(b.first_name), document.language)).map(row => `${row.first_name} ${row.last_name}`);
    assert.deepEqual(document.sections[1].rows.map(row => row[0]), sorted);
  }
});

test('offline dry-run has no connection and apply requires exact project and school confirmation', () => {
  const env = { PATH: process.env.PATH };
  const entry = 'scripts/seed-demo-school.ts';
  const dry = spawnSync(process.execPath, ['--import', 'tsx', entry, '--offline', '--dry-run', `--date=${today}`],
    { env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /1020/);
  assert.throws(() => parseArgs(['--apply', '--confirm=x', '--offline']), /Stvarno/);
  const ref = 'abcdefghijklmnopqrst';
  const config = {
    PATH: process.env.PATH, DEMO_SUPABASE_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`,
    DEMO_ADMIN_DATABASE_URL: `postgresql://postgres@db.${ref}.supabase.co:5432/postgres`, SUPABASE_SERVICE_ROLE_KEY: 'test',
  };
  assert.throws(() => projectConfig({ ...config, SUPABASE_URL: 'https://other.supabase.co' }), /drugom projektu/);
  assert.throws(() => projectConfig({ ...config, DEMO_ADMIN_DATABASE_URL: 'postgresql://postgres@db.other.supabase.co/postgres' }), /Odbijena/);
  const invalid = spawnSync(process.execPath, ['--import', 'tsx', entry, '--apply', `--confirm=${ref}/wrong`, `--date=${today}`],
    { env: config, encoding: 'utf8' });
  assert.match(invalid.stderr, /Potvrda ne odgovara/);
  assert.equal(invalid.status, 1);
});

function dbStub(respond: (sql: string, params: unknown[]) => object[]) {
  const calls: string[] = [];
  const db = { query: async (sql: string, params: unknown[] = []) => {
    calls.push(sql);
    const rows = respond(sql, params);
    return { rows, rowCount: rows.length };
  } } as unknown as Client;
  return { db, calls };
}

test('wrong school UUID and cross-school Auth linkage fail before writing', async () => {
  const { db } = dbStub(sql => sql.includes('public.schools') ? [{ id: 'foreign', name: schoolName, is_demo: true }]
    : [{ id: accounts[0].id, email: accounts[0].email, auth_user_id: accounts[0].id, school_id: 'foreign', is_demo: true }]);
  await assert.rejects(inspectIdentity(db), /Nesklad UUID/);
  await assert.rejects(checkAppAccounts(db, expectedAuth, false), /Neočekivan aplikacijski/);
  assert.throws(() => assertAuthUser({ id: accounts[0].id, email: accounts[0].email, app_metadata: {
    school_id: 'foreign', demo_school_seed: schoolId, role: accounts[0].role,
  } }, accounts[0], accounts[0].id, today), /Nesklad identiteta/);
});

function simulatedDatabase(mode: 'unchanged' | 'collision' | 'unknown' | 'linked' | 'partial') {
  return dbStub((sql, params) => {
    if (sql.includes('parent.relname AS parent')) return mode === 'linked' && params[1] === 'public'
      ? [{ schema: 'public', child: 'training_sessions', parent: 'users', childKeys: ['coach_id'], parentKeys: ['id'] }] : [];
    if (sql.includes("a.attname = 'school_id'")) return mode === 'unknown' ? [{ schema: 'public', name: 'new_table' }] : [];
    if (sql.includes('FROM auth.users')) return accounts.map(account => ({
      id: account.id, email: account.email,
      raw_app_meta_data: { school_id: schoolId, demo_school_seed: schoolId, demo_school_date: today, role: account.role },
    }));
    if (sql.includes('SELECT id, name, is_demo')) return [{ id: schoolId, name: schoolName, is_demo: true }];
    if (sql.includes('FROM public.users')) return accounts.map(account => ({
      id: account.id, email: account.email, auth_user_id: account.id, school_id: schoolId, role: account.role, is_demo: true,
    }));
    const table = typeof params[0] === 'string' ? /^public\."(\w+)"$/.exec(params[0])?.[1] : undefined;
    if (sql.includes("c.contype = 'p'")) return [{ name: Object.keys(withAuth[table!][0])[0] }];
    if (sql.includes('pg_get_expr')) return [...new Set(withAuth[table!].flatMap(row => Object.keys(row)))].map(name => ({ name, generated: false, expression: null }));
    const scan = /FROM public\."(\w+)" r LEFT JOIN/.exec(sql)?.[1];
    if (scan) return [{ total: withAuth[scan].length, unexpected: mode === 'collision' && scan === 'players' ? 1 : 0 }];
    if (sql.includes('"new_table" WHERE') || sql.includes('JOIN pg_temp."demo_users" p')) return [{ total: 1 }];
    if (mode === 'partial' && sql.startsWith('DELETE FROM')) throw new Error('simulated delete error');
    return [];
  });
}

test('operation guards return counts, reject identifier collisions and external rows, and rollback on failure', async () => {
  const dry = simulatedDatabase('unchanged');
  assert.equal((await manageData(dry.db, 'remove', withAuth, today, false, expectedAuth)).players, 20);
  assert.ok(!dry.calls.some(sql => /^(DELETE FROM|INSERT INTO public)/.test(sql)));
  const same = simulatedDatabase('unchanged');
  await manageData(same.db, 'seed', withAuth, today, true, expectedAuth);
  assert.ok(!same.calls.some(sql => sql.startsWith('INSERT INTO public')));
  for (const mode of ['collision', 'unknown', 'linked'] as const) {
    const denied = simulatedDatabase(mode);
    await assert.rejects(manageData(denied.db, 'remove', withAuth, today, true, expectedAuth),
      /Nesklad manifesta|Zapisi izvan manifesta|Veze izvan manifesta/);
    assert.ok(!denied.calls.some(sql => sql.startsWith('DELETE')));
  }
  const partial = simulatedDatabase('partial');
  await assert.rejects(transaction(partial.db, () => manageData(partial.db, 'remove', withAuth, today, true, expectedAuth), true),
    /simulated delete error/);
  assert.equal(partial.calls.at(-1), 'ROLLBACK');
  assert.ok(!partial.calls.includes('COMMIT'));
});

test('Auth recovery discovers partially created and partially removed accounts without repeating mutations', async () => {
  const users = new Map<string, { id: string; email: string; app_metadata: Record<string, unknown> }>();
  const { db } = dbStub(() => [...users.values()].map(user => ({ ...user, raw_app_meta_data: user.app_metadata })));
  const created: string[] = [];
  const deleted: string[] = [];
  let dropCreateResponse = true;
  let dropDeleteResponse = true;
  const auth = {
    createUser: async ({ email, app_metadata }: { email: string; app_metadata: Record<string, unknown> }) => {
      const user = { id: expectedAuth[email], email, app_metadata };
      assert.ok(!users.has(user.id));
      users.set(user.id, user);
      created.push(email);
      if (dropCreateResponse) {
        dropCreateResponse = false;
        throw new Error('simulated lost create response');
      }
      return { data: { user }, error: null };
    },
    getUserById: async (id: string) => ({ data: { user: users.get(id) }, error: null }),
    deleteUser: async (id: string) => {
      assert.ok(users.delete(id));
      deleted.push(id);
      if (dropDeleteResponse) {
        dropDeleteResponse = false;
        throw new Error('simulated lost delete response');
      }
      return { data: { user: null }, error: null };
    },
  } as unknown as Parameters<typeof discover>[1];
  await assert.rejects(provisionMissing(auth, {}, [], today), /lost create response/);
  const discovered = await discover(db, auth, today);
  assert.equal(Object.keys(discovered).length, 1);
  await assert.rejects(discover(db, auth, '2026-12-12'), /Nesklad identiteta/);
  await provisionMissing(auth, discovered, [], today);
  assert.deepEqual(created, accounts.map(account => account.email));
  await assert.rejects(deleteDemoAuth(auth, discovered, today), /lost delete response/);
  const remaining = await discover(db, auth, today);
  assert.equal(Object.keys(remaining).length, 4);
  await deleteDemoAuth(auth, remaining, today);
  assert.deepEqual(deleted, accounts.map(account => account.id));
  assert.deepEqual(await discover(db, auth, today), {});
});
