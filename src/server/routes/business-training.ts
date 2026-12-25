import { deletionRequest } from '../../shared/training-deletion.ts';
import { changesExcuse } from '../discipline-authorization.ts';
import { parentSharedResponse } from './business-parent.ts';
import { randomUUID } from 'node:crypto';
import type { Request, Router } from 'express';
import { percentage } from '../../shared/analytics-format.ts';
import { suggestTrainingRating, type PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import { disciplineStatuses, excusedAbsenceReasons, isSportsRating, type ScoringRuleVersion } from '../../shared/scoring.ts';
import { semesterOnDate, type SemesterBaseline } from '../../shared/semester.ts';
import { validTrainingMetadata, computeTrainingsSummary, getTodayInZagreb } from '../../shared/training-dates.ts';
import { AbsenceReason, AttendanceStatus, TrainingFocus, TrainingStatus, UserRole, type TrainingSession } from '../../shared/types.ts';
import type { QueryableDb } from '../db/postgres.ts';
import type { UpsertAttendanceEntry } from '../db/repository.ts';
import { rulesForEvent } from '../scoring.ts';
import { attendanceCoverageForRecords } from '../training-attendance-coverage.ts';
import { confirmTrainingRoster, trainingRosterDetails } from '../training-roster.ts';
import { WorkSessionError } from '../security/work-sessions.ts';
import {
  categoryInSchool, date, field, flag, optional, repository, required, schoolFor, text, trimmed, uuid,
  type Endpoint, type SchoolScope,
} from './business-master-data.ts';

const managers = [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH];
const staff = [...managers, UserRole.ASSISTANT_COACH];
const statuses = Object.values(TrainingStatus);
const focuses = Object.values(TrainingFocus);
const attendanceStatuses = Object.values(AttendanceStatus);
const absenceReasons = Object.values(AbsenceReason);

function time(value: unknown) {
  if (value === null) return null;
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;
}
function trainingFields(body: Record<string, unknown>) {
  return {
    title: optional(body.title, text, 'INVALID_TRAINING_TITLE'),
    session_date: optional(body.session_date, date, 'INVALID_TRAINING_DATE'),
    start_time: optional(body.start_time, time, 'INVALID_START_TIME'),
    end_time: optional(body.end_time, time, 'INVALID_END_TIME'),
    location: optional(body.location, trimmed, 'INVALID_LOCATION'),
    focus_area: optional(body.focus_area, (value) => field(value, focuses), 'INVALID_TRAINING_FOCUS'),
    status: optional(body.status, (value) => field(value, statuses), 'INVALID_TRAINING_STATUS'),
    notes: optional(body.notes, trimmed, 'INVALID_NOTES'),
  };
}

export async function actor(db: QueryableDb, scope: SchoolScope) {
  const schoolId = schoolFor(scope, staff);
  const { rows: [row] } = await db.query<{ id: string }>('SELECT public.academy_training_actor() AS id');
  if (!row?.id) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
  return { id: row.id, role: scope.effective_role as UserRole, school_id: schoolId };
}

export async function training(db: QueryableDb, scope: SchoolScope, req: Request, write?: 'manager' | 'staff') {
  const schoolId = schoolFor(scope, write === 'manager' ? managers : staff);
  const id = uuid(req.params.id);
  if (write && !(await db.query('SELECT public.academy_lock_training($1,$2) AS locked', [id, write === 'manager'])).rows[0].locked) {
    throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
  }
  const value = await repository(db).getTrainingById(id);
  if (!value || value.school_id !== schoolId) throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
  return value;
}

async function coverage(db: QueryableDb, event: TrainingSession, records: Awaited<ReturnType<ReturnType<typeof repository>['getTrainingAttendance']>>) {
  const repo = repository(db);
  const [membership, results, revisions] = await Promise.all([
    repo.getTrainingAttendanceMembership(event), repo.listEventDiscipline(event.school_id, { eventId: event.id }),
    repo.listTrainingRosterRevisions(event),
  ]);
  return attendanceCoverageForRecords({ ...event, confirmed_roster: revisions[0]?.playerIds }, membership,
    records?.roster.flatMap(({ record }) => record ? [record] : []) ?? [], results);
}

function listFilter(query: Request['query'], key: string, all = false) {
  const value = query[key];
  if (value === undefined || (all && value === 'ALL')) return;
  return required(text(value), 'INVALID_TRAINING_FILTER');
}

function pageParam(value: string | undefined, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new WorkSessionError(400, 'INVALID_PAGE');
  return Number(value);
}

export function registerTrainingBusinessRoutes(router: Router, endpoint: Endpoint) {
  router.get('/trainings', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, staff);
    const repo = repository(db);
    const categoryId = optional(listFilter(req.query, 'categoryId', true), uuid, 'INVALID_CATEGORY_ID');
    const seasonId = optional(listFilter(req.query, 'seasonId', true), uuid, 'INVALID_SEASON_ID');
    const coachId = optional(listFilter(req.query, 'coachId', true), uuid, 'INVALID_COACH_ID');
    if (categoryId) await categoryInSchool(db, categoryId, schoolId);
    if (seasonId && (await repo.getSeasonById(seasonId))?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    const options = await repo.listTrainingCoachOptions(schoolId, null);
    if (coachId && !options.some((option) => option.user_id === coachId)) throw new WorkSessionError(404, 'COACH_NOT_FOUND');
    const sortDir = optional(listFilter(req.query, 'sortDir')?.toLowerCase(), (value) => field(value, ['asc', 'desc'] as const), 'INVALID_SORT') ?? 'desc';
    const rawPage = pageParam(listFilter(req.query, 'page'));
    const rawSize = pageParam(listFilter(req.query, 'pageSize'), 100);
    const page = rawPage ?? 1;
    const all = await repo.listTrainings(schoolId, {
      assignedCatIds: null, categoryId, seasonId, coachId, sortDir,
      status: optional(listFilter(req.query, 'status', true), (value) => field(value, statuses), 'INVALID_TRAINING_STATUS'),
      focusArea: optional(listFilter(req.query, 'focusArea', true), (value) => field(value, focuses), 'INVALID_TRAINING_FOCUS'),
      dateFrom: optional(listFilter(req.query, 'dateFrom'), date, 'INVALID_DATE_FROM'),
      dateTo: optional(listFilter(req.query, 'dateTo'), date, 'INVALID_DATE_TO'),
      search: listFilter(req.query, 'search')?.slice(0, 120),
    });
    const limit = rawSize ?? (rawPage ? 20 : all.length || 20);
    return { trainings: all.slice((page - 1) * limit, page * limit), total: all.length, page,
      page_size: limit, total_pages: Math.ceil(all.length / limit), summary: computeTrainingsSummary(all), available_coaches: options };
  }));
  router.get('/trainings/:id', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req);
    return { training: await repository(db).getTrainingDetailsById(event.id) };
  }));
  router.post('/trainings', endpoint(async (db, scope, req) => {
    const body = req.body ?? {};
    const schoolId = schoolFor(scope, managers, body.school_id);
    const category = await categoryInSchool(db, uuid(body.category_id), schoolId);
    const operator = await actor(db, scope);
    if ((body.coach_id !== undefined && body.coach_id !== operator.id) ||
        (body.season_id !== undefined && body.season_id !== category.season_id)) {
      throw new WorkSessionError(403, 'TRAINING_SCOPE_MISMATCH');
    }
    const fields = trainingFields(body);
    const metadata = {
      session_date: required(fields.session_date, 'INVALID_TRAINING_DATE'),
      start_time: required(fields.start_time, 'INVALID_START_TIME'),
      end_time: required(fields.end_time, 'INVALID_END_TIME'),
      focus_area: required(fields.focus_area, 'INVALID_TRAINING_FOCUS'),
      status: fields.status ?? TrainingStatus.SCHEDULED,
    };
    if (!validTrainingMetadata(metadata)) throw new WorkSessionError(400, 'INVALID_TRAINING_METADATA');
    return { training: await repository(db).createTraining({
      school_id: schoolId, category_id: category.id, season_id: category.season_id, coach_id: operator.id,
      title: required(fields.title, 'INVALID_TRAINING_TITLE'),
      ...metadata, location: fields.location ?? '', notes: fields.notes ?? '',
    }) };
  }, 'training_create'));
  router.patch('/trainings/:id', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req, 'manager');
    if ([['school_id', event.school_id], ['category_id', event.category_id], ['season_id', event.season_id], ['coach_id', event.coach_id]]
      .some(([key, value]) => req.body?.[key] !== undefined && req.body[key] !== value)) {
      throw new WorkSessionError(403, 'TRAINING_SCOPE_MISMATCH');
    }
    const fields = trainingFields(req.body ?? {});
    if (!validTrainingMetadata({ ...event, ...req.body })) throw new WorkSessionError(400, 'INVALID_TRAINING_METADATA');
    return { training: await repository(db).updateTraining(event.id, fields) };
  }, 'training_update'));
  for (const method of ['post', 'delete'] as const) {
    const preview = method === 'post';
    router[method](preview ? '/trainings/:id/deletion-preview' : '/trainings/:id', endpoint(async (db, scope, req) => {
      const event = await training(db, scope, req, 'manager');
      const result = await repository(db).trainingDeletion(event.id, (await actor(db, scope)).id, deletionRequest(preview, req.body));
      if (!result) throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
      if ('conflict' in result) throw new WorkSessionError(409, 'TRAINING_HAS_PROTECTED_RECORDS');
      return result;
    }, preview ? 'training_deletion_preview' : 'training_delete'));
  }

  router.get('/trainings/:id/roster', endpoint(async (db, scope, req) =>
    trainingRosterDetails(repository(db), await training(db, scope, req), await actor(db, scope))));
  router.post('/trainings/:id/roster', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req, 'manager');
    const operator = await actor(db, scope);
    const repo = repository(db);
    const body = req.body ?? {};
    const playerIds = Array.isArray(body.playerIds) ? body.playerIds.map((id: unknown) => uuid(id)) : body.playerIds;
    await confirmTrainingRoster(repo, event, operator, { ...body, playerIds });
    return trainingRosterDetails(repo, event, operator);
  }, 'training_roster'));

  router.get('/trainings/:id/attendance', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req);
    const repo = repository(db);
    const data = await repo.getTrainingAttendance(event.id);
    const semester = semesterOnDate(await repo.listSemesters(event.school_id, event.season_id), event.session_date);
    const inputs = semester ? (await db.query<{
      baselines: SemesterBaseline[]; evaluations: PeriodicAssessment[];
    }>('SELECT * FROM public.academy_training_rating_inputs($1,$2)', [event.id, semester.kind])).rows[0] : undefined;
    const discipline = await repo.listEventDiscipline(event.school_id, { eventId: event.id });
    const byPlayer = new Map(inputs?.baselines.map((row) => [row.player_id, row]));
    const suggestions = Object.fromEntries((data?.roster ?? []).map(({ player_id }) => [player_id,
      suggestTrainingRating(event.session_date, byPlayer.get(player_id), inputs?.evaluations.filter((row) => row.player_id === player_id) ?? [])]));
    return { ...data, suggestions, classifiedAbsent: discipline.filter((row) => row.event_type === 'training' && row.status?.startsWith('absent_'))
      .map((row) => row.player_id), coverage: await coverage(db, event, data) };
  }));
  router.post('/trainings/:id/attendance', endpoint(async (db, scope, req) => {
    const event = await training(db, scope, req, 'staff');
    const operator = await actor(db, scope);
    const repo = repository(db);
    const { entries, mark_completed } = req.body ?? {};
    if (!Array.isArray(entries) || !entries.length) throw new WorkSessionError(400, 'ATTENDANCE_ENTRIES_REQUIRED');
    const players = entries.map((entry) => uuid(entry?.player_id));
    if (new Set(players).size !== players.length) throw new WorkSessionError(400, 'DUPLICATE_ATTENDANCE_ENTRIES');
    const complete = optional(mark_completed, flag, 'INVALID_MARK_COMPLETED') ?? false;
    const data = await repo.getTrainingAttendance(event.id);
    const roster = new Map(data?.roster.map((item) => [item.player_id, item.record]));
    const classifiable = event.session_date <= getTodayInZagreb() && event.status !== TrainingStatus.CANCELLED;
    const [existing, rules] = classifiable ? await Promise.all([
      repo.listEventDiscipline(event.school_id, { eventId: event.id }), repo.listScoringRules(event.school_id),
    ]) : [[], []];
    const normalized: UpsertAttendanceEntry[] = entries.map((entry, index) => {
      const playerId = players[index];
      if (!roster.has(playerId)) throw new WorkSessionError(403, 'PLAYER_OUTSIDE_TRAINING');
      const status = required(field(entry.status, attendanceStatuses), 'INVALID_ATTENDANCE_STATUS');
      const reason = optional(entry.absence_reason, (value) => field(value, absenceReasons), 'INVALID_ABSENCE_REASON');
      if (entry.training_rating != null && !isSportsRating(entry.training_rating)) throw new WorkSessionError(400, 'INVALID_TRAINING_RATING');

      const absent = status === AttendanceStatus.ABSENT || status === AttendanceStatus.EXCUSED;
      const previous = roster.get(playerId);
      const absenceReason = absent
        ? reason ?? (previous?.status === status ? previous.absence_reason : undefined) ?? AbsenceReason.OTHER
        : AbsenceReason.NONE;
      const excused = status === AttendanceStatus.EXCUSED || absenceReason === AbsenceReason.ILLNESS || absenceReason === AbsenceReason.INJURY;
      const previouslyExcused = previous?.status === AttendanceStatus.EXCUSED ||
        previous?.absence_reason === AbsenceReason.ILLNESS || previous?.absence_reason === AbsenceReason.INJURY;
      const classified = existing.find((row) => row.event_type === 'training' && row.player_id === playerId);
      const classification = status === AttendanceStatus.PRESENT ? 'on_time'
        : excused ? 'absent_excused' : status === AttendanceStatus.ABSENT ? 'absent_unexcused' : null;
      const classificationReason = absent ? absenceReason : '';
      const reasonCode = classification === 'absent_excused'
        ? absenceReason === 'illness' || absenceReason === 'injury' ? absenceReason : 'approved' : null;
      const changed = previous?.status !== status || (absent && previous?.absence_reason !== absenceReason);
      const update = classifiable && changed;
      if (operator.role === UserRole.ASSISTANT_COACH && changed &&
          (excused || previouslyExcused || (update && changesExcuse(classified, {
            status: classification, reason: classificationReason, reason_code: reasonCode, late_minutes: null,
          })))) {
        throw new WorkSessionError(403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
      }
      const rating = absent ? null : entry.training_rating as number | null | undefined;
      if (typeof rating === 'number' && (event.status === TrainingStatus.CANCELLED ||
        (classified?.status?.startsWith('absent_') && !update))) throw new WorkSessionError(400, 'PLAYER_CANNOT_BE_RATED');
      const rule = update ? rulesForEvent(rules, event.session_date, classified) : null;
      return {
        player_id: playerId, status, absence_reason: absenceReason, training_rating: rating,
        notes: optional(entry.notes, trimmed, 'INVALID_NOTES') ?? '',
        discipline_previous_at: classified?.changed_at ?? null,
        discipline: update ? {
          school_id: event.school_id, category_id: event.category_id, season_id: event.season_id,
          event_id: event.id, event_type: 'training', event_date: event.session_date, player_id: playerId,
          expected: true, status: classification, late_minutes: null, reason: classificationReason, reason_code: reasonCode,
          changed_by: operator.id, changed_at: new Date().toISOString(),
          rule_id: rule && 'effective_on' in rule ? (rule as ScoringRuleVersion).id : null,
          rules_pinned: Boolean(classification || classified?.rules_pinned),
        } : undefined,
      };
    });
    const updated = await repo.upsertTrainingAttendance(event.id, { recorded_by_user_id: operator.id, entries: normalized, mark_completed: complete });
    if (!updated) throw new WorkSessionError(404, 'TRAINING_NOT_FOUND');
    return { ...updated, coverage: await coverage(db, event, updated) };
  }, 'training_attendance'));

  router.get('/players/:id/attendance', endpoint(async (db, scope, req) => {
    if (scope.effective_role === UserRole.PARENT) return parentSharedResponse(db, scope, req, 'attendance');
    const schoolId = schoolFor(scope, staff);
    const id = uuid(req.params.id);
    const season = optional(req.query.seasonId, uuid, 'INVALID_SEASON_ID');
    const repo = repository(db);
    if (season && (await repo.getSeasonById(season))?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    const history = await repo.getPlayerAttendanceHistory(id, schoolId, season);
    if (!history.length && !await repo.getPlayerById(id)) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    const total = history.length;
    const count = (status: AttendanceStatus) => history.filter((row) => row.status === status).length;
    const present = count(AttendanceStatus.PRESENT), late = count(AttendanceStatus.LATE);
    const rated = history.flatMap((row) => row.training_rating === null ? [] : [row.training_rating]);
    return { history, summary: { total, present, late, absent: count(AttendanceStatus.ABSENT), excused: count(AttendanceStatus.EXCUSED),
      rate: percentage(present + late, total),
      avg_training_rating: rated.length ? Number((rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(2)) : null } };
  }));

  router.get('/scoring/rules', endpoint(async (db, scope) =>
    ({ rules: await repository(db).listScoringRules(schoolFor(scope, [UserRole.SCHOOL_ADMIN])) })));
  router.post('/scoring/rules', endpoint(async (db, scope, req) => {
    schoolFor(scope, [UserRole.SCHOOL_ADMIN]);
    const operator = await actor(db, scope);
    const { effective_on, late_cap, late_deduction, absence_score, late_discipline } = req.body ?? {};
    const day = date(effective_on);
    const halfStep = (value: unknown, maximum: number): value is number =>
      typeof value === 'number' && value >= 0 && value <= maximum && Number.isInteger(value * 2);
    if (!day || day <= getTodayInZagreb() || !isSportsRating(late_cap) || !halfStep(late_deduction, 3) ||
        !halfStep(absence_score, 1) || !Number.isInteger(late_discipline) || late_discipline < 0 || late_discipline > 100) {
      throw new WorkSessionError(400, 'INVALID_SCORING_RULE');
    }
    const rule: ScoringRuleVersion = { id: randomUUID(), school_id: operator.school_id, created_by: operator.id,
      effective_on: day, late_cap, late_deduction, absence_score, late_discipline };
    await repository(db).createScoringRules(rule);
    return { rule };
  }, 'scoring_rule'));

  router.get('/scoring/events/:type/:id', endpoint(async (db, scope, req) => {
    if (req.params.type !== 'training') throw new WorkSessionError(403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
    const event = await training(db, scope, req);
    const repo = repository(db);
    const [records, current, attendance, revisions] = await Promise.all([
      repo.listEventDiscipline(event.school_id, { eventId: event.id }),
      repo.listPlayers(event.school_id, { assignedCatIds: null, categoryId: event.category_id }),
      repo.getTrainingAttendance(event.id), repo.listTrainingRosterRevisions(event),
    ]);
    const confirmedIds = revisions[0] && new Set(revisions[0].playerIds);
    const candidates = new Map(current.map((p) => [p.id, {
      id: p.id, name: `${p.first_name} ${p.last_name}`, expected: confirmedIds ? confirmedIds.has(p.id) : true, legacy_status: null as string | null,
    }]));
    for (const p of attendance?.roster ?? []) candidates.set(p.player_id, {
      id: p.player_id, name: `${p.first_name} ${p.last_name}`, expected: confirmedIds ? confirmedIds.has(p.player_id) : true, legacy_status: p.record?.status ?? null,
    });
    for (const record of records) {
      if (candidates.has(record.player_id)) continue;
      const { rows: [p] } = await db.query('SELECT * FROM public.academy_training_player($1,$2)', [event.id, record.player_id]);
      if (p) candidates.set(p.id, { id: p.id, name: `${p.first_name} ${p.last_name}`, expected: false, legacy_status: null });
    }
    return { records, players: [...candidates.values()], cancelled: event.status === TrainingStatus.CANCELLED };
  }));
  router.post('/scoring/events/:type/:id', endpoint(async (db, scope, req) => {
    if (req.params.type !== 'training') throw new WorkSessionError(403, 'WORK_CONTEXT_MODULE_UNAVAILABLE');
    const event = await training(db, scope, req, 'staff');
    if (event.status === TrainingStatus.CANCELLED) throw new WorkSessionError(400, 'CANCELLED_TRAINING');
    const operator = await actor(db, scope);
    const repo = repository(db);
    const { player_id, status, expected, late_minutes, reason, reason_code } = req.body ?? {};
    const playerId = uuid(player_id);
    const excusedReason = field(reason_code, excusedAbsenceReasons);
    const classified = excusedReason && (status === 'absent_excused' || status === 'absent_unexcused')
      ? 'absent_excused' : field(status, disciplineStatuses);
    if ((status !== null && !classified) || typeof expected !== 'boolean' ||
        (late_minutes != null && (!classified?.startsWith('late_') || !Number.isInteger(late_minutes) || late_minutes < 1 || late_minutes > 32767)) ||
        (reason !== undefined && (typeof reason !== 'string' || reason.length > 1000)) ||
        (reason_code != null && (!excusedReason || classified !== 'absent_excused'))) {
      throw new WorkSessionError(400, 'INVALID_ATTENDANCE_CLASSIFICATION');
    }
    if (!(await db.query('SELECT id FROM public.academy_training_player($1,$2)', [event.id, playerId])).rowCount) {
      throw new WorkSessionError(403, 'PLAYER_OUTSIDE_TRAINING');
    }
    const existing = (await repo.listEventDiscipline(event.school_id, { eventId: event.id, playerId }))
      .find((record) => record.event_type === 'training');
    const data = await repo.getTrainingAttendance(event.id);
    const [confirmed] = await repo.listTrainingRosterRevisions(event);
    const actualExpected = confirmed ? confirmed.playerIds.includes(playerId) : data?.roster.some((p) => p.player_id === playerId) ?? false;
    if (classified === 'absent_unexcused' && !actualExpected) throw new WorkSessionError(400, 'PLAYER_NOT_EXPECTED');
    const excuse = { status: classified ?? null, late_minutes: late_minutes ?? null,
      reason: trimmed(reason) ?? '', reason_code: excusedReason ?? null };
    if (operator.role === UserRole.ASSISTANT_COACH && changesExcuse(existing, excuse)) {
      throw new WorkSessionError(403, 'EXCUSED_CLASSIFICATION_FORBIDDEN');
    }
    if (classified && event.session_date > getTodayInZagreb()) throw new WorkSessionError(400, 'TRAINING_NOT_YET_HELD');
    const rule = rulesForEvent(await repo.listScoringRules(event.school_id), event.session_date, existing);
    return { record: await repo.saveEventDiscipline({
      event_id: event.id, event_type: 'training', event_date: event.session_date, school_id: event.school_id,
      category_id: event.category_id, season_id: event.season_id, player_id: playerId, expected: actualExpected,
      ...excuse, changed_by: operator.id, changed_at: new Date().toISOString(),
      rules_pinned: Boolean(classified || existing?.rules_pinned), rule_id: 'effective_on' in rule ? (rule as ScoringRuleVersion).id : null,
    }, existing?.changed_at ?? null) };
  }, 'training_discipline'));
}
