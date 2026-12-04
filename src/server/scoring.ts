import {
  defaultScoringRules, scoreEvent, summarizeEventScores,
  type EventDiscipline, type ScoringEventType, type ScoringRuleVersion,
} from '../shared/scoring.ts';
import { MatchStatus, ReportType, TrainingStatus, type Player, type ReportPreview } from '../shared/types.ts';
import type { AcademyRepository } from './db/repository.ts';

export async function getScoringEvent(repo: AcademyRepository, type: ScoringEventType, id: string) {
  switch (type) {
    case 'training': {
      const row = await repo.getTrainingById(id);
      return row && { ...row, date: row.session_date, name: row.title, cancelled: row.status === TrainingStatus.CANCELLED };
    }
    case 'match': {
      const row = await repo.getMatchById(id);
      return row && !row.tournament_id ? { ...row, date: row.match_date, name: row.opponent, cancelled: row.status === MatchStatus.CANCELLED } : null;
    }
    case 'tournament': {
      const row = await repo.getTournament(id);
      return row && { ...row, date: row.start_date, name: row.name, cancelled: row.status === 'cancelled' };
    }
  }
}

export function rulesForEvent(rules: ScoringRuleVersion[], eventDate: string, record?: Pick<EventDiscipline, 'rules_pinned' | 'rule_id'>) {
  if (record?.rules_pinned) return rules.find((rule) => rule.id === record.rule_id) ?? defaultScoringRules;
  return [...rules].filter((rule) => rule.effective_on <= eventDate)
    .sort((a, b) => b.effective_on.localeCompare(a.effective_on))[0] ?? defaultScoringRules;
}

export async function playerScoring(repo: AcademyRepository, player: Player, filters: {
  seasonId?: string; categoryIds?: Set<string>; from?: string; to?: string;
} = {}) {
  const [discipline, attendance, evaluations, rules] = await Promise.all([
    repo.listEventDiscipline(player.school_id, { playerId: player.id }),
    repo.getPlayerAttendanceHistory(player.id, player.school_id, filters.seasonId),
    repo.listPlayerEvaluations(player.id, player.school_id),
    repo.listScoringRules(player.school_id),
  ]);
  const inputs = new Map<string, { eventType: ScoringEventType; eventId: string; sport: number | null; record?: EventDiscipline; legacyAbsence?: boolean }>();
  for (const item of attendance) {
    inputs.set(`training:${item.training_session_id}`, {
      eventType: 'training', eventId: item.training_session_id, sport: item.training_rating,
      legacyAbsence: item.status === 'absent' || item.status === 'excused',
    });
  }
  for (const evaluation of [...evaluations].sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id))) {
    const eventType = evaluation.training_id ? 'training' : evaluation.match_id ? 'match' : 'tournament';
    const eventId = evaluation.training_id ?? evaluation.match_id ?? evaluation.tournament_id;
    if (eventId) {
      const key = `${eventType}:${eventId}`;
      inputs.set(key, { ...inputs.get(key), eventType, eventId, sport: evaluation.overall_rating });
    }
  }
  for (const record of discipline) {
    const key = `${record.event_type}:${record.event_id}`;
    inputs.set(key, { ...inputs.get(key), eventType: record.event_type, eventId: record.event_id, sport: inputs.get(key)?.sport ?? null, record });
  }
  const events = (await Promise.all([...inputs].map(async ([key, input]) => {
    const event = await getScoringEvent(repo, input.eventType, input.eventId);
    if (!event || event.school_id !== player.school_id || event.cancelled ||
        (filters.categoryIds && !filters.categoryIds.has(event.category_id)) ||
        (filters.seasonId && filters.seasonId !== event.season_id) ||
        (filters.from && event.date < filters.from) || (filters.to && event.date > filters.to)) return null;
    const record = input.record;
    const selectedRules = rulesForEvent(rules, event.date, record);
    const scores = scoreEvent(input.legacyAbsence && !record?.status ? null : input.sport, record, selectedRules);
    return {
      key, event_type: input.eventType, event_id: input.eventId, name: event.name, date: event.date, season_id: event.season_id,
      status: record?.status ?? null, scores,
      deduction: scores.sport !== null && scores.final !== null ? scores.sport - scores.final : null,
      absence_contribution: record?.status === 'absent_unexcused' ? scores.final : null,
      reason: record?.reason ?? '',
    };
  }))).filter((event) => event !== null).sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  return { events, summary: summarizeEventScores(events) };
}

export async function buildScoringReport(repo: AcademyRepository, schoolId: string, filters: {
  language: 'hr' | 'en'; assignedCatIds: Set<string> | null; seasonId?: string;
  categoryId?: string; dateFrom?: string; dateTo?: string; periodLabel?: string;
}): Promise<ReportPreview> {
  const { language, assignedCatIds, seasonId, categoryId, dateFrom, dateTo, periodLabel } = filters;
  const [school, players, season, category] = await Promise.all([
    repo.getSchoolById(schoolId), repo.listPlayers(schoolId, { assignedCatIds, categoryId, seasonId }),
    seasonId ? repo.getSeasonById(seasonId) : null, categoryId ? repo.getCategoryById(categoryId) : null,
  ]);
  const format = (score: number | null) => score === null ? '—' : score.toFixed(2);
  const rows = [];
  for (const player of players) {
    const { summary } = await playerScoring(repo, player, {
      seasonId, categoryIds: categoryId ? new Set([categoryId]) : assignedCatIds ?? undefined,
      from: dateFrom, to: dateTo,
    });
    rows.push([`${player.first_name} ${player.last_name}`, format(summary.sport), format(summary.final), format(summary.discipline)]);
  }
  return {
    type: ReportType.SCORING, generated_at: new Date().toISOString(), school_name: school?.name ?? '',
    season_label: season?.name ?? (language === 'hr' ? 'Sve sezone' : 'All seasons'),
    category_label: category?.name ?? (language === 'hr' ? 'Sve kategorije' : 'All categories'),
    period_label: periodLabel,
    columns: language === 'hr'
      ? ['Igrač', 'Sportski prosjek /10', 'Konačni prosjek /10', 'Disciplina %']
      : ['Player', 'Sports average /10', 'Final average /10', 'Discipline %'],
    rows,
  };
}
