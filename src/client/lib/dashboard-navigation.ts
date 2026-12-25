import type { AdvancedDashboard, AdvancedDashboardQuery, CalendarWindow, DashboardContext, DashboardEvent,
  DashboardObligation, ObligationStatus, ObligationType } from '../../shared/dashboard.ts';
import { UserRole } from '../../shared/types.ts';
import type { NavSection } from '../components/AppShell.tsx';

export interface NavigationContext extends Partial<DashboardContext> {
  obligation?: DashboardObligation;
  showObligations?: boolean;
  intent?: 'create' | 'createTournament' | 'ratings' | 'baseline' | 'periodic' | 'final' | 'tournamentEvaluation' | 'result' | 'roster';
  range?: NonNullable<AdvancedDashboard['period']>;
}

export type DashboardNavigate = (section: NavSection, context?: NavigationContext) => void;

export interface DashboardFilters {
  query: AdvancedDashboardQuery;
  window: CalendarWindow;
  status: ObligationStatus | '';
  type: ObligationType | '';
}

export const initialDashboardFilters: DashboardFilters = { query: { period: 'month' }, window: '7', status: '', type: '' };

export function dashboardDestination(item: DashboardEvent | DashboardObligation): [NavSection, NavigationContext] {
  const context = item.context;
  switch (item.type) {
    case 'ATTENDANCE': return ['attendance', 'expected' in item && item.expected === null ? { ...context, intent: 'roster' } : context];
    case 'TRAINING_RATING': return ['trainings', { ...context, intent: 'ratings' }];
    case 'BASELINE': return ['trainings', { ...context, intent: 'baseline' }];
    case 'TRAINING':
    case 'TRAINING_STATUS': return ['trainings', context];
    case 'PERIODIC': return ['performance', { ...context, intent: 'periodic' }];
    case 'FINAL': return ['performance', { ...context, intent: 'final' }];
    case 'DEVELOPMENT_GOAL': return ['development', context];
    case 'TOURNAMENT_EVALUATION': return ['matches', { ...context, intent: 'tournamentEvaluation' }];
    case 'MATCH_RESULT': return ['matches', { ...context, intent: 'result' }];
    default: return ['matches', context];
  }
}

export function dashboardActions(role: UserRole, hasCategories: boolean, context: NavigationContext) {
  type Action = [string, string, NavSection, NavigationContext?];
  if (role === UserRole.SUPERADMIN) return [
    ['Upravljanje školama', 'Manage schools', 'school'], ['Upravljanje korisnicima', 'Manage users', 'users'],
  ] satisfies Action[];
  if (role === UserRole.PARENT) return [];
  const write = role === UserRole.SCHOOL_ADMIN || role === UserRole.HEAD_COACH;
  const actions: Action[] = [
    ['Analitika', 'Analytics', 'analytics', context], ['Izvješća', 'Reports', 'reports', context],
  ];
  if (role === UserRole.SCHOOL_ADMIN) actions.unshift(['Upravljanje korisnicima', 'Manage users', 'users']);
  if (!hasCategories) return actions;
  actions.unshift(
    ['Unesi prisutnost', 'Record attendance', 'attendance', context],
    ['Unesi sportske ocjene', 'Record sports ratings', 'trainings', { ...context, intent: 'ratings' }],
    ['Periodična evaluacija', 'Periodic assessment', 'performance', { ...context, intent: 'periodic' }],
    ['Početna evaluacija', 'Baseline assessment', 'trainings', { ...context, intent: 'baseline' }],
    ['Završna evaluacija', 'Final assessment', 'performance', { ...context, intent: 'final' }],
    ['Individualni razvoj', 'Individual development', 'development', context],
  );
  if (write) actions.unshift(
    ['Novi trening', 'New training', 'trainings', { ...context, intent: 'create' }],
    ['Novi igrač', 'New player', 'players', { ...context, intent: 'create' }],
    ['Nova utakmica', 'New match', 'matches', { ...context, intent: 'create' }],
    ['Novi turnir', 'New tournament', 'matches', { ...context, intent: 'createTournament' }],
  );
  return actions;
}
