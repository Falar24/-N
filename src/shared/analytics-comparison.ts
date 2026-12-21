import type { AnalyticsDetails, AnalyticsEvaluationPoint, AnalyticsEvaluationSource } from './analytics.ts';
import { abilityFields } from './scoring.ts';
import { abilityMean } from './periodic-evaluation.ts';
import type { AbilityRatings } from './semester.ts';
import type { AnalyticsOverview } from './types.ts';

export const followUps = ['selected', 'latest', 'average', 'final'] as const;
export type FollowUp = typeof followUps[number];

export function averageAbilities(records: AbilityRatings[]): AbilityRatings | null {
  records = records.filter(record => record?.technical_rating != null);
  if (!records.length) return null;
  return Object.fromEntries(abilityFields.map((key) => [key, records.reduce((sum, item) => sum + item[key], 0) / records.length])) as AbilityRatings;
}

export function pairedAbilities(details: AnalyticsDetails, mode: FollowUp, selectedId?: string) {
  const references = new Map(details.baseline_references.map((item) => [referenceKey(item), item]));
  const byPlayer = new Map<string, { reference: AnalyticsEvaluationPoint; latest: AnalyticsEvaluationPoint; records: AnalyticsEvaluationPoint[] }>();
  for (const point of details.evaluations) {
    if (point.source !== (mode === 'final' ? 'final' : 'periodic') || (mode === 'selected' && point.id !== selectedId)) continue;
    const reference = references.get(referenceKey(point));
    if (!reference || reference.id === point.id || reference.date > point.date) continue;
    const previous = byPlayer.get(point.player_id);
    const sameSemester = previous && referenceKey(previous.latest) === referenceKey(point);
    byPlayer.set(point.player_id, { reference, latest: point, records: sameSemester ? [...previous.records, point] : [point] });
  }
  return new Map([...byPlayer].map(([id, { reference, latest, records }]) => {
    const followUp = mode === 'average' ? averageAbilities(records.map((item) => item.ratings))! : latest.ratings;
    return [id, { baseline: reference.ratings, followUp, baselineDate: reference.date, date: latest.date,
      count: mode === 'average' ? records.length : 1, change: abilityMean(followUp) - abilityMean(reference.ratings) }];
  }));
}

function referenceKey(item: AnalyticsEvaluationPoint) {
  return `${item.player_id}:${item.season_id}:${item.semester}`;
}

export function summarizePaired(pairs: ReturnType<typeof pairedAbilities>, ids?: Set<string>) {
  const paired = [...pairs].filter(([id]) => !ids || ids.has(id)).map(([, item]) => item);
  const baseline = averageAbilities(paired.map((item) => item.baseline));
  const followUp = averageAbilities(paired.map((item) => item.followUp));
  return {
    baseline, followUp, count: paired.length, records: paired.reduce((sum, item) => sum + item.count, 0),
    improved: paired.filter((item) => item.change > 1e-8).length,
    unchanged: paired.filter((item) => Math.abs(item.change) <= 1e-8).length,
    declined: paired.filter((item) => item.change < -1e-8).length,
    progress: baseline && followUp ? abilityMean(followUp) - abilityMean(baseline) : null,
  };
}

export function inclusiveDays(from?: string, to?: string) {
  return from && to && from <= to ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : null;
}

export function compareValues(a: number | null, b: number | null, unit: '' | '%' | 'min' | '/10') {
  if (a === null || b === null) return { difference: null, relative: null };
  return { difference: b - a, relative: (unit === '' || unit === 'min') && a > 0 ? (b - a) * 100 / a : null };
}

export function analyticsMetrics(overview: AnalyticsOverview, source: AnalyticsEvaluationSource, cohort?: Set<string>) {
  const { details, summary } = overview;
  const { dashboard, matches, attendance_quality: quality } = details;
  const points = details.evaluations.filter((item) => item.source === source && (!cohort || cohort.has(item.player_id)));
  const byPlayer = new Map<string, AbilityRatings[]>();
  for (const point of points) {
    if (point.ratings.technical_rating == null) continue;
    const ratings = byPlayer.get(point.player_id) ?? [];
    ratings.push(point.ratings);
    byPlayer.set(point.player_id, ratings);
  }
  const abilities = averageAbilities([...byPlayer.values()].map((ratings) => averageAbilities(ratings)!));
  const paired = summarizePaired(pairedAbilities(details, source === 'final' ? 'final' : 'latest'), cohort);
  const days = inclusiveDays(dashboard.period.dateFrom, dashboard.period.dateTo);
  const totals = (key: 'minutes_played' | 'goals' | 'assists') => {
    const values = [matches.regular.player_stats[key], matches.tournament.player_stats[key]];
    return values.some((item) => item.count) ? values.reduce((sum, item) => sum + (item.total ?? 0), 0) : null;
  };
  return {
    players: summary.total_players, trainings: details.training.completed, duration: details.training.total_minutes,
    attendance: summary.attendance_rate, coverage: quality.explicit_coverage,
    sport: dashboard.scores.sport, discipline: dashboard.scores.discipline, final: dashboard.scores.final,
    technical: abilities?.technical_rating ?? null, tactical: abilities?.tactical_rating ?? null,
    physical: abilities?.physical_rating ?? null, mental: abilities?.mental_rating ?? null,
    progress: paired.progress, matches: matches.regular.fixtures, fixtures: matches.tournament.fixtures,
    tournaments: details.tournaments.length, completedMatches: summary.completed_match_count,
    completedTournaments: details.tournaments.filter((item) => item.status === 'completed').length, appearances: matches.regular.appearances + matches.tournament.appearances +
      dashboard.rows.reduce((total, row) => total + (row.tournamentEventsPlayed ?? 0), 0),
    minutes: totals('minutes_played'), goals: totals('goals'), assists: totals('assists'),
    plans: details.development_goals.length, achieved: summary.achieved_plans_count, days,
    weekly: days ? details.training.completed * 7 / days : null,
    records: points.length, abilityPlayers: byPlayer.size, paired: paired.count,
    sportRecords: dashboard.scores.sportCount, disciplineRecords: dashboard.scores.disciplineCount,
    finalRecords: dashboard.scores.finalCount, attendanceRecords: quality.known,
  };
}
