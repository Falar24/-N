export const competitionTypes = ['league', 'cup', 'friendly', 'other'] as const;
export const tournamentStages = ['group', 'playoff', 'round_of_16', 'quarterfinal', 'semifinal', 'third_place', 'final', 'placement'] as const;
export const tournamentStatuses = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;

export interface Tournament {
  id: string;
  school_id: string;
  category_id: string;
  season_id: string;
  name: string;
  organizer: string;
  location: string;
  start_date: string;
  end_date: string;
  participant_count: number;
  duration_minutes: number;
  placement: number | null;
  status: typeof tournamentStatuses[number];
  notes: string;
  player_ids: string[];
}

export interface MatchEventFields {
  tournament_id?: string | null;
  competition_type?: typeof competitionTypes[number] | null;
  stage?: typeof tournamentStages[number] | null;
  duration_minutes?: number | null;
  penalties_for?: number | null;
  penalties_against?: number | null;
}

export interface EvaluationEventFields {
  training_id?: string | null;
  match_id?: string | null;
  tournament_id?: string | null;
}

export function evaluationSource(evaluation: EvaluationEventFields) {
  return evaluation.tournament_id ? 'tournament' : evaluation.match_id ? 'match' : evaluation.training_id ? 'training' : 'general';
}

export function matchOutcome(match: MatchEventFields & {
  goals_for: number | null;
  goals_against: number | null;
  status: string;
}) {
  if (match.status !== 'completed' || match.goals_for === null || match.goals_against === null) return null;
  const difference = match.goals_for - match.goals_against ||
    (match.penalties_for ?? 0) - (match.penalties_against ?? 0);
  return difference > 0 ? 'win' : difference < 0 ? 'loss' : 'draw';
}

export function summarizeMatchResults(matches: (Parameters<typeof matchOutcome>[0] & { id: string })[]) {
  const summary = { win: 0, draw: 0, loss: 0, scored: 0, conceded: 0 };
  const counted = new Set<string>();
  for (const match of matches) {
    const outcome = matchOutcome(match);
    if (!outcome || counted.has(match.id)) continue;
    counted.add(match.id);
    summary[outcome]++;
    summary.scored += match.goals_for ?? 0;
    summary.conceded += match.goals_against ?? 0;
  }
  return summary;
}

export const appearanceStats = ['minutes_played', 'goals', 'assists'] as const;
type AppearanceStat = typeof appearanceStats[number];

export function summarizeAppearances(appearances: ({
  played: boolean;
  unknown_stats?: AppearanceStat[];
} & Record<AppearanceStat, number>)[]) {
  const played = appearances.filter((item) => item.played);
  return Object.fromEntries(appearanceStats.map((field) => {
    const known = played.filter((item) => !item.unknown_stats?.includes(field));
    return [field, { total: known.reduce((sum, item) => sum + item[field], 0), count: known.length }];
  })) as Record<AppearanceStat, { total: number; count: number }>;
}
