import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSportsScores, isSportsRating, normalizedScore, scoreEvent, summarizeEventScores } from '../src/shared/scoring.ts';
import { EVALUATION_REMARK_CATALOG } from '../src/shared/types.ts';
import { rulesForEvent } from '../src/server/scoring.ts';

test('Sports ratings preserve historical relationships and exclude disciplinary tags from sports corrections', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((value) => normalizedScore(value)), [1, 3.25, 5.5, 7.75, 10]);
  assert.equal(normalizedScore(4.2), 8.2);
  assert.equal(normalizedScore(4, 10), 4);
  for (const invalid of [0, 11, 3.5, '5', null]) assert.equal(isSportsRating(invalid), false);
  assert.ok(isSportsRating(1) && isSportsRating(10));
  assert.deepEqual(computeSportsScores(9, 8, 8, 8, ['GAME_IMPACT', 'GAME_IMPACT', 'ATTITUDE_DISCIPLINE']),
    { base_rating: 8.25, comment_adjustment: 0.5, overall_rating: 8.75 });
  assert.equal(EVALUATION_REMARK_CATALOG.DISCIPLINE_FOCUS.weight, 0);
});

test('Disciplined scoring separates the three denominators and counts each event once', () => {
  const withStatus = (status: NonNullable<Parameters<typeof scoreEvent>[1]>['status'], score: number | null, expected = true) =>
    scoreEvent(score, { status, expected });
  assert.deepEqual([10, 9, 8, 7, 1].map((value) => withStatus('late_unexcused', value).final), [8, 8, 7, 6, 1]);
  assert.deepEqual(withStatus('late_excused', 9), { sport: 9, final: 9, discipline: 100 });
  assert.deepEqual(withStatus('on_time', null), { sport: null, final: null, discipline: 100 });
  assert.deepEqual(withStatus('absent_excused', 8), { sport: null, final: null, discipline: null });
  assert.deepEqual(withStatus('absent_unexcused', null, false), { sport: null, final: null, discipline: null });
  assert.deepEqual(summarizeEventScores([
    { key: 'match:1', scores: withStatus('late_unexcused', 9) },
    { key: 'match:1', scores: withStatus('late_excused', 9) },
    { key: 'tournament:2', scores: withStatus('absent_unexcused', null) },
    { key: 'training:3', scores: withStatus('on_time', null) },
  ]), { sport: 9, final: 4.5, discipline: 200 / 3 });
  assert.deepEqual(summarizeEventScores([]), { sport: null, final: null, discipline: null });
});

test('Rule selection respects effective dates and the original version after correction', () => {
  const version = { id: 'later', school_id: 'school', created_by: 'admin', effective_on: '2026-12-12',
    late_cap: 9, late_deduction: 0.5, absence_score: 0.5, late_discipline: 60 };
  assert.equal(rulesForEvent([version], '2026-12-11').late_cap, 8);
  assert.equal(rulesForEvent([version], '2026-12-12').late_cap, 9);
  assert.equal(rulesForEvent([version], '2026-12-12', { rules_pinned: true, rule_id: null }).late_cap, 8);
});
