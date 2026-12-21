import { tournamentRatings } from './tournament-ratings.ts';
import { percentage } from '../shared/analytics-format.ts';
import { attendanceStatus, trainingAttendanceCoverage, trainingAttendanceMembers } from './training-attendance-coverage.ts';
export { attendanceStatus } from './training-attendance-coverage.ts';
import type { ReportPlayerFacts } from '../shared/reports.ts';
import type { AnalyticsStatistics } from '../shared/analytics-statistics.ts';
import { analyticsCalendarDate, type AnalyticsEvaluationPoint, type AnalyticsProgress, type AnalyticsScope } from '../shared/analytics.ts';
import { evaluationSource, summarizeAppearances, summarizeMatchResults } from '../shared/match-events.ts';
import type { Tournament } from '../shared/match-events.ts';
import { abilityMean, type PeriodicAssessment } from '../shared/periodic-evaluation.ts';
import { abilityFields, normalizeEvaluation, normalizedScore, scoreEvent, summarizeEventScores, type EventDiscipline, type ScoringEventType, type ScoringRuleVersion } from '../shared/scoring.ts';
import { pickAbilityRatings, semesterOnDate, type SeasonSemester, type SemesterBaseline } from '../shared/semester.ts';
import { computeTrainingDurationMinutes, getTodayInZagreb } from '../shared/training-dates.ts';
import {
  AbsenceReason, AttendanceStatus, DevelopmentPlanStatus, EvaluationRemarkSentiment, EVALUATION_REMARK_CATALOG,
  MatchStatus, PlayerStatus, TrainingStatus,
  type AnalyticsOverview, type AttendanceRecord, type Category, type DevelopmentPlan, type EvaluationRemarkCode,
  type MatchAppearance, type MatchSession, type Player, type PlayerCategoryHistory, type PlayerEvaluation, type Season, type TrainingSession,
} from '../shared/types.ts';
import { rulesForEvent } from './scoring.ts';

export interface AnalyticsData {
  seasons: Season[];
  categories: Category[];
  players: Player[];
  history: Pick<PlayerCategoryHistory, 'school_id' | 'category_id' | 'season_id' | 'player_id' | 'valid_from' | 'valid_to'>[];
  trainings: TrainingSession[];
  attendance: AttendanceRecord[];
  matches: MatchSession[];
  appearances: MatchAppearance[];
  evaluations: PlayerEvaluation[];
  plans: DevelopmentPlan[];
  tournaments: Tournament[];
  semesters: SeasonSemester[];
  baselines: SemesterBaseline[];
  periodic: PeriodicAssessment[];
  rules: ScoringRuleVersion[];
  discipline: EventDiscipline[];
}

type ScopedFact = Pick<TrainingSession, 'school_id' | 'category_id' | 'season_id'>;
const average = (values: number[]) => {
  const known = values.filter(Number.isFinite);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};
const index = <T>(items: T[], key: (item: T) => string) => new Map(items.map((item) => [key(item), item]));
function group<T, Key extends string>(items: T[], key: (item: T) => Key) {
  const groups = new Map<Key, T[]>();
  for (const item of items) {
    const id = key(item);
    const entries = groups.get(id) ?? [];
    entries.push(item);
    groups.set(id, entries);
  }
  return groups;
}

export function analyticsCategories(categories: Category[], schoolId: string, scope: AnalyticsScope) {
  return categories.filter((category) => category.school_id === schoolId &&
    (!scope.assignedCatIds || scope.assignedCatIds.has(category.id)) &&
    (!scope.seasonId || category.season_id === scope.seasonId) &&
    (!scope.categoryId || category.id === scope.categoryId));
}


function matchStats(matches: MatchSession[], appearances: MatchAppearance[]) {
  const results = summarizeMatchResults(matches);
  const known = results.win + results.loss + results.draw;
  const stats = summarizeAppearances(appearances);
  const metric = (field: keyof typeof stats) => ({ count: stats[field].count, total: stats[field].count ? stats[field].total : null });
  return {
    fixtures: matches.length, known_results: known, wins: results.win, draws: results.draw, losses: results.loss,
    goals_for: known ? results.scored : null, goals_against: known ? results.conceded : null,
    appearances: appearances.length,
    player_stats: { minutes_played: metric('minutes_played'), goals: metric('goals'), assists: metric('assists') },
  };
}

function evaluationProgress(points: AnalyticsEvaluationPoint[], baselines: SemesterBaseline[]) {
  const references = index(baselines, (item) => [item.season_id, item.kind, item.player_id].join(':'));
  const baselineIds = new Set(baselines.map((item) => item.evaluation_id));
  const eligible = points.flatMap((point) => {
    if (point.ratings.technical_rating == null || !point.semester || point.source === 'baseline' || point.source === 'general' || baselineIds.has(point.id)) return [];
    const baseline = references.get([point.season_id, point.semester, point.player_id].join(':'));
    return baseline && point.date >= baseline.training_date ? [{ point, baseline }] : [];
  });
  return [...group(eligible, ({ point }) => [point.category_id, point.season_id, point.semester, point.source].join(':')).values()]
    .map((entries): AnalyticsProgress => {
      const latest = [...index(entries, ({ point }) => point.player_id).values()];
      const { category_id, season_id, semester, source } = latest[0].point;
      const change = Object.fromEntries(abilityFields.map((field) => [field, average(latest.map(({ point, baseline }) =>
        point.ratings[field] - baseline[field]))])) as AnalyticsProgress['change'];
      return {
        category_id, season_id, semester: semester!, source, players: latest.length, evaluations: entries.length, change,
        average_ability_change: abilityMean(change),
      };
    });
}

export function buildAnalyticsOverview(schoolId: string, scope: AnalyticsScope, data: AnalyticsData): AnalyticsOverview {
  const inFollowUpRange = (date: string) => (!scope.dateFrom || date >= scope.dateFrom) && (!scope.dateTo || date <= scope.dateTo);
  // A filtered follow-up may refer to a baseline before the selected start date.
  // The statistics response exposes only aggregates within each matched assessment interval.
  const dateInRange = (date: string) => (!scope.dateFrom || scope.statistics || date >= scope.dateFrom) && (!scope.dateTo || date <= scope.dateTo);
  const today = getTodayInZagreb();
  const seasons = index(data.seasons.filter((item) => item.school_id === schoolId), (item) => item.id);
  const categories = analyticsCategories(data.categories, schoolId, scope);
  const categoryMap = index(categories, (item) => item.id);
  const allowed = (item: ScopedFact) => {
    const category = categoryMap.get(item.category_id);
    return Boolean(category && item.school_id === schoolId && category.season_id === item.season_id);
  };
  const sameScope = (item: ScopedFact, event?: ScopedFact) => event && item.category_id === event.category_id && item.season_id === event.season_id;
  const histories = group(data.history.filter((item) => allowed(item) &&
    (!scope.dateTo || item.valid_from <= scope.dateTo) && (!scope.dateFrom || !item.valid_to || item.valid_to >= scope.dateFrom)),
  (item) => item.category_id);
  const selected = (id: string) => !scope.playerId || scope.playerId === id;
  const sortName = (player: Player) => `${player.last_name}, ${player.first_name}`;
  const nameOrder = (left: string, right: string) => left.localeCompare(right, 'hr');
  const players = index(data.players.filter((item) => item.school_id === schoolId), (item) => item.id);
  const authorizedPeople = [...new Set([
    ...data.history.filter(allowed).map((item) => item.player_id),
    ...[...players.values()].filter((item) => categoryMap.has(item.category_id)).map((item) => item.id),
    ...[data.attendance, data.evaluations, data.appearances, data.discipline, data.baselines, data.periodic, data.plans]
      .flatMap((items) => items.filter(allowed).map((item) => item.player_id)),
  ])].flatMap((id) => {
    const player = players.get(id);
    return player ? [{ id, name: `${player.first_name} ${player.last_name}`, sortName: sortName(player) }] : [];
  }).sort((a, b) => nameOrder(a.sortName, b.sortName) || a.id.localeCompare(b.id));
  const belongs = (categoryId: string) => new Set([
    ...(histories.get(categoryId) ?? []).map((item) => item.player_id),
    ...[...players.values()].filter((item) => item.category_id === categoryId &&
      (!scope.dateTo || scope.dateTo >= today)).map((item) => item.id),
  ].filter((id) => players.has(id) && selected(id)));
  const memberships = new Map(categories.map((category) => [category.id, belongs(category.id)]));

  const playerFacts = <T extends ScopedFact & { player_id: string }>(items: T[]) =>
    items.filter((item) => allowed(item) && selected(item.player_id));
  const playerFixtures = <T extends ScopedFact & { id: string }>(fixtures: T[],
    links: (ScopedFact & { eventId: string | null | undefined })[]) => {
    const scopedFixtures = index(fixtures.filter(allowed), (item) => item.id);
    return new Set(links.flatMap((item) => item.eventId && sameScope(item, scopedFixtures.get(item.eventId)) ? [item.eventId] : []));
  };
  const playerTrainingIds = scope.playerId ? playerFixtures(data.trainings, [
    ...playerFacts(data.attendance).map((item) => ({ ...item, eventId: item.training_session_id })),
    ...playerFacts(data.evaluations).map((item) => ({ ...item, eventId: item.training_id })),
    ...playerFacts(data.discipline).filter((item) => item.event_type === 'training').map((item) => ({ ...item, eventId: item.event_id })),
  ]) : null;
  const playerHistory = scope.playerId ? data.history.filter((item) => allowed(item) && selected(item.player_id)) : [];
  const trainings = data.trainings.filter((item) => allowed(item) && dateInRange(item.session_date) && (!scope.trainingStatus || item.status === scope.trainingStatus) &&
    (!playerTrainingIds || playerTrainingIds.has(item.id) || item.confirmed_roster?.includes(scope.playerId!) || playerHistory.some((membership) =>
      membership.category_id === item.category_id && membership.valid_from <= item.session_date &&
      (!membership.valid_to || membership.valid_to >= item.session_date))));
  const held = trainings.filter((item) => item.status === TrainingStatus.COMPLETED);
  const heldById = index(held, (item) => item.id);
  const allTournaments = index(data.tournaments.filter((item) => allowed(item) && (!scope.tournamentId || item.id === scope.tournamentId)), (item) => item.id);
  const playerMatchIds = scope.playerId ? playerFixtures(data.matches, [
    ...playerFacts(data.appearances).map((item) => ({ ...item, eventId: item.match_id })),
    ...playerFacts(data.evaluations).map((item) => ({ ...item, eventId: item.match_id })),
    ...playerFacts(data.discipline).filter((item) => item.event_type === 'match').map((item) => ({ ...item, eventId: item.event_id })),
  ]) : null;
  const playerTournamentIds = scope.playerId ? playerFixtures(data.tournaments, [
    ...data.tournaments.filter((item) => item.player_ids.includes(scope.playerId!)).map((item) => ({ ...item, eventId: item.id })),
    ...playerFacts(data.evaluations).map((item) => ({ ...item, eventId: item.tournament_id })),
    ...playerFacts(data.discipline).filter((item) => item.event_type === 'tournament').map((item) => ({ ...item, eventId: item.event_id })),
    ...data.matches.filter((item) => playerMatchIds?.has(item.id)).map((item) => ({ ...item, eventId: item.tournament_id })),
  ]) : null;
  const tournaments = [...allTournaments.values()].filter((item) =>
    (!playerTournamentIds || playerTournamentIds.has(item.id)) &&
    (!scope.dateFrom || item.end_date >= scope.dateFrom) && (!scope.dateTo || item.start_date <= scope.dateTo));
  const matches = data.matches.filter((item) => allowed(item) && dateInRange(item.match_date) && (!playerMatchIds || playerMatchIds.has(item.id)) &&
    (!scope.tournamentId || item.tournament_id === scope.tournamentId) &&
    (!item.tournament_id || sameScope(item, allTournaments.get(item.tournament_id))));
  const playedMatches = index(matches.filter((item) => item.status === MatchStatus.COMPLETED), (item) => item.id);
  const appearances = data.appearances.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) && item.played &&
    sameScope(item, playedMatches.get(item.match_id)));
  const fixture = (type: ScoringEventType, id: string) => {
    if (type === 'training') {
      const item = heldById.get(id);
      return item && { item, date: item.session_date };
    }
    if (type === 'match') {
      const item = playedMatches.get(id);
      return item && !item.tournament_id ? { item, date: item.match_date } : undefined;
    }
    const item = allTournaments.get(id);
    const date = item?.teams ? item.end_date : item?.start_date;
    return item && date && item.status !== 'cancelled' && dateInRange(date) ? { item, date } : undefined;
  };
  const keyFor = (type: ScoringEventType, id: string, playerId: string) => `${type}:${id}:${playerId}`;
  const attendance = index(data.attendance.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) &&
    sameScope(item, heldById.get(item.training_session_id))), (item) => keyFor('training', item.training_session_id, item.player_id));
  const discipline = index(data.discipline.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) &&
    sameScope(item, fixture(item.event_type, item.event_id)?.item)), (item) => keyFor(item.event_type, item.event_id, item.player_id));
  const trainingAttendance = [...new Set([...attendance.keys(), ...[...discipline.keys()].filter((key) => key.startsWith('training:'))])]
    .map((key) => {
      const record = attendance.get(key);
      const event = discipline.get(key);
      return { category_id: event?.category_id ?? record!.category_id, status: attendanceStatus(record, event), record, event, training_id: event?.event_id ?? record!.training_session_id, date: heldById.get(event?.event_id ?? record!.training_session_id)!.session_date,
        player_id: event?.player_id ?? record!.player_id };
    });
  const eligibleEvaluations = [...data.evaluations, ...tournamentRatings(data.tournaments)].filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id))
    .map(normalizeEvaluation)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  const eventEvaluations = new Map<string, { evaluation: PlayerEvaluation; date: string }>();
  const general = [];
  for (const evaluation of eligibleEvaluations) {
    const type = evaluationSource(evaluation);
    if (type === 'general') {
      if (dateInRange(evaluation.evaluation_date)) general.push({ evaluation, date: evaluation.evaluation_date });
      continue;
    }
    const id = evaluation.tournament_id ?? evaluation.match_id ?? evaluation.training_id!;
    const event = fixture(type, id);
    if (event && sameScope(evaluation, event.item)) {
      eventEvaluations.set(keyFor(type, id, evaluation.player_id), { evaluation, date: event.date });
    }
  }
  const rules = data.rules.filter((rule) => rule.school_id === schoolId);
  const events = [...new Set([...attendance.keys(), ...discipline.keys(), ...eventEvaluations.keys()])].map((key) => {
    const record = attendance.get(key);
    const presence = discipline.get(key);
    const detail = eventEvaluations.get(key);
    const [type, id] = key.split(':') as [ScoringEventType, string];
    const event = fixture(type, id)!;
    const fallback = record?.status === AttendanceStatus.EXCUSED ? { status: 'absent_excused', expected: false } as const : undefined;
    const legacyAbsent = !presence?.status && record?.status === AttendanceStatus.ABSENT;
    const quick = record?.training_rating == null ? null : normalizedScore(record.training_rating, record.rating_scale);
    const sport = legacyAbsent ? null : detail?.evaluation.overall_rating ?? quick;
    const effectivePresence = presence?.status ? presence : fallback;
    return { key, type, player_id: key.split(':')[2], category_id: event.item.category_id, detail, date: event.date, presence,
      scores: scoreEvent(sport, effectivePresence, rulesForEvent(rules, event.date, presence)) };
  });
  const evaluations = [...general, ...events.flatMap((event) => event.detail && event.scores.sport !== null ? [event.detail] : [])]
    .sort((a, b) => a.date.localeCompare(b.date) || a.evaluation.created_at.localeCompare(b.evaluation.created_at) ||
      a.evaluation.id.localeCompare(b.evaluation.id));
  const semesterGroups = group(data.semesters.filter((item) => item.school_id === schoolId), (item) => item.season_id);
  const semester = (seasonId: string, date: string) => semesterOnDate(semesterGroups.get(seasonId) ?? [], date)?.kind ?? null;
  const pointFor = (item: ScopedFact & { player_id: string; overall_rating: number } & Parameters<typeof pickAbilityRatings>[0],
    id: string, date: string, source: AnalyticsEvaluationPoint['source'], kind = semester(item.season_id, date)): AnalyticsEvaluationPoint => ({
    id, player_id: item.player_id, category_id: item.category_id, season_id: item.season_id, date, source,
    semester: kind, ratings: pickAbilityRatings(item), overall: item.overall_rating,
  });
  const baselines = data.baselines.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) &&
    semester(item.season_id, item.training_date) === item.kind && (!scope.dateTo || item.training_date <= scope.dateTo));
  const baselineIds = new Set(baselines.map((item) => item.evaluation_id));
  const points = [
    ...evaluations.filter(({ evaluation }) => !baselineIds.has(evaluation.id))
      .map(({ evaluation, date }) => pointFor(evaluation, evaluation.id, date, evaluationSource(evaluation))),
    ...baselines.filter((item) => dateInRange(item.training_date)).map((item) => pointFor(item, item.evaluation_id, item.training_date, 'baseline', item.kind)),
    ...data.periodic.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) && dateInRange(item.evaluation_date) &&
      semester(item.season_id, item.evaluation_date) === item.semester_kind)
      .map((item) => pointFor(item, item.id, item.evaluation_date, item.kind, item.semester_kind)),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const sourceSummaries: AnalyticsOverview['details']['evaluation_sources'] = {};
  for (const [source, entries] of group(points, (item) => item.source)) {
    const abilities = Object.fromEntries(abilityFields.map((field) =>
      [field, average(entries.map((item) => item.ratings[field]))])) as AnalyticsProgress['change'];
    sourceSummaries[source] = { count: entries.length, abilities, overall: average(entries.map((item) => item.overall)) };
  }
  const plans = data.plans.filter((item) => allowed(item) && players.has(item.player_id) && selected(item.player_id) &&
    (!scope.dateTo || analyticsCalendarDate(item.created_at) <= scope.dateTo));
  const rowsByTraining = group(trainingAttendance, (item) => item.training_id);
  const historyByCategory = group(data.history.filter(allowed), (item) => item.category_id);
  const currentByCategory = group([...players.values()], (item) => item.category_id);
  const byCategoryParticipants = new Map<string, Player[]>();
  const coverageByTraining = new Map(held.map((item) => {
    const rows = rowsByTraining.get(item.id) ?? [];
    const history = historyByCategory.get(item.category_id) ?? [];
    let participants = byCategoryParticipants.get(item.category_id);
    if (!participants) {
      participants = [...new Set([...(currentByCategory.get(item.category_id) ?? []).map((p) => p.id), ...history.map((h) => h.player_id)])]
        .flatMap((id) => players.has(id) ? [players.get(id)!] : []);
      byCategoryParticipants.set(item.category_id, participants);
    }
    const observed = new Set(rows.filter((row) => row.status !== 'unknown').map((row) => row.player_id));
    const excluded = new Set(rows.filter((row) => row.event && !row.event.expected).map((row) => row.player_id));
    const members = item.confirmed_roster ? new Set(item.confirmed_roster) :
      scope.parentReport ? null : trainingAttendanceMembers(item, { players: participants, history });
    const coverage = trainingAttendanceCoverage(members, observed, excluded, !!item.confirmed_roster);
    return [item.id, { coverage, observed, members: coverage.expected === null ? null :
      new Set([...members!].filter((id) => item.confirmed_roster || !excluded.has(id))) }] as const;
  }));
  const allCoverage = { expected: 0, recorded: 0, known: 0 };
  const coverageByCategory = new Map<string, typeof allCoverage>();
  const coverageByPlayer = new Map<string, typeof allCoverage>();
  const coverageByCategoryPlayer = new Map<string, typeof allCoverage>();
  const tally = (map: Map<string, typeof allCoverage>, key: string, expected: number, recorded: number) => {
    const row = map.get(key) ?? { expected: 0, recorded: 0, known: 0 };
    row.expected += expected;
    row.recorded += recorded;
    row.known++;
    map.set(key, row);
  };
  for (const training of held) {
    const entry = coverageByTraining.get(training.id)!;
    if (!entry.members) continue;
    allCoverage.expected += entry.coverage.expected!;
    allCoverage.recorded += entry.coverage.recorded;
    allCoverage.known++;
    tally(coverageByCategory, training.category_id, entry.coverage.expected!, entry.coverage.recorded);
    for (const id of entry.members) {
      const known = Number(entry.observed.has(id));
      tally(coverageByPlayer, id, 1, known);
      tally(coverageByCategoryPlayer, `${training.category_id}:${id}`, 1, known);
    }
  }
  function coverageTotals(categoryId?: string, playerId?: string) {
    const item = playerId ? (categoryId ? coverageByCategoryPlayer.get(`${categoryId}:${playerId}`) : coverageByPlayer.get(playerId))
      : categoryId ? coverageByCategory.get(categoryId) : allCoverage;
    return { expected: item?.known ? item.expected : null, recorded: item?.recorded ?? 0 };
  }
  const summarize = (categoryId?: string, playerId?: string) => {
    const within = <T extends { category_id: string; player_id?: string }>(items: T[]) => categoryId || playerId
      ? items.filter((item) => (!categoryId || item.category_id === categoryId) && (!playerId || item.player_id === playerId))
      : items;
    const rows = within(trainingAttendance);
    const evals = within(evaluations.map(({ evaluation }) => evaluation));
    const categoryPlans = within(plans);
    const categoryMatches = within(matches);
    const matchTotals = matchStats(categoryMatches, []);
    const categoryTrainings = within(trainings);
    const countStatus = (status: ReturnType<typeof attendanceStatus>) => rows.filter((item) => item.status === status).length;
    const present = countStatus('present');
    const late = countStatus('late');
    const excused = countStatus('excused');
    const unexcused = countStatus('unexcused');
    const unclassified = countStatus('unclassified');
    const unknownOutsideExpected = rows.filter(item => item.status === 'unknown' &&
      !coverageByTraining.get(item.training_id)?.members?.has(item.player_id)).length;
    const known = rows.length - countStatus('unknown');
    const { expected, recorded: expectedRecorded } = coverageTotals(categoryId, playerId ?? scope.playerId);
    const unknown = unknownOutsideExpected + (expected === null ? 0 : expected - expectedRecorded);
    const trainingScores = within(events).flatMap(({ type, scores }) => type === 'training' && scores.sport !== null ? [scores.sport] : []);
    const byCode = Object.fromEntries(Object.keys(EVALUATION_REMARK_CATALOG).map((code) => [code, 0])) as Record<EvaluationRemarkCode, number>;
    const reasons = Object.fromEntries(Object.values(AbsenceReason).map((reason) => [reason, 0])) as Record<AbsenceReason, number>;
    let positive = 0;
    let negative = 0;
    for (const { record } of rows) if (record) reasons[record.absence_reason]++;
    for (const item of evals) for (const code of item.remark_tags) {
      byCode[code]++;
      if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.POSITIVE) positive++;
      if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.NEGATIVE) negative++;
    }
    const evaluationAverages = {
      technical: average(evals.map((item) => item.technical_rating)),
      tactical: average(evals.map((item) => item.tactical_rating)),
      physical: average(evals.map((item) => item.physical_rating)),
      mental: average(evals.map((item) => item.mental_rating)),
      overall: average(evals.map((item) => item.overall_rating)),
    };
    return {
      summary: {
        training_count: categoryTrainings.length,
        completed_training_count: within(held).length,
        attendance_rate: percentage(present + late, known),
        match_count: categoryMatches.length,
        completed_match_count: within([...playedMatches.values()]).length,
        wins: matchTotals.wins, draws: matchTotals.draws, losses: matchTotals.losses,
        goals_for: matchTotals.goals_for, goals_against: matchTotals.goals_against,
        evaluation_count: evals.length, avg_overall_rating: evaluationAverages.overall,
        positive_remarks_count: positive, negative_remarks_count: negative,
        active_plans_count: categoryPlans.filter((item) => item.status === DevelopmentPlanStatus.ACTIVE).length,
        achieved_plans_count: categoryPlans.filter((item) => item.status === DevelopmentPlanStatus.ACHIEVED).length,
      },
      evaluationAverages,
      remarks: { total_positive: positive, total_negative: negative, net_adjustment_avg: average(evals.map((item) => item.comment_adjustment)), by_code: byCode },
      attendance: { total_records: known, present, late, excused, absent: unexcused + unclassified,
        rated_records: trainingScores.length, avg_training_rating: average(trainingScores), reasons },
      quality: { known, unknown, unexcused_absences: unexcused, unclassified_absences: unclassified,
        explicitly_expected: expected, explicitly_expected_recorded: expectedRecorded,
        explicit_coverage: percentage(expectedRecorded, expected ?? 0) },
    };
  };
  const overall = summarize();
  const roster = new Set([...memberships.values()].flatMap((ids) => [...ids]));
  const latest = index(evaluations, ({ evaluation }) => evaluation.player_id);
  const contributors = [...group(appearances, (item) => item.player_id)].map(([playerId, apps]) => {
    const player = players.get(playerId)!;
    const newest = [...apps].sort((a, b) => playedMatches.get(b.match_id)!.match_date.localeCompare(playedMatches.get(a.match_id)!.match_date) ||
      b.match_id.localeCompare(a.match_id))[0];
    const stats = matchStats([], apps).player_stats;
    return {
      player_id: playerId, first_name: player.first_name, last_name: player.last_name, position: player.position,
      category_name: categoryMap.get(newest.category_id)!.name, season_name: seasons.get(newest.season_id)?.name ?? '',
      appearances: apps.length, minutes_played: stats.minutes_played.total, goals: stats.goals.total, assists: stats.assists.total,
      latest_overall_rating: latest.get(playerId)?.evaluation.overall_rating ?? null,
    };
  }).sort((a, b) => (b.goals ?? -1) + (b.assists ?? -1) - (a.goals ?? -1) - (a.assists ?? -1) ||
    (b.minutes_played ?? -1) - (a.minutes_played ?? -1) || b.appearances - a.appearances || a.player_id.localeCompare(b.player_id)).slice(0, 10);
  const duration = held.filter((item) => [item.start_time, item.end_time].every((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))
    .map((item) => computeTrainingDurationMinutes(item.start_time, item.end_time)).filter((minutes) => minutes > 0);
  const scoringFor = (type: ScoringEventType) => {
    const rows = events.filter((item) => item.type === type);
    return { ...summarizeEventScores(rows),
      sport_count: rows.filter(({ scores }) => scores.sport !== null).length,
      final_count: rows.filter(({ scores }) => scores.final !== null).length,
      discipline_count: rows.filter(({ scores }) => scores.discipline !== null).length };
  };
  const dates = [...new Set([...trainings.map((item) => item.session_date), ...events.map((item) => item.date),
    ...matches.map((item) => item.match_date), ...tournaments.flatMap((item) => [item.start_date, item.end_date]),
    ...points.map((item) => item.date)].filter(dateInRange))].sort();
  const attendanceByDate = group(trainingAttendance, (item) => item.date);
  const sportsByDate = group(events, (item) => item.date);
  const heldByDate = group(held, (item) => item.session_date);
  const trend = dates.map((date) => {
    const records = (attendanceByDate.get(date) ?? []).filter((item) => item.status !== 'unknown');
    const scores = sportsByDate.get(date) ?? [];
    const metrics = summarizeEventScores(scores);
    const train = scores.filter((item) => item.type === 'training');
    const trainingMetrics = summarizeEventScores(train);
    return { date, held: heldByDate.get(date)?.length ?? 0, known: records.length,
      attendance: percentage(records.filter((item) => item.status === 'present' || item.status === 'late').length, records.length),
      ...metrics, trainingSport: trainingMetrics.sport, trainingFinal: trainingMetrics.final,
      trainingSportCount: train.filter((item) => item.scores.sport !== null).length,
      trainingFinalCount: train.filter((item) => item.scores.final !== null).length,
      sportCount: scores.filter((item) => item.scores.sport !== null).length,
      finalCount: scores.filter((item) => item.scores.final !== null).length,
      disciplineCount: scores.filter((item) => item.scores.discipline !== null).length };
  });
  const disciplineFor = (type: ScoringEventType) => {
    const records = events.filter((item) => item.type === type);
    const count = (status: EventDiscipline['status']) => records.filter((item) => item.presence?.status === status).length;
    const durations = records.flatMap(({ presence }) =>
      (presence?.status === 'late_excused' || presence?.status === 'late_unexcused') && presence.late_minutes !== null ? [presence.late_minutes] : []);
    const deductions = records.flatMap(({ scores }) => scores.sport === null || scores.final === null ? [] : [scores.sport - scores.final]);
    return { on_time: count('on_time'), late_excused: count('late_excused'), late_unexcused: count('late_unexcused'),
      absent_excused: count('absent_excused'), absent_unexcused: count('absent_unexcused'),
      lateMinutes: durations.length ? durations.reduce((sum, value) => sum + value, 0) : null,
      averageLate: average(durations), durationCount: durations.length, deduction: average(deductions), paired: deductions.length };
  };
  const associationKey = (item: { category_id: string; player_id: string }) => `${item.category_id}:${item.player_id}`;
  const byPlayerAttendance = group(trainingAttendance, associationKey);
  const byPlayerAppearances = group(appearances, associationKey);
  const rosterEntries = tournaments.flatMap(t => t.status === 'cancelled' ? [] : (t.members ?? [])
    .filter(m => m.invited && selected(m.player_id) && players.has(m.player_id))
    .map(m => ({ category_id: t.category_id, player_id: m.player_id, played: m.played })));
  const bySquadPlayer = group(rosterEntries, associationKey);
  const tableRows = categories.flatMap((category) => {
    const ids = new Set([...(memberships.get(category.id) ?? []), ...held.filter((item) => item.category_id === category.id)
      .flatMap((item) => (item.confirmed_roster ?? []).filter((id) => players.has(id) && selected(id))), ...[trainingAttendance, appearances, rosterEntries, points, ...(scope.reportFacts ? [events, plans] : [])].flatMap((items) =>
      items.filter((item) => item.category_id === category.id).map((item) => item.player_id))]);
    return [...ids].map((id) => {
      const key = associationKey({ category_id: category.id, player_id: id });
      const p = players.get(id)!;
      const att = byPlayerAttendance.get(key) ?? [];
      const apps = byPlayerAppearances.get(key) ?? [];
      const entries = bySquadPlayer.get(key);
      const known = att.filter((item) => item.status !== 'unknown');
      const count = (status: ReturnType<typeof attendanceStatus>) => att.length ? att.filter((item) => item.status === status).length : null;
      const expected = coverageTotals(category.id, id);
      const stats = matchStats([], apps).player_stats;
      return { id, name: `${p.first_name} ${p.last_name}`, sortName: sortName(p), category_id: category.id, category: category.name, season: seasons.get(category.season_id)?.name ?? '',
        present: count('present'), late: count('late'), excused: count('excused'), absent: count('unexcused'),
        unknown: expected.expected === null ? count('unknown') : expected.expected - expected.recorded +
          att.filter(item => item.status === 'unknown' && !coverageByTraining.get(item.training_id)?.members?.has(id)).length,
        attendance: percentage(known.filter((item) => item.status === 'present' || item.status === 'late').length, known.length),
        coverage: percentage(expected.recorded, expected.expected ?? 0),
        tournamentInvites: entries?.length ?? null,
        tournamentEventsPlayed: entries?.filter(m => m.played).length ?? null,
        regular: apps.length ? apps.filter((item) => !playedMatches.get(item.match_id)?.tournament_id).length : null,
        tournament: apps.length ? apps.filter((item) => playedMatches.get(item.match_id)?.tournament_id).length : null,
        minutes: stats.minutes_played.total, goals: stats.goals.total, assists: stats.assists.total,
        minutesCount: stats.minutes_played.count, goalsCount: stats.goals.count, assistsCount: stats.assists.count };
    });
  });
  const reportPlayers = scope.reportFacts ? (() => {
    const byPlayer = group(tableRows, (item) => item.id);
    const byPoint = group(points, (item) => item.player_id);
    const byEvent = group(events, (item) => item.player_id);
    const byAppearance = group(appearances, (item) => item.player_id);
    const byEvaluation = index(evaluations, (item) => item.evaluation.id);
    const scoreFacts = (items: typeof events): ReportPlayerFacts['scores'] => ({
      ...summarizeEventScores(items),
      counts: (['sport', 'final', 'discipline'] as const).map((field) => items.filter((item) => item.scores[field] !== null).length),
    });
    const appearancesFor = (items: MatchAppearance[]): ReportPlayerFacts['matches'][number] => {
      const stats = summarizeAppearances(items);
      return {
        appearances: items.length, starts: items.filter((item) => item.started).length,
        minutes: stats.minutes_played.count ? stats.minutes_played.total : null,
        goals: stats.goals.count ? stats.goals.total : null, assists: stats.assists.count ? stats.assists.total : null,
        yellow: items.length ? items.reduce((sum, item) => sum + item.yellow_cards, 0) : null,
        red: items.length ? items.reduce((sum, item) => sum + item.red_cards, 0) : null,
        counts: [stats.minutes_played.count, stats.goals.count, stats.assists.count],
      };
    };
    return [...byPlayer].sort(([a], [b]) => nameOrder(sortName(players.get(a)!), sortName(players.get(b)!)) || a.localeCompare(b))
      .map(([id, associations]): ReportPlayerFacts => {
      const player = players.get(id)!;
      const app = byAppearance.get(id) ?? [];
      const scored = byEvent.get(id) ?? [];
      const { attendance, quality, summary } = summarize(undefined, id);
      return {
        name: `${player.first_name} ${player.last_name}`,
        category: [...new Set(associations.map((item) => item.category))].sort().join(' / '),
        season: [...new Set(associations.map((item) => item.season))].sort().join(' / '),
        roster: categoryMap.has(player.category_id) ? {
          first_name: player.first_name, last_name: player.last_name, position: player.position,
          foot: player.dominant_foot, status: player.status, category: categoryMap.get(player.category_id)!.name,
          season: seasons.get(categoryMap.get(player.category_id)!.season_id)?.name ?? '',
        } : null,
        attendance: {
          known: quality.known, present: attendance.present, late: attendance.late, excused: attendance.excused,
          absent: quality.unexcused_absences, unclassified: quality.unclassified_absences, unknown: quality.unknown,
          rate: summary.attendance_rate, sport: attendance.avg_training_rating, rated: attendance.rated_records,
          expected: quality.explicitly_expected, coverage: quality.explicit_coverage,
        },
        scores: scoreFacts(scored),
        scoringByEvent: {
          training: scoreFacts(scored.filter((item) => item.type === 'training')),
          match: scoreFacts(scored.filter((item) => item.type === 'match')),
          tournament: scoreFacts(scored.filter((item) => item.type === 'tournament')),
        },
        activePlans: summary.active_plans_count, achievedPlans: summary.achieved_plans_count,
        evaluations: [...group(byPoint.get(id) ?? [], (item) => item.source)].map(([source, items]) => {
          const records = items.flatMap((item) => byEvaluation.get(item.id)?.evaluation ?? []);
          const tags = records.flatMap((item) => item.remark_tags);
          return {
            source, count: items.length, ratings: abilityFields.map((key) => average(items.map((item) => item.ratings[key]))),
            overall: average(items.map((item) => item.overall)), base: average(records.map((item) => item.base_rating)),
            adjustment: average(records.map((item) => item.comment_adjustment)),
            positive: records.length ? tags.filter((tag) => EVALUATION_REMARK_CATALOG[tag]?.sentiment === EvaluationRemarkSentiment.POSITIVE).length : null,
            negative: records.length ? tags.filter((tag) => EVALUATION_REMARK_CATALOG[tag]?.sentiment === EvaluationRemarkSentiment.NEGATIVE).length : null,
          };
        }),
        matches: [app, app.filter((item) => !playedMatches.get(item.match_id)?.tournament_id),
          app.filter((item) => playedMatches.get(item.match_id)?.tournament_id)].map(appearancesFor),
      };
    });
  })() : undefined;
  const absenceReasons: Record<string, number> = {};
  for (const { status, event, record } of trainingAttendance) {
    if (status !== 'excused' && status !== 'unexcused' && status !== 'unclassified') continue;
    const reason = event?.reason_code ?? record?.absence_reason;
    if (reason && reason !== AbsenceReason.NONE) absenceReasons[reason] = (absenceReasons[reason] ?? 0) + 1;
  }
  const progress = evaluationProgress(points, baselines);
  const reference = index(baselines, (item) => `${item.season_id}:${item.kind}:${item.player_id}`);
  const comparable = points.flatMap((point) => {
    const baseline = reference.get(`${point.season_id}:${point.semester}:${point.player_id}`);
    return point.ratings.technical_rating != null && point.source !== 'baseline' && point.source !== 'general' && baseline && point.date >= baseline.training_date
      ? [{ player: point.player_id, change: abilityMean(point.ratings) - abilityMean(baseline) }] : [];
  });
  const playerProgress = index(comparable, (item) => item.player);
  const shootouts = (tournament: boolean) => matches.filter((item) => Boolean(item.tournament_id) === tournament &&
    item.status === MatchStatus.COMPLETED && item.penalties_for != null && item.penalties_against != null).length;
  const selectedPlayer = scope.playerId && authorizedPeople.some((item) => item.id === scope.playerId)
    ? players.get(scope.playerId) : undefined;
  const profile = selectedPlayer ? {
    id: selectedPlayer.id,
    name: `${selectedPlayer.first_name} ${selectedPlayer.last_name}`,
    position: selectedPlayer.position,
    status: selectedPlayer.status,
    history: [...histories.values()].flat().filter((item) => item.player_id === selectedPlayer.id)
      .map((item) => ({ category: categoryMap.get(item.category_id)!.name, season: seasons.get(item.season_id)?.name ?? '',
        from: item.valid_from, to: item.valid_to })).sort((a, b) => a.from.localeCompare(b.from) || a.category.localeCompare(b.category)),
  } : null;
  let statistics: AnalyticsStatistics | undefined;
  if (scope.statistics && scope.seasonId) {
    const selection = scope.statistics;
    const half = semesterGroups.get(scope.seasonId)?.find((item) => item.kind === selection.semester);
    const from = scope.dateFrom && half ? (scope.dateFrom > half.start_date ? scope.dateFrom : half.start_date) : half?.start_date;
    const to = scope.dateTo && half ? (scope.dateTo < half.end_date ? scope.dateTo : half.end_date) : half?.end_date;
    const referenceByPlayer = index(baselines.filter((item) => item.kind === selection.semester && item.season_id === scope.seasonId), (item) => item.player_id);
    const followUpByPlayer = index(points.filter((item) => item.source === selection.source && item.semester === selection.semester &&
      item.season_id === scope.seasonId && inFollowUpRange(item.date)), (item) => item.player_id);
    const scopedHistory = group(data.history.filter(allowed), (item) => item.player_id);
    const historicalCohort = [...scopedHistory.values()].flat().filter((item) => from && to && item.valid_from <= to &&
      (!item.valid_to || item.valid_to >= from)).map((item) => item.player_id);
    const presentCohort = to && to >= today ? [...memberships.values()].flatMap((ids) => [...ids]) : [];
    const observedBaselines = [...referenceByPlayer.values()].filter((item) => inFollowUpRange(item.training_date)).map((item) => item.player_id);
    const cohort = new Set([...historicalCohort, ...presentCohort, ...observedBaselines, ...followUpByPlayer.keys()]);
    const attendanceByPlayer = group(trainingAttendance, (item) => item.player_id);
    const disciplineByPlayer = group(events.filter((item) => item.presence), (item) => item.presence!.player_id);
    const appearancesByPlayer = group(appearances, (item) => item.player_id);
    statistics = {
      ...selection,
      period: { dateFrom: from, dateTo: to },
      players: half && from && to && from <= to ? [...cohort].flatMap((id) => {
        const player = players.get(id);
        if (!player || !selected(id)) return [];
        const baseline = referenceByPlayer.get(id);
        const followUp = followUpByPlayer.get(id);
        const within = (date: string) => baseline && followUp && baseline.training_date < date && date <= followUp.date;
        const logs = (attendanceByPlayer.get(id) ?? []).filter((item) => within(item.date));
        const history = scopedHistory.get(id) ?? [];
        const coveredTrainings = new Set<string>();
        const loggedTrainings = new Set(logs.map((item) => item.training_id));
        let unknownRoster = false;
        for (const training of held) {
          if (!within(training.session_date)) continue;
          const { members } = coverageByTraining.get(training.id)!;
          if (members) {
            if (members.has(id)) coveredTrainings.add(training.id);
            continue;
          }
          if (loggedTrainings.has(training.id) || history.some((entry) =>
            entry.category_id === training.category_id && entry.season_id === training.season_id &&
            entry.valid_from <= training.session_date && (!entry.valid_to || training.session_date < entry.valid_to)) ||
            (player.category_id === training.category_id && player.joined_date <= training.session_date &&
              (player.status === PlayerStatus.ACTIVE || player.status === PlayerStatus.INJURED))) {
            unknownRoster = true;
          }
        }
        const reliable = coveredTrainings.size > 0 && !unknownRoster;
        const known = logs.filter((item) => item.status !== 'unknown' &&
          (!reliable || coveredTrainings.has(item.training_id)));
        const playerScores = (disciplineByPlayer.get(id) ?? []).filter((item) => within(item.date))
          .flatMap((item) => item.scores.discipline === null ? [] : [item.scores.discipline]);
        const played = (appearancesByPlayer.get(id) ?? []).filter((item) => within(playedMatches.get(item.match_id)!.match_date));
        const minutes = summarizeAppearances(played).minutes_played;
        return [{
          id, name: `${player.first_name} ${player.last_name}`, sortName: sortName(player),
          baseline: baseline ? pickAbilityRatings(baseline) : null, followUp: followUp?.ratings ?? null,
          baselineDate: baseline?.training_date ?? null, followUpDate: followUp?.date ?? null,
          attendance: percentage(known.filter((item) => item.status === 'present' || item.status === 'late').length, known.length),
          knownTrainings: known.length, expectedTrainings: reliable ? coveredTrainings.size : null,
          coverage: percentage(known.length, reliable ? coveredTrainings.size : null),
          discipline: average(playerScores), disciplineCount: playerScores.length,
          minutes: minutes.count && minutes.count === played.length ? minutes.total : null, minutesCount: minutes.count, appearances: played.length,
        }];
      }).sort((a, b) => a.id.localeCompare(b.id)) : [],
    };
  }
  return {
    scope_season_id: scope.seasonId ?? null,
    scope_category_id: scope.categoryId ?? null,
    summary: { ...overall.summary, active_players: [...roster].filter((id) => players.get(id)?.status === PlayerStatus.ACTIVE).length,
      total_players: roster.size, paused_plans_count: plans.filter((item) => item.status === DevelopmentPlanStatus.PAUSED).length,
      plan_completion_rate: percentage(overall.summary.achieved_plans_count, plans.length) },
    evaluation_averages: overall.evaluationAverages,
    remarks_summary: overall.remarks,
    attendance_breakdown: overall.attendance,
    category_breakdown: categories.map((item) => {
      const category = summarize(item.id);
      return { ...category.summary, category_id: item.id, category_name: item.name, age_group: item.age_group,
        season_id: item.season_id, season_name: seasons.get(item.season_id)?.name ?? '', player_count: memberships.get(item.id)!.size,
        avg_training_rating: category.attendance.avg_training_rating };
    }).sort((a, b) => b.season_name.localeCompare(a.season_name) || a.category_name.localeCompare(b.category_name) ||
      a.category_id.localeCompare(b.category_id)),
    top_contributors: contributors,
    details: {
      ...(reportPlayers ? { reportPlayers, reportEvents: {
        ratedTrainingCount: new Set(events.filter((item) => item.type === 'training' && item.scores.sport !== null)
          .map((item) => item.key.split(':')[1])).size,
        trainings: trainings.map(({ title, session_date, focus_area, status }) => ({ title, session_date, focus_area, status }))
          .sort((a, b) => a.session_date.localeCompare(b.session_date) || a.title.localeCompare(b.title)),
        fixtures: matches.map(({ opponent, match_date, stage, status, goals_for, goals_against, penalties_for, penalties_against, tournament_id }) =>
          ({ opponent, match_date, stage: stage ?? null, status, goals_for, goals_against,
            penalties_for: penalties_for ?? null, penalties_against: penalties_against ?? null, tournament_id: tournament_id ?? null }))
          .sort((a, b) => a.match_date.localeCompare(b.match_date) || a.opponent.localeCompare(b.opponent)),
      } } : {}),
      statistics,
      period: { dateFrom: scope.dateFrom, dateTo: scope.dateTo },
      training: { scheduled: trainings.filter((item) => item.status === TrainingStatus.SCHEDULED).length,
        completed: held.length, cancelled: trainings.filter((item) => item.status === TrainingStatus.CANCELLED).length,
        known_duration_count: duration.length, total_minutes: duration.length ? duration.reduce((sum, value) => sum + value, 0) : null,
        average_minutes: average(duration) },
      attendance_quality: overall.quality,
      scoring: { training: scoringFor('training'), match: scoringFor('match'), tournament: scoringFor('tournament') },
      evaluations: points,
      baseline_references: baselines.map((item) => pointFor(item, item.evaluation_id, item.training_date, 'baseline', item.kind))
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
      player_profile: profile,
      evaluation_sources: sourceSummaries,
      progress,
      dashboard: {
        players: authorizedPeople,
        period: { dateFrom: scope.dateFrom ?? dates[0], dateTo: scope.dateTo ?? dates.at(-1) },
        trend,
        focus: [...group(trainings, (item) => item.focus_area)].map(([key, entries]) => ({ key, count: entries.length })).sort((a, b) => a.key.localeCompare(b.key)),
        topics: [...group(trainings.filter((item) => item.title.trim()), (item) => item.title.trim())]
          .map(([key, entries]) => ({ key, count: entries.length })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
        absence_reasons: absenceReasons,
        scores: { ...summarizeEventScores(events), sportCount: events.filter((item) => item.scores.sport !== null).length,
          finalCount: events.filter((item) => item.scores.final !== null).length,
          disciplineCount: events.filter((item) => item.scores.discipline !== null).length },
        disciplines: { training: disciplineFor('training'), match: disciplineFor('match'), tournament: disciplineFor('tournament') },
        shootouts: { regular: shootouts(false), tournament: shootouts(true) },
        progression: { average: average([...playerProgress.values()].map((item) => item.change)),
          players: playerProgress.size, evaluations: comparable.length },
        rows: tableRows,
      },
      matches: { regular: matchStats(matches.filter((item) => !item.tournament_id), appearances.filter((item) => !playedMatches.get(item.match_id)?.tournament_id)),
        tournament: matchStats(matches.filter((item) => item.tournament_id), appearances.filter((item) => playedMatches.get(item.match_id)?.tournament_id)) },
      tournaments: tournaments.map(({ id, category_id, season_id, status, start_date, end_date, placement, name, teams, members }) => {
        const roster = (members ?? []).filter(m => selected(m.player_id));
        return { id, category_id, season_id, status, start_date, end_date, placement, name,
          teams: teams?.flatMap(team => {
            const squad = roster.filter(m => m.team_id === team.id);
            return scope.playerId && !squad.length ? [] : [{ ...team, invited: squad.filter(m => m.invited).length,
              played: squad.filter(m => m.played).length }];
          }) };
      }).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id.localeCompare(b.id)),
      development_goals: plans.map(({ id, player_id, category_id, season_id, status, target_date, progress_percent, title }) =>
        ({ id, player_id, category_id, season_id, status, target_date, progress_percent, title })).sort((a, b) => a.id.localeCompare(b.id)),
    },
  };
}
