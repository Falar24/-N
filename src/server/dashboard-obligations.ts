import { trainingAttendanceCoverage, trainingAttendanceMembers } from './training-attendance-coverage.ts';
import type { DashboardContext, DashboardEvent, DashboardObligation, ObligationStatus, ObligationType } from '../shared/dashboard.ts';
import { assessmentPeriods } from '../shared/periodic-evaluation.ts';
import { addDaysToIsoDate } from '../shared/training-dates.ts';
import { MatchStatus, PlayerStatus, TrainingStatus } from '../shared/types.ts';
import { attendanceStatus } from './analytics.ts';
import { dashboardContext, ended, openGoal, type DashboardOperationsData } from './dashboard-operations-data.ts';

function group<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const entries = groups.get(id) ?? [];
    entries.push(item);
    groups.set(id, entries);
  }
  return groups;
}

export function dashboardObligations(data: DashboardOperationsData, today: string, now: Date,
  projection: 'summary' | 'calendar' | 'obligations' = 'obligations') {
  const evaluationOnly = projection === 'calendar';
  const obligations: DashboardObligation[] = [];
  const evaluationEvents: DashboardEvent[] = [];
  const totals = { UPCOMING: 0, OVERDUE: 0, INCOMPLETE: 0 };
  const byType: Partial<Record<ObligationType, number>> = {};
  const byCategory: Record<string, number> = Object.create(null);
  const add = (type: ObligationType, status: ObligationStatus, key: string, title: string, context: DashboardContext,
    counts?: { expected: number | null; completed: number | null; affectedPlayers: number | null }, dueDate: string | null = null,
    evaluationPhase?: DashboardObligation['evaluationPhase']) => {
    if (evaluationOnly) return;
    if (projection === 'summary') {
      totals[status]++;
      byType[type] = (byType[type] ?? 0) + 1;
      byCategory[context.categoryId] = (byCategory[context.categoryId] ?? 0) + 1;
      return;
    }
    obligations.push({ id: type + ':' + key, type, status, title, context, dueDate, ...(evaluationPhase && { evaluationPhase }),
      expected: counts?.expected ?? null, completed: counts?.completed ?? null, affectedPlayers: counts?.affectedPlayers ?? null });
  };
  const counted = (expected: number, completed: number) => ({ expected, completed, affectedPlayers: expected - completed });
  const held = data.trainings.filter((item) => item.status === TrainingStatus.COMPLETED &&
    (!evaluationOnly || (item.session_date === today && data.frequencies.get(item.category_id) === 'training')) &&
    ended(item.session_date, item.end_time, today, now));
  const history = group(data.history, (item) => item.category_id);
  const players = new Map(data.players.map((item) => [item.id, item]));
  const currentMemberships = new Map(data.history.filter((item) => item.valid_from <= today && (!item.valid_to || item.valid_to >= today) &&
    players.get(item.player_id)?.category_id === item.category_id).map((item) => [item.player_id, item]));
  const attendance = group(data.attendance, (item) => item.training_session_id);
  const discipline = group(data.discipline.filter((item) => item.event_type === 'training'), (item) => item.event_id);
  const trainingDetails = group(data.evaluations.filter((item) => item.training_id && !item.tournament_id && !item.match_id), (item) => item.training_id!);
  const sameCategory = (a: { category_id: string; season_id: string }, b: typeof a) =>
    a.category_id === b.category_id && a.season_id === b.season_id;
  const baselineKey = (season: string, semester: string, player: string) => [season, semester, player].join(':');
  const baselines = new Set(data.baselines.map((item) => baselineKey(item.season_id, item.kind, item.player_id)));
  const seenBaselines = new Set<string>();
  const participating = new Map<string, string[]>();
  const staleTrainings = evaluationOnly ? [] : data.trainings.filter((item) =>
    item.status === TrainingStatus.SCHEDULED && ended(item.session_date, item.end_time, today, now));
  for (const item of staleTrainings) {
    add('TRAINING_STATUS', 'INCOMPLETE', item.id, item.title, { ...dashboardContext(item), trainingId: item.id });
  }
  const attendanceMembersByDate = new Map<string, ReadonlySet<string> | null>();
  const addAttendance = (item: typeof held[number], observed: ReadonlySet<string>, excluded: ReadonlySet<string>) => {
    if (item.unavailable_records?.includes('ATTENDANCE')) return;
    const key = [item.school_id, item.season_id, item.category_id, item.session_date].join(':');
    if (!attendanceMembersByDate.has(key)) {
      attendanceMembersByDate.set(key, trainingAttendanceMembers(item, { players: data.players, history: history.get(item.category_id) ?? [] }));
    }
    const coverage = trainingAttendanceCoverage(item.confirmed_roster ? new Set(item.confirmed_roster) :
      attendanceMembersByDate.get(key) ?? null, observed, excluded, !!item.confirmed_roster);
    const { expected, recorded } = coverage;
    if (expected === null || recorded < expected || (coverage.outside ?? 0) > 0) {
      add('ATTENDANCE', 'INCOMPLETE', item.id, item.title, { ...dashboardContext(item), trainingId: item.id },
        expected === null ? { expected: null, completed: recorded, affectedPlayers: null } : counted(expected, recorded));
    }
  };
  const noPlayers = new Set<string>();
  const recordedSessions = held.filter((item) => {
    if (attendance.has(item.id) || discipline.has(item.id)) return true;
    if (!evaluationOnly) addAttendance(item, noPlayers, noPlayers);
    return false;
  });
  recordedSessions.sort((a, b) => a.session_date.localeCompare(b.session_date) ||
    (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.id.localeCompare(b.id));
  for (const item of recordedSessions) {
    const context = { ...dashboardContext(item), trainingId: item.id };
    const records = new Map((attendance.get(item.id) ?? []).filter((row) => sameCategory(row, item)).map((row) => [row.player_id, row]));
    const outcomes = new Map((discipline.get(item.id) ?? []).filter((row) => sameCategory(row, item)).map((row) => [row.player_id, row]));
    const observed = [...new Set([...records.keys(), ...outcomes.keys()])].filter((id) => players.has(id));
    const present = observed.filter((id) => {
      const status = attendanceStatus(records.get(id), outcomes.get(id));
      return status === 'present' || status === 'late';
    });
    if (present.length && item.session_date === today && data.frequencies.get(item.category_id) === 'training') {
      participating.set(item.id, present);
    }
    if (evaluationOnly) continue;
    const known = new Set([...new Set([...records.keys(), ...outcomes.keys()])]
      .filter((id) => attendanceStatus(records.get(id), outcomes.get(id)) !== 'unknown'));
    const excluded = new Set([...outcomes.values()].filter((row) => !row.expected).map((row) => row.player_id));
    addAttendance(item, known, excluded);
    const details = new Set((trainingDetails.get(item.id) ?? []).filter((row) => sameCategory(row, item)).map((row) => row.player_id));
    const rated = present.filter((id) => details.has(id) || records.get(id)?.training_rating != null).length;
    if (rated < present.length && !item.unavailable_records?.includes('TRAINING_RATING')) add('TRAINING_RATING', 'INCOMPLETE', item.id, item.title, context, counted(present.length, rated));

    const semester = data.semesters.find((sem) => sem.season_id === item.season_id && sem.start_date <= item.session_date && item.session_date <= sem.end_date);
    if (!semester || item.unavailable_records?.includes('BASELINE')) continue;
    const pending = present.filter((id) => {
      const key = baselineKey(item.season_id, semester.kind, id);
      const player = players.get(id)!;
      const membershipStart = currentMemberships.get(id)?.valid_from;
      if (player.category_id !== item.category_id || player.joined_date > item.session_date ||
        (membershipStart && membershipStart > player.joined_date && membershipStart > semester.start_date) ||
        baselines.has(key) || seenBaselines.has(key)) return false;
      seenBaselines.add(key);
      return true;
    });
    if (pending.length) add('BASELINE', 'INCOMPLETE', item.id, item.title, { ...context, semester: semester.kind }, counted(pending.length, 0));
  }

  const todayPlus30 = addDaysToIsoDate(today, 29);
  const roster = group(data.players.filter((item) => item.status === PlayerStatus.ACTIVE || item.status === PlayerStatus.INJURED), (item) => item.category_id);
  const assessmentKey = (season: string, semester: string, kind: string, start: string, end: string) =>
    kind === 'final' ? [season, semester, kind].join(':') : [season, semester, kind, start, end].join(':');
  const assessments = group(data.periodic, (item) => assessmentKey(item.season_id, item.semester_kind, item.kind, item.period_start, item.period_end));
  const heldByCategory = group(held, (item) => item.category_id);
  const semestersBySeason = group(data.semesters, (item) => item.season_id);
  for (const category of data.categories) {
    const categoryHeld = heldByCategory.get(category.id) ?? [];
    const frequency = data.frequencies.get(category.id) ?? 'monthly';
    for (const semester of semestersBySeason.get(category.season_id) ?? []) {
      if (semester.start_date > todayPlus30) continue;
      const periods = assessmentPeriods(semester, frequency, categoryHeld.map((item) => item.session_date))
        .filter((period) => period.period_end >= today && period.period_start <= todayPlus30);
      const final = { period_start: semester.start_date, period_end: semester.end_date };
      for (const [type, period] of [...periods.map((period) => ['PERIODIC', period] as const), ['FINAL', final] as const]) {
        const scope = assessmentKey(category.season_id, semester.kind, type === 'FINAL' ? 'final' : 'periodic', period.period_start, period.period_end);
        const eligible = (roster.get(category.id) ?? []).filter((item) => {
          const membership = currentMemberships.get(item.id);
          const starts = membership?.valid_from ?? item.joined_date;
          const cutoff = period.period_end < today ? period.period_end : today;
          // A player arriving from another category during a window may already have a
          // confirmation outside this scope. Avoid inferring a second requirement.
          const transferredDuringWindow = starts > period.period_start && starts > item.joined_date;
          return starts <= cutoff && item.joined_date <= cutoff && !transferredDuringWindow;
        });
        const present = frequency === 'training' && type === 'PERIODIC'
          ? new Set(categoryHeld.filter((item) => item.session_date === period.period_start).flatMap((item) => participating.get(item.id) ?? []))
          : null;
        const expected = eligible.filter((item) => !present || present.has(item.id));
        const confirmed = new Set((assessments.get(scope) ?? []).map((item) => item.player_id));
        const count = expected.filter((item) => confirmed.has(item.id)).length;
        if (count === expected.length) continue;
        const key = category.id + ':' + scope;
        const context = { categoryId: category.id, seasonId: category.season_id, semester: semester.kind, period };
        const status = period.period_end >= today ? 'UPCOMING' : 'INCOMPLETE';
        const evaluationPhase = period.period_end < today ? 'past' : period.period_start > today ? 'upcoming' : 'in_progress';
        add(type, status, key, type, context, counted(expected.length, count), period.period_end, evaluationPhase);
        if (status === 'UPCOMING') evaluationEvents.push({
          id: type + ':' + key, type, title: type, date: period.period_end, endDate: null,
          startTime: null, endTime: null, location: null, status, context,
        });
      }
    }
  }

  if (evaluationOnly) return { obligations, evaluationEvents, totals, byType, byCategory };

  const tournaments = new Map(data.tournaments.map((item) => [item.id, item]));
  const tournamentMatches = group(data.matches.filter((item) => item.tournament_id), (item) => item.tournament_id!);
  const appearances = group(data.appearances.filter((item) => item.played), (item) => item.match_id);
  const tournamentAssessments = group(data.evaluations.filter((item) => item.tournament_id), (item) => item.tournament_id!);
  for (const item of data.matches) {
    const tournament = item.tournament_id ? tournaments.get(item.tournament_id) : undefined;
    if (item.tournament_id && (!tournament || !sameCategory(tournament, item) || tournament.status === 'cancelled')) continue;
    if (!item.unavailable_records?.includes('MATCH_RESULT') && item.status === MatchStatus.COMPLETED && (item.match_date < today ||
      (item.match_date === today && (!item.kickoff_time || ended(item.match_date, item.kickoff_time, today, now)))) &&
      (item.goals_for == null || item.goals_against == null || (item.penalties_for == null) !== (item.penalties_against == null))) {
      add('MATCH_RESULT', 'INCOMPLETE', item.id, item.opponent,
        { ...dashboardContext(item), matchId: item.id, ...(tournament && { tournamentId: tournament.id }) });
    }
  }
  for (const item of data.tournaments) {
    if (item.status !== 'completed' || item.end_date > today || item.unavailable_records?.includes('TOURNAMENT_EVALUATION')) continue;
    // v11 teams store participation and ratings together. Older tournaments use match appearances.
    const members = (item.members ?? []).filter(member => member.played);
    const rounds = (tournamentMatches.get(item.id) ?? [])
      .filter(match => sameCategory(match, item) && match.status === MatchStatus.COMPLETED);
    const available = rounds.filter(match => !match.unavailable_records?.includes('MATCH_EVALUATION'));
    if (!item.teams && rounds.length && !available.length) continue;
    const played = new Set(item.teams ? members.map(member => member.player_id) :
      available.flatMap(match => (appearances.get(match.id) ?? []).filter(app => sameCategory(app, match)).map(app => app.player_id)));
    const confirmed = new Set(item.teams ? members.filter(member => member.rating != null).map(member => member.player_id) :
      (tournamentAssessments.get(item.id) ?? []).filter(row => sameCategory(row, item)).map(row => row.player_id));
    const completed = [...played].filter((id) => confirmed.has(id)).length;
    if (completed < played.size || (!played.size && !confirmed.size)) {
      add('TOURNAMENT_EVALUATION', 'INCOMPLETE', item.id, item.name, { ...dashboardContext(item), tournamentId: item.id },
        played.size ? counted(played.size, completed) : undefined);
    }
  }

  const nearDeadline = addDaysToIsoDate(today, 7);
  for (const plan of data.plans.filter(openGoal)) {
    if (plan.target_date > nearDeadline) continue;
    add('DEVELOPMENT_GOAL', plan.target_date < today ? 'OVERDUE' : 'UPCOMING', plan.id, plan.title,
      { ...dashboardContext(plan), playerId: plan.player_id, developmentPlanId: plan.id }, counted(1, 0), plan.target_date);
  }
  const statusOrder = { OVERDUE: 0, INCOMPLETE: 1, UPCOMING: 2 };
  obligations.sort((a, b) => statusOrder[a.status] - statusOrder[b.status] ||
    (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.id.localeCompare(b.id));
  return { obligations, evaluationEvents, totals, byType, byCategory };
}
