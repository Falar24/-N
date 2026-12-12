import { randomUUID } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import type { QueryableDb } from '../db/postgres.ts';
import { PostgresRepository } from '../db/postgres-repository.ts';
import { WorkSessionError, uuidPattern } from '../security/work-sessions.ts';
import { semesterKinds } from '../../shared/semester.ts';

export interface SchoolScope {
  school_id: string | null;
  effective_role: string;
  session_expires_at: string;
}

export type BusinessHandler = (db: QueryableDb, scope: SchoolScope, req: Request) => Promise<object>;
type Endpoint = (handler: BusinessHandler, operation?: string, allowGlobal?: boolean) =>
  (req: Request, res: Response) => Promise<unknown>;

const logoPattern = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const maxLogoLength = 1_200_000;
const statuses = ['active', 'inactive', 'injured', 'archived'] as const;
const genders = ['M', 'F', 'other'] as const;
const positions = ['GK', 'DF', 'MF', 'FW'] as const;
const feet = ['right', 'left', 'both'] as const;

function field<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  return values.find((allowed) => allowed === value);
}
function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function date(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return value;
}
function uuid(value: unknown, code = 'INVALID_RESOURCE_ID') {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new WorkSessionError(400, code);
  return value.toLowerCase();
}
function required<T>(value: T | undefined, code: string): T {
  if (value === undefined) throw new WorkSessionError(400, code);
  return value;
}
function schoolFor(scope: SchoolScope, roles: readonly string[], supplied?: unknown) {
  if (!scope.school_id || !roles.includes(scope.effective_role) ||
      (supplied !== undefined && supplied !== scope.school_id)) {
    throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
  }
  return scope.school_id;
}
function globalOnly(scope: SchoolScope) {
  if (scope.effective_role !== 'SYSTEM_GLOBAL') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
}
const schoolManagers = ['SCHOOL_ADMIN', 'SUPERADMIN'];
const schoolStaff = [...schoolManagers, 'HEAD_COACH', 'ASSISTANT_COACH'];
const playerReaders = ['SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH'];
const playerWriters = ['SCHOOL_ADMIN', 'HEAD_COACH'];

function categoryFields(body: Record<string, unknown>, creating: boolean) {
  const keys = ['head_coach_id', 'head_coach_ids', 'assistant_coach_ids'];
  if (keys.some((key) => Object.hasOwn(body, key) && (!creating ||
    (Array.isArray(body[key]) ? (body[key] as unknown[]).length > 0 : body[key] !== null && body[key] !== '')))) {
    throw new WorkSessionError(409, 'COACH_ASSIGNMENTS_REQUIRE_MEMBERSHIP_WORKFLOW');
  }
  return {
    name: text(body.name),
    ageGroup: text(body.age_group),
    active: typeof body.active === 'boolean' ? body.active : undefined,
  };
}

async function categoryInSchool(db: QueryableDb, id: string, school: string) {
  const { rows: [category] } = await db.query<{ id: string; name: string; season_id: string }>(
    'SELECT id, name, season_id FROM public.categories WHERE id=$1 AND school_id=$2', [id, school],
  );
  if (!category) throw new WorkSessionError(404, 'CATEGORY_NOT_FOUND');
  return category;
}

function repository(db: QueryableDb) {
  return new PostgresRepository({ transactionClient: db });
}

export function registerMasterDataRoutes(router: Router, endpoint: Endpoint) {
  router.get('/schools', endpoint(async (db, scope) => {
    globalOnly(scope);
    const result = await db.query<{ school: object }>('SELECT public.academy_global_schools() AS school');
    return { schools: result.rows.map((row) => row.school) };
  }, undefined, true));

  router.patch('/schools/:id/status', endpoint(async (db, scope, req) => {
    globalOnly(scope);
    if (typeof req.body?.active !== 'boolean') throw new WorkSessionError(400, 'INVALID_SCHOOL_STATUS');
    const { rows: [row] } = await db.query<{ school: object | null }>(
      'SELECT public.academy_global_school_status($1,$2) AS school', [uuid(req.params.id), req.body.active],
    );
    if (!row.school) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    return { school: row.school };
  }, 'school_status', true));

  router.post('/schools/:id/logo', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, schoolManagers);
    if (uuid(req.params.id) !== schoolId) throw new WorkSessionError(404, 'SCHOOL_NOT_FOUND');
    const logo = req.body?.logo;
    if (logo !== null && (typeof logo !== 'string' || logo.length > maxLogoLength || !logoPattern.test(logo))) {
      throw new WorkSessionError(400, 'INVALID_SCHOOL_LOGO');
    }
    return { school: await repository(db).updateSchoolLogo(schoolId, logo) };
  }, 'school_logo'));

  router.post('/seasons', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, schoolManagers, req.body?.school_id);
    const name = required(text(req.body?.name), 'INVALID_SEASON_NAME');
    const start = required(date(req.body?.start_date), 'INVALID_SEASON_START');
    const end = required(date(req.body?.end_date), 'INVALID_SEASON_END');
    const repo = repository(db);
    if (await repo.findSeasonByName(schoolId, name)) throw new WorkSessionError(409, 'DUPLICATE_SEASON');
    return { season: await repo.createSeason({
      school_id: schoolId, name, start_date: start, end_date: end, is_current: Boolean(req.body?.is_current),
    }) };
  }, 'season_create'));

  router.patch('/seasons/:id', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, schoolManagers);
    const repo = repository(db);
    const season = await repo.getSeasonById(uuid(req.params.id));
    if (season?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    return { season: await repo.updateSeason(season.id, {
      name: text(req.body?.name),
      active: typeof req.body?.active === 'boolean' ? req.body.active : undefined,
      is_current: typeof req.body?.is_current === 'boolean' ? req.body.is_current : undefined,
    }) };
  }, 'season_update'));

  router.get('/seasons/:id/semesters', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, schoolStaff);
    const repo = repository(db);
    const season = await repo.getSeasonById(uuid(req.params.id));
    if (season?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    return { semesters: await repo.listSemesters(schoolId, season.id) };
  }));

  router.patch('/seasons/:id/semesters/:kind', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, ['SCHOOL_ADMIN']);
    const repo = repository(db);
    const season = await repo.getSeasonById(uuid(req.params.id));
    if (season?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    const kind = field(req.params.kind, semesterKinds);
    const start = date(req.body?.start_date), end = date(req.body?.end_date);
    if (!kind || !start || !end || start > end || start < season.start_date || end > season.end_date) {
      throw new WorkSessionError(400, 'INVALID_SEMESTER_DATES');
    }
    return { semester: await repo.saveSemester({
      school_id: schoolId, season_id: season.id, kind, start_date: start, end_date: end,
    }) };
  }, 'semester_update'));

  router.post('/categories', endpoint(async (db, scope, req) => {
    const body = req.body ?? {};
    const schoolId = schoolFor(scope, schoolManagers, body.school_id);
    const { name, ageGroup, active } = categoryFields(body, true);
    const season = await repository(db).getSeasonById(uuid(body.season_id));
    if (season?.school_id !== schoolId) throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    const categoryId = randomUUID();
    await db.query('INSERT INTO public.categories(id,school_id,season_id,name,age_group,active) VALUES($1,$2,$3,$4,$5,$6)',
      [categoryId, schoolId, season.id, required(name, 'INVALID_CATEGORY_NAME'), required(ageGroup, 'INVALID_AGE_GROUP'), active ?? true]);
    return { category: (await db.query('SELECT public.academy_business_category_details($1) AS category', [categoryId])).rows[0].category };
  }, 'category_create'));

  router.patch('/categories/:id', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, schoolManagers);
    const body = req.body ?? {};
    const changes = categoryFields(body, false);
    const category = await categoryInSchool(db, uuid(req.params.id), schoolId);
    const seasonId = body.season_id === undefined ? undefined : uuid(body.season_id);
    if (seasonId && (await repository(db).getSeasonById(seasonId))?.school_id !== schoolId) {
      throw new WorkSessionError(404, 'SEASON_NOT_FOUND');
    }
    await db.query(
      `UPDATE public.categories SET name=coalesce($2,name),age_group=coalesce($3,age_group),
       active=coalesce($4,active),season_id=coalesce($5,season_id),updated_at=now() WHERE id=$1`,
      [category.id, changes.name, changes.ageGroup, changes.active, seasonId],
    );
    return { category: (await db.query('SELECT public.academy_business_category_details($1) AS category', [category.id])).rows[0].category };
  }, 'category_update'));

  router.get('/players', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, playerReaders);
    const categoryId = req.query.categoryId === undefined ? undefined : uuid(req.query.categoryId, 'INVALID_FILTER');
    if (categoryId) await categoryInSchool(db, categoryId, schoolId);
    return { players: await repository(db).listPlayers(schoolId, {
      assignedCatIds: null,
      categoryId,
      seasonId: req.query.seasonId === undefined ? undefined : uuid(req.query.seasonId, 'INVALID_FILTER'),
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    }) };
  }));

  router.get('/players/:id', endpoint(async (db, scope, req) => {
    schoolFor(scope, playerReaders);
    const player = await repository(db).getPlayerDetailsById(uuid(req.params.id));
    if (!player) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    return { player };
  }));

  router.post('/players', endpoint(async (db, scope, req) => {
    const body = req.body ?? {};
    const schoolId = schoolFor(scope, playerWriters, body.school_id);
    const category = await categoryInSchool(db, uuid(body.category_id), schoolId);
    return { player: await repository(db).createPlayer({
      school_id: schoolId, category_id: category.id, season_id: category.season_id, category_name: category.name,
      first_name: required(text(body.first_name), 'INVALID_FIRST_NAME'),
      last_name: required(text(body.last_name), 'INVALID_LAST_NAME'),
      date_of_birth: required(date(body.date_of_birth), 'INVALID_BIRTH_DATE'),
      joined_date: required(date(body.joined_date), 'INVALID_JOINED_DATE'),
      gender: field(body.gender, genders) ?? 'M',
      position: required(field(body.position, positions), 'INVALID_POSITION'),
      dominant_foot: required(field(body.dominant_foot, feet), 'INVALID_DOMINANT_FOOT'),
      status: required(field(body.status, statuses), 'INVALID_PLAYER_STATUS'),
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
    }) };
  }, 'player_create'));

  router.patch('/players/:id', endpoint(async (db, scope, req) => {
    schoolFor(scope, playerWriters);
    const body = req.body ?? {};
    const player = await repository(db).updatePlayer(uuid(req.params.id), {
      first_name: text(body.first_name), last_name: text(body.last_name), date_of_birth: date(body.date_of_birth),
      gender: field(body.gender, genders), position: field(body.position, positions),
      dominant_foot: field(body.dominant_foot, feet), joined_date: date(body.joined_date),
      status: field(body.status, statuses), notes: typeof body.notes === 'string' ? body.notes.trim() : undefined,
    });
    if (!player) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    return { player };
  }, 'player_update'));

  router.post('/players/:id/change-category', endpoint(async (db, scope, req) => {
    const schoolId = schoolFor(scope, playerWriters);
    const id = uuid(req.params.id);
    const { rows: [player] } = await db.query<{ category_id: string }>(
      'SELECT category_id FROM public.players WHERE id=$1 AND school_id=$2 FOR UPDATE', [id, schoolId],
    );
    if (!player) throw new WorkSessionError(404, 'PLAYER_NOT_FOUND');
    const target = await categoryInSchool(db, uuid(req.body?.new_category_id), schoolId);
    if (target.id === player.category_id) throw new WorkSessionError(400, 'CATEGORY_UNCHANGED');
    const effectiveDate = date(req.body?.effective_date) ?? new Date().toISOString().slice(0, 10);
    const { rows: [history] } = await db.query(
      'SELECT public.academy_history_move_ready($1,$2,$3,$4) AS ready', [schoolId, id, player.category_id, effectiveDate],
    );
    if (!history.ready) throw new WorkSessionError(409, 'PLAYER_HISTORY_INCONSISTENT');
    return { player: await repository(db).changePlayerCategory(id, {
      new_category_id: target.id,
      effective_date: effectiveDate,
      notes: text(req.body?.notes),
    }) };
  }, 'player_move'));
}
