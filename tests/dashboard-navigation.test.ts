import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardActions, dashboardDestination, initialDashboardFilters } from '../src/client/lib/dashboard-navigation.ts';
import { obligationTypes, type DashboardContext, type DashboardEvent, type DashboardObligation } from '../src/shared/dashboard.ts';
import { UserRole } from '../src/shared/types.ts';

const scope: DashboardContext = {
  categoryId: 'approved-category', seasonId: 'approved-season', trainingId: 'training', matchId: 'match',
  tournamentId: 'tournament', playerId: 'player', developmentPlanId: 'plan', semester: 'spring',
  period: { period_start: '2027-02-01', period_end: '2027-02-07' },
};

test('dashboard obligations open the intended module with the authorized record and assessment period', () => {
  const expected = {
    ATTENDANCE: ['attendance', undefined], TRAINING_STATUS: ['trainings', undefined],
    TRAINING_RATING: ['trainings', 'ratings'], BASELINE: ['trainings', 'baseline'],
    PERIODIC: ['performance', 'periodic'], FINAL: ['performance', 'final'],
    MATCH_RESULT: ['matches', 'result'], TOURNAMENT_EVALUATION: ['matches', 'tournamentEvaluation'],
    DEVELOPMENT_GOAL: ['development', undefined],
  } as const;
  for (const type of obligationTypes) {
    const item: DashboardObligation = {
      type, id: type, context: scope, status: 'INCOMPLETE', title: type, dueDate: null,
      affectedPlayers: null, expected: null, completed: 0,
    };
    const [section, context] = dashboardDestination(item);
    assert.deepEqual([section, context.intent], [...expected[type]]);
    const { intent, ...record } = context;
    assert.deepEqual(record, scope);
    assert.equal(item.status, 'INCOMPLETE');
  }
});

test('dashboard calendar links the exact fixture and preserves its parent tournament', () => {
  const event: DashboardEvent = { id: 'item', type: 'TOURNAMENT_MATCH', context: scope, date: '2027-02-03',
    endDate: null, startTime: null, endTime: null, location: null, status: 'scheduled', title: 'Synthetic fixture' };
  const expected = { TRAINING: 'trainings', MATCH: 'matches', TOURNAMENT: 'matches', TOURNAMENT_MATCH: 'matches',
    PERIODIC: 'performance', FINAL: 'performance', DEVELOPMENT_GOAL: 'development' } as const;
  for (const type of Object.keys(expected) as DashboardEvent['type'][]) {
    const [section, context] = dashboardDestination({ ...event, type });
    assert.equal(section, expected[type]);
    assert.equal(context.matchId, scope.matchId);
    assert.equal(context.tournamentId, scope.tournamentId);
  }
});

test('dashboard quick actions respect existing staff roles, available categories and the historical scope', () => {
  const range = { kind: 'custom' as const, from: '2027-02-01', to: '2027-02-07' };
  const context = { categoryId: scope.categoryId, seasonId: scope.seasonId, range };
  const destinations = (role: UserRole, categories: boolean) => dashboardActions(role, categories, context);
  assert.deepEqual(destinations(UserRole.SUPERADMIN, true).map((action) => action[2]), ['school', 'users']);
  assert.deepEqual(destinations(UserRole.PARENT, true), []);
  for (const role of [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH]) {
    const actions = destinations(role, true);
    for (const name of ['analytics', 'reports']) assert.deepEqual(actions.find((item) => item[2] === name)?.[3], context);
    assert.equal(actions.filter((item) => item[3]?.intent?.startsWith('create')).length, role === UserRole.ASSISTANT_COACH ? 0 : 4);
    assert.equal(actions.some((item) => item[2] === 'users'), role === UserRole.SCHOOL_ADMIN);
    assert.ok(destinations(role, false).every((item) => ['analytics', 'reports', 'users'].includes(item[2])));
  }
  assert.equal(initialDashboardFilters.query.period, 'month');
  assert.equal(initialDashboardFilters.window, '7');
});
