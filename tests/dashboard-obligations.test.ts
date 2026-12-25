import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardObligations } from '../src/server/dashboard-obligations.ts';
import { calendarEnd, dashboardCalendar, emptyDashboardOperations, ended } from '../src/server/dashboard-operations-data.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { evaluationFrequencies } from '../src/shared/periodic-evaluation.ts';
import { getTodayInZagreb } from '../src/shared/training-dates.ts';

const today = '2026-12-10';
const now = new Date('2026-12-10T12:00:00Z');

function fixture() {
  const store = createSeededStore();
  const data = emptyDashboardOperations();
  const training = store.trainingSessions.get('train-demo-a-26-u11-1')!;
  const category = store.categories.get(training.category_id)!;
  const { school_id, category_id, season_id } = training;
  const scope = { school_id, category_id, season_id };
  const id = 'present-player';
  const absent = 'absent-player';
  const player = { id, category_id, joined_date: '2026-10-01', status: 'active' as const };
  data.categories.push(category);
  data.players.push(player, { ...player, id: absent });
  data.history.push(...[id, absent].map((player_id) => ({ ...scope, player_id, valid_from: player.joined_date, valid_to: null })));
  data.semesters.push({ school_id, season_id, kind: 'autumn', start_date: '2026-08-01', end_date: '2027-01-31' });
  data.trainings.push({ ...training, id: 'held', session_date: today, start_time: '10:00', end_time: '11:00', status: 'completed' });
  const result = () => dashboardObligations(data, today, now);
  return { data, scope, id, absent, result, category, store };
}

test('held, future, unfinished and stale scheduled trainings classify conservatively and close on saved attendance and ratings', () => {
  const { data, scope, id, absent, result } = fixture();
  const held = data.trainings[0];
  data.trainings.push(
    { ...held, id: 'future', session_date: '2026-12-11' },
    { ...held, id: 'unfinished', end_time: '15:00' },
    { ...held, id: 'cancelled', status: 'cancelled' },
    { ...held, id: 'stale', status: 'scheduled' },
  );
  const initial = result().obligations;
  assert.equal(initial.find((item) => item.type === 'ATTENDANCE')?.expected, 2);
  assert.deepEqual(initial.filter((item) => 'trainingId' in item.context).map((item) => [item.type, item.status, item.context.trainingId]),
    [['ATTENDANCE', 'INCOMPLETE', 'held'], ['TRAINING_STATUS', 'INCOMPLETE', 'stale']]);
  const discipline = { ...scope, event_type: 'training' as const, event_id: 'held', expected: true };
  data.discipline.push({ ...discipline, player_id: id, status: 'late_unexcused' }, { ...discipline, player_id: absent, status: null });
  const partial = result().obligations.find((item) => item.type === 'ATTENDANCE')!;
  assert.deepEqual([partial.status, partial.expected, partial.completed, partial.affectedPlayers], ['INCOMPLETE', 2, 1, 1]);
  data.discipline[1].status = 'absent_excused';
  assert.equal(result().obligations.some((item) => item.type === 'ATTENDANCE'), false);
  assert.equal(result().obligations.find((item) => item.type === 'TRAINING_RATING')?.expected, 1);
  data.discipline[1].status = 'absent_unexcused';
  assert.equal(result().obligations.find((item) => item.type === 'TRAINING_RATING')?.expected, 1);
  data.attendance.push({ ...scope, player_id: id, training_session_id: 'held', status: 'late', training_rating: 8 });
  assert.equal(result().obligations.some((item) => item.type === 'TRAINING_RATING'), false);
  data.attendance[0].training_rating = null;
  data.evaluations.push({ ...scope, player_id: id, training_id: 'held' });
  assert.equal(result().obligations.some((item) => item.type === 'TRAINING_RATING'), false);
  assert.equal(result().obligations.find((item) => item.type === 'BASELINE')?.expected, 1);
  data.baselines.push({ ...scope, player_id: id, kind: 'autumn' });
  assert.equal(result().obligations.some((item) => item.type === 'BASELINE'), false);
});

test('assessment obligations honor all frequencies, training-day deduplication, confirmed periods and membership changes', () => {
  const { data, scope, id, result, category } = fixture();
  const { season_id } = scope;
  const held = data.trainings[0];
  data.trainings.push({ ...held, id: 'second', start_time: '11:00', end_time: '12:00' },
    { ...held, id: 'old', session_date: '2026-12-01' });
  for (const training_session_id of ['held', 'second', 'old']) data.attendance.push({
    ...scope, player_id: id, training_session_id, status: 'present', training_rating: 7,
  });
  const oldPeriod = { ...scope, player_id: id, kind: 'periodic' as const, semester_kind: 'autumn' as const,
    period_start: '2026-10-01', period_end: '2026-10-17' };
  data.periodic.push(oldPeriod, { ...oldPeriod, kind: 'extraordinary' });
  for (const frequency of evaluationFrequencies) {
    data.frequencies.set(category.id, frequency);
    const periodic = result().obligations.filter((item) => item.type === 'PERIODIC');
    if (frequency === 'on_demand') assert.equal(periodic.length, 0);
    else assert.ok(periodic.length > 0, frequency);
    assert.ok(periodic.every((item) => item.status === 'UPCOMING' && item.dueDate! >= today), frequency);
    if (frequency === 'training') assert.deepEqual(periodic.map((item) => item.dueDate), [today]);
  }
  data.frequencies.set(category.id, 'training');
  const current = result().obligations.find((item) => item.type === 'PERIODIC')!;
  data.periodic.push({ ...oldPeriod, ...current.context.period! });
  assert.equal(result().obligations.some((item) => item.type === 'PERIODIC'), false);

  const other = { ...category, id: 'other' };
  data.categories.push(other);
  data.players[0].category_id = other.id;
  data.history[0].valid_to = '2026-12-09';
  data.history.push({ ...data.history[0], category_id: other.id, valid_from: today, valid_to: null });
  const transferred = result().obligations;
  assert.ok(!transferred.some((item) => item.type === 'BASELINE'));
  assert.ok(!transferred.some((item) => item.type === 'PERIODIC' && item.context.categoryId === other.id && item.context.period?.period_start === '2026-12-01'));

  data.semesters[0].end_date = '2026-12-09';
  assert.ok(result().obligations.some((item) => item.type === 'FINAL' && item.status === 'INCOMPLETE'));
  data.periodic.push({ ...oldPeriod, kind: 'final', season_id, player_id: data.players[1].id });
  assert.ok(!result().obligations.some((item) => item.type === 'FINAL' && item.context.categoryId === category.id));
});

test('match and tournament obligations use results and proven participation; calendar contains linked multiday fixtures', () => {
  const { data, scope, id, store, result } = fixture();
  const match = store.matches.get('match-demo-a-26-u11-1')!;
  const tournament = { ...scope, id: 'cup', name: 'Synthetic cup', location: '', status: 'completed' as const,
    start_date: '2026-12-09', end_date: today };
  data.tournaments.push(tournament);
  data.matches.push({ ...match, id: 'round', match_date: today, kickoff_time: '10:00', goals_for: 2, goals_against: 2, tournament_id: 'cup' },
    { ...match, id: 'missing', match_date: today, kickoff_time: '10:00', goals_for: null },
    { ...match, id: 'shootout', match_date: today, kickoff_time: '10:00', penalties_for: 4, penalties_against: null });
  const missing = () => result().obligations.filter((item) => item.type === 'MATCH_RESULT');
  assert.deepEqual(missing().map((item) => item.context.matchId), ['missing', 'shootout']);
  assert.ok(missing().every((item) => item.status === 'INCOMPLETE'));
  const evaluation = () => result().obligations.find((item) => item.type === 'TOURNAMENT_EVALUATION');
  assert.equal(evaluation()?.expected, null);
  data.appearances.push({ ...scope, match_id: 'round', player_id: id, played: true });
  assert.equal(evaluation()?.expected, 1);
  data.matches[0].unavailable_records = ['MATCH_EVALUATION'];
  assert.equal(evaluation(), undefined);
  assert.equal(missing().length, 2);
  data.matches[0].unavailable_records = [];
  data.evaluations.push({ ...scope, player_id: id, tournament_id: 'cup' });
  assert.equal(evaluation(), undefined);
  const calendar = dashboardCalendar(data, result().evaluationEvents);
  assert.equal(calendar.filter((item) => item.id === 'tournament:cup').length, 1);
  assert.deepEqual(calendar.filter((item) => item.type === 'TOURNAMENT_MATCH').map((item) => item.context.tournamentId), ['cup']);
  assert.equal(calendar.find((item) => item.type === 'TOURNAMENT')?.startTime, null);
  assert.equal(calendar.find((item) => item.type === 'TOURNAMENT')?.location, null);
  assert.equal(calendar.find((item) => item.type === 'TOURNAMENT')?.endDate, today);
});

test('only active unfinished goals with valid dates are open; Zagreb calendar includes its first day across clock changes', () => {
  const { data, scope, id, result } = fixture();
  const goal = { ...scope, title: 'Synthetic goal', player_id: id, status: 'active' as const, progress_percent: 20 };
  for (const [id, target_date] of [['overdue', '2026-12-09'], ['today', today], ['near', '2026-12-17'],
    ['far', '2026-12-18'], ['invalid', '2026-02-29']]) data.plans.push({ ...goal, id, target_date });
  data.plans.push({ ...goal, id: 'closed', target_date: today, status: 'achieved' },
    { ...goal, id: 'finished', target_date: today, progress_percent: 100 });
  const goals = () => result().obligations.filter((item) => item.type === 'DEVELOPMENT_GOAL');
  assert.deepEqual(goals().map((item) => [item.context.developmentPlanId, item.status]), [
    ['overdue', 'OVERDUE'], ['today', 'UPCOMING'], ['near', 'UPCOMING'],
  ]);
  data.plans[0].status = 'achieved';
  assert.ok(!goals().some((item) => item.context.developmentPlanId === 'overdue'));
  assert.equal(calendarEnd('2026-12-31', '7'), '2027-01-06');
  assert.equal(calendarEnd('2027-02-28', '30'), '2027-03-29');
  assert.equal(calendarEnd('2027-02-28', 'today'), '2027-02-28');
  assert.equal(getTodayInZagreb(new Date('2026-03-29T22:01:00Z')), '2026-03-30');
  assert.equal(getTodayInZagreb(new Date('2026-10-25T22:01:00Z')), '2026-10-25');
  assert.equal(ended(today, '12:59', today, now), true);
  assert.equal(ended(today, '13:01', today, now), false);
  assert.equal(ended(today, '', today, now), false);
});

test('historical availability is explicit and independent of time, attendance, baseline and later scores', () => {
  const { data, scope, id, absent, result } = fixture();
  const training = data.trainings[0];
  Object.assign(training, { title: 'Povijesni trening', start_time: null, end_time: null, session_date: '2026-12-09' });
  const pending = () => result().obligations.filter(row => row.context.trainingId === training.id).map(row => row.type);
  data.attendance.push({ ...scope, training_session_id: training.id, player_id: id, status: 'present', training_rating: null });
  assert.deepEqual(pending().sort(), ['ATTENDANCE', 'BASELINE', 'TRAINING_RATING']);
  training.unavailable_records = ['TRAINING_RATING'];
  assert.deepEqual(pending().sort(), ['ATTENDANCE', 'BASELINE']);
  data.attendance.push({ ...scope, training_session_id: training.id, player_id: absent, status: 'absent', training_rating: null });
  training.unavailable_records.push('BASELINE');
  assert.deepEqual(pending(), []);
  assert.equal(dashboardObligations(data, today, now, 'summary').byType.TRAINING_RATING, undefined);
  data.attendance[0].training_rating = 9;
  training.unavailable_records = ['BASELINE'];
  assert.deepEqual(pending(), []);
});

test('team tournament tasks follow actual roster appearances and saved scores, independently of legacy matches', () => {
  const { data, scope, id, absent, result } = fixture();
  const members = [id, absent].map(player_id => ({ player_id, team_id: 'a', played: true, invited: true, rating: null as number | null }));
  data.tournaments.push({ ...scope, id: 'cup', name: 'Cup', location: '', status: 'completed',
    start_date: today, end_date: today, teams: [{ id: 'a', name: 'A', placement: null }], members });
  const task = () => result().obligations.find(item => item.type === 'TOURNAMENT_EVALUATION');
  assert.equal(task()?.affectedPlayers, 2);
  data.tournaments[0].unavailable_records = ['TOURNAMENT_EVALUATION'];
  assert.equal(task(), undefined);
  members[0].rating = 7;
  data.tournaments[0].unavailable_records = [];
  assert.equal(task()?.affectedPlayers, 1);
  members[1].rating = 8;
  assert.equal(task(), undefined);
});
