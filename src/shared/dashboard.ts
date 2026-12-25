import type { AssessmentPeriod } from './periodic-evaluation.ts';
import type { SemesterKind } from './semester.ts';
import type { AnalyticsOverview, Category, Season, UserRole } from './types.ts';

export const dashboardPeriods = ['day', 'week', 'month', 'semester', 'season', 'custom'] as const;
export type DashboardPeriod = typeof dashboardPeriods[number];
export type CalendarWindow = 'today' | '7' | '30';
export const obligationStatuses = ['UPCOMING', 'OVERDUE', 'INCOMPLETE'] as const;
export type ObligationStatus = typeof obligationStatuses[number];
export const obligationTypes = ['ATTENDANCE', 'TRAINING_STATUS', 'TRAINING_RATING', 'BASELINE', 'PERIODIC',
  'FINAL', 'MATCH_RESULT', 'TOURNAMENT_EVALUATION', 'DEVELOPMENT_GOAL'] as const;
export type ObligationType = typeof obligationTypes[number];

export interface DashboardScopeQuery { schoolId?: string; seasonId?: string; categoryId?: string }
export interface AdvancedDashboardQuery extends DashboardScopeQuery {
  period?: DashboardPeriod;
  semester?: SemesterKind;
  dateFrom?: string;
  dateTo?: string;
}
export interface DashboardCalendarQuery extends DashboardScopeQuery {
  window?: CalendarWindow;
  page?: number;
  limit?: number;
}
export interface TrainingAttendanceCoverage {
  outside?: number;
  expected: number | null;
  recorded: number;
}

export interface DashboardObligationsQuery extends DashboardScopeQuery {
  obligationId?: string;
  type?: ObligationType;
  status?: ObligationStatus;
  page?: number;
  limit?: number;
}

export interface DashboardContext {
  seasonId: string;
  categoryId: string;
  trainingId?: string;
  matchId?: string;
  tournamentId?: string;
  developmentPlanId?: string;
  playerId?: string;
  semester?: SemesterKind;
  period?: AssessmentPeriod;
}

export interface DashboardEvent {
  id: string;
  type: 'TRAINING' | 'MATCH' | 'TOURNAMENT' | 'TOURNAMENT_MATCH' | 'PERIODIC' | 'FINAL' | 'DEVELOPMENT_GOAL';
  title: string;
  date: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  status: string;
  context: DashboardContext;
}

export interface DashboardObligation {
  id: string;
  type: ObligationType;
  status: ObligationStatus;
  title: string;
  dueDate: string | null;
  expected: number | null;
  completed: number | null;
  affectedPlayers: number | null;
  evaluationPhase?: 'upcoming' | 'in_progress' | 'past';
  context: DashboardContext;
}

export interface DashboardPage<T> {
  today: string;
  page: number;
  limit: number;
  total: number;
  items: T[];
}

export interface DashboardGlobal {
  schools: { total: number; active: number; inactive: number; registered: number };
  users: { active: number; inactive: number; registered: number; byRole: Partial<Record<UserRole, number>> };
  activePlayers: number;
  activeCoaches: number;
  categories: number;
  completedTrainings: number;
  completedMatches: number;
}

type AnalyticsDetails = AnalyticsOverview['details'];
export interface DashboardHistory {
  training: AnalyticsDetails['training'];
  attendance: AnalyticsDetails['attendance_quality'] & { rate: number | null; present: number; late: number; excused: number };
  scores: AnalyticsDetails['dashboard']['scores'];
  matches: AnalyticsDetails['matches'];
  tournaments: number;
  activeGoals: number;
  progress: AnalyticsDetails['dashboard']['progression'];
  categories: { id: string; total: number; completed: number; scheduled: number; cancelled: number }[];
}

export interface AdvancedDashboard {
  role: UserRole;
  today: string;
  referenceTime: string;
  scope: { schoolId: string | null; categoryId: string | null; seasonId: string | null };
  categories: Pick<Category, 'id' | 'name' | 'season_id'>[];
  seasons: Pick<Season, 'id' | 'name' | 'start_date' | 'end_date' | 'is_current'>[];
  period: { kind: DashboardPeriod; from: string; to: string } | null;
  current: { activePlayers: number; injuredPlayers: number; activeCoaches: number; categories: number } | null;
  global: DashboardGlobal | null;
  history: DashboardHistory | null;
  methodology: {
    timeZone: 'Europe/Zagreb';
    bounds: 'inclusive';
    durationUnit: 'minutes';
    scoreScales: { sport: [1, 10]; final: [1, 10]; discipline: [0, 100] };
    attendanceDenominator: 'known_held_training_outcomes';
    coverageDenominator: 'explicitly_expected_records';
    progressBasis: 'confirmed_semester_baseline';
  };
  operations: {
    today: { total: number; items: DashboardEvent[] };
    next7Days: number;
    next30Days: number;
    obligations: Record<ObligationStatus, number>;
    byType: Partial<Record<ObligationType, number>>;
    byCategory: Record<string, number>;
  } | null;
}
