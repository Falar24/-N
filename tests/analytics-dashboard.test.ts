import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsPlayerPage } from '../src/client/lib/analytics.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';

const school = 'school-demo-a';
const category = 'cat-demo-a-26-u11';
const scope = { assignedCatIds: new Set([category]), categoryId: category };

test('dashboard applies category, player and inclusive period before producing metrics and trends', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const analytics = await repository.getAnalyticsOverview(school, { ...scope, playerId: 'player-demo-3',
    dateFrom: '2026-11-28', dateTo: '2026-11-28' });
  const { dashboard, scoring, matches } = analytics.details;
  assert.equal(analytics.summary.total_players, 1);
  assert.equal(scoring.training.sport, 10);
  assert.equal(matches.regular.fixtures, 0);
  assert.equal(dashboard.rows.length, 1);
  assert.equal(dashboard.rows[0].name, 'Matej (Demo) Horvat');
  assert.equal(dashboard.rows[0].minutes, null);
  assert.equal(dashboard.rows[0].attendance, 100);
  assert.equal(dashboard.trend.length, 1);
  assert.equal(dashboard.trend[0].trainingSport, scoring.training.sport);
  assert.equal(dashboard.trend[0].known, analytics.details.attendance_quality.known);
  assert.equal(dashboard.trend[0].trainingFinal, null);
  assert.equal(dashboard.trend[0].attendance, analytics.summary.attendance_rate);
  assert.ok(dashboard.players.every((player) => player.id !== 'player-demo-5'));
  for (const id of ['player-demo-5', 'player-demo-b-1']) {
    const unauthorized = await repository.getAnalyticsOverview(school, { ...scope, playerId: id });
    assert.equal(unauthorized.summary.total_players, 0);
    assert.equal(unauthorized.details.dashboard.rows.length, 0);
    assert.equal(unauthorized.details.dashboard.trend.length, 0);
  }
});

test('player search, sort and pagination keep missing values last in both directions', async () => {
  const repository = new InMemoryRepository(createSeededStore());
  const result = await repository.getAnalyticsOverview(school, scope);
  const known = result.details.dashboard.rows.find((row) => row.goals !== null)!;
  const rows = [
    { ...known, name: 'Kovač A', goals: 0 }, { ...known, name: 'Kovač B', goals: 2 },
    { ...known, name: 'Kovač C', goals: null }, { ...known, name: 'Horvat D', goals: 5 },
  ];
  const options = { query: '  kovač ', key: 'goals' as const, size: 2, page: 0 };
  assert.deepEqual(analyticsPlayerPage(rows, { ...options, ascending: true }).rows.map((row) => row.goals), [0, 2]);
  assert.deepEqual(analyticsPlayerPage(rows, { ...options, ascending: false }).rows.map((row) => row.goals), [2, 0]);
  const last = analyticsPlayerPage(rows, { ...options, ascending: false, page: 5 });
  assert.equal(last.page, 1);
  assert.equal(last.pages, 2);
  assert.equal(last.count, 3);
  assert.deepEqual(last.rows.map((row) => row.goals), [null]);
});
