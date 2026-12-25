import type { Response } from 'express';
import { dashboardPeriods, obligationStatuses, obligationTypes, type AdvancedDashboard, type CalendarWindow,
  type DashboardHistory, type DashboardScopeQuery, type DashboardPage, type DashboardPeriod } from '../shared/dashboard.ts';
import { isReportCalendarDate, resolveReportPeriod } from '../shared/report-periods.ts';
import { getTodayInZagreb } from '../shared/training-dates.ts';
import { PlayerStatus, TrainingStatus, UserRole, type DashboardSummary, type User } from '../shared/types.ts';
import { buildAnalyticsOverview, type AnalyticsData } from './analytics.ts';
import { dashboardObligations } from './dashboard-obligations.ts';
import { calendarEnd, dashboardCalendar } from './dashboard-operations-data.ts';
import type { AcademyRepository } from './db/repository.ts';
import { resolveScopedSchoolId, type AuthenticatedRequest } from './middleware/security.ts';

export const dashboardCoach = (role: UserRole) => role === UserRole.HEAD_COACH || role === UserRole.ASSISTANT_COACH;

export async function legacyStaffDashboard(repo: AcademyRepository, user: User, schoolId: string,
  filters: DashboardScopeQuery): Promise<DashboardSummary> {
  const school = await repo.getSchoolById(schoolId);
  const seasons = await repo.listSeasons(schoolId);
  const coach = dashboardCoach(user.role);
  const assignedCatIds = coach ? await repo.getAssignedCategoryIdsForCoach(user.id, schoolId) : null;
  const season = filters.seasonId ? seasons.find((item) => item.id === filters.seasonId)
    : seasons.find((item) => item.is_current) ?? seasons[0];
  const scope = { assignedCatIds, categoryId: filters.categoryId, seasonId: season?.id };
  const data = await repo.getAnalyticsData(schoolId, scope);
  const { summary } = buildAnalyticsOverview(schoolId, scope, data);
  const categoryIds = new Set(data.categories.map((item) => item.id));
  const players = data.players.filter((item) => categoryIds.has(item.category_id));
  const playerCounts = new Map<string, number>();
  for (const item of players) playerCounts.set(item.category_id, (playerCounts.get(item.category_id) ?? 0) + 1);
  return {
    role: user.role, school_name: school?.name, school_short_name: school?.short_name, school_logo: school?.logo,
    active_season_name: season?.name ?? null, category_count: categoryIds.size, player_count: players.length,
    training_count: summary.training_count, completed_training_count: summary.completed_training_count,
    attendance_rate: summary.attendance_rate, match_count: summary.match_count, completed_match_count: summary.completed_match_count,
    evaluation_count: summary.evaluation_count, active_development_plans_count: summary.active_plans_count,
    ...(coach ? { assigned_categories: data.categories.map(({ id, name, age_group, season_id }) => ({
      id, name, age_group, season_name: seasons.find((item) => item.id === season_id)?.name ?? '', player_count: playerCounts.get(id) ?? 0,
    })) } : { coach_count: await repo.countDashboardCoaches(schoolId, categoryIds, Boolean(filters.categoryId)) }),
  };
}

function historyProjection(data: AnalyticsData, analytics: ReturnType<typeof buildAnalyticsOverview>,
  from: string, to: string): DashboardHistory {
  const { details, summary, attendance_breakdown: attendance } = analytics;
  const counts = new Map<string, { scheduled: number; cancelled: number }>();
  for (const item of data.trainings) {
    if (item.session_date < from || item.session_date > to) continue;
    const count = counts.get(item.category_id) ?? { scheduled: 0, cancelled: 0 };
    if (item.status === TrainingStatus.SCHEDULED) count.scheduled++;
    if (item.status === TrainingStatus.CANCELLED) count.cancelled++;
    counts.set(item.category_id, count);
  }
  return {
    training: details.training, attendance: { ...details.attendance_quality, rate: summary.attendance_rate,
      present: attendance.present, late: attendance.late, excused: attendance.excused },
    scores: details.dashboard.scores, matches: details.matches, tournaments: details.tournaments.length,
    activeGoals: summary.active_plans_count, progress: details.dashboard.progression,
    categories: analytics.category_breakdown.map((item) => ({
      id: item.category_id, total: item.training_count, completed: item.completed_training_count,
      scheduled: counts.get(item.category_id)?.scheduled ?? 0, cancelled: counts.get(item.category_id)?.cancelled ?? 0,
    })),
  };
}

function integer(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= max ? number : null;
}

function paginate<T>(items: T[], today: string, page: number, limit: number): DashboardPage<T> {
  const start = (page - 1) * limit;
  return { today, page, limit, total: items.length, items: items.slice(start, start + limit) };
}

export async function advancedDashboard(repo: AcademyRepository, req: AuthenticatedRequest, res: Response,
  mode: 'summary' | 'calendar' | 'obligations', now = new Date()) {
  res.set('Cache-Control', 'no-store');
  const user = req.auth!.user;
  if (user.role === UserRole.PARENT) return res.status(403).json({ error: 'Staff access required' });
  const allowedParams = ['schoolId', 'seasonId', 'categoryId', ...(mode === 'summary'
    ? ['period', 'semester', 'dateFrom', 'dateTo']
    : mode === 'calendar' ? ['window', 'page', 'limit'] : ['status', 'type', 'page', 'limit', 'obligationId'])];
  if (Object.keys(req.query).some((key) => !allowedParams.includes(key))) {
    return res.status(400).json({ error: 'Unsupported dashboard filter' });
  }
  const { obligationId } = req.query;
  if (obligationId !== undefined && (typeof obligationId !== 'string' || !obligationId.trim() || obligationId.length > 512)) {
    return res.status(400).json({ error: 'Invalid obligation identifier' });
  }
  const { schoolId, seasonId, categoryId, period, semester, dateFrom, dateTo, page, limit, window, status, type } = req.query;
  if ([schoolId, seasonId, categoryId].some((value) => value !== undefined && (typeof value !== 'string' || !value.trim()))) {
    return res.status(400).json({ error: 'Invalid dashboard scope' });
  }
  if ((dateFrom !== undefined && !isReportCalendarDate(dateFrom)) ||
    (dateTo !== undefined && !isReportCalendarDate(dateTo)) ||
    (typeof dateFrom === 'string' && typeof dateTo === 'string' && dateFrom > dateTo)) {
    return res.status(400).json({ error: 'Invalid dashboard date range' });
  }
  const today = getTodayInZagreb(now);
  const pageNumber = integer(page, 1, 1_000_000);
  const pageLimit = integer(limit, 20, 100);
  if (mode !== 'summary' && (pageNumber === null || pageLimit === null)) {
    return res.status(400).json({ error: 'Invalid pagination' });
  }
  if (mode === 'calendar' && window !== undefined && window !== 'today' && window !== '7' && window !== '30') {
    return res.status(400).json({ error: 'Invalid calendar window' });
  }
  if (mode === 'obligations' &&
      ((status !== undefined && !obligationStatuses.some((value) => value === status)) ||
      (type !== undefined && !obligationTypes.some((value) => value === type)))) {
    return res.status(400).json({ error: 'Invalid obligation filter' });
  }
  const global = user.role === UserRole.SUPERADMIN;
  if (global && (schoolId !== undefined || seasonId !== undefined || categoryId !== undefined)) {
    return res.status(403).json({ error: 'Global dashboard does not expose school-specific records' });
  }
  const school = global ? null : await resolveScopedSchoolId(req, res, repo, schoolId as string | undefined);
  if (!global && !school) return;
  const assignments = school && dashboardCoach(user.role) ? await repo.getAssignedCategoryIdsForCoach(user.id, school) : null;
  const [availableSeasons, availableCategories] = school ? await Promise.all([
    repo.listSeasons(school), repo.getDashboardCategories(school, assignments),
  ]) : [[], []];
  const seasonKeys = new Set(availableCategories.map((item) => item.season_id));
  const seasons = availableSeasons.filter((item) => !assignments || seasonKeys.has(item.id))
    .sort((a, b) => b.start_date.localeCompare(a.start_date) || a.id.localeCompare(b.id));
  availableCategories.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const category = availableCategories.find((item) => item.id === categoryId);
  if ((categoryId && !category) || (seasonId && !seasons.some((item) => item.id === seasonId)) ||
      (category && seasonId && category.season_id !== seasonId)) {
    return res.status(403).json({ error: 'Dashboard scope is not authorized' });
  }
  const selectedSeason = seasons.find((item) => item.id === (seasonId ?? category?.season_id)) ??
    seasons.find((item) => item.is_current) ?? null;
  const snapshot = { today, referenceTime: now.toISOString() };
  const kind = period ?? 'month';
  if (mode === 'summary' && (!dashboardPeriods.some((value) => value === kind) ||
      (semester !== undefined && semester !== 'autumn' && semester !== 'spring'))) {
    return res.status(400).json({ error: 'Invalid dashboard period' });
  }
  const semesters = kind === 'semester' && mode === 'summary' && school && selectedSeason
    ? await repo.listSemesters(school, selectedSeason.id) : [];
  const boundary = mode === 'summary' ? resolveReportPeriod({
    kind: kind as DashboardPeriod, anchor: today, from: dateFrom as string, to: dateTo as string,
    seasonId: selectedSeason?.id, semester: semester as 'autumn' | 'spring' | undefined,
  }, seasons, semesters) : null;
  if (mode === 'summary' && (!boundary?.from || !boundary.to)) {
    return res.status(400).json({ error: 'Invalid or unavailable dashboard date range' });
  }
  const from = boundary?.from ?? today;
  const to = boundary?.to ?? today;
  const response: AdvancedDashboard = {
    ...snapshot, role: user.role, scope: { schoolId: school, categoryId: category?.id ?? null, seasonId: selectedSeason?.id ?? null },
    categories: availableCategories.map(({ id, name, season_id }) => ({ id, name, season_id })),
    seasons: seasons.map(({ id, name, start_date, end_date, is_current }) => ({ id, name, start_date, end_date, is_current })),
    period: mode === 'summary' ? { kind: kind as DashboardPeriod, from, to } : null,
    current: null, global: null, history: null, operations: null,
    methodology: {
      timeZone: 'Europe/Zagreb', bounds: 'inclusive', durationUnit: 'minutes',
      scoreScales: { sport: [1, 10], final: [1, 10], discipline: [0, 100] },
      attendanceDenominator: 'known_held_training_outcomes', coverageDenominator: 'explicitly_expected_records',
      progressBasis: 'confirmed_semester_baseline',
    },
  };
  if (!school) {
    if (mode !== 'summary') return res.json(paginate([], today, pageNumber!, pageLimit!));
    response.global = await repo.getDashboardGlobal(from, to);
    return res.json(response);
  }

  const categoryIds = new Set(availableCategories.filter((item) => !category || item.id === category.id).map((item) => item.id));
  const opsSeasons = new Set(seasons.filter((item) => item.end_date >= today &&
    item.start_date <= calendarEnd(today, '30') && (!seasonId || item.id === seasonId)).map((item) => item.id));
  const opsCategories = availableCategories.filter((item) => categoryIds.has(item.id) && opsSeasons.has(item.season_id));
  const historyScope = {
    assignedCatIds: categoryIds, seasonId: selectedSeason?.id, categoryId: category?.id, dateFrom: from, dateTo: to,
  };
  const currentCategoryIds = new Set(availableCategories.filter((item) => categoryIds.has(item.id) &&
    (!selectedSeason || item.season_id === selectedSeason.id)).map((item) => item.id));
  const through = calendarEnd(today, mode === 'calendar' ? (window ?? 'today') as CalendarWindow : '30');
  const [operationsData, historicalData, coaches] = await Promise.all([
    repo.getDashboardOperations(school, opsCategories, today, through, mode === 'calendar'),
    mode === 'summary' ? repo.getAnalyticsData(school, historyScope) : null,
    mode === 'summary' ? repo.countDashboardCoaches(school, currentCategoryIds, Boolean(assignments || category)) : 0,
  ]);
  const { obligations, evaluationEvents, totals, byType, byCategory } = dashboardObligations(operationsData, today, now, mode);
  if (mode === 'obligations') return res.json(paginate(obligations.filter((item) =>
    (!obligationId || item.id === obligationId) && (!type || item.type === type) &&
    (!status || item.status === status)), today, pageNumber!, pageLimit!));

  const calendar = dashboardCalendar(operationsData, evaluationEvents, today, through);
  if (mode === 'calendar') return res.json(paginate(calendar, today, pageNumber!, pageLimit!));
  const activitiesToday = calendar.filter((item) => item.date <= today);
  const weekEnd = calendarEnd(today, '7');
  response.operations = { today: { total: activitiesToday.length, items: activitiesToday.slice(0, 10) },
    next7Days: calendar.filter((item) => item.date <= weekEnd).length, next30Days: calendar.length,
    obligations: totals, byType, byCategory };
  const data = historicalData!;
  const currentCategories = new Set(data.categories.map((item) => item.id));
  const currentPlayers = data.players.filter((item) => currentCategories.has(item.category_id));
  response.current = { activePlayers: currentPlayers.filter((item) => item.status === PlayerStatus.ACTIVE).length,
    injuredPlayers: currentPlayers.filter((item) => item.status === PlayerStatus.INJURED).length,
    activeCoaches: coaches, categories: currentCategories.size };
  response.history = historyProjection(data, buildAnalyticsOverview(school, historyScope, data), from, to);
  return res.json(response);
}
