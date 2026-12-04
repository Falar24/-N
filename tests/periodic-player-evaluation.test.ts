import assert from 'node:assert/strict';
import test from 'node:test';
import { abilityMean, assessmentPeriods, defaultBaselineRatings, suggestTrainingRating, type PeriodicAssessment } from '../src/shared/periodic-evaluation.ts';
import type { SeasonSemester, SemesterBaseline } from '../src/shared/semester.ts';

const autumn: SeasonSemester = { school_id: 'school', season_id: 'season', kind: 'autumn', start_date: '2026-08-03', end_date: '2026-10-19' };
const baseline: SemesterBaseline = {
  ...defaultBaselineRatings, tactical_rating: 7, mental_rating: 7,
  school_id: 'school', season_id: 'season', kind: 'autumn', category_id: 'category', player_id: 'player',
  training_id: 'training', evaluation_id: 'evaluation', training_date: '2026-08-05', overall_rating: 10, sport_adjustment: 3.5, history: [],
};
const assessment: PeriodicAssessment = {
  ...defaultBaselineRatings, technical_rating: 9, tactical_rating: 8, physical_rating: 8, mental_rating: 9,
  id: 'assessment', school_id: 'school', season_id: 'season', semester_kind: 'autumn', kind: 'periodic',
  player_id: 'player', category_id: 'category', evaluator_user_id: 'coach',
  period_start: '2026-08-03', period_end: '2026-08-31', evaluation_date: '2026-08-31',
  created_at: '2026-08-31T12:00:00Z', overall_rating: 1, notes: '',
};

test('Model C uses only preceding ability ratings and rounds halves upwards', () => {
  assert.deepEqual(Object.values(defaultBaselineRatings), [6, 6, 6, 6]);
  assert.equal(abilityMean(baseline), 6.5);
  assert.deepEqual(suggestTrainingRating('2026-08-04', baseline, [assessment]), { rating: 6, source: 'default', hasBaseline: false });
  assert.equal(suggestTrainingRating('2026-08-31', baseline, [assessment]).rating, 7);
  assert.equal(suggestTrainingRating('2026-09-01', baseline, [assessment]).rating, 9);
  assert.equal(suggestTrainingRating('2026-09-01', baseline, [{ ...assessment, kind: 'final' }, { ...assessment, kind: 'extraordinary' }]).rating, 7);
});

test('Reminder week, fortnight, calendar month and quarter ranges stay within the half-season', () => {
  assert.deepEqual(assessmentPeriods(autumn, 'monthly', []), [
    { period_start: '2026-08-03', period_end: '2026-08-31' },
    { period_start: '2026-09-01', period_end: '2026-09-30' },
    { period_start: '2026-10-01', period_end: '2026-10-19' },
  ]);
  assert.equal(assessmentPeriods(autumn, 'quarterly', []).length, 2);
  assert.equal(assessmentPeriods(autumn, 'weekly', [])[0].period_end, '2026-08-09');
  assert.equal(assessmentPeriods(autumn, 'fortnightly', [])[0].period_end, '2026-08-16');
  assert.equal(assessmentPeriods(autumn, 'semester', [])[0].period_end, autumn.end_date);
  assert.equal(assessmentPeriods(autumn, 'training', ['2026-08-05', '2026-08-05', '2026-12-01']).length, 1);
  assert.deepEqual(assessmentPeriods(autumn, 'on_demand', []), []);
});
