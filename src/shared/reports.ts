import type { AbilityRatings } from './semester.ts';
import type { AnalyticsDateRange, AnalyticsEvaluationSource } from './analytics.ts';
import type { SemesterKind } from './semester.ts';
import type { ReportPreview, TrainingStatus } from './types.ts';
import type { ScoringEventType } from './scoring.ts';

export type ReportPeriod =
  | { kind: 'week' | 'month' | 'quarter' | 'calendarHalf' | 'year'; anchor: string }
  | { kind: 'semester'; seasonId: string; semester: SemesterKind }
  | { kind: 'season'; seasonId: string }
  | { kind: 'custom'; range: AnalyticsDateRange }
  | { kind: 'all' };
export type ReportPeriodSelection = ReportPeriod | { kind: 'comparison'; a: ReportPeriod; b: ReportPeriod };

export interface ReportDocument extends ReportPreview {
  subject: { schoolId: string; categoryId?: string };
  filters: AnalyticsDateRange & { seasonId?: string; timeZone: 'Europe/Zagreb' };
  sections: ReportSection[];
  revision: string;
}

export interface ReportSection {
  id: string;
  title: string;
  columns: string[];
  rows: ReportPreview['rows'];
  recordCount: number;
  denominator?: number | null;
  coverage?: number | null;
  methodology?: string;
}

export interface ReportPlayerFacts {
  name: string;
  category: string;
  season: string;
  roster: { first_name: string; last_name: string; position: string; foot: string; status: string; category: string; season: string } | null;
  attendance: { known: number; present: number; late: number; excused: number; absent: number; unclassified: number; unknown: number;
    rate: number | null; sport: number | null; rated: number; expected: number | null; coverage: number | null };
  scores: { sport: number | null; final: number | null; discipline: number | null; counts: number[] };
  scoringByEvent: Record<ScoringEventType, ReportPlayerFacts['scores']>;
  evaluations: { source: AnalyticsEvaluationSource; count: number; ratings: (number | null)[]; base: number | null;
    adjustment: number | null; overall: number | null; positive: number | null; negative: number | null }[];
  activePlans: number;
  achievedPlans: number;
  matches: { appearances: number; starts: number; minutes: number | null; goals: number | null; assists: number | null;
    yellow: number | null; red: number | null; counts: number[] }[];
}

export const parentReportSections = ['profile', 'attendanceSummary', 'scoring', 'parentDiscipline', 'abilities', 'progress', 'parentMatches', 'matchAssessments', 'tournamentAssessments'] as const;

export const reportTemplates = {
  parent: parentReportSections,
  player: ['profile', 'history', 'attendance', 'scoring', 'abilities', 'progress', 'regular', 'tournaments', 'tournamentMatches', 'goals'],
  category: ['overview', 'training', 'attendance', 'scoring', 'progress', 'results', 'players'],
  school: ['overview', 'categories', 'training', 'attendance', 'results'],
  training: ['training', 'sessions', 'topics', 'trainingScores'],
  attendance: ['attendance', 'attendanceSummary'],
  discipline: ['scoring', 'discipline'],
  abilities: ['abilities', 'abilitySources'],
  development: ['abilities', 'progress', 'goals'],
  matches: ['regularResults', 'fixtures', 'regular', 'matchAssessments'],
  tournaments: ['tournamentResults', 'tournaments', 'tournamentFixtures', 'tournamentMatches', 'tournamentAssessments'],
  comparison: ['comparison'],
  roster: ['roster'],
} as const;
export type ReportTemplate = keyof typeof reportTemplates;
export type ReportSectionId = typeof reportTemplates[ReportTemplate][number];
export type ReportPeriodKind = 'day' | 'week' | 'month' | 'quarter' | 'semester' | 'half_year' | 'season' | 'year' | 'custom' | 'all';
export interface ReportPeriodInput {
  kind: ReportPeriodKind;
  anchor?: string;
  semester?: SemesterKind;
  seasonId?: string;
  from?: string;
  to?: string;
}
export interface ReportLayout {
  orientation: 'portrait' | 'landscape';
  density: 'standard' | 'compact';
  showLogo: boolean;
}

export const defaultReportLayout: ReportLayout = { orientation: 'portrait', density: 'standard', showLogo: true };

export interface ReportConfiguration {
  template: ReportTemplate;
  language: 'hr' | 'en';
  schoolId?: string;
  seasonId?: string;
  categoryId?: string;
  playerId?: string;
  tournamentId?: string;
  trainingStatus?: TrainingStatus;
  source?: AnalyticsEvaluationSource;
  periods: ReportPeriodInput[];
  sections: ReportSectionId[];
  tables: boolean;
  charts: boolean;
  layout?: ReportLayout;
  title: string;
  conclusion: string;
  recommendations: string;
}

export interface MatchResultSeries {
  label: string;
  known: number;
  fixtures: number;
  outcomes: { label: string; count: number | null; percentage: number | null }[];
  goals: { label: string; count: number | null }[];
}

export type ReportChart =
  | { kind: 'radar'; labels: string[]; ratings: { label: string; values: AbilityRatings | null }[] }
  | { kind: 'matchResults'; series: MatchResultSeries[] }
  | { kind: 'bars'; values: { label: string; count: number }[] }
  | { kind: 'trend'; labels: string[]; limit: number; unit: string; series: { label: string; values: (number | null)[]; counts: number[] }[] };

export interface GeneratedReport {
  template: ReportTemplate;
  title: string;
  templateLabel: string;
  school: string;
  logo: string | null;
  layout: ReportLayout;
  language: 'hr' | 'en';
  author: string;
  generatedAt: string;
  subject: string;
  season: string;
  periods: { from: string | null; to: string | null }[];
  sections: (ReportSection & { chart?: ReportChart; showTable: boolean; showChart: boolean })[];
  conclusion: string;
  recommendations: string;
  revision: string;
}
