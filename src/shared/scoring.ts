import { EVALUATION_REMARK_CATALOG, type EvaluationRemarkCode } from './types.ts';

export const ratingChoices = Array.from({ length: 10 }, (_, index) => index + 1);
export const abilityFields = ['technical_rating', 'tactical_rating', 'physical_rating', 'mental_rating'] as const;
export type RatingScale = 5 | 10;

export function isSportsRating(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10;
}

export function normalizedScore(value: number, scale: RatingScale = 5) {
  return scale === 5 ? 1 + (value - 1) * 9 / 4 : value;
}

export function normalizeEvaluation<T extends Record<typeof abilityFields[number] | 'overall_rating' | 'base_rating' | 'comment_adjustment', number> & { rating_scale?: RatingScale }>(record: T): T {
  if (record.rating_scale === 10) return record;
  return {
    ...record,
    rating_scale: 5,
    ...Object.fromEntries([...abilityFields, 'overall_rating', 'base_rating'].map((field) => [
      field, normalizedScore(record[field as keyof typeof record] as number),
    ])),
    comment_adjustment: record.comment_adjustment * 9 / 4,
  };
}

export function isDisciplinaryRemark(code: EvaluationRemarkCode) {
  return code === 'ATTITUDE_DISCIPLINE' || code === 'DISCIPLINE_FOCUS';
}

export function computeSportsScores(technical: number, tactical: number, physical: number, mental: number, tags: EvaluationRemarkCode[]) {
  const base_rating = (technical + tactical + physical + mental) / 4;
  const comment_adjustment = [...new Set(tags)].reduce((sum, code) => sum + EVALUATION_REMARK_CATALOG[code].weight, 0);
  return { base_rating, comment_adjustment, overall_rating: Math.min(10, Math.max(1, base_rating + comment_adjustment)) };
}

export const disciplineStatuses = ['on_time', 'late_excused', 'late_unexcused', 'absent_excused', 'absent_unexcused'] as const;
export type DisciplineStatus = typeof disciplineStatuses[number];
export const excusedAbsenceReasons = ['illness', 'injury', 'approved'] as const;
export type ExcusedAbsenceReason = typeof excusedAbsenceReasons[number];
export const scoringEventTypes = ['training', 'match', 'tournament'] as const;
export type ScoringEventType = typeof scoringEventTypes[number];

export interface ScoringRules {
  late_cap: number;
  late_deduction: number;
  absence_score: number;
  late_discipline: number;
}

export interface ScoringRuleVersion extends ScoringRules {
  id: string;
  school_id: string;
  effective_on: string;
  created_by: string;
}

export const defaultScoringRules: Readonly<ScoringRules> = {
  late_cap: 8, late_deduction: 1, absence_score: 0, late_discipline: 50,
};

export interface DisciplineChange {
  expected: boolean;
  status: DisciplineStatus | null;
  late_minutes: number | null;
  reason: string;
  reason_code?: ExcusedAbsenceReason | null;
  changed_by: string;
  changed_at: string;
}

export interface EventDiscipline extends DisciplineChange {
  school_id: string;
  category_id: string;
  season_id: string;
  player_id: string;
  event_type: ScoringEventType;
  event_id: string;
  event_date: string;
  rule_id: string | null;
  rules_pinned: boolean;
  history: DisciplineChange[];
}

export function scoreEvent(sportsScore: number | null, attendance?: Pick<EventDiscipline, 'status' | 'expected'>, rules: ScoringRules = defaultScoringRules) {
  switch (attendance?.status) {
    case 'on_time':
    case 'late_excused':
      return { sport: sportsScore, final: sportsScore, discipline: 100 };
    case 'late_unexcused':
      return {
        sport: sportsScore,
        final: sportsScore === null ? null : Math.max(1, Math.min(rules.late_cap, sportsScore - rules.late_deduction)),
        discipline: rules.late_discipline,
      };
    case 'absent_excused':
      return { sport: null, final: null, discipline: null };
    case 'absent_unexcused':
      return attendance.expected ? { sport: null, final: rules.absence_score, discipline: 0 }
        : { sport: null, final: null, discipline: null };
    default:
      return { sport: sportsScore, final: null, discipline: null };
  }
}

export function summarizeEventScores(events: { key: string; scores: ReturnType<typeof scoreEvent> }[]) {
  const unique = [...new Map(events.map((event) => [event.key, event.scores])).values()];
  function average(field: 'sport' | 'final' | 'discipline') {
    const values = unique.flatMap((score) => score[field] === null ? [] : [score[field]]);
    return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  }
  return { sport: average('sport'), final: average('final'), discipline: average('discipline') };
}
