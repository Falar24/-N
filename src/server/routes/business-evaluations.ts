import { parentSharedResponse } from './business-parent.ts';
import { randomUUID } from 'node:crypto';
import type { Request, Router } from 'express';
import { getScoringEvent } from '../scoring.ts';
import { abilityFields, computeSportsScores, isSportsRating } from '../../shared/scoring.ts';
import { readAbilityRatings, semesterKinds } from '../../shared/semester.ts';
import { abilityMean, assessmentKinds, evaluationFrequencies } from '../../shared/periodic-evaluation.ts';
import { getTodayInZagreb } from '../../shared/training-dates.ts';
import { DevelopmentFocus, DevelopmentPlanStatus, UserRole, type Player } from '../../shared/types.ts';
import type { QueryableDb } from '../db/postgres.ts';
import { isValidProgress, parseRemarkTags } from '../evaluation-input.ts';
import { assessmentWorkspace, type AssessmentPlayer } from '../periodic-evaluation.ts';
import { WorkSessionError } from '../security/work-sessions.ts';
import { playerSemesterProgress, trainingEvaluationEditor } from '../semester.ts';
import { actor, training } from './business-training.ts';
import {
  date, field, optional, repository, required, schoolFor, text, trimmed, uuid,
  type Endpoint, type SchoolScope,
} from './business-master-data.ts';

const administrators = [UserRole.SCHOOL_ADMIN];
const managers = [...administrators, UserRole.HEAD_COACH];
const staff = [...managers, UserRole.ASSISTANT_COACH];
const planStatuses = Object.values(DevelopmentPlanStatus);
const developmentFocuses = Object.values(DevelopmentFocus);

function payload(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || 'entries' in body) {
    throw new WorkSessionError(400, 'INVALID_INDIVIDUAL_RECORD');
  }
  return body as Record<string, unknown>;
}

function evaluationFields(body: Record<string, unknown>) {
  return {
    period_label: optional(body.period_label, text, 'INVALID_EVALUATION_LABEL'),
    strengths: optional(body.strengths, trimmed, 'INVALID_STRENGTHS'),
    improvement_areas: optional(body.improvement_areas, trimmed, 'INVALID_IMPROVEMENT_AREAS'),
    notes: optional(body.notes, trimmed, 'INVALID_NOTES'),
    evaluation_date: optional(body.evaluation_date, date, 'INVALID_EVALUATION_DATE'),
    remark_tags: optional(body.remark_tags, (value) => parseRemarkTags(value) ?? undefined, 'INVALID_REMARK_TAGS'),
  };
}

function planFields(body: Record<string, unknown>) {
  return {
    title: optional(body.title, text, 'INVALID_PLAN_TITLE'),
    target_date: optional(body.target_date, date, 'INVALID_TARGET_DATE'),
    focus_area: optional(body.focus_area, (value) => field(value, developmentFocuses), 'INVALID_FOCUS_AREA'),
    status: optional(body.status, (value) => field(value, planStatuses), 'INVALID_PLAN_STATUS'),
    progress_percent: optional(body.progress_percent, (value) => isValidProgress(value) ? value : undefined, 'INVALID_PLAN_PROGRESS'),
    goal_description: optional(body.goal_description, trimmed, 'INVALID_GOAL_DESCRIPTION'),
    action_steps: optional(body.action_steps, trimmed, 'INVALID_ACTION_STEPS'),
    coach_feedback: optional(body.coach_feedback, trimmed, 'INVALID_COACH_FEEDBACK'),
  };
}

function assessmentPeriod(body: Record<string, unknown>) {
  if (body.period_start === undefined && body.period_end === undefined) return;
  const period_start = date(body.period_start);
  const period_end = date(body.period_end);
  if (!period_start || !period_end || period_start > period_end) throw new WorkSessionError(400, 'INVALID_ASSESSMENT_PERIOD');
  return { period_start, period_end };
}

async function scopedCategory(db: QueryableDb, school: string, value: unknown) {
  const category = await repository(db).getCategoryById(uuid(value));
  if (!category || category.school_id !== school) throw new WorkSessionError(404, 'CATEGORY_NOT_FOUND');
  return category;
}

async function scopedSeason(db: QueryableDb, school: string, value: unknown) {
  if (value === undefined) return;
  const id = uuid(value, 'INVALID_SEASON_ID');
  if ((await repository(db).getSeasonById(id))?.school_id !== school) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
  return id;
}

async function listFilters(db: QueryableDb, scope: SchoolScope, req: Request) {
  const schoolId = schoolFor(scope, staff);
  const seasonId = await scopedSeason(db, schoolId, req.query.seasonId);
  const category = req.query.categoryId === undefined ? undefined : await scopedCategory(db, schoolId, req.query.categoryId);
  const playerId = req.query.playerId === undefined ? undefined : uuid(req.query.playerId, 'INVALID_PLAYER_ID');
  return { schoolId, filters: { assignedCatIds: null, playerId, seasonId, categoryId: category?.id } };
}

async function requireCurrentPlayer(repo: ReturnType<typeof repository>, school: string, playerId: string) {
  const player = await repo.getPlayerById(playerId);
  if (!player || player.school_id !== school) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
  return player;
}

type TrainingPlayer = Pick<Player, 'id' | 'school_id' | 'first_name' | 'last_name' | 'status' | 'position'> & { present: boolean };
async function trainingPlayer(db: QueryableDb, event: string, player: string) {
  const { rows: [row] } = await db.query<TrainingPlayer>(
    'SELECT * FROM public.academy_evaluation_training_player($1,$2)', [event, player],
  );
  return row ?? null;
}

async function lockEvaluationTraining(db: QueryableDb, id: string) {
  const { rows: [lock] } = await db.query<{ locked: boolean }>(
    'SELECT public.academy_lock_training($1,false) AS locked', [id],
  );
  if (!lock?.locked) throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
}

async function requireTrainingPresence(db: QueryableDb, event: string, player: string) {
  const participant = await trainingPlayer(db, event, player);
  if (!participant) throw new WorkSessionError(403, 'PLAYER_OUTSIDE_TRAINING');
  if (!participant.present) throw new WorkSessionError(400, 'TRAINING_EVALUATION_REQUIRES_PRESENCE');
}

export function registerEvaluationBusinessRoutes(router: Router, endpoint: Endpoint) {
  router.get('/players/:id/evaluations', endpoint(async (db, scope, req) => {
    if (scope.effective_role === UserRole.PARENT) return parentSharedResponse(db, scope, req, 'evaluations');
    const school = schoolFor(scope, staff);
    const id = uuid(req.params.id);
    const repo = repository(db);
    const evaluations = await repo.listPlayerEvaluations(id, school);
    if (!evaluations.length) await requireCurrentPlayer(repo, school, id);
    return { evaluations };
  }));

  router.get('/players/:id/development-plans', endpoint(async (db, scope, req) => {
    if (scope.effective_role === UserRole.PARENT) return parentSharedResponse(db, scope, req, 'plans');
    const school = schoolFor(scope, staff);
    const id = uuid(req.params.id);
    const repo = repository(db);
    const plans = scope.effective_role === UserRole.SCHOOL_ADMIN
      ? await repo.listPlayerDevelopmentPlans(id, school)
      : await repo.listDevelopmentPlans(school, { assignedCatIds: null, playerId: id });
    if (!plans.length) await requireCurrentPlayer(repo, school, id);
    return { plans };
  }));

  router.get('/evaluations', endpoint(async (db, scope, req) => {
    const { schoolId, filters } = await listFilters(db, scope, req);
    const repo = repository(db);
    const evaluations = await repo.listEvaluations(schoolId, filters);
    if (filters.playerId && !evaluations.length) {
      // A filter returning no records must not disclose a player outside the
      // scope, but it can be empty for an authorized historical player.
      const [visible] = await repo.listPlayerEvaluations(filters.playerId, schoolId);
      if (!visible) await requireCurrentPlayer(repo, schoolId, filters.playerId);
    }
    return { evaluations };
  }));

  router.post('/evaluations', endpoint(async (db, scope, req) => {
    const body = payload(req);
    const school = schoolFor(scope, staff, body.school_id);
    const fields = evaluationFields(body);
    const period_label = required(fields.period_label, 'INVALID_EVALUATION_LABEL');
    const evaluationDate = required(fields.evaluation_date, 'INVALID_EVALUATION_DATE');
    const ratings = required(readAbilityRatings(body) ?? undefined, 'INVALID_EVALUATION_RATINGS');
    const playerId = uuid(body.player_id, 'INVALID_PLAYER_ID');
    const trainingId = body.training_id === undefined ? undefined : uuid(body.training_id, 'INVALID_TRAINING_ID');
    const matchId = body.match_id === undefined ? undefined : uuid(body.match_id);
    const tournamentId = body.tournament_id === undefined ? undefined : uuid(body.tournament_id);
    if ([trainingId, matchId, tournamentId].filter(Boolean).length > 1) throw new WorkSessionError(400, 'INVALID_EVALUATION_EVENT');
    const repo = repository(db);
    const competitionId = matchId ?? tournamentId;
    const type = matchId ? 'match' : 'tournament';
    const competition = competitionId ? await getScoringEvent(repo, type, competitionId) : null;
    if (competitionId) {
      if (competition && 'teams' in competition && competition.teams) throw new WorkSessionError(400, 'USE_TOURNAMENT_ROSTER');
      if (!competition || competition.school_id !== school) throw new WorkSessionError(404, 'EVENT_NOT_FOUND');
      const { rows: [check] } = await db.query(
        'SELECT public.academy_lock_competition($1,$2,false) AND public.academy_competition_subject($1,$2,$3,$4,$5,$6) AS allowed',
        [type, competitionId, school, competition.category_id, competition.season_id, playerId]);
      if (!check?.allowed) throw new WorkSessionError(403, 'PLAYER_OUTSIDE_EVENT');
      const discipline = await repo.listEventDiscipline(school, { eventId: competitionId, playerId });
      if (discipline.some((row) => row.event_type === type && row.status?.startsWith('absent_'))) {
        throw new WorkSessionError(400, 'ABSENT_PLAYER_CANNOT_BE_EVALUATED');
      }
    }
    if (trainingId) await lockEvaluationTraining(db, trainingId);
    const event = trainingId ? await repo.getTrainingById(trainingId) : null;
    if (trainingId && (!event || event.school_id !== school)) throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
    if (event) await requireTrainingPresence(db, event.id, playerId);
    const categoryId = event?.category_id ?? competition?.category_id ?? (await requireCurrentPlayer(repo, school, playerId)).category_id;
    const category = await scopedCategory(db, school, categoryId);
    if (event && category.season_id !== event.season_id) throw new WorkSessionError(404, 'CATEGORY_NOT_FOUND');
    const operator = await actor(db, scope);
    const { technical_rating, tactical_rating, physical_rating, mental_rating } = ratings;
    const remark_tags = fields.remark_tags ?? [];
    const scores = computeSportsScores(technical_rating, tactical_rating, physical_rating, mental_rating, remark_tags);
    return { evaluation: await repo.createEvaluation({
      ...ratings, ...scores, remark_tags, period_label,
      school_id: school, player_id: playerId, category_id: category.id, season_id: category.season_id,
      evaluator_user_id: operator.id, training_id: event?.id, match_id: matchId, tournament_id: tournamentId, evaluation_date: event?.session_date ?? evaluationDate,
      strengths: fields.strengths ?? '', improvement_areas: fields.improvement_areas ?? '', notes: fields.notes ?? '',
    }) };
  }, 'evaluation_create'));

  router.patch('/evaluations/:id', endpoint(async (db, scope, req) => {
    const body = payload(req);
    const school = schoolFor(scope, staff, body.school_id);
    const fields = evaluationFields(body);
    const id = uuid(req.params.id);
    const repo = repository(db);
    const evaluation = await repo.getEvaluationById(id);
    if (!evaluation || evaluation.school_id !== school) throw new WorkSessionError(404, 'EVALUATION_NOT_FOUND');
    const operator = await actor(db, scope);
    if (operator.role === UserRole.ASSISTANT_COACH && evaluation.evaluator_user_id !== operator.id) {
      throw new WorkSessionError(403, 'ASSISTANT_EVALUATION_OWNER_REQUIRED');
    }
    if (body.training_id !== undefined && uuid(body.training_id, 'INVALID_TRAINING_ID') !== evaluation.training_id) {
      throw new WorkSessionError(400, 'EVALUATION_TRAINING_IMMUTABLE');
    }
    for (const field of ['match_id', 'tournament_id'] as const) {
      if (body[field] !== undefined && uuid(body[field]) !== evaluation[field]) {
        throw new WorkSessionError(400, 'EVALUATION_EVENT_IMMUTABLE');
      }
    }
    if (evaluation.match_id || evaluation.tournament_id) {
      const { rows: [lock] } = await db.query('SELECT public.academy_lock_competition($1,$2,false) AS locked',
        [evaluation.match_id ? 'match' : 'tournament', evaluation.match_id ?? evaluation.tournament_id]);
      if (!lock?.locked) throw new WorkSessionError(404, 'EVENT_NOT_FOUND');
    }
    const ratings = Object.fromEntries(abilityFields.map((name) =>
      [name, optional(body[name], (value) => isSportsRating(value) ? value : undefined, 'INVALID_EVALUATION_RATINGS')]));
    if (evaluation.training_id) {
      // Take the event lock before the repository locks the evaluation row.
      await lockEvaluationTraining(db, evaluation.training_id);
      await requireTrainingPresence(db, evaluation.training_id, evaluation.player_id);
    }
    const updated = await repo.updateEvaluation(id, {
      ...fields, ...ratings, evaluation_date: evaluation.training_id ? undefined : fields.evaluation_date, recomputeScores: computeSportsScores,
    });
    if (!updated) throw new WorkSessionError(404, 'EVALUATION_NOT_FOUND');
    return { evaluation: updated };
  }, 'evaluation_update'));

  router.get('/development-plans', endpoint(async (db, scope, req) => {
    const { schoolId, filters } = await listFilters(db, scope, req);
    const status = optional(req.query.status, (value) => field(value, planStatuses), 'INVALID_PLAN_STATUS');
    const repo = repository(db);
    const plans = await repo.listDevelopmentPlans(schoolId, { ...filters, status });
    if (filters.playerId && !plans.length) {
      const [visible] = await repo.listPlayerDevelopmentPlans(filters.playerId, schoolId);
      if (!visible) await requireCurrentPlayer(repo, schoolId, filters.playerId);
    }
    return { plans };
  }));

  router.post('/development-plans', endpoint(async (db, scope, req) => {
    const body = payload(req);
    const school = schoolFor(scope, managers, body.school_id);
    const fields = planFields(body);
    const repo = repository(db);
    const player = await requireCurrentPlayer(repo, school, uuid(body.player_id, 'INVALID_PLAYER_ID'));
    const category = await scopedCategory(db, school, player.category_id);
    const operator = await actor(db, scope);
    return { plan: await repo.createDevelopmentPlan({
      title: required(fields.title, 'INVALID_PLAN_TITLE'), target_date: required(fields.target_date, 'INVALID_TARGET_DATE'),
      focus_area: fields.focus_area ?? DevelopmentFocus.TECHNICAL, status: fields.status ?? DevelopmentPlanStatus.ACTIVE,
      progress_percent: fields.progress_percent ?? 0, goal_description: fields.goal_description ?? '',
      action_steps: fields.action_steps ?? '', coach_feedback: fields.coach_feedback ?? '',
      school_id: school, player_id: player.id, category_id: category.id, season_id: category.season_id, created_by_user_id: operator.id,
    }) };
  }, 'plan_create'));

  router.patch('/development-plans/:id', endpoint(async (db, scope, req) => {
    const body = payload(req);
    const school = schoolFor(scope, managers, body.school_id);
    const repo = repository(db);
    const plan = await repo.getDevelopmentPlanById(uuid(req.params.id));
    if (!plan || plan.school_id !== school) throw new WorkSessionError(404, 'DEVELOPMENT_PLAN_NOT_FOUND');
    const { rows: [subject] } = await db.query<{ allowed: boolean }>(
      'SELECT public.academy_plan_subject($1,$2,$3,false) AS allowed', [school, plan.player_id, plan.category_id],
    );
    if (!subject?.allowed) throw new WorkSessionError(403, 'DEVELOPMENT_PLAN_NOT_EDITABLE');
    const updated = await repo.updateDevelopmentPlan(plan.id, planFields(body));
    if (!updated) throw new WorkSessionError(404, 'DEVELOPMENT_PLAN_NOT_FOUND');
    return { plan: updated };
  }, 'plan_update'));

  router.get('/trainings/:id/evaluation-editor', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req);
    return trainingEvaluationEditor(repository(db), event, managers.some((role) => role === scope.effective_role),
      (id) => trainingPlayer(db, event.id, id));
  }));

  router.patch('/trainings/:id/evaluation-editor/:playerId/baseline', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req, 'manager');
    const player = uuid(req.params.playerId, 'INVALID_PLAYER_ID');
    if (!await trainingPlayer(db, event.id, player)) throw new WorkSessionError(403, 'PLAYER_OUTSIDE_TRAINING');
    const ratings = readAbilityRatings(req.body?.ratings);
    const reason = text(req.body?.reason);
    if (!ratings || !reason || reason.length > 1000) throw new WorkSessionError(400, 'INVALID_BASELINE_CORRECTION');
    const baseline = await repository(db).correctTrainingBaseline(event.id, player, ratings, reason);
    if (!baseline) throw new WorkSessionError(404, 'BASELINE_NOT_FOUND');
    return { baseline };
  }, 'baseline_correct'));

  router.get('/players/:id/semester-progress', endpoint(async (db, scope, req) => {
    const school_id = schoolFor(scope, staff);
    const id = uuid(req.params.id);
    const seasonId = await scopedSeason(db, school_id, req.query.seasonId);
    const repo = repository(db);
    const [progress, evaluations] = await Promise.all([
      playerSemesterProgress(repo, { id, school_id }, seasonId, undefined),
      repo.listPeriodicAssessments(school_id, { seasonId, playerIds: [id] }),
    ]);
    if (!progress.length && !evaluations.length) await requireCurrentPlayer(repo, school_id, id);
    return { progress, assessments: evaluations.map(({ notes, ...assessment }) => assessment) };
  }));

  router.get('/categories/:id/evaluation-frequency', endpoint(async (db, scope, req) => {
    const school = schoolFor(scope, staff);
    const category = await scopedCategory(db, school, req.params.id);
    return { frequency: await repository(db).getEvaluationFrequency(school, category.id) };
  }));

  router.patch('/categories/:id/evaluation-frequency', endpoint(async (db, scope, req) => {
    const school = schoolFor(scope, administrators);
    const category = await scopedCategory(db, school, req.params.id);
    const frequency = required(field(req.body?.frequency, evaluationFrequencies), 'INVALID_EVALUATION_FREQUENCY');
    await repository(db).saveEvaluationFrequency(school, category.id, category.season_id, frequency);
    return { frequency };
  }, 'evaluation_frequency'));

  router.get('/categories/:id/periodic-evaluations', endpoint(async (db, scope, req) => {
    const school = schoolFor(scope, staff);
    const category = await scopedCategory(db, school, req.params.id);
    const kind = required(field(req.query.kind ?? 'periodic', assessmentKinds), 'INVALID_ASSESSMENT_KIND');
    const semesterKind = optional(req.query.semester_kind, (value) => field(value, semesterKinds), 'INVALID_SEMESTER_KIND');
    const period = assessmentPeriod(req.query);
    return assessmentWorkspace(repository(db), category, {
      kind, semesterKind, period,
      loadPlayers: async (semester) => {
        const { rows } = await db.query<AssessmentPlayer>(
          `SELECT p.id,p.first_name,p.last_name,p.status,p.category_id,p.joined_date::text,p.history
           FROM public.academy_assessment_roster($1,$2,$3,$4) p`,
          [school, category.id, category.season_id, semester.kind],
        );
        return rows;
      },
    });
  }));

  router.post('/categories/:id/periodic-evaluations', endpoint(async (db, scope, req) => {
    const body = payload(req);
    const school = schoolFor(scope, staff, body.school_id);
    const category = await scopedCategory(db, school, req.params.id);
    const kind = required(field(body.kind, assessmentKinds), 'INVALID_ASSESSMENT_KIND');
    const semester_kind = required(field(body.semester_kind, semesterKinds), 'INVALID_SEMESTER_KIND');
    const period = required(assessmentPeriod(body), 'INVALID_ASSESSMENT_PERIOD');
    const ratings = required(readAbilityRatings(body.ratings as Record<string, unknown>) ?? undefined, 'INVALID_EVALUATION_RATINGS');
    const player_id = uuid(body.player_id, 'INVALID_PLAYER_ID');
    const evaluation_date = required(date(body.evaluation_date), 'INVALID_EVALUATION_DATE');
    const notes = optional(body.notes, trimmed, 'INVALID_NOTES') ?? '';
    if (evaluation_date < period.period_start || evaluation_date > getTodayInZagreb() ||
        (typeof body.notes === 'string' && body.notes.length > 2000)) {
      throw new WorkSessionError(400, 'INVALID_ASSESSMENT');
    }
    const repo = repository(db);
    const semester = (await repo.listSemesters(school, category.season_id)).find((item) => item.kind === semester_kind);
    if (!semester || period.period_start < semester.start_date || period.period_end > semester.end_date ||
        (kind === 'final' && (period.period_start !== semester.start_date || period.period_end !== semester.end_date))) {
      throw new WorkSessionError(400, 'INVALID_ASSESSMENT_PERIOD');
    }
    const operator = await actor(db, scope);
    return { assessment: await repo.createPeriodicAssessment({
      ...ratings, ...period, kind, semester_kind, evaluation_date, notes, player_id,
      school_id: school, season_id: category.season_id, category_id: category.id, evaluator_user_id: operator.id,
      id: randomUUID(), created_at: new Date().toISOString(), overall_rating: abilityMean(ratings),
    }) };
  }, 'periodic_evaluation_create'));
}
