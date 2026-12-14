import { assessmentPeriods, suggestTrainingRating, type AssessmentKind, type AssessmentPeriod, type AssessmentWorkspace, type PeriodicAssessment } from '../shared/periodic-evaluation.ts';
import { semesterOnDate, type SeasonSemester, type SemesterKind } from '../shared/semester.ts';
import { getTodayInZagreb } from '../shared/training-dates.ts';
import type { Category, PlayerWithDetails, TrainingSession } from '../shared/types.ts';
import type { AcademyRepository } from './db/repository.ts';

export type AssessmentPlayer = Pick<PlayerWithDetails, 'id' | 'first_name' | 'last_name' | 'joined_date' | 'status'> & {
  category_id: string | null;
  history: Pick<PlayerWithDetails['history'][number], 'category_id' | 'valid_from' | 'valid_to'>[];
};

export function playerInAssessmentPeriod(player: AssessmentPlayer, categoryId: string, period: AssessmentPeriod) {
  if (player.joined_date > period.period_end) return false;
  const allocations = player.history.filter((entry) => entry.category_id === categoryId);
  return allocations.some((entry) => entry.valid_from <= period.period_end && (!entry.valid_to || entry.valid_to >= period.period_start)) ||
    (allocations.length === 0 && player.category_id === categoryId);
}

export function latestPeriodicAssessment(evaluations: PeriodicAssessment[]) {
  return evaluations.filter((item) => item.kind === 'periodic')
    .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date) ||
      b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))[0] ?? null;
}

export async function trainingRatingSuggestions(repo: AcademyRepository, training: TrainingSession, playerIds: string[]) {
  const semesters = await repo.listSemesters(training.school_id, training.season_id);
  const semester = semesterOnDate(semesters, training.session_date);
  const [baselines, evaluations, discipline] = await Promise.all([
    semester ? repo.listSemesterBaselines(training.school_id, { seasonId: training.season_id, kind: semester.kind }) : [],
    semester && playerIds.length ? repo.listPeriodicAssessments(training.school_id, {
      seasonId: training.season_id, semesterKind: semester.kind, playerIds,
    }) : [],
    repo.listEventDiscipline(training.school_id, { eventId: training.id }),
  ]);
  const baselineByPlayer = new Map(baselines.map((item) => [item.player_id, item]));
  const classifiedAbsent = discipline.filter((item) => item.event_type === 'training' && item.status?.startsWith('absent_'))
    .map((item) => item.player_id);
  return {
    suggestions: Object.fromEntries(playerIds.map((id) => [id, suggestTrainingRating(training.session_date,
      baselineByPlayer.get(id), evaluations.filter((item) => item.player_id === id))])),
    classifiedAbsent,
  };
}

function periodKey(period: AssessmentPeriod) {
  return `${period.period_start}:${period.period_end}`;
}

export async function assessmentWorkspace(repo: AcademyRepository, category: Category, filters: {
  kind: AssessmentKind; semesterKind?: SemesterKind; period?: AssessmentPeriod; categoryIds?: Set<string>;
  loadPlayers?: (semester: SeasonSemester) => Promise<AssessmentPlayer[]>;
}): Promise<AssessmentWorkspace> {
  const { school_id: schoolId, season_id: seasonId, id: categoryId } = category;
  const [semesters, frequency] = await Promise.all([
    repo.listSemesters(schoolId, seasonId), repo.getEvaluationFrequency(schoolId, categoryId),
  ]);
  const today = getTodayInZagreb();
  const semester = filters.semesterKind ? semesters.find((item) => item.kind === filters.semesterKind) ?? null
    : semesterOnDate(semesters, today) ?? [...semesters].sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;
  if (!semester) return { semesters, semester, frequency, periods: [], today, roster: [], evaluations: [] };
  const fullPeriod = { period_start: semester.start_date, period_end: semester.end_date };
  const fixedPeriodDate = today >= semester.start_date && today <= semester.end_date ? today : semester.end_date;
  const [allPlayers, baselines, allEvaluations, trainings] = await Promise.all([
    filters.loadPlayers ? filters.loadPlayers(semester) : repo.listPlayers(schoolId, { assignedCatIds: null }),
    repo.listSemesterBaselines(schoolId, { seasonId, kind: semester.kind }),
    repo.listPeriodicAssessments(schoolId, { seasonId, semesterKind: semester.kind }),
    frequency === 'training' ? repo.listTrainings(schoolId, {
      assignedCatIds: null, categoryId, seasonId, dateFrom: semester.start_date, dateTo: semester.end_date,
    }) : [],
  ]);
  const categoryEvaluations = allEvaluations.filter((item) => item.category_id === categoryId);
  const confirmedCategoryPlayers = new Set(categoryEvaluations.map((item) => item.player_id));
  const active = (player: AssessmentPlayer) => player.status === 'active' || player.status === 'injured';
  const players = allPlayers.filter((player) => confirmedCategoryPlayers.has(player.id) ||
    (active(player) && playerInAssessmentPeriod(player, categoryId, fullPeriod)));
  const playerIds = new Set(players.map((player) => player.id));
  const visibleEvaluations = allEvaluations.filter((item) => playerIds.has(item.player_id) &&
    (!filters.categoryIds || filters.categoryIds.has(item.category_id)));
  const planned = assessmentPeriods(semester, frequency,
    trainings.filter((item) => item.status !== 'cancelled').map((item) => item.session_date));
  const periodsByKey = new Map(planned.map((period) => [periodKey(period), period]));
  // Confirmed windows remain addressable even when the administrator changes frequency.
  for (const item of categoryEvaluations.filter((item) => item.kind === 'periodic')) {
    if (!periodsByKey.has(periodKey(item))) periodsByKey.set(periodKey(item), { period_start: item.period_start, period_end: item.period_end });
  }
  const periods = [...periodsByKey.values()].sort((a, b) => a.period_end.localeCompare(b.period_end) ||
    a.period_start.localeCompare(b.period_start)).map((period) => {
    const confirmed = new Set(allEvaluations.filter((item) => item.kind === 'periodic' && periodKey(item) === periodKey(period))
      .map((item) => item.player_id));
    const completed = players.filter((player) => confirmed.has(player.id) &&
      (playerInAssessmentPeriod(player, categoryId, period) || categoryEvaluations.some((item) =>
        item.player_id === player.id && item.kind === 'periodic' && periodKey(item) === periodKey(period)))).length;
    const pending = players.filter((player) => !confirmed.has(player.id) && active(player) && playerInAssessmentPeriod(player, categoryId, period)).length;
    return { ...period, completed, pending };
  });
  const selected = filters.kind === 'final' ? fullPeriod : filters.period ??
    (filters.kind === 'periodic' ? periods.find((period) => period.pending > 0) ?? periods.at(-1) : null) ??
    { period_start: fixedPeriodDate, period_end: fixedPeriodDate };
  const byPlayer = new Map(baselines.map(({ history, ...baseline }) => [baseline.player_id, { ...baseline, history: [] }]));
  const savedForPeriod = allEvaluations.filter((item) => item.kind === filters.kind &&
    (filters.kind === 'final' || periodKey(item) === periodKey(selected)));

  return {
    semesters, semester, frequency, periods, today,
    evaluations: visibleEvaluations,
    selected,
    roster: players.filter((player) => (active(player) && playerInAssessmentPeriod(player, categoryId, selected)) ||
      savedForPeriod.some((item) => item.player_id === player.id && item.category_id === categoryId)).map((player) => {
      const confirmed = savedForPeriod.find((item) => item.player_id === player.id);
      return {
        id: player.id, name: `${player.first_name} ${player.last_name}`,
        baseline: byPlayer.get(player.id) ?? null,
        latest: latestPeriodicAssessment(visibleEvaluations.filter((item) => item.player_id === player.id)),
        saved: confirmed && visibleEvaluations.includes(confirmed) ? confirmed : null,
        confirmed: Boolean(confirmed && filters.kind !== 'extraordinary'),
      };
    }),
  };
}
