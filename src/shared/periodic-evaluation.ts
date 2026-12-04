import { addDaysToIsoDate } from './training-dates.ts';
import { abilityFields } from './scoring.ts';
import type { AbilityRatings, SeasonSemester, SemesterBaseline, SemesterKind } from './semester.ts';

export const assessmentKinds = ['periodic', 'final', 'extraordinary'] as const;
export type AssessmentKind = typeof assessmentKinds[number];
export const evaluationFrequencies = ['training', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'semester', 'on_demand'] as const;
export type EvaluationFrequency = typeof evaluationFrequencies[number];

export const defaultBaselineRatings: Readonly<AbilityRatings> = {
  technical_rating: 6, tactical_rating: 6, physical_rating: 6, mental_rating: 6,
};

export interface AssessmentPeriod {
  period_start: string;
  period_end: string;
}

export interface PeriodicAssessment extends AssessmentPeriod, AbilityRatings {
  id: string;
  school_id: string;
  season_id: string;
  category_id: string;
  semester_kind: SemesterKind;
  kind: AssessmentKind;
  player_id: string;
  evaluation_date: string;
  evaluator_user_id: string;
  overall_rating: number;
  notes: string;
  created_at: string;
}

export interface TrainingRatingSuggestion {
  rating: number;
  source: 'periodic' | 'baseline' | 'default';
  hasBaseline: boolean;
}

export function abilityMean(ratings: AbilityRatings) {
  return abilityFields.reduce((total, field) => total + ratings[field], 0) / abilityFields.length;
}

export function suggestTrainingRating(date: string, baseline: SemesterBaseline | undefined, evaluations: PeriodicAssessment[]): TrainingRatingSuggestion {
  const precedingBaseline = baseline && baseline.training_date < date ? baseline : undefined;
  const precedingEvaluation = evaluations.filter((item) => item.kind === 'periodic' && item.evaluation_date < date)
    .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date) ||
      b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))[0];
  const source = precedingEvaluation ? 'periodic' : precedingBaseline ? 'baseline' : 'default';
  return {
    rating: Math.round(abilityMean(precedingEvaluation ?? precedingBaseline ?? defaultBaselineRatings)),
    source,
    hasBaseline: Boolean(precedingBaseline),
  };
}

export function assessmentPeriods(semester: SeasonSemester, frequency: EvaluationFrequency, trainingDates: string[]): AssessmentPeriod[] {
  const { start_date, end_date } = semester;
  if (frequency === 'on_demand') return [];
  if (frequency === 'semester') return [{ period_start: start_date, period_end: end_date }];
  if (frequency === 'training') {
    return [...new Set(trainingDates)].filter((date) => date >= start_date && date <= end_date).sort()
      .map((date) => ({ period_start: date, period_end: date }));
  }
  const periods: AssessmentPeriod[] = [];
  let start = start_date;
  while (start && start <= end_date) {
    let boundary: string;
    if (frequency === 'weekly' || frequency === 'fortnightly') {
      boundary = addDaysToIsoDate(start, frequency === 'weekly' ? 7 : 14);
    } else {
      const [year, month] = start.split('-').map(Number);
      const nextMonth = frequency === 'monthly' ? month : Math.ceil(month / 3) * 3;
      boundary = new Date(Date.UTC(year, nextMonth, 1)).toISOString().slice(0, 10);
    }
    const last = addDaysToIsoDate(boundary, -1);
    periods.push({ period_start: start, period_end: last < end_date ? last : end_date });
    start = boundary;
  }
  return periods;
}

export interface AssessmentRosterRow {
  id: string;
  name: string;
  baseline: SemesterBaseline | null;
  latest: PeriodicAssessment | null;
  saved: PeriodicAssessment | null;
  confirmed: boolean;
}

export interface AssessmentWorkspace {
  semesters: SeasonSemester[];
  semester: SeasonSemester | null;
  frequency: EvaluationFrequency;
  periods: (AssessmentPeriod & { completed: number; pending: number })[];
  today: string;
  selected?: AssessmentPeriod;
  roster: AssessmentRosterRow[];
  evaluations: PeriodicAssessment[];
}
