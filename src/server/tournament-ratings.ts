import type { Tournament } from '../shared/match-events.ts';
import type { PlayerEvaluation } from '../shared/types.ts';

// Read-only projection. The roster is the single source of truth for these scores.
// Legacy evaluation consumers require a four-ability shape. Leave unavailable fields null.
export function tournamentRatings(events: Tournament[]): PlayerEvaluation[] {
  return events.flatMap(event => event.status === 'cancelled' ? [] : (event.members ?? []).flatMap(m => {
    if (!m.played || m.rating == null) return [];
    return [{
      id: `roster:${event.id}:${m.player_id}`, school_id: event.school_id, category_id: event.category_id,
      season_id: event.season_id, player_id: m.player_id, tournament_id: event.id, evaluator_user_id: '',
      evaluation_date: event.end_date, period_label: event.name, rating_scale: 10,
      technical_rating: null, tactical_rating: null, physical_rating: null, mental_rating: null,
      overall_rating: m.rating, base_rating: m.rating, comment_adjustment: 0, remark_tags: [],
      strengths: '', improvement_areas: '', notes: '', is_demo: false,
      created_at: event.end_date, updated_at: event.end_date,
    } as unknown as PlayerEvaluation];
  }));
}
