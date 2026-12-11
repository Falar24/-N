import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { analyticsInsights, bootstrapSpearman, correlation, describe, histogram, spearman, type StatisticalPlayer } from '../src/shared/analytics-statistics.ts';
import { analyticsPlayerPage } from '../src/client/lib/analytics.ts';
import { analyticsCsv, overviewExport } from '../src/client/lib/analytics-export.ts';

const school = 'school-demo-a';
const category = 'cat-demo-a-26-u11';
const base = { technical_rating: 5, tactical_rating: 5, physical_rating: 5, mental_rating: 5 };
const player = (index: number): StatisticalPlayer => ({
  id: String(index), name: `Player ${index}`, baseline: base, baselineDate: '2026-09-01', followUpDate: '2026-10-01',
  followUp: { ...base, technical_rating: 5 + index / 10, tactical_rating: 5 - index / 10 },
  attendance: index * 2, knownTrainings: 8, expectedTrainings: 10, coverage: 80, discipline: 85,
  disciplineCount: 8, minutes: index * 15, minutesCount: 2, appearances: 2,
});

test('Spearman averages tied ranks and returns null for constant arrays', () => {
  assert.ok(Math.abs(spearman([[1, 1], [1, 2], [2, 3], [3, 4]])! - Math.sqrt(0.9)) < 1e-12);
  assert.equal(spearman([[1, 3], [2, 2], [3, 1]]), -1);
  assert.equal(spearman([[1, 1], [1, 2], [1, 3]]), null);
  assert.equal(spearman([]), null);
});

test('pairwise matrix uses its own complete cases and operational thresholds', () => {
  const values = Array.from({ length: 10 }, (_, index) => player(index + 1));
  assert.equal(correlation(values.slice(0, 4), 'attendance', 'technical_rating').included, 4);
  assert.equal(correlation(values.slice(0, 9), 'attendance', 'technical_rating').coefficient, null);
  const scatter = correlation(values, 'attendance', 'technical_rating', true);
  assert.equal(scatter.coefficient, 1);
  assert.equal(scatter.small, true);
  assert.equal(scatter.confidence, null);
  values[0].coverage = null;
  values[1].coverage = 79.9;
  values[2].knownTrainings = 7;
  values[3].minutes = null;
  values[4].baseline = null;
  const attendance = correlation(values, 'attendance', 'technical_rating');
  assert.equal(attendance.included, 7);
  assert.equal(attendance.recordedOnly, 1);
  assert.deepEqual(attendance.exclusions, { lowCoverage: 1, fewTrainings: 1, noBaseline: 1 });
  assert.equal(correlation(values, 'minutes', 'technical_rating').included, 8);
  assert.equal(correlation(values, 'technical_rating', 'tactical_rating').included, 9);
  assert.equal(correlation(values, 'discipline', 'technical_rating').coefficient, null);
});

test('paired bootstrap is reproducible and omits unavailable or degenerate intervals', () => {
  const values = Array.from({ length: 42 }, (_, index) => [index, index + (index % 7) * 5] as const);
  const interval = bootstrapSpearman(values);
  assert.ok(interval && interval[0] < spearman(values)! && interval[1] > spearman(values)!);
  assert.deepEqual(bootstrapSpearman(values), interval);
  // Independently computed using Python statistics.correlation on average ranks.
  assert.ok(Math.abs(interval[0] - 0.6726533014818706) < 1e-12);
  assert.ok(Math.abs(interval[1] - 0.9037122801655378) < 1e-12);
  assert.equal(bootstrapSpearman(values.slice(0, 29)), null);
  assert.equal(bootstrapSpearman(values.map(([x]) => [x, x] as const)), null);
});

test('descriptive statistics use interpolated quartiles and n − 1 sample deviation', () => {
  assert.equal(describe([null]), null);
  assert.equal(describe([3])?.sd, null);
  assert.deepEqual(describe([4, null, 1, 2, 3]), {
    count: 4, mean: 2.5, median: 2.5, min: 1, max: 4, sd: Math.sqrt(5 / 3), q1: 1.75, q3: 3.25, iqr: 1.5,
  });
});

test('statistical cohort applies season, semester, source, authorization and baseline-to-follow-up date bounds', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const training = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const record = store.attendanceRecords.get('att-demo-4')!;
  const { school_id, category_id, season_id } = training;
  await repo.saveSemester({ school_id, season_id, kind: 'autumn', start_date: '2026-08-01', end_date: '2027-01-31' });
  const assessment = { school_id, category_id, season_id, ...base, player_id: record.player_id,
    evaluator_user_id: record.recorded_by_user_id, notes: 'Private synthetic notes', created_at: record.created_at,
    overall_rating: 5, semester_kind: 'autumn' as const };
  store.semesterBaselines.set('test', { ...assessment, kind: 'autumn', training_date: '2026-09-05',
    evaluation_id: 'baseline', training_id: 'baseline-training', sport_adjustment: 0, history: [] });
  for (const [id, date, kind, rating] of [
    ['early-periodic', '2026-09-20', 'periodic', 6], ['follow-up', '2026-10-01', 'periodic', 7],
    ['outside-filter', '2026-10-20', 'periodic', 9], ['final', '2026-10-01', 'final', 10],
  ] as const) {
    await repo.createPeriodicAssessment({ ...assessment, id, evaluation_date: date, period_start: date, period_end: date,
      kind, technical_rating: rating });
  }
  for (const day of [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
    const id = `test-${day}`;
    const date = `2026-${day === 14 ? '10-02' : `09-${String(day).padStart(2, '0')}`}`;
    store.trainingSessions.set(id, { ...training, id, session_date: date });
    if (day !== 13) store.attendanceRecords.set(id, { ...record, id, training_session_id: id, status: day === 6 ? 'absent' : 'present' });
  }
  const filters = { statistics: { semester: 'autumn', source: 'periodic' } as const, seasonId: season_id,
    assignedCatIds: new Set([category]), categoryId: category, dateFrom: '2026-10-01', dateTo: '2026-10-05' };
  const observations = (await repo.getAnalyticsOverview(school, filters)).details.statistics!;
  const result = observations.players.find((item) => item.id === record.player_id)!;
  assert.equal(result.knownTrainings, 7); // 6–12 September; days 5 and 14 are outside the assessment window
  assert.equal(result.followUp?.technical_rating, 7);
  assert.equal(result.expectedTrainings, 8);
  assert.equal(result.coverage, 87.5); // Historical membership explains the missing outcome.
  assert.equal(result.minutes, null);
  assert.equal(observations.players.filter((item) => item.id === record.player_id).length, 1);
  assert.equal((await repo.getAnalyticsOverview(school, { ...filters, assignedCatIds: new Set(['cat-demo-a-26-u13']) })).details.statistics?.players.length, 0);
  assert.equal((await repo.getAnalyticsOverview('school-demo-b', filters)).details.statistics?.players.length, 0);
  assert.doesNotMatch(JSON.stringify(observations), /Private synthetic notes/);
});

test('observations obey thresholds and report observed values, dates and counts', async () => {
  const overview = await new InMemoryRepository(createSeededStore()).getAnalyticsOverview(school, { assignedCatIds: null });
  overview.details.dashboard.trend = [];
  overview.details.development_goals = [];
  overview.details.attendance_quality.explicitly_expected = null;
  for (const [index, sport] of [5, 5, 6, 6].entries()) overview.details.dashboard.trend.push({
    date: `2026-09-0${index + 1}`, held: 1, attendance: null, known: 0, sport, final: null,
    discipline: null, sportCount: 3, finalCount: 0, disciplineCount: 0, trainingSport: sport, trainingFinal: null,
    trainingSportCount: 3, trainingFinalCount: 0,
  });
  const insights = analyticsInsights(overview, null, '2026-10-01');
  assert.deepEqual(insights.find((item) => item.key === 'sport'), {
    key: 'sport', from: '2026-09-01', to: '2026-09-04', count: 12, values: [5, 6, 6, 6],
  });
  assert.ok(!insights.some((item) => item.key === 'attendance'));
  overview.details.dashboard.trend[2].sportCount = 1;
  assert.ok(!analyticsInsights(overview, null, '2026-10-01').some((item) => item.key === 'sport'));
});

test('all-results view uses the same search and sort as paging and exports beyond the visible page', async () => {
  const overview = await new InMemoryRepository(createSeededStore()).getAnalyticsOverview(school, { assignedCatIds: null });
  const rows = overview.details.dashboard.rows;
  const list = analyticsPlayerPage(rows, { query: '', key: 'name', ascending: false, page: 1, size: 2 });
  assert.deepEqual(list.rows, list.allRows.slice(2, 4));
  assert.equal(list.allRows.length, rows.length);
  const csv = analyticsCsv(overviewExport(overview, 'attendance'));
  assert.ok(list.allRows.every((item) => csv.includes(item.name)));
});

test('histograms keep negative values, shared boundaries and constant samples', () => {
  assert.deepEqual(histogram([-3, -2, -1, 0, 0, 1, 2, 3, 3, NaN]), [
    { lower: -3, upper: -1, count: 2 },
    { lower: -1, upper: 1, count: 3 },
    { lower: 1, upper: 3, count: 4 },
  ]);
  assert.deepEqual(histogram([2, 2, Infinity]), [{ lower: 2, upper: 2, count: 2 }]);
  assert.deepEqual(histogram([]), []);
});
