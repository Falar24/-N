import type { ReportPlayerFacts } from './reports.ts';
import type { AnalyticsStatistics, StatisticsSelection } from './analytics-statistics.ts';
import type { Tournament } from './match-events.ts';
import type { AssessmentKind } from './periodic-evaluation.ts';
import type { AbilityRatings, SemesterKind } from './semester.ts';
import { getPeriodDateRange, getTodayInZagreb } from './training-dates.ts';
import type { DevelopmentPlan, TrainingPeriodType } from './types.ts';

export interface AnalyticsDateRange {
  dateFrom?: string;
  dateTo?: string;
}

export interface AnalyticsScope extends AnalyticsDateRange {
  assignedCatIds: Set<string> | null;
  seasonId?: string;
  categoryId?: string;
  playerId?: string;
  reportFacts?: boolean;
  parentReport?: boolean;
  tournamentId?: string;
  trainingStatus?: import('./types.ts').TrainingStatus;
  statistics?: StatisticsSelection;
}

export interface AnalyticsPeriodComparison {
  primary: AnalyticsDateRange;
  comparison: AnalyticsDateRange;
}

export function analyticsCalendarRange(
  period: TrainingPeriodType | 'semester',
  options: NonNullable<Parameters<typeof getPeriodDateRange>[2]> & { semester?: { start_date: string; end_date: string } } = {},
  now = new Date()
): AnalyticsDateRange {
  if (period === 'semester') {
    return { dateFrom: options.semester?.start_date, dateTo: options.semester?.end_date };
  }
  const { dateFrom, dateTo } = getPeriodDateRange(period, getTodayInZagreb(now), options);
  return { dateFrom: dateFrom ?? undefined, dateTo: dateTo ?? undefined };
}

export function analyticsCalendarDate(timestamp: string): string {
  return timestamp.length === 10 ? timestamp : getTodayInZagreb(new Date(timestamp));
}

export type AnalyticsEvaluationSource = 'general' | 'baseline' | 'training' | 'match' | 'tournament' | AssessmentKind;

export interface AnalyticsEvaluationPoint {
  id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  date: string;
  source: AnalyticsEvaluationSource;
  semester: SemesterKind | null;
  ratings: AbilityRatings;
  overall: number;
}

export interface AnalyticsProgress {
  category_id: string;
  season_id: string;
  semester: SemesterKind;
  source: AnalyticsEvaluationSource;
  players: number;
  evaluations: number;
  change: AbilityRatings;
  average_ability_change: number;
}

export interface AnalyticsDetails {
  dashboard: AnalyticsDashboard;
  reportPlayers?: ReportPlayerFacts[];
  reportEvents?: {
    ratedTrainingCount: number;
    trainings: Pick<import('./types.ts').TrainingSession, 'title' | 'session_date' | 'focus_area' | 'status'>[];
    fixtures: Pick<import('./types.ts').MatchSession, 'opponent' | 'match_date' | 'stage' | 'status' | 'goals_for' | 'goals_against' | 'penalties_for' | 'penalties_against' | 'tournament_id'>[];
  };
  statistics?: AnalyticsStatistics;
  baseline_references: AnalyticsEvaluationPoint[];
  player_profile: AnalyticsPlayerProfile | null;
  period: AnalyticsDateRange;
  training: {
    scheduled: number;
    completed: number;
    cancelled: number;
    known_duration_count: number;
    total_minutes: number | null;
    average_minutes: number | null;
  };
  attendance_quality: {
    known: number;
    unknown: number;
    unexcused_absences: number;
    unclassified_absences: number;
    explicitly_expected: number | null;
    explicitly_expected_recorded: number;
    explicit_coverage: number | null;
  };
  scoring: Record<'training' | 'match' | 'tournament', {
    sport: number | null;
    discipline: number | null;
    final: number | null;
    sport_count: number;
    discipline_count: number;
    final_count: number;
  }>;
  evaluations: AnalyticsEvaluationPoint[];
  evaluation_sources: Partial<Record<AnalyticsEvaluationSource, {
    count: number;
    abilities: AbilityRatings;
    overall: number | null;
  }>>;
  progress: AnalyticsProgress[];
  matches: Record<'regular' | 'tournament', {
    fixtures: number;
    known_results: number;
    wins: number;
    draws: number;
    losses: number;
    goals_for: number | null;
    goals_against: number | null;
    appearances: number;
    player_stats: Record<'minutes_played' | 'goals' | 'assists', { total: number | null; count: number }>;
  }>;
  tournaments: (Pick<Tournament, 'id' | 'category_id' | 'season_id' | 'status' | 'start_date' | 'end_date' | 'placement' | 'name'> & { teams?: { id: string; name: string; placement: string | null; invited: number; played: number }[] })[];
  development_goals: Pick<DevelopmentPlan, 'id' | 'player_id' | 'category_id' | 'season_id' | 'status' | 'target_date' | 'progress_percent' | 'title'>[];
}

export interface AnalyticsPlayerOption {
  id: string;
  name: string;
  sortName?: string;
}

export interface AnalyticsDashboard {
  players: AnalyticsPlayerOption[];
  period: AnalyticsDateRange;
  trend: { date: string; held: number; attendance: number | null; known: number; sport: number | null; final: number | null; discipline: number | null; sportCount: number; finalCount: number; disciplineCount: number; trainingSport: number | null; trainingFinal: number | null; trainingSportCount: number; trainingFinalCount: number }[];
  focus: { key: string; count: number }[];
  topics: { key: string; count: number }[];
  absence_reasons: Record<string, number>;
  scores: { sport: number | null; final: number | null; discipline: number | null; sportCount: number; finalCount: number; disciplineCount: number };
  disciplines: Record<'training' | 'match' | 'tournament', {
    on_time: number; late_excused: number; late_unexcused: number; absent_excused: number; absent_unexcused: number;
    lateMinutes: number | null; averageLate: number | null; durationCount: number; deduction: number | null; paired: number;
  }>;
  shootouts: { regular: number; tournament: number };
  progression: { average: number | null; players: number; evaluations: number };
  rows: {
    id: string; name: string; sortName?: string; category_id: string; category: string; season: string;
    present: number | null; late: number | null; excused: number | null; absent: number | null; unknown: number | null;
    attendance: number | null; coverage: number | null;
    regular: number | null; tournament: number | null;
    tournamentInvites?: number | null; tournamentEventsPlayed?: number | null;
    minutes: number | null; goals: number | null; assists: number | null;
    minutesCount: number; goalsCount: number; assistsCount: number;
  }[];
}


export interface AnalyticsPlayerProfile extends AnalyticsPlayerOption {
  position: string;
  status: string;
  history: { category: string; season: string; from: string; to: string | null }[];
}
