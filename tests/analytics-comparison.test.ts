import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { analyticsMetrics, compareValues, inclusiveDays, pairedAbilities, summarizePaired } from '../src/shared/analytics-comparison.ts';
import { analyticsCsv, overviewExport } from '../src/client/lib/analytics-export.ts';
import type { AnalyticsEvaluationPoint } from '../src/shared/analytics.ts';

const school = 'school-demo-a';
const currentCategory = 'cat-demo-a-26-u11';
const previousCategory = 'cat-demo-a-25-u9';
const player = 'player-demo-3';
const scope = { assignedCatIds: new Set([currentCategory]), categoryId: currentCategory };

test('individual profile confines history, attendance and evaluation data to scope', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const current = await repository.getAnalyticsOverview(school, { ...scope, playerId: player });
  assert.equal(current.details.player_profile?.id, player);
  assert.ok(current.details.player_profile?.history.some((item) => item.category.includes('U11')));
  assert.ok(current.details.player_profile?.history.every((item) => !item.category.includes('U9')));
  const historical = await repository.getAnalyticsOverview(school, {
    assignedCatIds: new Set([previousCategory]), categoryId: previousCategory, playerId: player,
    dateFrom: '2025-08-01', dateTo: '2026-06-30',
  });
  assert.ok(historical.details.player_profile?.history.some((item) => item.category.includes('U9')));
  assert.ok(historical.details.player_profile?.history.every((item) => !item.category.includes('U11')));
  const denied = await repository.getAnalyticsOverview(school, { ...scope, playerId: 'player-demo-5' });
  assert.equal(denied.details.player_profile, null);
  const otherSchool = await repository.getAnalyticsOverview('school-demo-b', { assignedCatIds: null, playerId: player });
  assert.equal(otherSchool.details.player_profile, null);
  assert.deepEqual(overviewExport(otherSchool, 'profile'), []);
});

test('development compares confirmed baseline in the same half-season, weighting each player equally', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const { details } = await repository.getAnalyticsOverview(school, scope);
  const point = (id: string, player_id: string, source: AnalyticsEvaluationPoint['source'], rating: number,
    date: string, semester: 'autumn' | 'spring' = 'autumn'): AnalyticsEvaluationPoint => ({
    id, player_id, source, semester, date, category_id: currentCategory, season_id: 'season', overall: rating,
    ratings: { technical_rating: rating, tactical_rating: rating, physical_rating: rating, mental_rating: rating },
  });
  details.baseline_references = [point('base1', 'A', 'baseline', 5, '2026-09-01'), point('base2', 'B', 'baseline', 8, '2026-09-01')];
  details.evaluations = [
    point('a1', 'A', 'periodic', 7, '2026-10-01'), point('b1', 'B', 'periodic', 8, '2026-10-01'),
    point('a2', 'A', 'periodic', 9, '2026-11-01'), point('c1', 'C', 'periodic', 10, '2026-11-01'),
    point('match', 'A', 'match', 10, '2026-11-02'), point('final', 'A', 'final', 10, '2027-01-03'),
    point('other-semester', 'B', 'periodic', 10, '2027-02-01', 'spring'),
  ];
  const average = summarizePaired(pairedAbilities(details, 'average'));
  assert.equal(average.count, 2);
  assert.equal(average.records, 3);
  assert.equal(average.progress, 1.5);
  assert.equal(average.improved, 1);
  assert.equal(average.unchanged, 1);
  assert.equal(summarizePaired(pairedAbilities(details, 'latest'), new Set(['B'])).progress, 0);
  assert.equal(summarizePaired(pairedAbilities(details, 'selected', 'c1')).progress, null);
  assert.equal(summarizePaired(pairedAbilities(details, 'final')).progress, 5);
});

test('period metrics normalize to elapsed days and preserve missing and zero denominators', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const result = await repository.getAnalyticsOverview(school, { ...scope, dateFrom: '2026-11-28', dateTo: '2026-12-04' });
  const metrics = analyticsMetrics(result, 'periodic', new Set());
  assert.equal(metrics.technical, null);
  assert.equal(metrics.weekly, metrics.trainings);
  assert.equal(inclusiveDays('2026-10-24', '2026-10-26'), 3);
  assert.deepEqual(compareValues(84, 89, '%'), { difference: 5, relative: null });
  assert.deepEqual(compareValues(0, 3, ''), { difference: 3, relative: null });
  assert.deepEqual(compareValues(2, 3, ''), { difference: 1, relative: 50 });
  assert.deepEqual(compareValues(null, 3, ''), { difference: null, relative: null });
});

test('CSV uses BOM, decimal commas, quoting and neutralizes spreadsheet formulas', async () => {
  assert.equal(analyticsCsv([['=HYPERLINK("demo")', 'a;b', -1.5, '  +A1', null]]), '\uFEFF"\'=HYPERLINK(""demo"")";"a;b";-1,5;\'  +A1;\r\n');
  const repository = new InMemoryRepository(createSeededStore());
  const result = await repository.getAnalyticsOverview(school, scope);
  result.details.dashboard.absence_reasons = { 'private reason': 1 };
  const csv = analyticsCsv(overviewExport(result, 'attendance'));
  assert.doesNotMatch(csv, /private reason/);
  for (const row of result.details.dashboard.rows) assert.ok(csv.includes(row.name));
});

test('player and category comparison inputs share dates without sharing unauthorized records', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const categoryB = 'cat-demo-a-26-u13';
  const categories = new Set([currentCategory, categoryB]);
  const range = { dateFrom: '2026-11-20', dateTo: '2026-12-01' };
  const load = (categoryId: string, playerId?: string) =>
    repository.getAnalyticsOverview(school, { assignedCatIds: categories, ...range, categoryId, playerId });
  const [a, b, playerA, playerB, denied] = await Promise.all([
    load(currentCategory), load(categoryB), load(currentCategory, player), load(categoryB, 'player-demo-5'),
    load('cat-demo-b-26-u15'),
  ]);
  assert.equal(analyticsMetrics(a, 'general').days, analyticsMetrics(b, 'general').days);
  assert.ok(a.details.evaluations.every((item) => item.category_id === currentCategory));
  assert.ok(b.details.evaluations.every((item) => item.category_id === categoryB));
  assert.ok(playerA.details.evaluations.every((item) => item.player_id === player));
  assert.ok(playerB.details.evaluations.every((item) => item.player_id === 'player-demo-5'));
  assert.equal(analyticsMetrics(denied, 'general').technical, null);
  const aBefore = analyticsMetrics(await repository.getAnalyticsOverview(school, {
    assignedCatIds: categories, categoryId: currentCategory, dateFrom: '2026-11-01', dateTo: '2026-11-19',
  }), 'general');
  assert.equal(aBefore.records, 0);
  assert.equal(aBefore.technical, null);
  assert.ok(analyticsMetrics(a, 'general').records > aBefore.records);
});
