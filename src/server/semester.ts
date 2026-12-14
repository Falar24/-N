import { abilityFields, scoreEvent, summarizeEventScores } from '../shared/scoring.ts';
import { pickAbilityRatings, semesterOnDate, type SemesterProgress, type TrainingEvaluationEditor } from '../shared/semester.ts';
import type { Player, TrainingSession } from '../shared/types.ts';
import type { AcademyRepository } from './db/repository.ts';
import { playerScoring, rulesForEvent } from './scoring.ts';

type PresencePlayer = Pick<Player, 'id' | 'school_id' | 'first_name' | 'last_name' | 'position' | 'status'>;
type LoadPresencePlayer = (id: string) => Promise<PresencePlayer | null>;

export async function trainingPresence(repo: AcademyRepository, training: TrainingSession, loadPlayer: LoadPresencePlayer = (id) => repo.getPlayerById(id)) {
  const [attendance, discipline] = await Promise.all([
    repo.getTrainingAttendance(training.id), repo.listEventDiscipline(training.school_id, { eventId: training.id }),
  ]);
  const records = new Map(discipline.filter((item) => item.event_type === 'training').map((item) => [item.player_id, item]));
  const roster = [...(attendance?.roster ?? [])];
  const rosterIds = new Set(roster.map((item) => item.player_id));
  const historical = await Promise.all([...records.keys()].filter((id) => !rosterIds.has(id)).map(loadPlayer));
  for (const player of historical) {
    if (player?.school_id === training.school_id) roster.push({
      player_id: player.id, first_name: player.first_name, last_name: player.last_name,
      player_status: player.status, position: player.position, record: null,
    });
  }
  return roster.map((item) => {
    const record = records.get(item.player_id);
    const present = training.status !== 'cancelled' && (record?.status ? !record.status.startsWith('absent_')
      : item.record?.status === 'present' || item.record?.status === 'late');
    return { item, record, present };
  });
}

export async function trainingEvaluationEditor(
  repo: AcademyRepository, training: TrainingSession, canCorrect: boolean, loadPlayer?: LoadPresencePlayer,
): Promise<TrainingEvaluationEditor> {
  const [roster, semesters, evaluations, rules] = await Promise.all([
    trainingPresence(repo, training, loadPlayer), repo.listSemesters(training.school_id, training.season_id),
    repo.listEvaluations(training.school_id, {
      assignedCatIds: null, categoryId: training.category_id, seasonId: training.season_id, trainingId: training.id,
    }),
    repo.listScoringRules(training.school_id),
  ]);
  const semester = semesterOnDate(semesters, training.session_date);
  const baselines = semester ? await repo.listSemesterBaselines(training.school_id, {
    seasonId: training.season_id, kind: semester.kind,
  }) : [];
  const byPlayer = new Map(baselines.map((baseline) => [baseline.player_id, baseline]));
  const saved = new Map(evaluations.map((evaluation) => [evaluation.player_id, evaluation]));
  return {
    semester,
    canCorrect,
    players: roster.map(({ item, record, present }) => {
      const evaluation = saved.get(item.player_id) ?? null;
      const baseline = byPlayer.get(item.player_id);
      const scores = scoreEvent(present ? evaluation?.overall_rating ?? null : null, record,
        rulesForEvent(rules, training.session_date, record));
      return {
        id: item.player_id, name: `${item.first_name} ${item.last_name}`, present, evaluation,
        baseline: baseline ? { ...baseline, history: canCorrect ? baseline.history : [] } : null,
        scores,
      };
    }),
  };
}

export async function playerSemesterProgress(
  repo: AcademyRepository, player: Pick<Player, 'id' | 'school_id'>, seasonId: string | undefined, categoryIds: Set<string> | undefined,
): Promise<SemesterProgress[]> {
  const [baselines, scoring, evaluations] = await Promise.all([
    repo.listSemesterBaselines(player.school_id, { playerId: player.id, seasonId }),
    playerScoring(repo, player, { seasonId, categoryIds }),
    repo.listPlayerEvaluations(player.id, player.school_id),
  ]);
  const semesterSets = new Map(await Promise.all([...new Set(baselines.map((row) => row.season_id))]
    .map(async (id) => [id, await repo.listSemesters(player.school_id, id)] as const)));
  const detailed = new Map(evaluations.filter((evaluation) => evaluation.training_id)
    .map((evaluation) => [evaluation.training_id, evaluation]));
  return baselines.flatMap((baseline) => {
    const semester = semesterSets.get(baseline.season_id)?.find((item) => item.kind === baseline.kind);
    if (!semester) return [];
    const events = scoring.events.filter((event) => event.event_type === 'training' && event.season_id === semester.season_id &&
      event.date >= semester.start_date && event.date <= semester.end_date);
    const rated = events.flatMap((event) => {
      const evaluation = detailed.get(event.event_id);
      return evaluation && event.scores.sport !== null ? [{ evaluation, date: event.date }] : [];
    });
    const latest = rated.sort((a, b) => a.date.localeCompare(b.date) ||
      a.evaluation.created_at.localeCompare(b.evaluation.created_at) || a.evaluation.id.localeCompare(b.evaluation.id)).at(-1);
    const averageAbilities = rated.length ? {
      technical_rating: 0, tactical_rating: 0, physical_rating: 0, mental_rating: 0,
    } : null;
    if (averageAbilities) {
      for (const field of abilityFields) {
        averageAbilities[field] = rated.reduce((total, { evaluation }) => total + evaluation[field], 0) / rated.length;
      }
    }
    return [{
      semester,
      baseline: { ...baseline, history: [] },
      averageAbilities,
      latest: latest ? { ...pickAbilityRatings(latest.evaluation), date: latest.date, overall_rating: latest.evaluation.overall_rating } : null,
      summary: summarizeEventScores(events),
      count: events.filter((event) => event.scores.sport !== null).length,
    }];
  }).sort((a, b) => b.semester.start_date.localeCompare(a.semester.start_date));
}
