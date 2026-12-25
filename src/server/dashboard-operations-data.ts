import type { DashboardEvent, CalendarWindow } from '../shared/dashboard.ts';
import type { EvaluationFrequency } from '../shared/periodic-evaluation.ts';
import { isReportCalendarDate } from '../shared/report-periods.ts';
import { addDaysToIsoDate, ZAGREB_TIMEZONE } from '../shared/training-dates.ts';
import { DevelopmentPlanStatus } from '../shared/types.ts';
import type { AnalyticsData } from './analytics.ts';

type Projection<T extends readonly unknown[], K extends keyof T[number]> = Pick<T[number], K>[];
type ScopeFields = 'category_id' | 'season_id';
type EventProjection<T extends readonly unknown[], K extends keyof T[number], R extends string> =
  (Pick<T[number], K> & { unavailable_records?: R[] })[];
export interface DashboardOperationsData {
  categories: AnalyticsData['categories'];
  players: Projection<AnalyticsData['players'], 'id' | 'category_id' | 'joined_date' | 'status'>;
  history: AnalyticsData['history'];
  trainings: EventProjection<AnalyticsData['trainings'], ScopeFields | 'school_id' | 'id' | 'title' | 'session_date' | 'start_time' | 'end_time' | 'location' | 'status' | 'confirmed_roster',
    'ATTENDANCE' | 'TRAINING_RATING' | 'BASELINE'>;
  attendance: Projection<AnalyticsData['attendance'], ScopeFields | 'training_session_id' | 'player_id' | 'status' | 'training_rating'>;
  matches: EventProjection<AnalyticsData['matches'], ScopeFields | 'id' | 'opponent' | 'match_date' | 'kickoff_time' |
    'location' | 'status' | 'tournament_id' | 'goals_for' | 'goals_against' | 'penalties_for' | 'penalties_against', 'MATCH_RESULT' | 'MATCH_EVALUATION'>;
  appearances: Projection<AnalyticsData['appearances'], ScopeFields | 'match_id' | 'player_id' | 'played'>;
  evaluations: Projection<AnalyticsData['evaluations'], ScopeFields | 'player_id' | 'training_id' | 'match_id' | 'tournament_id'>;
  plans: Projection<AnalyticsData['plans'], ScopeFields | 'id' | 'title' | 'player_id' | 'target_date' | 'status' | 'progress_percent'>;
  tournaments: EventProjection<AnalyticsData['tournaments'], ScopeFields | 'id' | 'name' | 'location' | 'start_date' | 'end_date' | 'status' | 'teams' | 'members', 'TOURNAMENT_EVALUATION'>;
  semesters: AnalyticsData['semesters'];
  baselines: Projection<AnalyticsData['baselines'], ScopeFields | 'player_id' | 'kind'>;
  periodic: Projection<AnalyticsData['periodic'], ScopeFields | 'player_id' | 'kind' | 'semester_kind' | 'period_start' | 'period_end'>;
  discipline: Projection<AnalyticsData['discipline'], ScopeFields | 'player_id' | 'event_id' | 'event_type' | 'status' | 'expected'>;
  frequencies: Map<string, EvaluationFrequency>;
}

export function emptyDashboardOperations(): DashboardOperationsData {
  return { categories: [], players: [], history: [], trainings: [], attendance: [], matches: [], appearances: [],
    evaluations: [], plans: [], tournaments: [], semesters: [], baselines: [], periodic: [], discipline: [], frequencies: new Map() };
}

export function openGoal(plan: DashboardOperationsData['plans'][number]) {
  return plan.status === DevelopmentPlanStatus.ACTIVE && plan.progress_percent < 100 && isReportCalendarDate(plan.target_date);
}

export const dashboardContext = (item: { category_id: string; season_id: string }) =>
  ({ categoryId: item.category_id, seasonId: item.season_id });

const zagrebClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZAGREB_TIMEZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function ended(date: string, time: string | null, today: string, now: Date) {
  if (!isReportCalendarDate(date)) return false;
  if (date < today) return true;
  return date === today && time !== null && /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time) &&
    (time.length === 5 ? time + ':00' : time) <= zagrebClock.format(now);
}

export function calendarEnd(today: string, window: CalendarWindow) {
  return addDaysToIsoDate(today, window === 'today' ? 0 : Number(window) - 1);
}

function calendarTime(time: string | null) {
  return time?.replace(/^(\d{2}:\d{2}):00$/, '$1') || null;
}

export function dashboardCalendar(data: DashboardOperationsData, evaluations: DashboardEvent[], from = '', through = '9999-12-31') {
  const overlaps = (start: string, end = start) => start <= through && end >= from && isReportCalendarDate(start);
  const events = evaluations.filter((item) => overlaps(item.date));
  for (const item of data.trainings) if (overlaps(item.session_date)) events.push({
    id: 'training:' + item.id, type: 'TRAINING', title: item.title, date: item.session_date, endDate: null,
    startTime: calendarTime(item.start_time), endTime: calendarTime(item.end_time), location: item.location || null,
    status: item.status, context: { ...dashboardContext(item), trainingId: item.id },
  });
  const tournaments = new Map(data.tournaments.map((item) => [item.id, item]));
  for (const item of data.matches) {
    if (!overlaps(item.match_date)) continue;
    const tournament = item.tournament_id ? tournaments.get(item.tournament_id) : undefined;
    if (item.tournament_id && (!tournament || tournament.category_id !== item.category_id || tournament.season_id !== item.season_id)) continue;
    events.push({
      id: 'match:' + item.id, type: tournament ? 'TOURNAMENT_MATCH' : 'MATCH', title: item.opponent,
      date: item.match_date, endDate: null, startTime: calendarTime(item.kickoff_time), endTime: null,
      location: item.location || null, status: item.status,
      context: { ...dashboardContext(item), matchId: item.id, ...(tournament && { tournamentId: tournament.id }) },
    });
  }
  for (const item of data.tournaments) if (overlaps(item.start_date, item.end_date)) events.push({
    id: 'tournament:' + item.id, type: 'TOURNAMENT', title: item.name, date: item.start_date,
    endDate: item.end_date, startTime: null, endTime: null, location: item.location || null, status: item.status,
    context: { ...dashboardContext(item), tournamentId: item.id },
  });
  for (const item of data.plans) if (item.target_date >= from && item.target_date <= through && openGoal(item)) events.push({
    id: 'goal:' + item.id, type: 'DEVELOPMENT_GOAL', title: item.title, date: item.target_date,
    endDate: null, startTime: null, endTime: null, location: null, status: item.status,
    context: { ...dashboardContext(item), developmentPlanId: item.id, playerId: item.player_id },
  });
  return [...new Map(events.map((item) => [item.id, item])).values()]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.id.localeCompare(b.id));
}
