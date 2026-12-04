import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluationSource, summarizeAppearances, summarizeMatchResults } from '../src/shared/match-events.ts';

test('Count each completed match once and exclude penalties from goals', () => {
  const shootout = { id: 'one', goals_for: 1, goals_against: 1, penalties_for: 4, penalties_against: 2, status: 'completed' };
  const regular = { id: 'two', goals_for: 0, goals_against: 2, status: 'completed' };
  const pending = { id: 'three', goals_for: null, goals_against: null, status: 'scheduled' };
  assert.deepEqual(summarizeMatchResults([shootout, shootout, regular, pending]),
    { win: 1, draw: 0, loss: 1, scored: 1, conceded: 3 });
});

test('Preserve recorded zero, unknown performance and evaluation sources', () => {
  const stats = summarizeAppearances([
    { played: false, minutes_played: 0, goals: 0, assists: 0 },
    { played: true, minutes_played: 0, goals: 0, assists: 0, unknown_stats: ['minutes_played', 'assists'] },
  ]);
  assert.deepEqual(stats, { minutes_played: { total: 0, count: 0 }, goals: { total: 0, count: 1 }, assists: { total: 0, count: 0 } });
  assert.equal(evaluationSource({}), 'general');
  assert.equal(evaluationSource({ match_id: 'one' }), 'match');
  assert.equal(evaluationSource({ tournament_id: 'event' }), 'tournament');
});
