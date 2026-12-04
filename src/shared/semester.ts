import { abilityFields, isSportsRating, type scoreEvent, type summarizeEventScores } from './scoring.ts';
import type { PlayerEvaluationWithDetails } from './types.ts';

export const semesterKinds = ['autumn', 'spring'] as const;
export type SemesterKind = typeof semesterKinds[number];
export type AbilityRatings = Record<typeof abilityFields[number], number>;

export interface SeasonSemester {
  school_id: string;
  season_id: string;
  kind: SemesterKind;
  start_date: string;
  end_date: string;
}

export interface BaselineCorrection {
  previous: AbilityRatings;
  ratings: AbilityRatings;
  reason: string;
  changed_by: string;
  changed_at: string;
}

export interface SemesterBaseline extends AbilityRatings {
  school_id: string;
  season_id: string;
  kind: SemesterKind;
  player_id: string;
  category_id: string;
  training_id: string;
  evaluation_id: string;
  training_date: string;
  overall_rating: number;
  sport_adjustment: number;
  history: BaselineCorrection[];
}

export function readAbilityRatings(input: Record<string, unknown> | null | undefined): AbilityRatings | null {
  if (!input || !abilityFields.every((field) => isSportsRating(input[field]))) return null;
  const [technical_rating, tactical_rating, physical_rating, mental_rating] = abilityFields.map((field) => Number(input[field]));
  return { technical_rating, tactical_rating, physical_rating, mental_rating };
}

export function semesterOnDate(semesters: SeasonSemester[], date: string) {
  return semesters.find((semester) => semester.start_date <= date && date <= semester.end_date) ?? null;
}

export function rangesOverlap(a: SeasonSemester, b: SeasonSemester) {
  return a.start_date <= b.end_date && b.start_date <= a.end_date;
}

export function pickAbilityRatings({ technical_rating, tactical_rating, physical_rating, mental_rating }: AbilityRatings) {
  return { technical_rating, tactical_rating, physical_rating, mental_rating };
}

export interface TrainingEvaluationEditor {
  semester: SeasonSemester | null;
  canCorrect: boolean;
  players: {
    id: string;
    name: string;
    present: boolean;
    evaluation: PlayerEvaluationWithDetails | null;
    baseline: SemesterBaseline | null;
    scores: ReturnType<typeof scoreEvent>;
  }[];
}

export interface SemesterProgress {
  semester: SeasonSemester;
  baseline: SemesterBaseline;
  averageAbilities: AbilityRatings | null;
  latest: (AbilityRatings & { date: string; overall_rating: number }) | null;
  summary: ReturnType<typeof summarizeEventScores>;
  count: number;
}
