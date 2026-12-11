import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { toDeterministicUuid } from '../src/server/db/seed-postgres.ts';
import { analyticsCalendarRange } from '../src/shared/analytics.ts';
import { normalizeEvaluation } from '../src/shared/scoring.ts';
import { pickAbilityRatings } from '../src/shared/semester.ts';

const school = 'school-demo-a';
const category = 'cat-demo-a-26-u11';
const otherCategory = 'cat-demo-a-26-u13';
const historicalCategory = 'cat-demo-a-25-u9';
const scope = { assignedCatIds: new Set([category]), categoryId: category };
const trainingId = 'train-demo-a-26-u11-1';
const playerId = 'player-demo-3';

test('analytics scopes contributor evaluations and historical category before aggregation', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const old = store.playerEvaluations.get('eval-demo-1')!;
  const recent = store.playerEvaluations.get('eval-demo-2')!;
  store.playerEvaluations.set('unauthorized', {
    ...recent, id: 'unauthorized', category_id: otherCategory, evaluation_date: '2026-12-01',
    rating_scale: 10, overall_rating: 10,
  });
  store.playerEvaluations.set('foreign', {
    ...recent, id: 'foreign', school_id: 'school-demo-b', evaluation_date: '2026-12-02',
    rating_scale: 10, overall_rating: 10,
  });
  const result = await repo.getAnalyticsOverview(school, { ...scope, seasonId: recent.season_id });
  assert.equal(result.top_contributors.find((row) => row.player_id === playerId)?.latest_overall_rating, normalizeEvaluation(recent).overall_rating);
  assert.ok(result.details.evaluations.every((row) => row.category_id === category && row.season_id === recent.season_id));
  assert.ok(!result.details.evaluations.some((row) => row.id === 'foreign'));
  const historical = await repo.getAnalyticsOverview(school, {
    assignedCatIds: new Set([historicalCategory, category]), seasonId: old.season_id,
    dateFrom: '2025-08-01', dateTo: '2026-06-30',
  });
  const contributor = historical.top_contributors.find((row) => row.player_id === playerId)!;
  assert.equal(contributor.category_name, store.categories.get(historicalCategory)!.name);
  assert.equal(contributor.latest_overall_rating, normalizeEvaluation(old).overall_rating);
  assert.ok(historical.category_breakdown[0].player_count > 0);
  const noEvaluation = await repo.getAnalyticsOverview(school, { ...scope, dateFrom: '2026-11-22', dateTo: '2026-11-22' });
  assert.equal(noEvaluation.top_contributors[0].latest_overall_rating, null);
  const forbidden = await repo.getAnalyticsOverview(school, { ...scope, categoryId: otherCategory });
  assert.equal(forbidden.category_breakdown.length, 0);
  assert.equal(forbidden.details.evaluations.length, 0);
});

test('analytics distinguishes recorded assessment, training discipline, tournament results, and missing facts', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const general = store.playerEvaluations.get('eval-demo-2')!;
  const training = store.trainingSessions.get(trainingId)!;
  const { school_id, category_id, season_id } = training;
  const fixtureScope = { school_id, category_id, season_id };
  const ratings = { technical_rating: 7, tactical_rating: 8, physical_rating: 8, mental_rating: 9 };
  const detail = { ...general, ...ratings, id: 'held-detail', training_id: trainingId, rating_scale: 10 as const,
    base_rating: 8, overall_rating: 8, evaluation_date: training.session_date, comment_adjustment: 0 };
  store.playerEvaluations.set(detail.id, detail);
  store.playerEvaluations.set('excused-detail', { ...detail, id: 'excused-detail', player_id: 'player-demo-4' });
  store.trainingSessions.set('cancelled-training', { ...training, id: 'cancelled-training', status: 'cancelled' });
  const quick = store.attendanceRecords.get('att-demo-4')!;
  store.attendanceRecords.set('cancelled-record', { ...quick, id: 'cancelled-record', training_session_id: 'cancelled-training' });
  const discipline = { ...fixtureScope, player_id: playerId, event_type: 'training' as const, event_id: trainingId,
    event_date: training.session_date, expected: true, reason: '', changed_at: detail.created_at, changed_by: detail.evaluator_user_id,
    late_minutes: 8, rule_id: 'pinned', rules_pinned: true };
  await repo.createScoringRules({ id: 'pinned', school_id, effective_on: '2026-01-01', created_by: detail.evaluator_user_id,
    late_cap: 9, late_deduction: 2, absence_score: 2, late_discipline: 40 });
  await repo.createScoringRules({ id: 'newer', school_id, effective_on: '2026-11-01', created_by: detail.evaluator_user_id,
    late_cap: 10, late_deduction: 1, absence_score: 1, late_discipline: 90 });
  await repo.saveEventDiscipline({ ...discipline, status: 'late_unexcused' }, null);
  await repo.saveEventDiscipline({ ...discipline, player_id: 'player-demo-4', status: 'absent_excused' }, null);
  await repo.saveEventDiscipline({ ...discipline, player_id: 'player-demo-5', status: null }, null);
  await repo.saveEventDiscipline({ ...discipline, player_id: 'player-demo-6', status: 'absent_unexcused' }, null);
  await repo.saveSemester({ school_id, season_id, kind: 'autumn', start_date: '2026-08-01', end_date: '2027-01-31' });
  store.semesterBaselines.set('baseline', { ...fixtureScope, ...ratings, kind: 'autumn', player_id: playerId,
    training_id: trainingId, training_date: training.session_date, evaluation_id: detail.id,
    overall_rating: 8, sport_adjustment: 0, history: [] });
  for (const kind of ['periodic', 'final', 'extraordinary'] as const) {
    await repo.createPeriodicAssessment({ ...fixtureScope, ...ratings, technical_rating: 9, overall_rating: 8.5,
      id: kind, kind, semester_kind: 'autumn', player_id: playerId, period_start: '2026-12-02', period_end: '2026-12-03',
      evaluation_date: '2026-12-03', created_at: detail.created_at, evaluator_user_id: detail.evaluator_user_id, notes: '' });
  }
  await repo.saveTournament({ ...fixtureScope, id: 'tournament', name: 'Turnir', organizer: '', location: '',
    start_date: '2026-12-02', end_date: '2026-12-03', participant_count: 8, duration_minutes: 30,
    placement: 1, status: 'completed', notes: '', player_ids: [playerId, 'player-demo-4'] });
  const regular = store.matches.get('match-demo-a-26-u11-1')!;
  for (const id of ['fixture-1', 'fixture-2']) {
    store.matches.set(id, { ...regular, id, tournament_id: 'tournament', match_date: '2026-12-02',
      goals_for: 1, goals_against: 1, penalties_for: 5, penalties_against: 4 });
  }
  const app = [...store.matchAppearances.values()].find((item) => item.match_id === regular.id && item.player_id === playerId)!;
  store.matchAppearances.set('fixture-app', { ...app, id: 'fixture-app', match_id: 'fixture-1', unknown_stats: ['goals', 'assists', 'minutes_played'] });
  store.playerEvaluations.set('tournament-eval', { ...detail, id: 'tournament-eval', training_id: null, tournament_id: 'tournament' });
  store.playerEvaluations.set('duplicate', { ...detail, id: 'duplicate', training_id: null, tournament_id: 'tournament' });
  store.playerEvaluations.set('invalid-fixture', { ...detail, id: 'invalid-fixture', training_id: null, match_id: 'fixture-1' });

  const analytics = await repo.getAnalyticsOverview(school, { ...scope, reportFacts: true });
  const details = analytics.details;
  assert.deepEqual(details.training, { completed: 1, scheduled: 1, cancelled: 1, known_duration_count: 1,
    total_minutes: 75, average_minutes: 75 });
  assert.deepEqual(details.scoring.training, { sport: 8, final: 4, discipline: 20, sport_count: 1, final_count: 2, discipline_count: 2 });
  assert.equal(analytics.attendance_breakdown.avg_training_rating, 8);
  assert.equal(details.attendance_quality.unknown, 1);
  assert.equal(details.attendance_quality.unexcused_absences, 1);
  assert.equal(details.attendance_quality.explicit_coverage, null); // Classified outcomes alone do not prove the full historical roster.
  assert.equal(analytics.attendance_breakdown.absent, 1);
  assert.equal(analytics.attendance_breakdown.excused, 1);
  assert.equal(details.evaluations.filter((item) => item.id === detail.id).length, 1);
  assert.deepEqual(details.evaluations.find((item) => item.source === 'baseline')?.ratings, pickAbilityRatings(ratings));
  assert.ok(!details.evaluations.some((item) => item.id === 'excused-detail' || item.id === 'invalid-fixture'));
  assert.equal(details.evaluations.filter((item) => item.source === 'tournament').length, 1);
  assert.equal(details.matches.tournament.wins, 2);
  assert.equal(details.matches.tournament.goals_for, 2);
  assert.equal(details.matches.tournament.appearances, 1);
  assert.deepEqual(details.matches.tournament.player_stats.goals, { total: null, count: 0 });
  const reportPlayer = details.reportPlayers?.find((item) => item.name.includes('Horvat'));
  assert.equal(reportPlayer?.attendance.sport, 8);
  assert.equal(reportPlayer?.scoringByEvent.training.final, 6);
  assert.equal(reportPlayer?.matches[2].minutes, null);
  assert.equal(reportPlayer?.matches[2].appearances, 1);
  assert.equal(reportPlayer?.evaluations.find((item) => item.source === 'tournament')?.count, 1);
  assert.equal(details.tournaments[0].placement, 1);
  assert.deepEqual(details.progress.filter((item) => ['periodic', 'final', 'extraordinary'].includes(item.source))
    .map((item) => [item.players, item.evaluations, item.change.technical_rating]), [[1, 1, 2], [1, 1, 2], [1, 1, 2]]);
});

test('repositories return equal analytics using the same scoped legacy data', async () => {
  const store = createSeededStore();
  const memory = new InMemoryRepository(store);
  const scopedSchool = toDeterministicUuid(school);
  const sqlScope = { reportFacts: true, assignedCatIds: new Set([category]), categoryId: category };
  const replaceSchool = (row: { school_id: string }) => ({ ...row, school_id: row.school_id === school ? scopedSchool : row.school_id });
  const tables = {
    seasons: store.seasons, categories: store.categories, players: store.players, player_category_history: store.playerHistory,
    training_sessions: store.trainingSessions, attendance_records: store.attendanceRecords, matches: store.matches,
    match_appearances: store.matchAppearances, player_evaluations: store.playerEvaluations, development_plans: store.developmentPlans,
  };
  const pool = {
    async query(sql: string, values: unknown[]) {
      const table = (/FROM public\.(\w+) fact/.exec(sql) ?? /FROM public\.(\w+)/.exec(sql))?.[1] as keyof typeof tables;
      assert.equal(values[0], scopedSchool);
      let rows = [...(tables[table]?.values() ?? [])].map(replaceSchool).filter((row) => row.school_id === values[0]);
      if (sql.includes('player_id = $4')) rows = rows.filter((row) => (row as { player_id?: string }).player_id === values[3]);
      if (table === 'players' && sql.includes('AND id = $2')) rows = rows.filter((row) => (row as { id?: string }).id === values[1]);
      if (sql.includes('category_id = ANY') && table !== 'players') assert.deepEqual(values[1], [category]);
      return { rows };
    },
  } as unknown as PgConnectionLike;
  const pg = new PostgresRepository(pool);
  assert.deepEqual(await pg.getAnalyticsOverview(scopedSchool, sqlScope), await memory.getAnalyticsOverview(school, { ...scope, reportFacts: true }));
  const childOnly = { playerId, parentReport: true };
  assert.deepEqual(await pg.getAnalyticsOverview(scopedSchool, { ...sqlScope, ...childOnly }),
    await memory.getAnalyticsOverview(school, { ...scope, reportFacts: true, ...childOnly }));
});

test('analytics calendar period starts on the Zagreb date during a UTC date boundary', () => {
  assert.deepEqual(analyticsCalendarRange('month', {}, new Date('2026-06-30T22:30:00Z')),
    { dateFrom: '2026-07-01', dateTo: '2026-07-31' });
});
