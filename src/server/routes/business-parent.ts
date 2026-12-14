import type { Request, Router } from 'express';
import { AttendanceStatus, EvaluationRemarkCode, UserRole, type ParentChildProfile } from '../../shared/types.ts';
import { percentage } from '../../shared/analytics-format.ts';
import { PostgresRepository } from '../db/postgres-repository.ts';
import type { QueryableDb } from '../db/postgres.ts';
import { listReportChildren, parentReportScope } from '../parent-reports.ts';
import { playerScoring } from '../scoring.ts';
import { WorkSessionError } from '../security/work-sessions.ts';
import { date, schoolFor, uuid, type Endpoint, type SchoolScope } from './business-master-data.ts';

export async function reportingActor(db: QueryableDb, scope: SchoolScope) {
  const school_id = schoolFor(scope, [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH, UserRole.PARENT]);
  const { rows: [user] } = await db.query<{ id: string; first_name: string; last_name: string }>(
    'SELECT public.academy_training_actor() AS id, a.* FROM public.academy_reporting_actor() a',
  );
  if (!user?.id) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
  return { ...user, school_id, role: scope.effective_role as UserRole };
}

export async function parentContext(db: QueryableDb, scope: SchoolScope) {
  const school = schoolFor(scope, [UserRole.PARENT]);
  const user = await reportingActor(db, scope);
  const repo = new PostgresRepository({ transactionClient: db, parentContext: true });
  const children = await repo.getLinkedPlayerIdsForParent(user.id, school);
  return { school, user, repo, children };
}

function pick<T, K extends keyof T>(row: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, row[key]])) as Pick<T, K>;
}

const childFields = ['id','school_id','first_name','last_name','date_of_birth','gender','position','dominant_foot',
  'joined_date','status','category_id','category_name','age_group','season_id','season_name'] as const;
const attendanceFields = ['id','training_session_id','training_title','session_date','category_id','category_name',
  'season_id','season_name','status','training_rating'] as const;
const evaluationFields = ['id','school_id','player_id','category_id','season_id','evaluation_date','period_label',
  'technical_rating','tactical_rating','physical_rating','mental_rating','base_rating','comment_adjustment','remark_tags',
  'overall_rating','strengths','improvement_areas','rating_scale','training_id','match_id','tournament_id',
  'category_name','season_name','evaluator_name','player_first_name','player_last_name','player_position'] as const;
const planFields = ['id','school_id','player_id','category_id','season_id','title','focus_area','target_date','status',
  'progress_percent','goal_description','action_steps','coach_feedback','category_name','season_name','created_by_name',
  'player_first_name','player_last_name','player_position','created_at','updated_at'] as const;
const matchFields = ['id','match_id','opponent','competition','match_date','is_home','match_status','goals_for','goals_against',
  'category_id','category_name','season_id','season_name','played','started','tournament_id','unknown_stats','minutes_played',
  'goals','assists','yellow_cards','red_cards'] as const;

export const publicParentAttendance = (row: ParentChildProfile['attendance']['history'][number]) => pick(row, attendanceFields);
const parentRemarkCodes = new Set<EvaluationRemarkCode>(Object.values(EvaluationRemarkCode));
export const publicParentEvaluation = (row: ParentChildProfile['evaluations'][number]) => ({
  ...pick(row, evaluationFields),
  remark_tags: row.remark_tags.filter((code) => parentRemarkCodes.has(code)),
});
export const publicParentPlan = (row: ParentChildProfile['development_plans'][number]) => pick(row, planFields);
export const publicParentMatch = (row: ParentChildProfile['matches']['history'][number]) => pick(row, matchFields);

export function publicChildPlayer(player: ParentChildProfile['player']) {
  return { ...pick(player, childFields), history: player.history.map((item) =>
    pick(item, ['id','school_id','player_id','category_id','season_id','valid_from','valid_to','category_name','age_group','season_name'])) };
}

export function publicChild(child: ParentChildProfile) {
  return {
    player: publicChildPlayer(child.player),
    attendance: { summary: child.attendance.summary, history: child.attendance.history.map(publicParentAttendance) },
    evaluations: child.evaluations.map(publicParentEvaluation),
    development_plans: child.development_plans.map(publicParentPlan),
    matches: { summary: child.matches.summary, history: child.matches.history.map(publicParentMatch) },
  };
}

function childId(children: Set<string>, value: unknown) {
  const id = uuid(value, 'INVALID_PLAYER_ID');
  if (!children.has(id)) throw new WorkSessionError(403, 'CHILD_NOT_AVAILABLE');
  return id;
}

export async function parentSharedResponse(db: QueryableDb, scope: SchoolScope, req: Request,
  resource: 'player' | 'attendance' | 'evaluations' | 'plans' | 'matches' | 'scoring') {
  const { children, repo, school } = await parentContext(db, scope);
  const id = childId(children, req.params.id);
  if (resource === 'player') {
    const detailed = await repo.getPlayerDetailsById(id);
    if (!detailed) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    return { player: { ...publicChildPlayer(detailed), notes: '' } };
  }
  if (resource === 'evaluations') return { evaluations: (await repo.listPlayerEvaluations(id, school)).map(publicParentEvaluation) };
  if (resource === 'plans') return { plans: (await repo.listPlayerDevelopmentPlans(id, school)).map(publicParentPlan) };
  const season = req.query.seasonId === undefined ? undefined : uuid(req.query.seasonId);
  if (season && (await repo.getSeasonById(season))?.school_id !== school) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
  if (resource === 'scoring') {
    const { from, to, categoryId } = req.query;
    const start = date(from), end = date(to);
    if ((from !== undefined && !start) || (to !== undefined && !end) || (start && end && start > end)) {
      throw new WorkSessionError(400, 'INVALID_SCORING_PERIOD');
    }
    const category = categoryId === undefined ? undefined : uuid(categoryId);
    if (category && !(await repo.getPlayerCategoryIdsForReport(school, id)).has(category)) {
      throw new WorkSessionError(403, 'CHILD_NOT_AVAILABLE');
    }
    const { summary, events } = await playerScoring(repo, { id, school_id: school },
      { seasonId: season, categoryIds: category ? new Set([category]) : undefined, from: start, to: end });
    return { summary, events: events.map((row) => pick(row, ['key','event_type','event_id','name','date','season_id','status','scores'])) };
  }
  if (resource === 'matches') {
    const history = await repo.getPlayerMatchHistory(id, school, season);
    const played = history.filter((row) => row.played);
    return { history: history.map(publicParentMatch), summary: {
      appearances: played.length, minutes_played: played.reduce((sum, row) => sum + row.minutes_played, 0),
      goals: played.reduce((sum, row) => sum + row.goals, 0), assists: played.reduce((sum, row) => sum + row.assists, 0),
    } };
  }
  const history = await repo.getPlayerAttendanceHistory(id, school, season);
  const count = (status: AttendanceStatus) => history.filter((row) => row.status === status).length;
  const present = count(AttendanceStatus.PRESENT), late = count(AttendanceStatus.LATE);
  const ratings = history.flatMap((row) => row.training_rating === null ? [] : [row.training_rating]);
  return { history: history.map(publicParentAttendance), summary: {
    total: history.length, present, late, absent: count(AttendanceStatus.ABSENT), excused: count(AttendanceStatus.EXCUSED),
    rate: percentage(present + late, history.length),
    avg_training_rating: ratings.length ? Number((ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length).toFixed(2)) : null,
  } };
}

export function registerParentRoutes(router: Router, endpoint: Endpoint) {
  router.get('/parent/children', endpoint(async (db, scope) => {
    const { repo, user, school } = await parentContext(db, scope);
    return { children: (await repo.getParentChildrenProfiles(user.id, school)).map(publicChild) };
  }));
  router.get('/parent/children/:playerId', endpoint(async (db, scope, req) => {
    const { repo, children } = await parentContext(db, scope);
    const child = await repo.getParentChildProfileByPlayerId(childId(children, req.params.playerId));
    if (!child) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    return { child: publicChild(child) };
  }));
  router.get('/parent/reports/options', endpoint(async (db, scope, req) => {
    const { repo, user, school, children: links } = await parentContext(db, scope);
    const children = await listReportChildren(repo, user);
    const selected = req.query.playerId === undefined ? (children.length === 1 ? children[0].id : undefined)
      : childId(links, req.query.playerId);
    if (!selected) return { children, seasons: [], semesters: [] };
    const options = await parentReportScope(repo, school, user, selected);
    return { children, selected, seasons: options.seasons, semesters: options.semesters };
  }));
}
