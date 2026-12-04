import type { EvaluationFrequency, PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import type { PeriodicAssessmentFilters } from './repository.ts';
import type { BaselineCorrection, SeasonSemester, SemesterBaseline, SemesterKind } from '../../shared/semester.ts';
import { normalizeEvaluation, normalizedScore, type EventDiscipline, type ScoringRuleVersion } from '../../shared/scoring.ts';
import { summarizeAppearances } from '../../shared/match-events.ts';
import type { Tournament, MatchEventFields } from '../../shared/match-events.ts';
import crypto from 'node:crypto';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DevelopmentPlanStatus,
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkCode,
  EvaluationRemarkSentiment,
  MatchStatus,
  PlayerPosition,
  PlayerStatus,
  ReportType,
  TrainingStatus,
  UserRole,
  type AnalyticsCategoryBreakdown,
  type AnalyticsOverview,
  type AnalyticsTopContributor,
  type AttendanceRecord,
  type AttendanceRosterItem,
  type Category,
  type CategoryCoachInfo,
  type CategoryWithDetails,
  type CoachCategoryAssignmentSummary,
  type DashboardSummary,
  type DevelopmentPlan,
  type DevelopmentPlanWithDetails,
  type LinkedPlayerSummary,
  type MatchAppearance,
  type MatchRosterItem,
  type MatchSession,
  type MatchSessionWithDetails,
  type ParentChildProfile,
  type Player,
  type PlayerAttendanceHistoryItem,
  type PlayerCategoryHistoryWithDetails,
  type PlayerEvaluation,
  type PlayerEvaluationWithDetails,
  type PlayerMatchHistoryItem,
  type PlayerWithDetails,
  type PublicUser,
  type ReportPreview,
  type School,
  type Season,
  type TrainingCoachOption,
  type TrainingSession,
  type TrainingSessionWithDetails,
  type User,
} from '../../shared/types.ts';
import { computeTrainingDurationMinutes } from '../../shared/training-dates.ts';
import { withPgTransaction, type PgConnectionLike, type QueryableDb } from './postgres.ts';
import {
  RepositoryError,
  type AcademyRepository,
  type ChangePlayerCategoryInput,
  type CreateCategoryInput,
  type CreateDevelopmentPlanInput,
  type CreateEvaluationInput,
  type CreateMatchInput,
  type CreatePlayerInput,
  type CreateSchoolInput,
  type CreateSeasonInput,
  type CreateTrainingInput,
  type CreateUserInput,
  type ListTrainingsFilters,
  type SchoolWithCounts,
  type UpdateCategoryInput,
  type UpdateDevelopmentPlanInput,
  type UpdateEvaluationInput,
  type UpdateMatchInput,
  type UpdatePlayerInput,
  type UpdateSchoolInput,
  type UpdateSeasonInput,
  type UpdateTrainingInput,
  type UpdateUserInput,
  type UpsertAttendanceInput,
  type UpsertMatchAppearancesInput,
} from './repository.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

function toDateStr(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

function translatePgError(err: unknown): never {
  if (err instanceof RepositoryError) throw err;
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr?.code === '23505') {
    const constraint = pgErr.constraint ?? '';
    if (constraint.includes('email')) {
      throw new RepositoryError(409, 'A user with this email already exists');
    }
    if (constraint.includes('seasons')) {
      throw new RepositoryError(409, 'Season with this name already exists in the school');
    }
    if (constraint.includes('categories')) {
      throw new RepositoryError(409, 'Category with this name already exists in this season');
    }
    throw new RepositoryError(409, 'Duplicate resource constraint violation');
  }
  if (pgErr?.code === '23503') {
    throw new RepositoryError(400, 'Referenced record does not exist');
  }
  throw err;
}

function mapSchool(row: Record<string, unknown>): School {
  return {
    id: String(row.id),
    name: String(row.name),
    short_name: String(row.short_name),
    logo: row.logo === null || row.logo === undefined ? null : String(row.logo),
    address: String(row.address ?? ''),
    city: String(row.city ?? ''),
    country: String(row.country ?? ''),
    contact_email: String(row.contact_email ?? ''),
    phone: String(row.phone ?? ''),
    active: Boolean(row.active),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    auth_user_id: row.auth_user_id ? String(row.auth_user_id) : null,
    school_id: String(row.school_id),
    first_name: String(row.first_name),
    last_name: String(row.last_name),
    email: String(row.email),
    password_hash: String(row.password_hash ?? ''),
    role: row.role as UserRole,
    active: Boolean(row.active),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapSeason(row: Record<string, unknown>): Season {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    name: String(row.name),
    start_date: toDateStr(row.start_date),
    end_date: toDateStr(row.end_date),
    is_current: Boolean(row.is_current),
    active: Boolean(row.active),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapCategory(row: Record<string, unknown>): Category {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    season_id: String(row.season_id),
    name: String(row.name),
    age_group: String(row.age_group),
    active: Boolean(row.active),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapPlayer(row: Record<string, unknown>): Player {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    category_id: String(row.category_id),
    first_name: String(row.first_name),
    last_name: String(row.last_name),
    date_of_birth: toDateStr(row.date_of_birth),
    gender: row.gender as Player['gender'],
    position: row.position as PlayerPosition,
    dominant_foot: row.dominant_foot as Player['dominant_foot'],
    joined_date: toDateStr(row.joined_date),
    status: row.status as PlayerStatus,
    notes: String(row.notes ?? ''),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapTraining(row: Record<string, unknown>): TrainingSession {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    coach_id: String(row.coach_id),
    title: String(row.title),
    session_date: toDateStr(row.session_date),
    start_time: String(row.start_time),
    end_time: String(row.end_time),
    location: String(row.location ?? ''),
    focus_area: row.focus_area as TrainingSession['focus_area'],
    status: row.status as TrainingStatus,
    notes: String(row.notes ?? ''),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapAttendance(row: Record<string, unknown>): AttendanceRecord {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    training_session_id: String(row.training_session_id),
    player_id: String(row.player_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    status: row.status as AttendanceStatus,
    absence_reason: row.absence_reason as AbsenceReason,
    training_rating:
      row.training_rating === null || row.training_rating === undefined
        ? null
        : normalizedScore(Number(row.training_rating), Number(row.rating_scale) === 10 ? 10 : 5),
    notes: String(row.notes ?? ''),
    recorded_by_user_id: String(row.recorded_by_user_id),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function rawEvaluation(row: Record<string, unknown>): PlayerEvaluation {
  const rawTags = Array.isArray(row.remark_tags) ? row.remark_tags : [];
  const evaluation: PlayerEvaluation = {
    id: String(row.id),
    rating_scale: Number(row.rating_scale) === 10 ? 10 : 5,
    training_id: row.training_id ? String(row.training_id) : null,
    original_scores: row.original_scores as PlayerEvaluation['original_scores'],
    school_id: String(row.school_id),
    player_id: String(row.player_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    evaluator_user_id: String(row.evaluator_user_id),
    evaluation_date: toDateStr(row.evaluation_date),
    match_id: row.match_id ? String(row.match_id) : null,
    tournament_id: row.tournament_id ? String(row.tournament_id) : null,
    period_label: String(row.period_label),
    technical_rating: Number(row.technical_rating),
    tactical_rating: Number(row.tactical_rating),
    physical_rating: Number(row.physical_rating),
    mental_rating: Number(row.mental_rating),
    base_rating: Number(row.base_rating),
    comment_adjustment: Number(row.comment_adjustment ?? 0),
    remark_tags: rawTags.map(String) as EvaluationRemarkCode[],
    overall_rating: Number(row.overall_rating),
    strengths: String(row.strengths ?? ''),
    improvement_areas: String(row.improvement_areas ?? ''),
    notes: String(row.notes ?? ''),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
  return evaluation;
}

function mapEvaluation(row: Record<string, unknown>): PlayerEvaluation {
  return normalizeEvaluation(rawEvaluation(row));
}

function mapDevelopmentPlan(row: Record<string, unknown>): DevelopmentPlan {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    player_id: String(row.player_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    created_by_user_id: String(row.created_by_user_id),
    title: String(row.title),
    focus_area: row.focus_area as DevelopmentPlan['focus_area'],
    target_date: toDateStr(row.target_date),
    status: row.status as DevelopmentPlanStatus,
    progress_percent: Number(row.progress_percent),
    goal_description: String(row.goal_description ?? ''),
    action_steps: String(row.action_steps ?? ''),
    coach_feedback: String(row.coach_feedback ?? ''),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapMatch(row: Record<string, unknown>): MatchSession {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    coach_id: String(row.coach_id),
    opponent: String(row.opponent),
    tournament_id: row.tournament_id ? String(row.tournament_id) : null,
    competition_type: row.competition_type as MatchEventFields['competition_type'],
    stage: row.stage as MatchEventFields['stage'],
    duration_minutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
    penalties_for: row.penalties_for == null ? null : Number(row.penalties_for),
    penalties_against: row.penalties_against == null ? null : Number(row.penalties_against),
    competition: String(row.competition ?? ''),
    match_date: toDateStr(row.match_date),
    kickoff_time: String(row.kickoff_time),
    location: String(row.location ?? ''),
    is_home: Boolean(row.is_home),
    status: row.status as MatchStatus,
    goals_for: row.goals_for === null || row.goals_for === undefined ? null : Number(row.goals_for),
    goals_against:
      row.goals_against === null || row.goals_against === undefined ? null : Number(row.goals_against),
    notes: String(row.notes ?? ''),
    is_demo: Boolean(row.is_demo),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapMatchAppearance(row: Record<string, unknown>): MatchAppearance {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    match_id: String(row.match_id),
    player_id: String(row.player_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    played: Boolean(row.played),
    started: Boolean(row.started),
    unknown_stats: Array.isArray(row.unknown_stats) ? row.unknown_stats : [],
    minutes_played: Number(row.minutes_played ?? 0),
    goals: Number(row.goals ?? 0),
    assists: Number(row.assists ?? 0),
    yellow_cards: Number(row.yellow_cards ?? 0),
    red_cards: Number(row.red_cards ?? 0),
    notes: String(row.notes ?? ''),
    recorded_by_user_id: String(row.recorded_by_user_id),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export class PostgresRepository implements AcademyRepository {
  public readonly storageBackend = 'database' as const;
  private readonly pool: PgConnectionLike;

  constructor(pool: PgConnectionLike) {
    this.pool = pool;
  }

  public async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  public async isTokenRevoked(jti: string): Promise<boolean> {
    const res = await this.pool.query(
      'SELECT 1 FROM public.revoked_tokens WHERE jti = $1 AND expires_at > NOW() LIMIT 1',
      [jti]
    );
    return res.rows.length > 0;
  }

  public async revokeToken(jti: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.revoked_tokens (jti, expires_at)
       VALUES ($1, NOW() + INTERVAL '24 hours')
       ON CONFLICT (jti) DO NOTHING`,
      [jti]
    );
  }

  public async findUserById(userId: string): Promise<User | null> {
    if (!isUuid(userId)) return null;
    const res = await this.pool.query('SELECT * FROM public.users WHERE id = $1 LIMIT 1', [userId]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  public async findUserByEmail(email: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    const res = await this.pool.query('SELECT * FROM public.users WHERE LOWER(email) = $1 LIMIT 1', [
      normalized,
    ]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  public async findUserByAuthUserId(authUserId: string): Promise<User | null> {
    if (!isUuid(authUserId)) return null;
    const res = await this.pool.query('SELECT * FROM public.users WHERE auth_user_id = $1 LIMIT 1', [
      authUserId,
    ]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  public async linkAuthUserId(userId: string, authUserId: string): Promise<void> {
    if (!isUuid(userId) || !isUuid(authUserId)) return;
    await this.pool.query(
      `UPDATE public.users
       SET auth_user_id = $2, updated_at = NOW()
       WHERE id = $1 AND auth_user_id IS NULL`,
      [userId, authUserId]
    );
  }

  private async getUserCategoryAssignments(
    db: QueryableDb,
    userId: string,
    schoolId: string
  ): Promise<CoachCategoryAssignmentSummary[]> {
    if (!isUuid(userId) || !isUuid(schoolId)) return [];
    const res = await db.query(
      `SELECT cca.category_id, c.name AS category_name, c.season_id, s.name AS season_name, cca.assignment_role
       FROM public.coach_category_assignments cca
       JOIN public.categories c ON c.id = cca.category_id
       LEFT JOIN public.seasons s ON s.id = c.season_id
       WHERE cca.user_id = $1 AND cca.school_id = $2 AND c.school_id = $2
       ORDER BY c.name ASC`,
      [userId, schoolId]
    );
    return res.rows.map((r) => ({
      category_id: String(r.category_id),
      category_name: String(r.category_name),
      season_id: String(r.season_id),
      season_name: String(r.season_name ?? ''),
      assignment_role: r.assignment_role as CoachAssignmentRole,
    }));
  }

  private async getLinkedPlayersForParent(
    db: QueryableDb,
    parentUserId: string,
    schoolId: string
  ): Promise<LinkedPlayerSummary[]> {
    if (!isUuid(parentUserId) || !isUuid(schoolId)) return [];
    const res = await db.query(
      `SELECT p.id AS player_id, p.first_name, p.last_name, c.name AS category_name, s.name AS season_name
       FROM public.parent_player_links ppl
       JOIN public.players p ON p.id = ppl.player_id
       LEFT JOIN public.categories c ON c.id = p.category_id
       LEFT JOIN public.seasons s ON s.id = c.season_id
       WHERE ppl.parent_user_id = $1 AND ppl.school_id = $2 AND p.school_id = $2
       ORDER BY p.last_name ASC, p.first_name ASC`,
      [parentUserId, schoolId]
    );
    return res.rows.map((r) => ({
      player_id: String(r.player_id),
      first_name: String(r.first_name),
      last_name: String(r.last_name),
      category_name: String(r.category_name ?? ''),
      season_name: String(r.season_name ?? ''),
    }));
  }

  public async toPublicUser(user: User, includeAssignments = true): Promise<PublicUser> {
    return this.buildPublicUser(this.pool, user, includeAssignments);
  }

  private async buildPublicUser(
    db: QueryableDb,
    user: User,
    includeAssignments = true
  ): Promise<PublicUser> {
    const { password_hash: _ignoredPassword, auth_user_id: _ignoredAuthId, ...rest } = user;
    const publicUser: PublicUser = { ...rest };
    if (includeAssignments) {
      publicUser.assigned_categories = await this.getUserCategoryAssignments(db, user.id, user.school_id);
      if (user.role === UserRole.PARENT) {
        publicUser.linked_players = await this.getLinkedPlayersForParent(db, user.id, user.school_id);
      }
    }
    return publicUser;
  }

  public async getAssignedCategoryIdsForCoach(userId: string, schoolId: string): Promise<Set<string>> {
    if (!isUuid(userId) || !isUuid(schoolId)) return new Set();
    const res = await this.pool.query(
      'SELECT category_id FROM public.coach_category_assignments WHERE user_id = $1 AND school_id = $2',
      [userId, schoolId]
    );
    return new Set(res.rows.map((r) => String(r.category_id)));
  }

  public async getLinkedPlayerIdsForParent(parentUserId: string, schoolId: string): Promise<Set<string>> {
    if (!isUuid(parentUserId) || !isUuid(schoolId)) return new Set();
    const res = await this.pool.query(
      'SELECT player_id FROM public.parent_player_links WHERE parent_user_id = $1 AND school_id = $2',
      [parentUserId, schoolId]
    );
    return new Set(res.rows.map((r) => String(r.player_id)));
  }

  public async getDashboardSummary(user: User, scopedSchoolId: string): Promise<DashboardSummary> {
    if (user.role === UserRole.SUPERADMIN) {
      const [schoolsRes, usersRes] = await Promise.all([
        this.pool.query(
          `SELECT COUNT(*)::int AS total_schools,
                  COUNT(*) FILTER (WHERE active = TRUE)::int AS active_schools
           FROM public.schools`
        ),
        this.pool.query('SELECT COUNT(*)::int AS total_users FROM public.users'),
      ]);
      return {
        role: user.role,
        total_schools: Number(schoolsRes.rows[0]?.total_schools ?? 0),
        active_schools: Number(schoolsRes.rows[0]?.active_schools ?? 0),
        total_users: Number(usersRes.rows[0]?.total_users ?? 0),
      };
    }

    const school = (await this.getSchoolById(scopedSchoolId))!;
    const schoolSeasons = await this.listSeasons(scopedSchoolId);
    const activeSeason = schoolSeasons.find((s) => s.is_current) ?? schoolSeasons[0] ?? null;

    if (user.role === UserRole.PARENT) {
      const linkedIds = await this.getLinkedPlayerIdsForParent(user.id, scopedSchoolId);
      return {
        role: user.role,
        school_name: school.name,
        school_short_name: school.short_name,
        school_logo: school.logo,
        linked_children_count: linkedIds.size,
        active_season_name: activeSeason?.name ?? null,
      };
    }

    if (user.role === UserRole.SCHOOL_ADMIN) {
      const seasonIdParam = activeSeason?.id ?? null;
      const [
        coachRes,
        catRes,
        playerRes,
        trRes,
        attRes,
        evalRes,
        planRes,
        matchRes,
      ] = await Promise.all([
        this.pool.query(
          `SELECT COUNT(*)::int AS cnt FROM public.users
           WHERE school_id = $1 AND role IN ('HEAD_COACH', 'ASSISTANT_COACH')`,
          [scopedSchoolId]
        ),
        this.pool.query(
          `SELECT COUNT(*)::int AS cnt FROM public.categories
           WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
        this.pool.query('SELECT COUNT(*)::int AS cnt FROM public.players WHERE school_id = $1', [
          scopedSchoolId,
        ]),
        this.pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
           FROM public.training_sessions
           WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
        this.pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status IN ('present', 'late'))::int AS present_cnt
           FROM public.attendance_records
           WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
        this.pool.query(
          `SELECT COUNT(*)::int AS cnt FROM public.player_evaluations
           WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
        this.pool.query(
          `SELECT COUNT(*)::int AS cnt FROM public.development_plans
           WHERE school_id = $1 AND status = 'active' AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
        this.pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
           FROM public.matches
           WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)`,
          [scopedSchoolId, seasonIdParam]
        ),
      ]);

      const attTotal = Number(attRes.rows[0]?.total ?? 0);
      const attPresent = Number(attRes.rows[0]?.present_cnt ?? 0);

      return {
        role: user.role,
        school_name: school.name,
        school_short_name: school.short_name,
        school_logo: school.logo,
        coach_count: Number(coachRes.rows[0]?.cnt ?? 0),
        category_count: Number(catRes.rows[0]?.cnt ?? 0),
        player_count: Number(playerRes.rows[0]?.cnt ?? 0),
        training_count: Number(trRes.rows[0]?.total ?? 0),
        completed_training_count: Number(trRes.rows[0]?.completed ?? 0),
        attendance_rate: attTotal > 0 ? Math.round((attPresent / attTotal) * 100) : null,
        match_count: Number(matchRes.rows[0]?.total ?? 0),
        completed_match_count: Number(matchRes.rows[0]?.completed ?? 0),
        evaluation_count: Number(evalRes.rows[0]?.cnt ?? 0),
        active_development_plans_count: Number(planRes.rows[0]?.cnt ?? 0),
        active_season_name: activeSeason?.name ?? null,
      };
    }

    // HEAD_COACH & ASSISTANT_COACH
    const assignedCatIds = await this.getAssignedCategoryIdsForCoach(user.id, scopedSchoolId);
    const catArray = Array.from(assignedCatIds);
    const assignedCategories =
      catArray.length > 0
        ? await this.listCategories(scopedSchoolId, { assignedCatIds })
        : [];

    if (catArray.length === 0) {
      return {
        role: user.role,
        school_name: school.name,
        school_short_name: school.short_name,
        school_logo: school.logo,
        category_count: 0,
        player_count: 0,
        training_count: 0,
        completed_training_count: 0,
        attendance_rate: null,
        match_count: 0,
        completed_match_count: 0,
        evaluation_count: 0,
        active_development_plans_count: 0,
        active_season_name: activeSeason?.name ?? null,
        assigned_categories: [],
      };
    }

    const [playerRes, trRes, attRes, evalRes, planRes, matchRes] = await Promise.all([
      this.pool.query(
        'SELECT COUNT(*)::int AS cnt FROM public.players WHERE school_id = $1 AND category_id = ANY($2::uuid[])',
        [scopedSchoolId, catArray]
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
         FROM public.training_sessions
         WHERE school_id = $1 AND category_id = ANY($2::uuid[])`,
        [scopedSchoolId, catArray]
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status IN ('present', 'late'))::int AS present_cnt
         FROM public.attendance_records
         WHERE school_id = $1 AND category_id = ANY($2::uuid[])`,
        [scopedSchoolId, catArray]
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.player_evaluations
         WHERE school_id = $1 AND category_id = ANY($2::uuid[])`,
        [scopedSchoolId, catArray]
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.development_plans dp
         JOIN public.players p ON p.id = dp.player_id
         WHERE dp.school_id = $1 AND dp.status = 'active' AND p.category_id = ANY($2::uuid[])`,
        [scopedSchoolId, catArray]
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
         FROM public.matches
         WHERE school_id = $1 AND category_id = ANY($2::uuid[])`,
        [scopedSchoolId, catArray]
      ),
    ]);

    const attTotal = Number(attRes.rows[0]?.total ?? 0);
    const attPresent = Number(attRes.rows[0]?.present_cnt ?? 0);

    return {
      role: user.role,
      school_name: school.name,
      school_short_name: school.short_name,
      school_logo: school.logo,
      category_count: assignedCategories.length,
      player_count: Number(playerRes.rows[0]?.cnt ?? 0),
      training_count: Number(trRes.rows[0]?.total ?? 0),
      completed_training_count: Number(trRes.rows[0]?.completed ?? 0),
      attendance_rate: attTotal > 0 ? Math.round((attPresent / attTotal) * 100) : null,
      match_count: Number(matchRes.rows[0]?.total ?? 0),
      completed_match_count: Number(matchRes.rows[0]?.completed ?? 0),
      evaluation_count: Number(evalRes.rows[0]?.cnt ?? 0),
      active_development_plans_count: Number(planRes.rows[0]?.cnt ?? 0),
      active_season_name: activeSeason?.name ?? null,
      assigned_categories: assignedCategories,
    };
  }

  public async hasSchool(schoolId: string): Promise<boolean> {
    if (!isUuid(schoolId)) return false;
    const res = await this.pool.query('SELECT 1 FROM public.schools WHERE id = $1 LIMIT 1', [schoolId]);
    return res.rows.length > 0;
  }

  public async getSchoolById(schoolId: string): Promise<School | null> {
    if (!isUuid(schoolId)) return null;
    const res = await this.pool.query('SELECT * FROM public.schools WHERE id = $1 LIMIT 1', [schoolId]);
    return res.rows[0] ? mapSchool(res.rows[0]) : null;
  }

  public async listSchoolsWithCounts(): Promise<SchoolWithCounts[]> {
    const res = await this.pool.query(
      `SELECT s.*,
              (SELECT COUNT(*)::int FROM public.users u WHERE u.school_id = s.id) AS user_count,
              (SELECT COUNT(*)::int FROM public.players p WHERE p.school_id = s.id) AS player_count,
              (SELECT COUNT(*)::int FROM public.categories c WHERE c.school_id = s.id) AS category_count
       FROM public.schools s
       ORDER BY s.created_at ASC`
    );
    return res.rows.map((r) => ({
      ...mapSchool(r),
      user_count: Number(r.user_count ?? 0),
      player_count: Number(r.player_count ?? 0),
      category_count: Number(r.category_count ?? 0),
    }));
  }

  public async createSchoolWithDefaults(
    input: CreateSchoolInput
  ): Promise<{ school: School; initial_admin: PublicUser | null }> {
    try {
      return await withPgTransaction(this.pool, async (client) => {
        if (input.initial_admin) {
          const emailNormalized = input.initial_admin.email.trim().toLowerCase();
          const dupRes = await client.query(
            'SELECT id FROM public.users WHERE LOWER(email) = $1 LIMIT 1',
            [emailNormalized]
          );
          if (dupRes.rows.length > 0) {
            throw new RepositoryError(409, 'Admin email already exists');
          }
        }

        const schoolId = crypto.randomUUID();
        const schoolRes = await client.query(
          `INSERT INTO public.schools (id, name, short_name, logo, address, city, country, contact_email, phone, active, is_demo)
           VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, TRUE, FALSE)
           RETURNING *`,
          [
            schoolId,
            input.name,
            input.short_name,
            input.address,
            input.city,
            input.country,
            input.contact_email,
            input.phone,
          ]
        );
        const school = mapSchool(schoolRes.rows[0]);

        await client.query(
          `INSERT INTO public.seasons (id, school_id, name, start_date, end_date, is_current, active)
           VALUES ($1, $2, '2026/27', '2026-08-01', '2027-06-30', TRUE, TRUE)`,
          [crypto.randomUUID(), schoolId]
        );

        let createdAdmin: PublicUser | null = null;
        if (input.initial_admin) {
          const adminId = crypto.randomUUID();
          const adminRes = await client.query(
            `INSERT INTO public.users (id, auth_user_id, school_id, first_name, last_name, email, password_hash, role, active, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, FALSE)
             RETURNING *`,
            [
              adminId,
              input.initial_admin.auth_user_id ?? null,
              schoolId,
              input.initial_admin.first_name,
              input.initial_admin.last_name,
              input.initial_admin.email.trim().toLowerCase(),
              input.initial_admin.password_hash,
              UserRole.SCHOOL_ADMIN,
            ]
          );
          createdAdmin = await this.buildPublicUser(client, mapUser(adminRes.rows[0]));
        }

        return { school, initial_admin: createdAdmin };
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async updateSchoolStatus(schoolId: string, active: boolean): Promise<School | null> {
    if (!isUuid(schoolId)) return null;
    const res = await this.pool.query(
      'UPDATE public.schools SET active = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
      [schoolId, active]
    );
    return res.rows[0] ? mapSchool(res.rows[0]) : null;
  }

  public async updateSchoolProfile(schoolId: string, patch: UpdateSchoolInput): Promise<School | null> {
    if (!isUuid(schoolId)) return null;
    const fields: string[] = [];
    const values: unknown[] = [schoolId];
    let idx = 2;

    if (patch.name !== undefined) {
      fields.push(`name = $${idx++}`);
      values.push(patch.name);
    }
    if (patch.short_name !== undefined) {
      fields.push(`short_name = $${idx++}`);
      values.push(patch.short_name);
    }
    if (patch.address !== undefined) {
      fields.push(`address = $${idx++}`);
      values.push(patch.address);
    }
    if (patch.city !== undefined) {
      fields.push(`city = $${idx++}`);
      values.push(patch.city);
    }
    if (patch.country !== undefined) {
      fields.push(`country = $${idx++}`);
      values.push(patch.country);
    }
    if (patch.contact_email !== undefined) {
      fields.push(`contact_email = $${idx++}`);
      values.push(patch.contact_email);
    }
    if (patch.phone !== undefined) {
      fields.push(`phone = $${idx++}`);
      values.push(patch.phone);
    }
    fields.push('updated_at = NOW()');

    const res = await this.pool.query(
      `UPDATE public.schools SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );
    return res.rows[0] ? mapSchool(res.rows[0]) : null;
  }

  public async updateSchoolLogo(schoolId: string, logo: string | null): Promise<School | null> {
    if (!isUuid(schoolId)) return null;
    const res = await this.pool.query(
      'UPDATE public.schools SET logo = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
      [schoolId, logo]
    );
    return res.rows[0] ? mapSchool(res.rows[0]) : null;
  }

  public async listUsers(schoolId?: string): Promise<PublicUser[]> {
    if (schoolId !== undefined && !isUuid(schoolId)) return [];
    const usersRes = schoolId
      ? await this.pool.query('SELECT * FROM public.users WHERE school_id = $1 ORDER BY created_at ASC', [
          schoolId,
        ])
      : await this.pool.query('SELECT * FROM public.users ORDER BY created_at ASC');

    if (usersRes.rows.length === 0) return [];
    const users = usersRes.rows.map(mapUser);
    const userIds = users.map((u) => u.id);

    const [assignRes, parentLinksRes] = await Promise.all([
      this.pool.query(
        `SELECT cca.user_id, cca.school_id, cca.category_id, c.name AS category_name,
                c.season_id, s.name AS season_name, cca.assignment_role
         FROM public.coach_category_assignments cca
         JOIN public.categories c ON c.id = cca.category_id
         LEFT JOIN public.seasons s ON s.id = c.season_id
         WHERE cca.user_id = ANY($1::uuid[])`,
        [userIds]
      ),
      this.pool.query(
        `SELECT ppl.parent_user_id, ppl.school_id, p.id AS player_id, p.first_name, p.last_name,
                c.name AS category_name, s.name AS season_name
         FROM public.parent_player_links ppl
         JOIN public.players p ON p.id = ppl.player_id
         LEFT JOIN public.categories c ON c.id = p.category_id
         LEFT JOIN public.seasons s ON s.id = c.season_id
         WHERE ppl.parent_user_id = ANY($1::uuid[])
         ORDER BY p.last_name ASC, p.first_name ASC`,
        [userIds]
      ),
    ]);

    const assignByUser = new Map<string, CoachCategoryAssignmentSummary[]>();
    for (const r of assignRes.rows) {
      const uid = String(r.user_id);
      const list = assignByUser.get(uid) ?? [];
      list.push({
        category_id: String(r.category_id),
        category_name: String(r.category_name),
        season_id: String(r.season_id),
        season_name: String(r.season_name ?? ''),
        assignment_role: r.assignment_role as CoachAssignmentRole,
      });
      assignByUser.set(uid, list);
    }

    const linksByUser = new Map<string, LinkedPlayerSummary[]>();
    for (const r of parentLinksRes.rows) {
      const uid = String(r.parent_user_id);
      const list = linksByUser.get(uid) ?? [];
      list.push({
        player_id: String(r.player_id),
        first_name: String(r.first_name),
        last_name: String(r.last_name),
        category_name: String(r.category_name ?? ''),
        season_name: String(r.season_name ?? ''),
      });
      linksByUser.set(uid, list);
    }

    return users.map((u) => {
      const { password_hash: _ignoredPassword, auth_user_id: _ignoredAuthId, ...rest } = u;
      const pub: PublicUser = {
        ...rest,
        assigned_categories: assignByUser.get(u.id) ?? [],
      };
      if (u.role === UserRole.PARENT) {
        pub.linked_players = linksByUser.get(u.id) ?? [];
      }
      return pub;
    });
  }

  private async setCoachCategoryAssignmentsTx(
    db: QueryableDb,
    schoolId: string,
    userId: string,
    assignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }>
  ): Promise<void> {
    await db.query(
      'DELETE FROM public.coach_category_assignments WHERE user_id = $1 AND school_id = $2',
      [userId, schoolId]
    );
    for (const item of assignments) {
      await db.query(
        `INSERT INTO public.coach_category_assignments (id, school_id, category_id, user_id, assignment_role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (category_id, user_id) DO UPDATE SET assignment_role = EXCLUDED.assignment_role`,
        [crypto.randomUUID(), schoolId, item.category_id, userId, item.assignment_role]
      );
    }
  }

  private async setParentPlayerLinksTx(
    db: QueryableDb,
    schoolId: string,
    parentUserId: string,
    playerIds: string[]
  ): Promise<void> {
    await db.query(
      'DELETE FROM public.parent_player_links WHERE parent_user_id = $1 AND school_id = $2',
      [parentUserId, schoolId]
    );
    const uniqueIds = Array.from(new Set(playerIds));
    for (const playerId of uniqueIds) {
      await db.query(
        `INSERT INTO public.parent_player_links (id, school_id, parent_user_id, player_id, relationship)
         VALUES ($1, $2, $3, $4, 'parent')
         ON CONFLICT (parent_user_id, player_id) DO NOTHING`,
        [crypto.randomUUID(), schoolId, parentUserId, playerId]
      );
    }
  }

  public async createUser(input: CreateUserInput): Promise<PublicUser> {
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const normalizedEmail = input.email.trim().toLowerCase();
        const dupRes = await client.query(
          'SELECT id FROM public.users WHERE LOWER(email) = $1 LIMIT 1',
          [normalizedEmail]
        );
        if (dupRes.rows.length > 0) {
          throw new RepositoryError(409, 'A user with this email already exists');
        }

        const validLinkedPlayerIds: string[] = [];
        if (input.role === UserRole.PARENT && Array.isArray(input.linked_player_ids)) {
          for (const pId of input.linked_player_ids) {
            if (!isUuid(pId)) {
              throw new RepositoryError(403, 'Forbidden: Linked player does not belong to target school');
            }
            const pRes = await client.query(
              'SELECT id, school_id FROM public.players WHERE id = $1 LIMIT 1',
              [pId]
            );
            const player = pRes.rows[0];
            if (!player || String(player.school_id) !== input.school_id) {
              throw new RepositoryError(403, 'Forbidden: Linked player does not belong to target school');
            }
            validLinkedPlayerIds.push(String(player.id));
          }
        }

        const validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> = [];
        if (
          Array.isArray(input.category_assignments) &&
          (input.role === UserRole.HEAD_COACH || input.role === UserRole.ASSISTANT_COACH)
        ) {
          for (const item of input.category_assignments) {
            if (!isUuid(item.category_id)) {
              throw new RepositoryError(403, 'Forbidden: Category does not belong to target school');
            }
            const cRes = await client.query(
              'SELECT id, school_id FROM public.categories WHERE id = $1 LIMIT 1',
              [item.category_id]
            );
            const cat = cRes.rows[0];
            if (!cat || String(cat.school_id) !== input.school_id) {
              throw new RepositoryError(403, 'Forbidden: Category does not belong to target school');
            }
            validAssignments.push({ category_id: String(cat.id), assignment_role: item.assignment_role });
          }
        }

        const userId = crypto.randomUUID();
        const userRes = await client.query(
          `INSERT INTO public.users (id, auth_user_id, school_id, first_name, last_name, email, password_hash, role, active, is_demo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE)
           RETURNING *`,
          [
            userId,
            input.auth_user_id ?? null,
            input.school_id,
            input.first_name,
            input.last_name,
            normalizedEmail,
            input.password_hash,
            input.role,
            input.active,
          ]
        );
        const createdUser = mapUser(userRes.rows[0]);

        if (validAssignments.length > 0) {
          await this.setCoachCategoryAssignmentsTx(client, input.school_id, userId, validAssignments);
        }
        if (input.role === UserRole.PARENT && validLinkedPlayerIds.length > 0) {
          await this.setParentPlayerLinksTx(client, input.school_id, userId, validLinkedPlayerIds);
        }

        return this.buildPublicUser(client, createdUser);
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async updateUser(userId: string, patch: UpdateUserInput): Promise<PublicUser | null> {
    if (!isUuid(userId)) return null;
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const existingRes = await client.query('SELECT * FROM public.users WHERE id = $1 LIMIT 1', [
          userId,
        ]);
        if (!existingRes.rows[0]) return null;
        const targetUser = mapUser(existingRes.rows[0]);
        const nextRole = patch.role ?? targetUser.role;

        const validLinkedPlayerIds: string[] | null =
          nextRole === UserRole.PARENT && Array.isArray(patch.linked_player_ids) ? [] : null;
        if (validLinkedPlayerIds !== null) {
          for (const pId of patch.linked_player_ids!) {
            if (!isUuid(pId)) {
              throw new RepositoryError(403, 'Forbidden: Linked player does not belong to user school');
            }
            const pRes = await client.query(
              'SELECT id, school_id FROM public.players WHERE id = $1 LIMIT 1',
              [pId]
            );
            const player = pRes.rows[0];
            if (!player || String(player.school_id) !== targetUser.school_id) {
              throw new RepositoryError(403, 'Forbidden: Linked player does not belong to user school');
            }
            validLinkedPlayerIds.push(String(player.id));
          }
        }

        let validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> | null =
          null;
        if (Array.isArray(patch.category_assignments)) {
          validAssignments = [];
          for (const item of patch.category_assignments) {
            if (!isUuid(item.category_id)) {
              throw new RepositoryError(403, 'Forbidden: Category does not belong to user school');
            }
            const cRes = await client.query(
              'SELECT id, school_id FROM public.categories WHERE id = $1 LIMIT 1',
              [item.category_id]
            );
            const cat = cRes.rows[0];
            if (!cat || String(cat.school_id) !== targetUser.school_id) {
              throw new RepositoryError(403, 'Forbidden: Category does not belong to user school');
            }
            validAssignments.push({ category_id: String(cat.id), assignment_role: item.assignment_role });
          }
        }

        if (patch.email !== undefined) {
          const normalized = patch.email.trim().toLowerCase();
          const emailRes = await client.query(
            'SELECT id FROM public.users WHERE LOWER(email) = $1 AND id <> $2 LIMIT 1',
            [normalized, targetUser.id]
          );
          if (emailRes.rows.length > 0) {
            throw new RepositoryError(409, 'Email is already in use by another account');
          }
        }

        const fields: string[] = [];
        const values: unknown[] = [targetUser.id];
        let idx = 2;

        if (patch.auth_user_id !== undefined) {
          fields.push(`auth_user_id = $${idx++}`);
          values.push(patch.auth_user_id);
        }
        if (patch.first_name !== undefined) {
          fields.push(`first_name = $${idx++}`);
          values.push(patch.first_name);
        }
        if (patch.last_name !== undefined) {
          fields.push(`last_name = $${idx++}`);
          values.push(patch.last_name);
        }
        if (patch.email !== undefined) {
          fields.push(`email = $${idx++}`);
          values.push(patch.email.trim().toLowerCase());
        }
        if (patch.role !== undefined) {
          fields.push(`role = $${idx++}`);
          values.push(patch.role);
        }
        if (patch.active !== undefined) {
          fields.push(`active = $${idx++}`);
          values.push(patch.active);
        }
        if (patch.password_hash !== undefined) {
          fields.push(`password_hash = $${idx++}`);
          values.push(patch.password_hash);
        }
        fields.push('updated_at = NOW()');

        const updatedRes = await client.query(
          `UPDATE public.users SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
          values
        );
        const updatedUser = mapUser(updatedRes.rows[0]);

        if (validAssignments !== null) {
          await this.setCoachCategoryAssignmentsTx(client, updatedUser.school_id, updatedUser.id, validAssignments);
        } else if (nextRole !== UserRole.HEAD_COACH && nextRole !== UserRole.ASSISTANT_COACH) {
          await this.setCoachCategoryAssignmentsTx(client, updatedUser.school_id, updatedUser.id, []);
        }

        if (validLinkedPlayerIds !== null) {
          await this.setParentPlayerLinksTx(client, updatedUser.school_id, updatedUser.id, validLinkedPlayerIds);
        } else if (nextRole !== UserRole.PARENT) {
          await this.setParentPlayerLinksTx(client, updatedUser.school_id, updatedUser.id, []);
        }

        return this.buildPublicUser(client, updatedUser);
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async getEvaluationFrequency(schoolId: string, categoryId: string): Promise<EvaluationFrequency> {
    const result = await this.pool.query(
      'SELECT frequency FROM public.category_evaluation_frequency WHERE school_id = $1 AND category_id = $2', [schoolId, categoryId]);
    return result.rows[0]?.frequency ?? 'monthly';
  }

  public async saveEvaluationFrequency(schoolId: string, categoryId: string, seasonId: string, frequency: EvaluationFrequency) {
    await this.pool.query(
      `INSERT INTO public.category_evaluation_frequency (school_id, category_id, season_id, frequency) VALUES ($1,$2,$3,$4)
       ON CONFLICT (school_id, category_id) DO UPDATE SET frequency = EXCLUDED.frequency`,
      [schoolId, categoryId, seasonId, frequency]);
  }

  private mapPeriodicAssessment(row: Record<string, unknown>): PeriodicAssessment {
    return {
      ...row,
      period_start: toDateStr(row.period_start), period_end: toDateStr(row.period_end),
      evaluation_date: toDateStr(row.evaluation_date), created_at: toIso(row.created_at), overall_rating: Number(row.overall_rating),
    } as PeriodicAssessment;
  }

  public async listPeriodicAssessments(schoolId: string, filters: PeriodicAssessmentFilters) {
    const result = await this.pool.query(
      `SELECT * FROM public.periodic_player_evaluations WHERE school_id = $1
       AND ($2::uuid IS NULL OR season_id = $2) AND ($3::text IS NULL OR semester_kind = $3)
       AND ($4::uuid IS NULL OR category_id = $4) AND ($5::uuid[] IS NULL OR player_id = ANY($5))
       ORDER BY evaluation_date DESC, created_at DESC, id DESC`,
      [schoolId, filters.seasonId ?? null, filters.semesterKind ?? null, filters.categoryId ?? null, filters.playerIds ?? null]);
    return result.rows.map((row) => this.mapPeriodicAssessment(row));
  }

  public async createPeriodicAssessment(item: PeriodicAssessment) {
    const result = await this.pool.query(
      `INSERT INTO public.periodic_player_evaluations (
        id, school_id, season_id, category_id, semester_kind, kind, player_id, evaluator_user_id,
        period_start, period_end, evaluation_date, technical_rating, tactical_rating, physical_rating, mental_rating, notes, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT DO NOTHING RETURNING *`,
      [item.id, item.school_id, item.season_id, item.category_id, item.semester_kind, item.kind, item.player_id,
        item.evaluator_user_id, item.period_start, item.period_end, item.evaluation_date, item.technical_rating,
        item.tactical_rating, item.physical_rating, item.mental_rating, item.notes, item.created_at]
    ).catch((error: { code?: string; message?: string }) => {
      if (error.code === '23514') throw new RepositoryError(400, error.message ?? 'Invalid assessment');
      throw error;
    });
    if (!result.rows[0]) throw new RepositoryError(409, 'This player already has a confirmed evaluation for the period');
    return this.mapPeriodicAssessment(result.rows[0]);
  }

  public async listSemesters(schoolId: string, seasonId: string): Promise<SeasonSemester[]> {
    const result = await this.pool.query(
      'SELECT * FROM public.season_semesters WHERE school_id = $1 AND season_id = $2 ORDER BY start_date', [schoolId, seasonId]);
    return result.rows.map((row) => ({ ...row, start_date: toDateStr(row.start_date), end_date: toDateStr(row.end_date) } as SeasonSemester));
  }

  public async saveSemester(semester: SeasonSemester) {
    try {
      await this.pool.query(
        `INSERT INTO public.season_semesters (school_id, season_id, kind, start_date, end_date) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (school_id, season_id, kind) DO UPDATE SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date`,
        [semester.school_id, semester.season_id, semester.kind, semester.start_date, semester.end_date]);
      return semester;
    } catch (error) {
      const pgError = error as { code?: string; message?: string };
      if (pgError.code === '23514') throw new RepositoryError(409, pgError.message ?? 'Invalid semester dates');
      throw error;
    }
  }

  private mapSemesterBaseline(row: Record<string, unknown>): SemesterBaseline {
    return { ...row, training_date: toDateStr(row.training_date), overall_rating: Number(row.overall_rating), sport_adjustment: Number(row.sport_adjustment) } as SemesterBaseline;
  }

  public async listSemesterBaselines(schoolId: string, filters: { seasonId?: string; playerId?: string; kind?: SemesterKind }) {
    const result = await this.pool.query(
      `SELECT * FROM public.semester_baselines WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)
       AND ($3::uuid IS NULL OR player_id = $3) AND ($4::text IS NULL OR kind = $4) ORDER BY training_date DESC`,
      [schoolId, filters.seasonId ?? null, filters.playerId ?? null, filters.kind ?? null]);
    return result.rows.map((row) => this.mapSemesterBaseline(row));
  }

  public async correctSemesterBaseline(scope: Pick<SemesterBaseline, 'school_id' | 'season_id' | 'kind' | 'player_id'>,
    change: Omit<BaselineCorrection, 'previous'>, overall: number) {
    const { technical_rating, tactical_rating, physical_rating, mental_rating } = change.ratings;
    const result = await this.pool.query(
      `UPDATE public.semester_baselines b SET
         history = b.history || jsonb_build_array($10::jsonb || jsonb_build_object('previous',
           jsonb_build_object('technical_rating', b.technical_rating, 'tactical_rating', b.tactical_rating,
             'physical_rating', b.physical_rating, 'mental_rating', b.mental_rating))),
         technical_rating = $5, tactical_rating = $6, physical_rating = $7, mental_rating = $8, overall_rating = $9
       WHERE school_id = $1 AND season_id = $2 AND kind = $3 AND player_id = $4 RETURNING *`,
      [scope.school_id, scope.season_id, scope.kind, scope.player_id, technical_rating,
        tactical_rating, physical_rating, mental_rating, overall, JSON.stringify(change)]);
    return result.rows[0] ? this.mapSemesterBaseline(result.rows[0]) : null;
  }

  public async listSeasons(schoolId: string): Promise<Season[]> {
    if (!isUuid(schoolId)) return [];
    const res = await this.pool.query(
      'SELECT * FROM public.seasons WHERE school_id = $1 ORDER BY name DESC',
      [schoolId]
    );
    return res.rows.map(mapSeason);
  }

  public async getSeasonById(seasonId: string): Promise<Season | null> {
    if (!isUuid(seasonId)) return null;
    const res = await this.pool.query('SELECT * FROM public.seasons WHERE id = $1 LIMIT 1', [seasonId]);
    return res.rows[0] ? mapSeason(res.rows[0]) : null;
  }

  public async findSeasonByName(schoolId: string, name: string): Promise<Season | null> {
    if (!isUuid(schoolId)) return null;
    const res = await this.pool.query(
      'SELECT * FROM public.seasons WHERE school_id = $1 AND LOWER(name) = $2 LIMIT 1',
      [schoolId, name.trim().toLowerCase()]
    );
    return res.rows[0] ? mapSeason(res.rows[0]) : null;
  }

  public async createSeason(input: CreateSeasonInput): Promise<Season> {
    try {
      return await withPgTransaction(this.pool, async (client) => {
        if (input.is_current) {
          await client.query(
            'UPDATE public.seasons SET is_current = FALSE, updated_at = NOW() WHERE school_id = $1 AND is_current = TRUE',
            [input.school_id]
          );
        }
        const res = await client.query(
          `INSERT INTO public.seasons (id, school_id, name, start_date, end_date, is_current, active)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)
           RETURNING *`,
          [
            crypto.randomUUID(),
            input.school_id,
            input.name,
            input.start_date,
            input.end_date,
            input.is_current,
          ]
        );
        return mapSeason(res.rows[0]);
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async updateSeason(seasonId: string, patch: UpdateSeasonInput): Promise<Season | null> {
    if (!isUuid(seasonId)) return null;
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const existingRes = await client.query('SELECT * FROM public.seasons WHERE id = $1 LIMIT 1', [
          seasonId,
        ]);
        if (!existingRes.rows[0]) return null;
        const season = mapSeason(existingRes.rows[0]);

        if (patch.is_current === true) {
          await client.query(
            'UPDATE public.seasons SET is_current = FALSE, updated_at = NOW() WHERE school_id = $1 AND id <> $2 AND is_current = TRUE',
            [season.school_id, season.id]
          );
        }

        const fields: string[] = [];
        const values: unknown[] = [season.id];
        let idx = 2;
        if (patch.name !== undefined) {
          fields.push(`name = $${idx++}`);
          values.push(patch.name);
        }
        if (patch.active !== undefined) {
          fields.push(`active = $${idx++}`);
          values.push(patch.active);
        }
        if (patch.is_current !== undefined) {
          fields.push(`is_current = $${idx++}`);
          values.push(patch.is_current);
        }
        fields.push('updated_at = NOW()');

        const updatedRes = await client.query(
          `UPDATE public.seasons SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
          values
        );
        return mapSeason(updatedRes.rows[0]);
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  private async setCategoryCoachesTx(
    db: QueryableDb,
    schoolId: string,
    categoryId: string,
    headCoachIds: string[] | string | null,
    assistantCoachIds: string[]
  ): Promise<void> {
    await db.query(
      'DELETE FROM public.coach_category_assignments WHERE category_id = $1 AND school_id = $2',
      [categoryId, schoolId]
    );
    const heads = Array.isArray(headCoachIds)
      ? headCoachIds
      : headCoachIds
      ? [headCoachIds]
      : [];
    const uniqueHeads = Array.from(new Set(heads));
    for (const headId of uniqueHeads) {
      await db.query(
        `INSERT INTO public.coach_category_assignments (id, school_id, category_id, user_id, assignment_role)
         VALUES ($1, $2, $3, $4, 'HEAD_COACH')`,
        [crypto.randomUUID(), schoolId, categoryId, headId]
      );
    }
    const uniqueAssistants = Array.from(new Set(assistantCoachIds)).filter((cid) => !uniqueHeads.includes(cid));
    for (const assistantId of uniqueAssistants) {
      await db.query(
        `INSERT INTO public.coach_category_assignments (id, school_id, category_id, user_id, assignment_role)
         VALUES ($1, $2, $3, $4, 'ASSISTANT_COACH')`,
        [crypto.randomUUID(), schoolId, categoryId, assistantId]
      );
    }
  }

  private async hydrateCategoriesWithDetails(
    db: QueryableDb,
    categories: Category[]
  ): Promise<CategoryWithDetails[]> {
    if (categories.length === 0) return [];
    const catIds = categories.map((c) => c.id);
    const seasonIds = Array.from(new Set(categories.map((c) => c.season_id)));

    const [seasonsRes, coachesRes, countsRes] = await Promise.all([
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      db.query(
        `SELECT cca.category_id, cca.assignment_role, u.id AS user_id, u.first_name, u.last_name, u.email
         FROM public.coach_category_assignments cca
         JOIN public.users u ON u.id = cca.user_id
         WHERE cca.category_id = ANY($1::uuid[]) AND u.school_id = cca.school_id`,
        [catIds]
      ),
      db.query(
        `SELECT category_id, COUNT(*)::int AS player_count
         FROM public.players
         WHERE category_id = ANY($1::uuid[])
         GROUP BY category_id`,
        [catIds]
      ),
    ]);

    const seasonMap = new Map(seasonsRes.rows.map((r) => [String(r.id), String(r.name)]));
    const countMap = new Map(countsRes.rows.map((r) => [String(r.category_id), Number(r.player_count)]));
    const headMap = new Map<string, CategoryCoachInfo[]>();
    const assistMap = new Map<string, CategoryCoachInfo[]>();

    for (const r of coachesRes.rows) {
      const cid = String(r.category_id);
      const info: CategoryCoachInfo = {
        user_id: String(r.user_id),
        first_name: String(r.first_name),
        last_name: String(r.last_name),
        email: String(r.email),
        assignment_role: r.assignment_role as CoachAssignmentRole,
      };
      if (info.assignment_role === CoachAssignmentRole.HEAD_COACH) {
        const list = headMap.get(cid) ?? [];
        list.push(info);
        headMap.set(cid, list);
      } else {
        const list = assistMap.get(cid) ?? [];
        list.push(info);
        assistMap.set(cid, list);
      }
    }

    return categories.map((cat) => {
      const headCoaches = headMap.get(cat.id) ?? [];
      return {
        ...cat,
        season_name: seasonMap.get(cat.season_id) ?? '',
        head_coaches: headCoaches,
        head_coach: headCoaches[0] ?? null,
        assistant_coaches: assistMap.get(cat.id) ?? [],
        player_count: countMap.get(cat.id) ?? 0,
      };
    });
  }

  public async listCategories(
    schoolId: string,
    filters: { seasonId?: string; assignedCatIds: Set<string> | null }
  ): Promise<CategoryWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      conditions.push(`season_id = $${idx++}`);
      params.push(filters.seasonId);
    }
    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      conditions.push(`id = ANY($${idx++}::uuid[])`);
      params.push(catIds);
    }

    const res = await this.pool.query(
      `SELECT * FROM public.categories WHERE ${conditions.join(' AND ')} ORDER BY created_at ASC`,
      params
    );
    return this.hydrateCategoriesWithDetails(this.pool, res.rows.map(mapCategory));
  }

  public async getCategoryById(categoryId: string): Promise<Category | null> {
    if (!isUuid(categoryId)) return null;
    const res = await this.pool.query('SELECT * FROM public.categories WHERE id = $1 LIMIT 1', [
      categoryId,
    ]);
    return res.rows[0] ? mapCategory(res.rows[0]) : null;
  }

  public async getCategoryDetailsById(categoryId: string): Promise<CategoryWithDetails | null> {
    const cat = await this.getCategoryById(categoryId);
    if (!cat) return null;
    const list = await this.hydrateCategoriesWithDetails(this.pool, [cat]);
    return list[0] ?? null;
  }

  public async createCategory(input: CreateCategoryInput): Promise<CategoryWithDetails> {
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const id = crypto.randomUUID();
        const res = await client.query(
          `INSERT INTO public.categories (id, school_id, season_id, name, age_group, active)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [id, input.school_id, input.season_id, input.name, input.age_group, input.active]
        );
        const category = mapCategory(res.rows[0]);
        const headIds = input.head_coach_ids ?? (input.head_coach_id ? [input.head_coach_id] : []);
        await this.setCategoryCoachesTx(
          client,
          input.school_id,
          id,
          headIds,
          input.assistant_coach_ids
        );
        const [detailed] = await this.hydrateCategoriesWithDetails(client, [category]);
        return detailed;
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async updateCategory(
    categoryId: string,
    patch: UpdateCategoryInput
  ): Promise<CategoryWithDetails | null> {
    if (!isUuid(categoryId)) return null;
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const existingRes = await client.query('SELECT * FROM public.categories WHERE id = $1 LIMIT 1', [
          categoryId,
        ]);
        if (!existingRes.rows[0]) return null;
        const category = mapCategory(existingRes.rows[0]);

        const fields: string[] = [];
        const values: unknown[] = [category.id];
        let idx = 2;

        if (patch.name !== undefined) {
          fields.push(`name = $${idx++}`);
          values.push(patch.name);
        }
        if (patch.age_group !== undefined) {
          fields.push(`age_group = $${idx++}`);
          values.push(patch.age_group);
        }
        if (patch.active !== undefined) {
          fields.push(`active = $${idx++}`);
          values.push(patch.active);
        }
        if (patch.season_id !== undefined) {
          fields.push(`season_id = $${idx++}`);
          values.push(patch.season_id);
        }
        fields.push('updated_at = NOW()');

        const updatedRes = await client.query(
          `UPDATE public.categories SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
          values
        );
        const updatedCat = mapCategory(updatedRes.rows[0]);

        if (patch.head_coach_ids !== undefined || patch.head_coach_id !== undefined || patch.assistant_coach_ids !== undefined) {
          const headIds = patch.head_coach_ids ?? (patch.head_coach_id !== undefined ? (patch.head_coach_id ? [patch.head_coach_id] : []) : undefined);
          await this.setCategoryCoachesTx(
            client,
            updatedCat.school_id,
            updatedCat.id,
            headIds ?? [],
            patch.assistant_coach_ids ?? []
          );
        }

        const [detailed] = await this.hydrateCategoriesWithDetails(client, [updatedCat]);
        return detailed;
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  private async hydratePlayersWithDetails(
    db: QueryableDb,
    players: Player[]
  ): Promise<PlayerWithDetails[]> {
    if (players.length === 0) return [];
    const playerIds = players.map((p) => p.id);
    const catIds = Array.from(new Set(players.map((p) => p.category_id)));

    const [catRes, histRes] = await Promise.all([
      db.query(
        `SELECT c.id, c.name, c.age_group, c.season_id, s.name AS season_name
         FROM public.categories c
         LEFT JOIN public.seasons s ON s.id = c.season_id
         WHERE c.id = ANY($1::uuid[])`,
        [catIds]
      ),
      db.query(
        `SELECT h.*, c.name AS category_name, c.age_group, s.name AS season_name
         FROM public.player_category_history h
         LEFT JOIN public.categories c ON c.id = h.category_id
         LEFT JOIN public.seasons s ON s.id = h.season_id
         WHERE h.player_id = ANY($1::uuid[])
         ORDER BY h.valid_from ASC, h.created_at ASC`,
        [playerIds]
      ),
    ]);

    const catMap = new Map(
      catRes.rows.map((r) => [
        String(r.id),
        {
          category_name: String(r.name ?? ''),
          age_group: String(r.age_group ?? ''),
          season_id: String(r.season_id ?? ''),
          season_name: String(r.season_name ?? ''),
        },
      ])
    );

    const histMap = new Map<string, PlayerCategoryHistoryWithDetails[]>();
    for (const r of histRes.rows) {
      const pid = String(r.player_id);
      const list = histMap.get(pid) ?? [];
      list.push({
        id: String(r.id),
        school_id: String(r.school_id),
        player_id: pid,
        category_id: String(r.category_id),
        season_id: String(r.season_id),
        valid_from: toDateStr(r.valid_from),
        valid_to: r.valid_to === null || r.valid_to === undefined ? null : toDateStr(r.valid_to),
        notes: String(r.notes ?? ''),
        created_at: toIso(r.created_at),
        category_name: String(r.category_name ?? ''),
        age_group: String(r.age_group ?? ''),
        season_name: String(r.season_name ?? ''),
      });
      histMap.set(pid, list);
    }

    return players.map((p) => {
      const cat = catMap.get(p.category_id);
      return {
        ...p,
        category_name: cat?.category_name ?? '',
        age_group: cat?.age_group ?? '',
        season_id: cat?.season_id ?? '',
        season_name: cat?.season_name ?? '',
        history: histMap.get(p.id) ?? [],
      };
    });
  }

  public async listPlayers(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      status?: string;
    }
  ): Promise<PlayerWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['p.school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      conditions.push(`p.category_id = ANY($${idx++}::uuid[])`);
      params.push(catIds);
    }
    if (filters.categoryId) {
      if (!isUuid(filters.categoryId)) return [];
      conditions.push(`p.category_id = $${idx++}`);
      params.push(filters.categoryId);
    }
    if (filters.status) {
      conditions.push(`p.status = $${idx++}`);
      params.push(filters.status);
    }
    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      const sParam = `$${idx++}`;
      params.push(filters.seasonId);
      conditions.push(
        `(c.season_id = ${sParam} OR EXISTS (
           SELECT 1 FROM public.player_category_history h
           WHERE h.player_id = p.id AND h.school_id = p.school_id AND h.season_id = ${sParam}
         ))`
      );
    }

    const res = await this.pool.query(
      `SELECT p.*
       FROM public.players p
       LEFT JOIN public.categories c ON c.id = p.category_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY p.created_at ASC`,
      params
    );
    return this.hydratePlayersWithDetails(this.pool, res.rows.map(mapPlayer));
  }

  public async getPlayerById(playerId: string): Promise<Player | null> {
    if (!isUuid(playerId)) return null;
    const res = await this.pool.query('SELECT * FROM public.players WHERE id = $1 LIMIT 1', [playerId]);
    return res.rows[0] ? mapPlayer(res.rows[0]) : null;
  }

  public async getPlayerDetailsById(playerId: string): Promise<PlayerWithDetails | null> {
    const player = await this.getPlayerById(playerId);
    if (!player) return null;
    const [detailed] = await this.hydratePlayersWithDetails(this.pool, [player]);
    return detailed ?? null;
  }

  public async createPlayer(input: CreatePlayerInput): Promise<PlayerWithDetails> {
    try {
      return await withPgTransaction(this.pool, async (client) => {
        const playerId = crypto.randomUUID();
        const playerRes = await client.query(
          `INSERT INTO public.players (
             id, school_id, category_id, first_name, last_name, date_of_birth,
             gender, position, dominant_foot, joined_date, status, notes, is_demo
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE)
           RETURNING *`,
          [
            playerId,
            input.school_id,
            input.category_id,
            input.first_name,
            input.last_name,
            input.date_of_birth,
            input.gender,
            input.position,
            input.dominant_foot,
            input.joined_date,
            input.status,
            input.notes,
          ]
        );
        const player = mapPlayer(playerRes.rows[0]);

        await client.query(
          `INSERT INTO public.player_category_history (
             id, school_id, player_id, category_id, season_id, valid_from, valid_to, notes
           )
           VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)`,
          [
            crypto.randomUUID(),
            input.school_id,
            playerId,
            input.category_id,
            input.season_id,
            input.joined_date,
            `Početna registracija u ${input.category_name}`,
          ]
        );

        const [detailed] = await this.hydratePlayersWithDetails(client, [player]);
        return detailed;
      });
    } catch (err) {
      translatePgError(err);
    }
  }

  public async updatePlayer(playerId: string, patch: UpdatePlayerInput): Promise<PlayerWithDetails | null> {
    if (!isUuid(playerId)) return null;
    const fields: string[] = [];
    const values: unknown[] = [playerId];
    let idx = 2;

    if (patch.first_name !== undefined) {
      fields.push(`first_name = $${idx++}`);
      values.push(patch.first_name);
    }
    if (patch.last_name !== undefined) {
      fields.push(`last_name = $${idx++}`);
      values.push(patch.last_name);
    }
    if (patch.date_of_birth !== undefined) {
      fields.push(`date_of_birth = $${idx++}`);
      values.push(patch.date_of_birth);
    }
    if (patch.gender !== undefined) {
      fields.push(`gender = $${idx++}`);
      values.push(patch.gender);
    }
    if (patch.position !== undefined) {
      fields.push(`position = $${idx++}`);
      values.push(patch.position);
    }
    if (patch.dominant_foot !== undefined) {
      fields.push(`dominant_foot = $${idx++}`);
      values.push(patch.dominant_foot);
    }
    if (patch.joined_date !== undefined) {
      fields.push(`joined_date = $${idx++}`);
      values.push(patch.joined_date);
    }
    if (patch.status !== undefined) {
      fields.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.notes !== undefined) {
      fields.push(`notes = $${idx++}`);
      values.push(patch.notes);
    }
    fields.push('updated_at = NOW()');

    const res = await this.pool.query(
      `UPDATE public.players SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );
    if (!res.rows[0]) return null;
    const [detailed] = await this.hydratePlayersWithDetails(this.pool, [mapPlayer(res.rows[0])]);
    return detailed;
  }

  public async changePlayerCategory(
    playerId: string,
    input: ChangePlayerCategoryInput
  ): Promise<PlayerWithDetails | null> {
    if (!isUuid(playerId) || !isUuid(input.new_category_id)) return null;
    return withPgTransaction(this.pool, async (client) => {
      const pRes = await client.query('SELECT * FROM public.players WHERE id = $1 LIMIT 1', [playerId]);
      if (!pRes.rows[0]) return null;
      const player = mapPlayer(pRes.rows[0]);

      const cRes = await client.query('SELECT * FROM public.categories WHERE id = $1 LIMIT 1', [
        input.new_category_id,
      ]);
      if (!cRes.rows[0]) return null;
      const targetCat = mapCategory(cRes.rows[0]);

      await client.query(
        `UPDATE public.player_category_history
         SET valid_to = $1
         WHERE player_id = $2 AND school_id = $3 AND valid_to IS NULL`,
        [input.effective_date, player.id, player.school_id]
      );

      const notes =
        input.notes && input.notes.trim() ? input.notes.trim() : `Prijelaz u ${targetCat.name}`;
      await client.query(
        `INSERT INTO public.player_category_history (
           id, school_id, player_id, category_id, season_id, valid_from, valid_to, notes
         )
         VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)`,
        [
          crypto.randomUUID(),
          player.school_id,
          player.id,
          targetCat.id,
          targetCat.season_id,
          input.effective_date,
          notes,
        ]
      );

      const updatedRes = await client.query(
        'UPDATE public.players SET category_id = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
        [player.id, targetCat.id]
      );
      const [detailed] = await this.hydratePlayersWithDetails(client, [mapPlayer(updatedRes.rows[0])]);
      return detailed;
    });
  }

  public async getPlayerAttendanceHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerAttendanceHistoryItem[]> {
    if (!isUuid(playerId) || !isUuid(schoolId)) return [];
    const params: unknown[] = [playerId, schoolId];
    let seasonClause = '';
    if (seasonId) {
      if (!isUuid(seasonId)) return [];
      seasonClause = 'AND ar.season_id = $3';
      params.push(seasonId);
    }

    const res = await this.pool.query(
      `SELECT ar.id, ar.training_session_id, ts.title AS training_title, ts.session_date,
              ar.category_id, COALESCE(c.name, '') AS category_name,
              ar.season_id, COALESCE(s.name, '') AS season_name,
              ar.status, ar.absence_reason, ar.training_rating, ar.rating_scale, ar.notes
       FROM public.attendance_records ar
       JOIN public.training_sessions ts ON ts.id = ar.training_session_id AND ts.school_id = ar.school_id
       LEFT JOIN public.categories c ON c.id = ar.category_id
       LEFT JOIN public.seasons s ON s.id = ar.season_id
       WHERE ar.player_id = $1 AND ar.school_id = $2 ${seasonClause}
       ORDER BY ts.session_date DESC`,
      params
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      training_session_id: String(r.training_session_id),
      training_title: String(r.training_title),
      session_date: toDateStr(r.session_date),
      category_id: String(r.category_id),
      category_name: String(r.category_name),
      season_id: String(r.season_id),
      season_name: String(r.season_name),
      status: r.status as AttendanceStatus,
      absence_reason: r.absence_reason as AbsenceReason,
      training_rating:
        r.training_rating === null || r.training_rating === undefined
          ? null
          : normalizedScore(Number(r.training_rating), Number(r.rating_scale) === 10 ? 10 : 5),
      notes: String(r.notes ?? ''),
    }));
  }

  private async getTrainingAttendanceRosterTx(
    db: QueryableDb,
    training: TrainingSession
  ): Promise<AttendanceRosterItem[]> {
    const [attRes, playersRes] = await Promise.all([
      db.query(
        'SELECT * FROM public.attendance_records WHERE training_session_id = $1 AND school_id = $2',
        [training.id, training.school_id]
      ),
      db.query(
        `SELECT p.*
         FROM public.players p
         WHERE p.school_id = $1
           AND (
             (p.category_id = $2 AND p.status IN ('active', 'injured'))
             OR EXISTS (
               SELECT 1 FROM public.attendance_records ar
               WHERE ar.training_session_id = $3 AND ar.school_id = $1 AND ar.player_id = p.id
             )
           )
         ORDER BY p.last_name ASC, p.first_name ASC`,
        [training.school_id, training.category_id, training.id]
      ),
    ]);

    const recordByPlayerId = new Map<string, AttendanceRecord>();
    for (const row of attRes.rows) {
      const rec = mapAttendance(row);
      recordByPlayerId.set(rec.player_id, rec);
    }

    return playersRes.rows.map((row) => {
      const player = mapPlayer(row);
      return {
        player_id: player.id,
        first_name: player.first_name,
        last_name: player.last_name,
        position: player.position,
        player_status: player.status,
        record: recordByPlayerId.get(player.id) ?? null,
      };
    });
  }

  private async hydrateTrainingsWithDetails(
    db: QueryableDb,
    trainings: TrainingSession[]
  ): Promise<TrainingSessionWithDetails[]> {
    if (trainings.length === 0) return [];
    const trainingIds = Array.from(new Set(trainings.map((t) => t.id)));
    const catIds = Array.from(new Set(trainings.map((t) => t.category_id)));
    const seasonIds = Array.from(new Set(trainings.map((t) => t.season_id)));
    const coachIds = Array.from(new Set(trainings.map((t) => t.coach_id)));

    const [catRes, seasonRes, coachRes, catCoachRes, attRes, activePlayersRes] = await Promise.all([
      db.query('SELECT id, name, age_group FROM public.categories WHERE id = ANY($1::uuid[])', [catIds]),
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [
        coachIds,
      ]),
      db.query(
        `SELECT cca.category_id, cca.assignment_role, u.id AS user_id, u.first_name, u.last_name, u.email
         FROM public.coach_category_assignments cca
         JOIN public.users u ON u.id = cca.user_id
         WHERE cca.category_id = ANY($1::uuid[])
         ORDER BY CASE WHEN cca.assignment_role = 'HEAD_COACH' THEN 0 ELSE 1 END, u.last_name ASC, u.first_name ASC`,
        [catIds]
      ),
      db.query(
        `SELECT training_session_id, player_id, status, training_rating, rating_scale
         FROM public.attendance_records
         WHERE training_session_id = ANY($1::uuid[])`,
        [trainingIds]
      ),
      db.query(
        `SELECT id, category_id, school_id
         FROM public.players
         WHERE category_id = ANY($1::uuid[])
           AND status IN ('active', 'injured')`,
        [catIds]
      ),
    ]);

    const catMap = new Map(
      catRes.rows.map((r) => [String(r.id), { name: String(r.name), age_group: String(r.age_group) }])
    );
    const seasonMap = new Map(seasonRes.rows.map((r) => [String(r.id), String(r.name)]));
    const coachMap = new Map(
      coachRes.rows.map((r) => [String(r.id), `${String(r.first_name)} ${String(r.last_name)}`])
    );

    const catCoachesMap = new Map<string, CategoryCoachInfo[]>();
    for (const row of catCoachRes.rows) {
      const cid = String(row.category_id);
      const list = catCoachesMap.get(cid) ?? [];
      list.push({
        user_id: String(row.user_id),
        first_name: String(row.first_name),
        last_name: String(row.last_name),
        email: String(row.email),
        assignment_role: String(row.assignment_role) as CoachAssignmentRole,
      });
      catCoachesMap.set(cid, list);
    }

    const activePlayersByCat = new Map<string, Set<string>>();
    for (const row of activePlayersRes.rows) {
      const key = `${String(row.school_id)}:${String(row.category_id)}`;
      const set = activePlayersByCat.get(key) ?? new Set<string>();
      set.add(String(row.id));
      activePlayersByCat.set(key, set);
    }

    const attByTraining = new Map<
      string,
      Array<{ player_id: string; status: AttendanceStatus; training_rating: number | null }>
    >();
    for (const row of attRes.rows) {
      const tid = String(row.training_session_id);
      const list = attByTraining.get(tid) ?? [];
      list.push({
        player_id: String(row.player_id),
        status: String(row.status) as AttendanceStatus,
        training_rating:
          row.training_rating === null || row.training_rating === undefined
            ? null
            : normalizedScore(Number(row.training_rating), Number(row.rating_scale) === 10 ? 10 : 5),
      });
      attByTraining.set(tid, list);
    }

    return trainings.map((training) => {
      const records = attByTraining.get(training.id) ?? [];
      const activeKey = `${training.school_id}:${training.category_id}`;
      const rosterPlayerIds = new Set(activePlayersByCat.get(activeKey) ?? []);
      for (const rec of records) {
        rosterPlayerIds.add(rec.player_id);
      }

      let recorded = 0;
      let present = 0;
      let late = 0;
      let absent = 0;
      let excused = 0;
      let ratedCount = 0;
      let ratingSum = 0;

      for (const rec of records) {
        recorded += 1;
        if (rec.status === AttendanceStatus.PRESENT) present += 1;
        else if (rec.status === AttendanceStatus.LATE) late += 1;
        else if (rec.status === AttendanceStatus.ABSENT) absent += 1;
        else if (rec.status === AttendanceStatus.EXCUSED) excused += 1;
        if (rec.training_rating !== null) {
          ratedCount += 1;
          ratingSum += rec.training_rating;
        }
      }

      const cat = catMap.get(training.category_id);
      return {
        ...training,
        category_name: cat?.name ?? '',
        age_group: cat?.age_group ?? '',
        season_name: seasonMap.get(training.season_id) ?? '',
        coach_name: coachMap.get(training.coach_id) ?? '',
        duration_minutes: computeTrainingDurationMinutes(training.start_time, training.end_time),
        category_coaches: catCoachesMap.get(training.category_id) ?? [],
        attendance_summary: {
          total_players: rosterPlayerIds.size,
          recorded,
          present,
          late,
          absent,
          excused,
          rated_count: ratedCount,
          avg_training_rating: ratedCount > 0 ? Number((ratingSum / ratedCount).toFixed(2)) : null,
        },
      };
    });
  }

  public async listTrainings(
    schoolId: string,
    filters: ListTrainingsFilters
  ): Promise<TrainingSessionWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      conditions.push(`category_id = ANY($${idx++}::uuid[])`);
      params.push(catIds);
    }
    if (filters.categoryId) {
      if (!isUuid(filters.categoryId)) return [];
      conditions.push(`category_id = $${idx++}`);
      params.push(filters.categoryId);
    }
    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      conditions.push(`season_id = $${idx++}`);
      params.push(filters.seasonId);
    }
    if (filters.status) {
      conditions.push(`status = $${idx++}`);
      params.push(filters.status);
    }
    if (filters.focusArea) {
      conditions.push(`focus_area = $${idx++}`);
      params.push(filters.focusArea);
    }
    if (filters.dateFrom) {
      conditions.push(`session_date >= $${idx++}::date`);
      params.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      conditions.push(`session_date <= $${idx++}::date`);
      params.push(filters.dateTo);
    }
    if (filters.coachId) {
      if (!isUuid(filters.coachId)) return [];
      const coachParamIdx = idx++;
      params.push(filters.coachId);
      conditions.push(
        `(coach_id = $${coachParamIdx} OR category_id IN (SELECT category_id FROM public.coach_category_assignments WHERE school_id = $1 AND user_id = $${coachParamIdx}))`
      );
    }

    const orderDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';
    const res = await this.pool.query(
      `SELECT * FROM public.training_sessions
       WHERE ${conditions.join(' AND ')}
       ORDER BY session_date ${orderDir}, start_time ${orderDir}`,
      params
    );
    const hydrated = await this.hydrateTrainingsWithDetails(this.pool, res.rows.map(mapTraining));

    const q = filters.search?.trim().toLowerCase() ?? '';
    if (!q) return hydrated;

    return hydrated.filter((tr) => {
      const coachNames = tr.category_coaches
        .map((c) => `${c.first_name} ${c.last_name}`.toLowerCase())
        .join(' ');
      return (
        tr.title.toLowerCase().includes(q) ||
        tr.location.toLowerCase().includes(q) ||
        tr.notes.toLowerCase().includes(q) ||
        tr.category_name.toLowerCase().includes(q) ||
        tr.season_name.toLowerCase().includes(q) ||
        tr.coach_name.toLowerCase().includes(q) ||
        coachNames.includes(q)
      );
    });
  }

  public async listTrainingCoachOptions(
    schoolId: string,
    assignedCatIds: Set<string> | null
  ): Promise<TrainingCoachOption[]> {
    if (!isUuid(schoolId)) return [];
    const params: unknown[] = [schoolId];
    let catFilterAssignments = '';
    let catFilterTrainings = '';
    if (assignedCatIds) {
      const catIds = Array.from(assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      params.push(catIds);
      catFilterAssignments = ' AND cca.category_id = ANY($2::uuid[])';
      catFilterTrainings = ' AND ts.category_id = ANY($2::uuid[])';
    }

    const res = await this.pool.query(
      `SELECT DISTINCT u.id, u.first_name, u.last_name
       FROM public.users u
       WHERE u.school_id = $1
         AND (
           u.id IN (
             SELECT cca.user_id
             FROM public.coach_category_assignments cca
             WHERE cca.school_id = $1${catFilterAssignments}
           )
           OR u.id IN (
             SELECT ts.coach_id
             FROM public.training_sessions ts
             WHERE ts.school_id = $1${catFilterTrainings}
           )
         )
       ORDER BY u.first_name ASC, u.last_name ASC`,
      params
    );

    return res.rows.map((r) => ({
      user_id: String(r.id),
      name: `${String(r.first_name)} ${String(r.last_name)}`,
    }));
  }

  public async getTrainingById(trainingId: string): Promise<TrainingSession | null> {
    if (!isUuid(trainingId)) return null;
    const res = await this.pool.query('SELECT * FROM public.training_sessions WHERE id = $1 LIMIT 1', [
      trainingId,
    ]);
    return res.rows[0] ? mapTraining(res.rows[0]) : null;
  }

  public async getTrainingDetailsById(trainingId: string): Promise<TrainingSessionWithDetails | null> {
    const training = await this.getTrainingById(trainingId);
    if (!training) return null;
    const [detailed] = await this.hydrateTrainingsWithDetails(this.pool, [training]);
    return detailed ?? null;
  }

  public async createTraining(input: CreateTrainingInput): Promise<TrainingSessionWithDetails> {
    const res = await this.pool.query(
      `INSERT INTO public.training_sessions (
         id, school_id, category_id, season_id, coach_id, title, session_date,
         start_time, end_time, location, focus_area, status, notes, is_demo
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, FALSE)
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.school_id,
        input.category_id,
        input.season_id,
        input.coach_id,
        input.title,
        input.session_date,
        input.start_time,
        input.end_time,
        input.location,
        input.focus_area,
        input.status,
        input.notes,
      ]
    );
    const [detailed] = await this.hydrateTrainingsWithDetails(this.pool, [mapTraining(res.rows[0])]);
    return detailed;
  }

  public async updateTraining(
    trainingId: string,
    patch: UpdateTrainingInput
  ): Promise<TrainingSessionWithDetails | null> {
    if (!isUuid(trainingId)) return null;
    const fields: string[] = [];
    const values: unknown[] = [trainingId];
    let idx = 2;

    if (patch.title !== undefined) {
      fields.push(`title = $${idx++}`);
      values.push(patch.title);
    }
    if (patch.session_date !== undefined) {
      fields.push(`session_date = $${idx++}`);
      values.push(patch.session_date);
    }
    if (patch.start_time !== undefined) {
      fields.push(`start_time = $${idx++}`);
      values.push(patch.start_time);
    }
    if (patch.end_time !== undefined) {
      fields.push(`end_time = $${idx++}`);
      values.push(patch.end_time);
    }
    if (patch.location !== undefined) {
      fields.push(`location = $${idx++}`);
      values.push(patch.location);
    }
    if (patch.focus_area !== undefined) {
      fields.push(`focus_area = $${idx++}`);
      values.push(patch.focus_area);
    }
    if (patch.status !== undefined) {
      fields.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.notes !== undefined) {
      fields.push(`notes = $${idx++}`);
      values.push(patch.notes);
    }
    fields.push('updated_at = NOW()');

    const res = await this.pool.query(
      `UPDATE public.training_sessions SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
      values
    ).catch((error: { code?: string; message?: string }) => {
      if (error.code === '23514' && error.message === 'Baseline training date is fixed') {
        throw new RepositoryError(409, error.message);
      }
      throw error;
    });
    if (!res.rows[0]) return null;
    const [detailed] = await this.hydrateTrainingsWithDetails(this.pool, [mapTraining(res.rows[0])]);
    return detailed;
  }

  public async deleteTraining(trainingId: string): Promise<boolean> {
    if (!isUuid(trainingId)) return false;
    const res = await this.pool.query(
      'DELETE FROM public.training_sessions WHERE id = $1 RETURNING id',
      [trainingId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async getTrainingAttendance(
    trainingId: string
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null> {
    const training = await this.getTrainingById(trainingId);
    if (!training) return null;
    const [detailedList, roster] = await Promise.all([
      this.hydrateTrainingsWithDetails(this.pool, [training]),
      this.getTrainingAttendanceRosterTx(this.pool, training),
    ]);
    return { training: detailedList[0], roster };
  }

  public async upsertTrainingAttendance(
    trainingId: string,
    input: UpsertAttendanceInput
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null> {
    if (!isUuid(trainingId)) return null;
    return withPgTransaction(this.pool, async (client) => {
      const trRes = await client.query('SELECT * FROM public.training_sessions WHERE id = $1 LIMIT 1', [
        trainingId,
      ]);
      if (!trRes.rows[0]) return null;
      let training = mapTraining(trRes.rows[0]);

      for (const entry of input.entries) {
        await client.query(
          `INSERT INTO public.attendance_records (
             id, school_id, training_session_id, player_id, category_id, season_id,
             status, absence_reason, training_rating, notes, recorded_by_user_id, rating_scale
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 10)
           ON CONFLICT (training_session_id, player_id) DO UPDATE SET
             status = EXCLUDED.status,
             absence_reason = EXCLUDED.absence_reason,
             training_rating = CASE WHEN $12 THEN EXCLUDED.training_rating ELSE attendance_records.training_rating END,
             rating_scale = CASE WHEN $12 THEN 10 ELSE attendance_records.rating_scale END,
             original_training_rating = coalesce(attendance_records.original_training_rating,
               CASE WHEN $12 AND attendance_records.rating_scale = 5 THEN attendance_records.training_rating END),
             notes = EXCLUDED.notes,
             recorded_by_user_id = EXCLUDED.recorded_by_user_id,
             updated_at = NOW()`,
          [
            crypto.randomUUID(),
            training.school_id,
            training.id,
            entry.player_id,
            training.category_id,
            training.season_id,
            entry.status,
            entry.absence_reason,
            entry.training_rating,
            entry.notes,
            input.recorded_by_user_id,
            entry.training_rating !== undefined,
          ]
        );
      }

      for (const entry of input.entries) {
        if (entry.discipline) await this.saveEventDiscipline(entry.discipline, entry.discipline_previous_at ?? null, client);
      }

      if (input.mark_completed && training.status !== TrainingStatus.CANCELLED) {
        const updRes = await client.query(
          `UPDATE public.training_sessions
           SET status = 'completed', updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [training.id]
        );
        training = mapTraining(updRes.rows[0]);
      }

      const [detailedList, roster] = await Promise.all([
        this.hydrateTrainingsWithDetails(client, [training]),
        this.getTrainingAttendanceRosterTx(client, training),
      ]);
      return { training: detailedList[0], roster };
    });
  }

  private async hydrateEvaluationsWithDetails(
    db: QueryableDb,
    evals: PlayerEvaluation[]
  ): Promise<PlayerEvaluationWithDetails[]> {
    if (evals.length === 0) return [];
    const playerIds = Array.from(new Set(evals.map((e) => e.player_id)));
    const catIds = Array.from(new Set(evals.map((e) => e.category_id)));
    const seasonIds = Array.from(new Set(evals.map((e) => e.season_id)));
    const userIds = Array.from(new Set(evals.map((e) => e.evaluator_user_id)));

    const [pRes, cRes, sRes, uRes] = await Promise.all([
      db.query('SELECT id, first_name, last_name, position FROM public.players WHERE id = ANY($1::uuid[])', [
        playerIds,
      ]),
      db.query('SELECT id, name FROM public.categories WHERE id = ANY($1::uuid[])', [catIds]),
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [userIds]),
    ]);

    const pMap = new Map(
      pRes.rows.map((r) => [
        String(r.id),
        {
          first_name: String(r.first_name),
          last_name: String(r.last_name),
          position: r.position as PlayerPosition,
        },
      ])
    );
    const cMap = new Map(cRes.rows.map((r) => [String(r.id), String(r.name)]));
    const sMap = new Map(sRes.rows.map((r) => [String(r.id), String(r.name)]));
    const uMap = new Map(
      uRes.rows.map((r) => [String(r.id), `${String(r.first_name)} ${String(r.last_name)}`])
    );

    return evals.map((ev) => {
      const p = pMap.get(ev.player_id);
      return {
        ...ev,
        player_first_name: p?.first_name ?? '',
        player_last_name: p?.last_name ?? '',
        player_position: p?.position ?? PlayerPosition.MF,
        category_name: cMap.get(ev.category_id) ?? '',
        season_name: sMap.get(ev.season_id) ?? '',
        evaluator_name: uMap.get(ev.evaluator_user_id) ?? '',
      };
    });
  }

  public async listScoringRules(schoolId: string): Promise<ScoringRuleVersion[]> {
    const result = await this.pool.query('SELECT * FROM public.scoring_rule_versions WHERE school_id = $1 ORDER BY effective_on', [schoolId]);
    return result.rows.map((row) => ({
      id: String(row.id), school_id: String(row.school_id), effective_on: toDateStr(row.effective_on),
      created_by: String(row.created_by), late_cap: Number(row.late_cap), late_deduction: Number(row.late_deduction),
      absence_score: Number(row.absence_score), late_discipline: Number(row.late_discipline),
    }));
  }

  public async createScoringRules(rule: ScoringRuleVersion) {
    const result = await this.pool.query(
      `INSERT INTO public.scoring_rule_versions
       (id, school_id, effective_on, created_by, late_cap, late_deduction, absence_score, late_discipline)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
      [rule.id, rule.school_id, rule.effective_on, rule.created_by, rule.late_cap, rule.late_deduction, rule.absence_score, rule.late_discipline]
    );
    if (!result.rows.length) throw new RepositoryError(409, 'A scoring rule already starts on this date');
  }

  private mapDiscipline(row: Record<string, unknown>): EventDiscipline {
    return { ...row, event_date: toDateStr(row.event_date), changed_at: toIso(row.changed_at) } as unknown as EventDiscipline;
  }

  public async listEventDiscipline(schoolId: string, filters: { playerId?: string; eventId?: string }) {
    const result = await this.pool.query(
      `SELECT * FROM public.event_discipline WHERE school_id = $1
       AND ($2::uuid IS NULL OR player_id = $2) AND ($3::uuid IS NULL OR event_id = $3)`,
      [schoolId, filters.playerId ?? null, filters.eventId ?? null]);
    return result.rows.map((row) => this.mapDiscipline(row));
  }

  public async saveEventDiscipline(change: Omit<EventDiscipline, 'history'>, previousAt: string | null, db: QueryableDb = this.pool) {
    const d = change;
    const result = await db.query(
      `INSERT INTO public.event_discipline AS previous
       (school_id, category_id, season_id, player_id, event_type, event_id, event_date, rule_id,
        expected, status, late_minutes, reason, changed_by, changed_at, rules_pinned, reason_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (school_id, event_type, event_id, player_id) DO UPDATE SET
         rule_id = CASE WHEN previous.rules_pinned THEN previous.rule_id ELSE EXCLUDED.rule_id END,
         rules_pinned = previous.rules_pinned OR EXCLUDED.rules_pinned,
         expected = EXCLUDED.expected, status = EXCLUDED.status, late_minutes = EXCLUDED.late_minutes,
         reason = EXCLUDED.reason, reason_code = EXCLUDED.reason_code, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at,
         history = previous.history || jsonb_build_array(jsonb_build_object(
           'expected', previous.expected, 'status', previous.status, 'late_minutes', previous.late_minutes,
           'reason', previous.reason, 'reason_code', previous.reason_code, 'changed_by', previous.changed_by, 'changed_at', previous.changed_at))
       WHERE previous.changed_at IS NOT DISTINCT FROM $17::timestamptz
       RETURNING *`,
      [d.school_id, d.category_id, d.season_id, d.player_id, d.event_type, d.event_id, d.event_date, d.rule_id,
        d.expected, d.status, d.late_minutes, d.reason, d.changed_by, d.changed_at, d.rules_pinned, d.reason_code ?? null, previousAt]
    );
    if (!result.rows[0]) throw new RepositoryError(409, 'Attendance changed; reload and try again');
    return this.mapDiscipline(result.rows[0]);
  }

  public async listPlayerEvaluations(
    playerId: string,
    schoolId: string
  ): Promise<PlayerEvaluationWithDetails[]> {
    if (!isUuid(playerId) || !isUuid(schoolId)) return [];
    const res = await this.pool.query(
      `SELECT * FROM public.player_evaluations
       WHERE player_id = $1 AND school_id = $2
       ORDER BY evaluation_date DESC`,
      [playerId, schoolId]
    );
    return this.hydrateEvaluationsWithDetails(this.pool, res.rows.map(mapEvaluation));
  }

  public async listEvaluations(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      playerId?: string;
      trainingId?: string;
    }
  ): Promise<PlayerEvaluationWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['ev.school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      const arrParam = `$${idx++}::uuid[]`;
      params.push(catIds);
      conditions.push(`(ev.category_id = ANY(${arrParam}) OR (ev.match_id IS NULL AND ev.tournament_id IS NULL AND ev.training_id IS NULL AND p.category_id = ANY(${arrParam})))`);
    }
    if (filters.categoryId) {
      if (!isUuid(filters.categoryId)) return [];
      conditions.push(`ev.category_id = $${idx++}`);
      params.push(filters.categoryId);
    }
    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      conditions.push(`ev.season_id = $${idx++}`);
      params.push(filters.seasonId);
    }
    if (filters.trainingId) {
      if (!isUuid(filters.trainingId)) return [];
      conditions.push(`ev.training_id = $${idx++}`);
      params.push(filters.trainingId);
    }
    if (filters.playerId) {
      if (!isUuid(filters.playerId)) return [];
      conditions.push(`ev.player_id = $${idx++}`);
      params.push(filters.playerId);
    }

    const res = await this.pool.query(
      `SELECT ev.*
       FROM public.player_evaluations ev
       LEFT JOIN public.players p ON p.id = ev.player_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY ev.evaluation_date DESC`,
      params
    );
    return this.hydrateEvaluationsWithDetails(this.pool, res.rows.map(mapEvaluation));
  }

  public async getEvaluationById(evaluationId: string): Promise<PlayerEvaluation | null> {
    if (!isUuid(evaluationId)) return null;
    const res = await this.pool.query('SELECT * FROM public.player_evaluations WHERE id = $1 LIMIT 1', [
      evaluationId,
    ]);
    return res.rows[0] ? mapEvaluation(res.rows[0]) : null;
  }

  public async createEvaluation(input: CreateEvaluationInput): Promise<PlayerEvaluationWithDetails> {
    const res = await this.pool.query(
      `INSERT INTO public.player_evaluations (
         id, school_id, player_id, category_id, season_id, evaluator_user_id,
         evaluation_date, period_label, technical_rating, tactical_rating,
         physical_rating, mental_rating, base_rating, comment_adjustment,
         remark_tags, overall_rating, strengths, improvement_areas, notes, is_demo, match_id, tournament_id, training_id, rating_scale
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::text[], $16, $17, $18, $19, FALSE, $20, $21, $22, 10)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.school_id,
        input.player_id,
        input.category_id,
        input.season_id,
        input.evaluator_user_id,
        input.evaluation_date,
        input.period_label,
        input.technical_rating,
        input.tactical_rating,
        input.physical_rating,
        input.mental_rating,
        input.base_rating,
        input.comment_adjustment,
        input.remark_tags,
        input.overall_rating,
        input.strengths,
        input.improvement_areas,
        input.notes,
        input.match_id ?? null,
        input.tournament_id ?? null,
        input.training_id ?? null,
      ]
    ).catch((error: { code?: string; message?: string }) => {
      if (error.code === '23514' && error.message === 'Training evaluation requires confirmed attendance') {
        throw new RepositoryError(400, error.message);
      }
      throw error;
    });
    if (!res.rows[0]) throw new RepositoryError(409, 'An evaluation already exists for this player and event');
    const [detailed] = await this.hydrateEvaluationsWithDetails(this.pool, [mapEvaluation(res.rows[0])]);
    return detailed;
  }

  public async updateEvaluation(
    evaluationId: string,
    patch: UpdateEvaluationInput
  ): Promise<PlayerEvaluationWithDetails | null> {
    if (!isUuid(evaluationId)) return null;
    return withPgTransaction(this.pool, async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM public.player_evaluations WHERE id = $1 FOR UPDATE',
        [evaluationId]
      );
      if (!existingRes.rows[0]) return null;
      const ev = rawEvaluation(existingRes.rows[0]);

      const changesRating = patch.technical_rating !== undefined || patch.tactical_rating !== undefined ||
        patch.physical_rating !== undefined || patch.mental_rating !== undefined || patch.remark_tags !== undefined;
      if (changesRating && ev.rating_scale !== 10 &&
        [patch.technical_rating, patch.tactical_rating, patch.physical_rating, patch.mental_rating].some((value) => value === undefined)) {
        throw new RepositoryError(400, 'Enter all four ratings to update a historical evaluation');
      }
      const nextRemarkTags = patch.remark_tags ?? ev.remark_tags;
      const nextTech = patch.technical_rating ?? ev.technical_rating;
      const nextTact = patch.tactical_rating ?? ev.tactical_rating;
      const nextPhys = patch.physical_rating ?? ev.physical_rating;
      const nextMent = patch.mental_rating ?? ev.mental_rating;

      const scores = changesRating ? patch.recomputeScores(nextTech, nextTact, nextPhys, nextMent, nextRemarkTags) : ev;

      const updatedRes = await client.query(
        `UPDATE public.player_evaluations
         SET evaluation_date = $2,
             period_label = $3,
             technical_rating = $4,
             tactical_rating = $5,
             physical_rating = $6,
             mental_rating = $7,
             base_rating = $8,
             comment_adjustment = $9,
             remark_tags = $10::text[],
             overall_rating = $11,
             strengths = $12,
             improvement_areas = $13,
             notes = $14,
             original_scores = CASE WHEN $15 AND rating_scale = 5 THEN coalesce(original_scores,
               jsonb_build_object('technical_rating', technical_rating, 'tactical_rating', tactical_rating,
                 'physical_rating', physical_rating, 'mental_rating', mental_rating, 'base_rating', base_rating,
                 'overall_rating', overall_rating, 'comment_adjustment', comment_adjustment, 'remark_tags', remark_tags, 'rating_scale', 5))
               ELSE original_scores END,
             rating_scale = CASE WHEN $15 THEN 10 ELSE rating_scale END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          ev.id,
          patch.evaluation_date ?? ev.evaluation_date,
          patch.period_label ?? ev.period_label,
          nextTech,
          nextTact,
          nextPhys,
          nextMent,
          scores.base_rating,
          scores.comment_adjustment,
          nextRemarkTags,
          scores.overall_rating,
          patch.strengths ?? ev.strengths,
          patch.improvement_areas ?? ev.improvement_areas,
          patch.notes ?? ev.notes,
          changesRating,
        ]
      );
      const [detailed] = await this.hydrateEvaluationsWithDetails(client, [
        mapEvaluation(updatedRes.rows[0]),
      ]);
      return detailed;
    });
  }

  private async hydrateDevelopmentPlansWithDetails(
    db: QueryableDb,
    plans: DevelopmentPlan[]
  ): Promise<DevelopmentPlanWithDetails[]> {
    if (plans.length === 0) return [];
    const playerIds = Array.from(new Set(plans.map((p) => p.player_id)));
    const catIds = Array.from(new Set(plans.map((p) => p.category_id)));
    const seasonIds = Array.from(new Set(plans.map((p) => p.season_id)));
    const userIds = Array.from(new Set(plans.map((p) => p.created_by_user_id)));

    const [pRes, cRes, sRes, uRes] = await Promise.all([
      db.query('SELECT id, first_name, last_name, position FROM public.players WHERE id = ANY($1::uuid[])', [
        playerIds,
      ]),
      db.query('SELECT id, name FROM public.categories WHERE id = ANY($1::uuid[])', [catIds]),
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [userIds]),
    ]);

    const pMap = new Map(
      pRes.rows.map((r) => [
        String(r.id),
        {
          first_name: String(r.first_name),
          last_name: String(r.last_name),
          position: r.position as PlayerPosition,
        },
      ])
    );
    const cMap = new Map(cRes.rows.map((r) => [String(r.id), String(r.name)]));
    const sMap = new Map(sRes.rows.map((r) => [String(r.id), String(r.name)]));
    const uMap = new Map(
      uRes.rows.map((r) => [String(r.id), `${String(r.first_name)} ${String(r.last_name)}`])
    );

    return plans.map((plan) => {
      const p = pMap.get(plan.player_id);
      return {
        ...plan,
        player_first_name: p?.first_name ?? '',
        player_last_name: p?.last_name ?? '',
        player_position: p?.position ?? PlayerPosition.MF,
        category_name: cMap.get(plan.category_id) ?? '',
        season_name: sMap.get(plan.season_id) ?? '',
        created_by_name: uMap.get(plan.created_by_user_id) ?? '',
      };
    });
  }

  public async listPlayerDevelopmentPlans(
    playerId: string,
    schoolId: string
  ): Promise<DevelopmentPlanWithDetails[]> {
    if (!isUuid(playerId) || !isUuid(schoolId)) return [];
    const res = await this.pool.query(
      `SELECT * FROM public.development_plans
       WHERE player_id = $1 AND school_id = $2
       ORDER BY created_at DESC`,
      [playerId, schoolId]
    );
    return this.hydrateDevelopmentPlansWithDetails(this.pool, res.rows.map(mapDevelopmentPlan));
  }

  public async listDevelopmentPlans(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      playerId?: string;
      status?: string;
    }
  ): Promise<DevelopmentPlanWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['dp.school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      const arrParam = `$${idx++}::uuid[]`;
      params.push(catIds);
      conditions.push(`(dp.category_id = ANY(${arrParam}) OR p.category_id = ANY(${arrParam}))`);
    }
    if (filters.categoryId) {
      if (!isUuid(filters.categoryId)) return [];
      conditions.push(`dp.category_id = $${idx++}`);
      params.push(filters.categoryId);
    }
    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      conditions.push(`dp.season_id = $${idx++}`);
      params.push(filters.seasonId);
    }
    if (filters.playerId) {
      if (!isUuid(filters.playerId)) return [];
      conditions.push(`dp.player_id = $${idx++}`);
      params.push(filters.playerId);
    }
    if (filters.status) {
      conditions.push(`dp.status = $${idx++}`);
      params.push(filters.status);
    }

    const res = await this.pool.query(
      `SELECT dp.*
       FROM public.development_plans dp
       LEFT JOIN public.players p ON p.id = dp.player_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY dp.updated_at DESC`,
      params
    );
    return this.hydrateDevelopmentPlansWithDetails(this.pool, res.rows.map(mapDevelopmentPlan));
  }

  public async getDevelopmentPlanById(planId: string): Promise<DevelopmentPlan | null> {
    if (!isUuid(planId)) return null;
    const res = await this.pool.query('SELECT * FROM public.development_plans WHERE id = $1 LIMIT 1', [
      planId,
    ]);
    return res.rows[0] ? mapDevelopmentPlan(res.rows[0]) : null;
  }

  public async createDevelopmentPlan(
    input: CreateDevelopmentPlanInput
  ): Promise<DevelopmentPlanWithDetails> {
    const progressPercent =
      input.status === DevelopmentPlanStatus.ACHIEVED ? 100 : input.progress_percent;
    const res = await this.pool.query(
      `INSERT INTO public.development_plans (
         id, school_id, player_id, category_id, season_id, created_by_user_id,
         title, focus_area, target_date, status, progress_percent,
         goal_description, action_steps, coach_feedback, is_demo
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, FALSE)
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.school_id,
        input.player_id,
        input.category_id,
        input.season_id,
        input.created_by_user_id,
        input.title,
        input.focus_area,
        input.target_date,
        input.status,
        progressPercent,
        input.goal_description,
        input.action_steps,
        input.coach_feedback,
      ]
    );
    const [detailed] = await this.hydrateDevelopmentPlansWithDetails(this.pool, [
      mapDevelopmentPlan(res.rows[0]),
    ]);
    return detailed;
  }

  public async updateDevelopmentPlan(
    planId: string,
    patch: UpdateDevelopmentPlanInput
  ): Promise<DevelopmentPlanWithDetails | null> {
    if (!isUuid(planId)) return null;
    return withPgTransaction(this.pool, async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM public.development_plans WHERE id = $1 LIMIT 1',
        [planId]
      );
      if (!existingRes.rows[0]) return null;
      const plan = mapDevelopmentPlan(existingRes.rows[0]);

      const nextStatus = patch.status ?? plan.status;
      const nextProgress =
        nextStatus === DevelopmentPlanStatus.ACHIEVED
          ? 100
          : patch.progress_percent ?? plan.progress_percent;

      const updatedRes = await client.query(
        `UPDATE public.development_plans
         SET title = $2,
             focus_area = $3,
             target_date = $4,
             status = $5,
             progress_percent = $6,
             goal_description = $7,
             action_steps = $8,
             coach_feedback = $9,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [
          plan.id,
          patch.title ?? plan.title,
          patch.focus_area ?? plan.focus_area,
          patch.target_date ?? plan.target_date,
          nextStatus,
          nextProgress,
          patch.goal_description ?? plan.goal_description,
          patch.action_steps ?? plan.action_steps,
          patch.coach_feedback ?? plan.coach_feedback,
        ]
      );
      const [detailed] = await this.hydrateDevelopmentPlansWithDetails(client, [
        mapDevelopmentPlan(updatedRes.rows[0]),
      ]);
      return detailed;
    });
  }

  public async getPlayerMatchHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerMatchHistoryItem[]> {
    if (!isUuid(playerId) || !isUuid(schoolId)) return [];
    const params: unknown[] = [playerId, schoolId];
    let seasonClause = '';
    if (seasonId) {
      if (!isUuid(seasonId)) return [];
      seasonClause = 'AND ma.season_id = $3';
      params.push(seasonId);
    }

    const res = await this.pool.query(
      `SELECT ma.*, m.opponent, m.competition, m.tournament_id, m.match_date, m.is_home, m.status AS match_status,
              m.goals_for, m.goals_against, COALESCE(c.name, '') AS category_name,
              COALESCE(s.name, '') AS season_name
       FROM public.match_appearances ma
       JOIN public.matches m ON m.id = ma.match_id AND m.school_id = ma.school_id
       LEFT JOIN public.categories c ON c.id = ma.category_id
       LEFT JOIN public.seasons s ON s.id = ma.season_id
       WHERE ma.player_id = $1 AND ma.school_id = $2 ${seasonClause}
       ORDER BY m.match_date DESC`,
      params
    );

    return res.rows.map((r) => ({
      id: String(r.id),
      match_id: String(r.match_id),
      opponent: String(r.opponent),
      competition: String(r.competition ?? ''),
      match_date: toDateStr(r.match_date),
      is_home: Boolean(r.is_home),
      match_status: r.match_status as MatchStatus,
      goals_for: r.goals_for === null || r.goals_for === undefined ? null : Number(r.goals_for),
      goals_against:
        r.goals_against === null || r.goals_against === undefined ? null : Number(r.goals_against),
      category_id: String(r.category_id),
      category_name: String(r.category_name),
      season_id: String(r.season_id),
      season_name: String(r.season_name),
      played: Boolean(r.played),
      started: Boolean(r.started),
      tournament_id: r.tournament_id ? String(r.tournament_id) : null,
      unknown_stats: Array.isArray(r.unknown_stats) ? r.unknown_stats : [],
      minutes_played: Number(r.minutes_played ?? 0),
      goals: Number(r.goals ?? 0),
      assists: Number(r.assists ?? 0),
      yellow_cards: Number(r.yellow_cards ?? 0),
      red_cards: Number(r.red_cards ?? 0),
      notes: String(r.notes ?? ''),
    }));
  }

  private async getMatchRosterTx(db: QueryableDb, match: MatchSession): Promise<MatchRosterItem[]> {
    const [appRes, playersRes] = await Promise.all([
      db.query('SELECT * FROM public.match_appearances WHERE match_id = $1 AND school_id = $2', [
        match.id,
        match.school_id,
      ]),
      db.query(
        `SELECT p.*
         FROM public.players p
         WHERE p.school_id = $1
           AND (
             (p.category_id = $2 AND p.status IN ('active', 'injured'))
             OR EXISTS (
               SELECT 1 FROM public.match_appearances ma
               WHERE ma.match_id = $3 AND ma.school_id = $1 AND ma.player_id = p.id
             )
           )
         ORDER BY p.last_name ASC, p.first_name ASC`,
        [match.school_id, match.category_id, match.id]
      ),
    ]);

    const appByPlayer = new Map<string, MatchAppearance>();
    for (const row of appRes.rows) {
      const app = mapMatchAppearance(row);
      appByPlayer.set(app.player_id, app);
    }

    return playersRes.rows.map((row) => {
      const player = mapPlayer(row);
      return {
        player_id: player.id,
        first_name: player.first_name,
        last_name: player.last_name,
        position: player.position,
        player_status: player.status,
        appearance: appByPlayer.get(player.id) ?? null,
      };
    });
  }

  private async hydrateMatchesWithDetails(
    db: QueryableDb,
    matches: MatchSession[]
  ): Promise<MatchSessionWithDetails[]> {
    if (matches.length === 0) return [];
    const catIds = Array.from(new Set(matches.map((m) => m.category_id)));
    const seasonIds = Array.from(new Set(matches.map((m) => m.season_id)));
    const coachIds = Array.from(new Set(matches.map((m) => m.coach_id)));

    const [catRes, seasonRes, coachRes] = await Promise.all([
      db.query('SELECT id, name, age_group FROM public.categories WHERE id = ANY($1::uuid[])', [catIds]),
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [
        coachIds,
      ]),
    ]);

    const catMap = new Map(
      catRes.rows.map((r) => [String(r.id), { name: String(r.name), age_group: String(r.age_group) }])
    );
    const seasonMap = new Map(seasonRes.rows.map((r) => [String(r.id), String(r.name)]));
    const coachMap = new Map(
      coachRes.rows.map((r) => [String(r.id), `${String(r.first_name)} ${String(r.last_name)}`])
    );

    const results: MatchSessionWithDetails[] = [];
    for (const match of matches) {
      const roster = await this.getMatchRosterTx(db, match);
      let appearancesRecorded = 0;
      let playersPlayed = 0;
      let totalGoals = 0;
      let totalAssists = 0;
      for (const item of roster) {
        if (!item.appearance) continue;
        appearancesRecorded += 1;
        if (item.appearance.played) playersPlayed += 1;
        totalGoals += item.appearance.goals;
        totalAssists += item.appearance.assists;
      }
      const cat = catMap.get(match.category_id);
      results.push({
        ...match,
        category_name: cat?.name ?? '',
        age_group: cat?.age_group ?? '',
        season_name: seasonMap.get(match.season_id) ?? '',
        coach_name: coachMap.get(match.coach_id) ?? '',
        stats_summary: {
          total_players: roster.length,
          appearances_recorded: appearancesRecorded,
          players_played: playersPlayed,
          total_goals: totalGoals,
          total_assists: totalAssists,
          recorded_performance: summarizeAppearances(roster.flatMap((item) => item.appearance ? [item.appearance] : [])),
        },
      });
    }
    return results;
  }

  private async readTournaments(db: QueryableDb, where: string, values: unknown[]): Promise<Tournament[]> {
    const result = await db.query(
      `SELECT t.*, ARRAY(SELECT player_id FROM public.tournament_players p
        WHERE p.tournament_id = t.id ORDER BY player_id) AS player_ids
       FROM public.tournaments t WHERE ${where} ORDER BY start_date DESC, name`, values
    );
    return result.rows.map((row) => ({
      ...row,
      start_date: toDateStr(row.start_date),
      end_date: toDateStr(row.end_date),
    } as Tournament));
  }

  public listTournaments(schoolId: string, assignedCatIds: Set<string> | null) {
    return this.readTournaments(this.pool, 'school_id = $1 AND ($2::uuid[] IS NULL OR category_id = ANY($2))',
      [schoolId, assignedCatIds ? [...assignedCatIds] : null]);
  }

  public async getTournament(id: string) {
    if (!isUuid(id)) return null;
    return (await this.readTournaments(this.pool, 'id = $1', [id]))[0] ?? null;
  }

  public async saveTournament(tournament: Tournament): Promise<Tournament> {
    const t = tournament;
    return withPgTransaction(this.pool, async (db) => {
      await db.query(`INSERT INTO public.tournaments (
        id, school_id, category_id, season_id, name, organizer, location, start_date, end_date,
        participant_count, duration_minutes, placement, status, notes
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, organizer = EXCLUDED.organizer, location = EXCLUDED.location,
        start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
        participant_count = EXCLUDED.participant_count, duration_minutes = EXCLUDED.duration_minutes,
        placement = EXCLUDED.placement, status = EXCLUDED.status, notes = EXCLUDED.notes`,
      [t.id, t.school_id, t.category_id, t.season_id, t.name, t.organizer, t.location,
        t.start_date, t.end_date, t.participant_count, t.duration_minutes, t.placement, t.status, t.notes]);
      await db.query('DELETE FROM public.tournament_players WHERE tournament_id = $1 AND NOT (player_id = ANY($2::uuid[]))', [t.id, t.player_ids]);
      await db.query(`INSERT INTO public.tournament_players (tournament_id, school_id, category_id, season_id, player_id)
        SELECT $1, $2, $3, $4, player_id FROM unnest($5::uuid[]) AS invited(player_id)
        WHERE NOT EXISTS (SELECT 1 FROM public.tournament_players p WHERE p.tournament_id = $1 AND p.player_id = invited.player_id)
        ON CONFLICT DO NOTHING`, [t.id, t.school_id, t.category_id, t.season_id, t.player_ids]);
      return t;
    });
  }

  public async listMatches(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      status?: string;
    }
  ): Promise<MatchSessionWithDetails[]> {
    if (!isUuid(schoolId)) return [];
    const conditions = ['school_id = $1'];
    const params: unknown[] = [schoolId];
    let idx = 2;

    if (filters.assignedCatIds) {
      const catIds = Array.from(filters.assignedCatIds).filter(isUuid);
      if (catIds.length === 0) return [];
      conditions.push(`category_id = ANY($${idx++}::uuid[])`);
      params.push(catIds);
    }
    if (filters.categoryId) {
      if (!isUuid(filters.categoryId)) return [];
      conditions.push(`category_id = $${idx++}`);
      params.push(filters.categoryId);
    }
    if (filters.seasonId) {
      if (!isUuid(filters.seasonId)) return [];
      conditions.push(`season_id = $${idx++}`);
      params.push(filters.seasonId);
    }
    if (filters.status) {
      conditions.push(`status = $${idx++}`);
      params.push(filters.status);
    }

    const res = await this.pool.query(
      `SELECT * FROM public.matches
       WHERE ${conditions.join(' AND ')}
       ORDER BY match_date DESC, kickoff_time DESC`,
      params
    );
    return this.hydrateMatchesWithDetails(this.pool, res.rows.map(mapMatch));
  }

  public async getMatchById(matchId: string): Promise<MatchSession | null> {
    if (!isUuid(matchId)) return null;
    const res = await this.pool.query('SELECT * FROM public.matches WHERE id = $1 LIMIT 1', [matchId]);
    return res.rows[0] ? mapMatch(res.rows[0]) : null;
  }

  public async getMatchDetailsById(matchId: string): Promise<MatchSessionWithDetails | null> {
    const match = await this.getMatchById(matchId);
    if (!match) return null;
    const [detailed] = await this.hydrateMatchesWithDetails(this.pool, [match]);
    return detailed ?? null;
  }

  public async createMatch(input: CreateMatchInput): Promise<MatchSessionWithDetails> {
    const res = await this.pool.query(
      `INSERT INTO public.matches (
         id, school_id, category_id, season_id, coach_id, opponent, competition,
         match_date, kickoff_time, location, is_home, status, goals_for, goals_against, notes, is_demo,
         tournament_id, competition_type, stage, duration_minutes, penalties_for, penalties_against
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, FALSE, $16, $17, $18, $19, $20, $21)
       RETURNING *`,
      [
        crypto.randomUUID(),
        input.school_id,
        input.category_id,
        input.season_id,
        input.coach_id,
        input.opponent,
        input.competition,
        input.match_date,
        input.kickoff_time,
        input.location,
        input.is_home,
        input.status,
        input.goals_for,
        input.goals_against,
        input.notes,
        input.tournament_id ?? null,
        input.competition_type ?? null,
        input.stage ?? null,
        input.duration_minutes ?? null,
        input.penalties_for ?? null,
        input.penalties_against ?? null,
      ]
    );
    const [detailed] = await this.hydrateMatchesWithDetails(this.pool, [mapMatch(res.rows[0])]);
    return detailed;
  }

  public async updateMatch(matchId: string, patch: UpdateMatchInput): Promise<MatchSessionWithDetails | null> {
    if (!isUuid(matchId)) return null;
    const fields: string[] = [];
    const values: unknown[] = [matchId];
    let idx = 2;

    for (const field of ['competition_type', 'stage', 'duration_minutes', 'penalties_for', 'penalties_against'] as const) {
      if (patch[field] !== undefined) {
        fields.push(`${field} = $${idx++}`);
        values.push(patch[field]);
      }
    }

    if (patch.opponent !== undefined) {
      fields.push(`opponent = $${idx++}`);
      values.push(patch.opponent);
    }
    if (patch.competition !== undefined) {
      fields.push(`competition = $${idx++}`);
      values.push(patch.competition);
    }
    if (patch.match_date !== undefined) {
      fields.push(`match_date = $${idx++}`);
      values.push(patch.match_date);
    }
    if (patch.kickoff_time !== undefined) {
      fields.push(`kickoff_time = $${idx++}`);
      values.push(patch.kickoff_time);
    }
    if (patch.location !== undefined) {
      fields.push(`location = $${idx++}`);
      values.push(patch.location);
    }
    if (patch.is_home !== undefined) {
      fields.push(`is_home = $${idx++}`);
      values.push(patch.is_home);
    }
    if (patch.status !== undefined) {
      fields.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.goals_for !== undefined) {
      fields.push(`goals_for = $${idx++}`);
      values.push(patch.goals_for);
    }
    if (patch.goals_against !== undefined) {
      fields.push(`goals_against = $${idx++}`);
      values.push(patch.goals_against);
    }
    if (patch.notes !== undefined) {
      fields.push(`notes = $${idx++}`);
      values.push(patch.notes);
    }
    fields.push('updated_at = NOW()');

    const res = await this.pool.query(
      `UPDATE public.matches SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );
    if (!res.rows[0]) return null;
    const [detailed] = await this.hydrateMatchesWithDetails(this.pool, [mapMatch(res.rows[0])]);
    return detailed;
  }

  public async getMatchAppearances(
    matchId: string
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null> {
    const match = await this.getMatchById(matchId);
    if (!match) return null;
    const [detailedList, roster] = await Promise.all([
      this.hydrateMatchesWithDetails(this.pool, [match]),
      this.getMatchRosterTx(this.pool, match),
    ]);
    return { match: detailedList[0], roster };
  }

  public async upsertMatchAppearances(
    matchId: string,
    input: UpsertMatchAppearancesInput
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null> {
    if (!isUuid(matchId)) return null;
    return withPgTransaction(this.pool, async (client) => {
      const mRes = await client.query('SELECT * FROM public.matches WHERE id = $1 LIMIT 1', [matchId]);
      if (!mRes.rows[0]) return null;
      let match = mapMatch(mRes.rows[0]);

      for (const entry of input.entries) {
        await client.query(
          `INSERT INTO public.match_appearances (
             id, school_id, match_id, player_id, category_id, season_id,
             played, started, minutes_played, goals, assists, yellow_cards, red_cards, notes, recorded_by_user_id, unknown_stats
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
           ON CONFLICT (match_id, player_id) DO UPDATE SET
             played = EXCLUDED.played,
             started = EXCLUDED.started,
             minutes_played = EXCLUDED.minutes_played,
             goals = EXCLUDED.goals,
             assists = EXCLUDED.assists,
             yellow_cards = EXCLUDED.yellow_cards,
             red_cards = EXCLUDED.red_cards,
             notes = EXCLUDED.notes,
             unknown_stats = EXCLUDED.unknown_stats,
             recorded_by_user_id = EXCLUDED.recorded_by_user_id,
             updated_at = NOW()`,
          [
            crypto.randomUUID(),
            match.school_id,
            match.id,
            entry.player_id,
            match.category_id,
            match.season_id,
            entry.played,
            entry.started,
            entry.minutes_played,
            entry.goals,
            entry.assists,
            entry.yellow_cards,
            entry.red_cards,
            entry.notes,
            input.recorded_by_user_id,
            entry.unknown_stats ?? [],
          ]
        );
      }

      const fields: string[] = [];
      const values: unknown[] = [match.id];
      let idx = 2;
      if (input.goals_for !== undefined) {
        fields.push(`goals_for = $${idx++}`);
        values.push(input.goals_for);
      }
      if (input.goals_against !== undefined) {
        fields.push(`goals_against = $${idx++}`);
        values.push(input.goals_against);
      }
      if (match.penalties_for != null &&
        ((input.goals_for !== undefined && input.goals_for !== match.goals_for) ||
         (input.goals_against !== undefined && input.goals_against !== match.goals_against))) {
        fields.push('penalties_for = NULL', 'penalties_against = NULL');
      }
      if (input.mark_completed && match.status !== MatchStatus.CANCELLED) {
        fields.push(`status = 'completed'`);
      }
      if (fields.length > 0) {
        fields.push('updated_at = NOW()');
        const updRes = await client.query(
          `UPDATE public.matches SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
          values
        );
        match = mapMatch(updRes.rows[0]);
      }

      const [detailedList, roster] = await Promise.all([
        this.hydrateMatchesWithDetails(client, [match]),
        this.getMatchRosterTx(client, match),
      ]);
      return { match: detailedList[0], roster };
    });
  }

  public async getAnalyticsOverview(
    schoolId: string,
    opts: { assignedCatIds: Set<string> | null; seasonId?: string; categoryId?: string }
  ): Promise<AnalyticsOverview> {
    const { assignedCatIds, seasonId, categoryId } = opts;
    const [seasonsRes, catsRes, playersRes, trRes, attRes, matchRes, appRes, evalRes, planRes] =
      await Promise.all([
        this.pool.query('SELECT * FROM public.seasons WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.categories WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.players WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.training_sessions WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.attendance_records WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.matches WHERE school_id = $1', [schoolId]),
        this.pool.query(
          'SELECT * FROM public.match_appearances WHERE school_id = $1 AND played = TRUE',
          [schoolId]
        ),
        this.pool.query('SELECT * FROM public.player_evaluations WHERE school_id = $1', [schoolId]),
        this.pool.query('SELECT * FROM public.development_plans WHERE school_id = $1', [schoolId]),
      ]);

    const seasonMap = new Map(seasonsRes.rows.map((r) => [String(r.id), mapSeason(r)]));
    const allCategories = catsRes.rows.map(mapCategory);
    const allPlayers = playersRes.rows.map(mapPlayer);
    const playerMap = new Map(allPlayers.map((p) => [p.id, p]));
    const catMap = new Map(allCategories.map((c) => [c.id, c]));
    const allEvals = evalRes.rows.map(mapEvaluation);

    const scopedCategories = allCategories.filter((c) => {
      if (assignedCatIds && !assignedCatIds.has(c.id)) return false;
      if (seasonId && c.season_id !== seasonId) return false;
      if (categoryId && c.id !== categoryId) return false;
      return true;
    });
    const scopedCatIds = new Set(scopedCategories.map((c) => c.id));

    const scopedPlayers = allPlayers.filter((p) => scopedCatIds.has(p.category_id));
    const scopedTrainings = trRes.rows
      .map(mapTraining)
      .filter((tr) => scopedCatIds.has(tr.category_id) && (!seasonId || tr.season_id === seasonId));
    const scopedAttendance = attRes.rows
      .map(mapAttendance)
      .filter((a) => scopedCatIds.has(a.category_id) && (!seasonId || a.season_id === seasonId));
    const scopedMatches = matchRes.rows
      .map(mapMatch)
      .filter((m) => scopedCatIds.has(m.category_id) && (!seasonId || m.season_id === seasonId));
    const scopedEvaluations = allEvals.filter(
      (ev) => scopedCatIds.has(ev.category_id) && (!seasonId || ev.season_id === seasonId)
    );
    const scopedPlans = planRes.rows
      .map(mapDevelopmentPlan)
      .filter((dp) => scopedCatIds.has(dp.category_id) && (!seasonId || dp.season_id === seasonId));

    const presentCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.PRESENT).length;
    const lateCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.LATE).length;
    const excusedCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.EXCUSED).length;
    const absentCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.ABSENT).length;
    const attendanceRate =
      scopedAttendance.length > 0
        ? Math.round(((presentCount + lateCount) / scopedAttendance.length) * 100)
        : null;
    const ratedAttendance = scopedAttendance.filter((a) => a.training_rating !== null);
    const round1 = (val: number) => Number(val.toFixed(2));
    const avgAttendanceTrainingRating =
      ratedAttendance.length > 0
        ? round1(
            ratedAttendance.reduce((s, a) => s + (a.training_rating ?? 0), 0) / ratedAttendance.length
          )
        : null;

    const reasons: Record<AbsenceReason, number> = {
      [AbsenceReason.NONE]: 0,
      [AbsenceReason.ILLNESS]: 0,
      [AbsenceReason.INJURY]: 0,
      [AbsenceReason.SCHOOL_OBLIGATIONS]: 0,
      [AbsenceReason.FAMILY]: 0,
      [AbsenceReason.OTHER]: 0,
    };
    for (const rec of scopedAttendance) {
      reasons[rec.absence_reason] = (reasons[rec.absence_reason] ?? 0) + 1;
    }

    const completedMatches = scopedMatches.filter((m) => m.status === MatchStatus.COMPLETED);
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let goalsFor = 0;
    let goalsAgainst = 0;
    for (const m of completedMatches) {
      if (m.goals_for !== null && m.goals_against !== null) {
        goalsFor += m.goals_for;
        goalsAgainst += m.goals_against;
        if (m.goals_for > m.goals_against) wins += 1;
        else if (m.goals_for === m.goals_against) draws += 1;
        else losses += 1;
      }
    }

    const evalCount = scopedEvaluations.length;
    const evalAvg =
      evalCount > 0
        ? {
            technical: round1(scopedEvaluations.reduce((s, e) => s + e.technical_rating, 0) / evalCount),
            tactical: round1(scopedEvaluations.reduce((s, e) => s + e.tactical_rating, 0) / evalCount),
            physical: round1(scopedEvaluations.reduce((s, e) => s + e.physical_rating, 0) / evalCount),
            mental: round1(scopedEvaluations.reduce((s, e) => s + e.mental_rating, 0) / evalCount),
            overall: round1(scopedEvaluations.reduce((s, e) => s + e.overall_rating, 0) / evalCount),
          }
        : { technical: null, tactical: null, physical: null, mental: null, overall: null };

    const remarksByCode: Record<EvaluationRemarkCode, number> = {
      [EvaluationRemarkCode.WORK_ETHIC]: 0,
      [EvaluationRemarkCode.TEAM_PLAY]: 0,
      [EvaluationRemarkCode.DISCIPLINE_FOCUS]: 0,
      [EvaluationRemarkCode.GAME_IMPACT]: 0,
      [EvaluationRemarkCode.LACK_OF_FOCUS]: 0,
      [EvaluationRemarkCode.ATTITUDE_DISCIPLINE]: 0,
      [EvaluationRemarkCode.EFFORT_DROP]: 0,
      [EvaluationRemarkCode.TACTICAL_NEGLIGENCE]: 0,
    };
    let totalPositiveRemarks = 0;
    let totalNegativeRemarks = 0;
    let totalAdjustmentSum = 0;
    for (const ev of scopedEvaluations) {
      totalAdjustmentSum += ev.comment_adjustment;
      for (const code of ev.remark_tags) {
        remarksByCode[code] = (remarksByCode[code] ?? 0) + 1;
        if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.POSITIVE) {
          totalPositiveRemarks += 1;
        } else if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.NEGATIVE) {
          totalNegativeRemarks += 1;
        }
      }
    }
    const netAdjustmentAvg = evalCount > 0 ? round1(totalAdjustmentSum / evalCount) : null;

    const activePlans = scopedPlans.filter((p) => p.status === DevelopmentPlanStatus.ACTIVE).length;
    const achievedPlans = scopedPlans.filter((p) => p.status === DevelopmentPlanStatus.ACHIEVED).length;
    const pausedPlans = scopedPlans.filter((p) => p.status === DevelopmentPlanStatus.PAUSED).length;
    const planCompletionRate =
      scopedPlans.length > 0 ? Math.round((achievedPlans / scopedPlans.length) * 100) : null;

    const categoryBreakdown: AnalyticsCategoryBreakdown[] = scopedCategories
      .map((cat) => {
        const season = seasonMap.get(cat.season_id);
        const catPlayers = scopedPlayers.filter((p) => p.category_id === cat.id);
        const catTrainings = scopedTrainings.filter((tr) => tr.category_id === cat.id);
        const catAtt = scopedAttendance.filter((a) => a.category_id === cat.id);
        const catAttPresent = catAtt.filter(
          (a) => a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE
        ).length;
        const catRatedAtt = catAtt.filter((a) => a.training_rating !== null);
        const catMatches = scopedMatches.filter((m) => m.category_id === cat.id);
        const catCompletedMatches = catMatches.filter((m) => m.status === MatchStatus.COMPLETED);
        let cWins = 0;
        let cDraws = 0;
        let cLosses = 0;
        let cGoalsFor = 0;
        let cGoalsAgainst = 0;
        for (const m of catCompletedMatches) {
          if (m.goals_for !== null && m.goals_against !== null) {
            cGoalsFor += m.goals_for;
            cGoalsAgainst += m.goals_against;
            if (m.goals_for > m.goals_against) cWins += 1;
            else if (m.goals_for === m.goals_against) cDraws += 1;
            else cLosses += 1;
          }
        }
        const catEvals = scopedEvaluations.filter((e) => e.category_id === cat.id);
        let catPositive = 0;
        let catNegative = 0;
        for (const ev of catEvals) {
          for (const code of ev.remark_tags) {
            if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.POSITIVE) {
              catPositive += 1;
            } else if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.NEGATIVE) {
              catNegative += 1;
            }
          }
        }
        const catPlans = scopedPlans.filter((p) => p.category_id === cat.id);
        return {
          category_id: cat.id,
          category_name: cat.name,
          age_group: cat.age_group,
          season_id: cat.season_id,
          season_name: season?.name ?? '',
          player_count: catPlayers.length,
          training_count: catTrainings.length,
          completed_training_count: catTrainings.filter((t) => t.status === TrainingStatus.COMPLETED)
            .length,
          attendance_rate: catAtt.length > 0 ? Math.round((catAttPresent / catAtt.length) * 100) : null,
          avg_training_rating:
            catRatedAtt.length > 0
              ? round1(catRatedAtt.reduce((s, a) => s + (a.training_rating ?? 0), 0) / catRatedAtt.length)
              : null,
          match_count: catMatches.length,
          completed_match_count: catCompletedMatches.length,
          wins: cWins,
          draws: cDraws,
          losses: cLosses,
          goals_for: cGoalsFor,
          goals_against: cGoalsAgainst,
          evaluation_count: catEvals.length,
          avg_overall_rating:
            catEvals.length > 0
              ? round1(catEvals.reduce((s, e) => s + e.overall_rating, 0) / catEvals.length)
              : null,
          positive_remarks_count: catPositive,
          negative_remarks_count: catNegative,
          active_plans_count: catPlans.filter((p) => p.status === DevelopmentPlanStatus.ACTIVE).length,
          achieved_plans_count: catPlans.filter((p) => p.status === DevelopmentPlanStatus.ACHIEVED).length,
        };
      })
      .sort((a, b) => b.season_name.localeCompare(a.season_name) || a.category_name.localeCompare(b.category_name));

    const scopedMatchAppearances = appRes.rows
      .map(mapMatchAppearance)
      .filter((app) => scopedCatIds.has(app.category_id) && (!seasonId || app.season_id === seasonId));

    const contribMap = new Map<
      string,
      { appearances: number; minutes_played: number; goals: number; assists: number }
    >();
    for (const app of scopedMatchAppearances) {
      const current = contribMap.get(app.player_id) ?? {
        appearances: 0,
        minutes_played: 0,
        goals: 0,
        assists: 0,
      };
      current.appearances += 1;
      current.minutes_played += app.minutes_played;
      current.goals += app.goals;
      current.assists += app.assists;
      contribMap.set(app.player_id, current);
    }

    const latestEvalByPlayer = new Map<string, PlayerEvaluation>();
    for (const ev of [...allEvals].sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date))) {
      if (!latestEvalByPlayer.has(ev.player_id)) {
        latestEvalByPlayer.set(ev.player_id, ev);
      }
    }

    const topContributors: AnalyticsTopContributor[] = Array.from(contribMap.entries())
      .map(([playerId, stats]) => {
        const player = playerMap.get(playerId);
        if (!player) return null;
        const cat = catMap.get(player.category_id);
        const season = cat ? seasonMap.get(cat.season_id) : undefined;
        const latestEval = latestEvalByPlayer.get(player.id);
        return {
          player_id: player.id,
          first_name: player.first_name,
          last_name: player.last_name,
          category_name: cat?.name ?? '',
          season_name: season?.name ?? '',
          position: player.position,
          appearances: stats.appearances,
          minutes_played: stats.minutes_played,
          goals: stats.goals,
          assists: stats.assists,
          latest_overall_rating: latestEval ? latestEval.overall_rating : null,
        };
      })
      .filter((item): item is AnalyticsTopContributor => item !== null)
      .sort(
        (a, b) =>
          b.goals + b.assists - (a.goals + a.assists) ||
          b.minutes_played - a.minutes_played ||
          b.appearances - a.appearances
      )
      .slice(0, 10);

    return {
      scope_season_id: seasonId ?? null,
      scope_category_id: categoryId ?? null,
      summary: {
        active_players: scopedPlayers.filter((p) => p.status === PlayerStatus.ACTIVE).length,
        total_players: scopedPlayers.length,
        training_count: scopedTrainings.length,
        completed_training_count: scopedTrainings.filter((t) => t.status === TrainingStatus.COMPLETED)
          .length,
        attendance_rate: attendanceRate,
        match_count: scopedMatches.length,
        completed_match_count: completedMatches.length,
        wins,
        draws,
        losses,
        goals_for: goalsFor,
        goals_against: goalsAgainst,
        evaluation_count: evalCount,
        avg_overall_rating: evalAvg.overall,
        positive_remarks_count: totalPositiveRemarks,
        negative_remarks_count: totalNegativeRemarks,
        active_plans_count: activePlans,
        achieved_plans_count: achievedPlans,
        paused_plans_count: pausedPlans,
        plan_completion_rate: planCompletionRate,
      },
      evaluation_averages: evalAvg,
      remarks_summary: {
        total_positive: totalPositiveRemarks,
        total_negative: totalNegativeRemarks,
        net_adjustment_avg: netAdjustmentAvg,
        by_code: remarksByCode,
      },
      attendance_breakdown: {
        total_records: scopedAttendance.length,
        present: presentCount,
        late: lateCount,
        excused: excusedCount,
        absent: absentCount,
        rated_records: ratedAttendance.length,
        avg_training_rating: avgAttendanceTrainingRating,
        reasons,
      },
      category_breakdown: categoryBreakdown,
      top_contributors: topContributors,
    };
  }

  public async buildReportPreview(
    schoolId: string,
    opts: {
      type: ReportType;
      language: 'hr' | 'en';
      assignedCatIds: Set<string> | null;
      seasonId?: string;
      categoryId?: string;
      dateFrom?: string;
      dateTo?: string;
      periodLabel?: string;
    }
  ): Promise<ReportPreview> {
    const { type, language, assignedCatIds, seasonId, categoryId, dateFrom, dateTo, periodLabel } = opts;

    const attPromise =
      type === ReportType.ATTENDANCE
        ? (() => {
            const attParams: unknown[] = [schoolId];
            const attClauses = [
              'ar.school_id = $1',
              'ts.school_id = $1',
              "ts.status = 'completed'",
            ];
            if (seasonId) {
              attParams.push(seasonId);
              attClauses.push(`ar.season_id = $${attParams.length}`);
            }
            if (categoryId) {
              attParams.push(categoryId);
              attClauses.push(`ar.category_id = $${attParams.length}`);
            }
            if (assignedCatIds) {
              const catArray = Array.from(assignedCatIds);
              attParams.push(catArray);
              attClauses.push(`ar.category_id = ANY($${attParams.length}::uuid[])`);
              attClauses.push(`ts.category_id = ANY($${attParams.length}::uuid[])`);
            }
            if (dateFrom) {
              attParams.push(dateFrom);
              attClauses.push(`ts.session_date >= $${attParams.length}`);
            }
            if (dateTo) {
              attParams.push(dateTo);
              attClauses.push(`ts.session_date <= $${attParams.length}`);
            }
            return this.pool.query(
              `SELECT ar.*
               FROM public.attendance_records ar
               JOIN public.training_sessions ts ON ts.id = ar.training_session_id
               WHERE ${attClauses.join(' AND ')}`,
              attParams
            );
          })()
        : Promise.resolve({ rows: [] as Record<string, unknown>[] });

    const evalPromise =
      type === ReportType.PERFORMANCE
        ? this.pool.query('SELECT * FROM public.player_evaluations WHERE school_id = $1', [schoolId])
        : Promise.resolve({ rows: [] as Record<string, unknown>[] });
    const planPromise =
      type === ReportType.PERFORMANCE
        ? this.pool.query('SELECT * FROM public.development_plans WHERE school_id = $1', [schoolId])
        : Promise.resolve({ rows: [] as Record<string, unknown>[] });
    const appPromise =
      type === ReportType.MATCHES
        ? this.pool.query(
            'SELECT * FROM public.match_appearances WHERE school_id = $1 AND played = TRUE',
            [schoolId]
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] });

    const [school, seasonsRes, catsRes, playersRes, attRes, evalRes, planRes, appRes] = await Promise.all([
      this.getSchoolById(schoolId),
      this.pool.query('SELECT * FROM public.seasons WHERE school_id = $1', [schoolId]),
      this.pool.query('SELECT * FROM public.categories WHERE school_id = $1', [schoolId]),
      this.pool.query('SELECT * FROM public.players WHERE school_id = $1', [schoolId]),
      attPromise,
      evalPromise,
      planPromise,
      appPromise,
    ]);

    const seasonMap = new Map(seasonsRes.rows.map((r) => [String(r.id), mapSeason(r)]));
    const allCategories = catsRes.rows.map(mapCategory);
    const catMap = new Map(allCategories.map((c) => [c.id, c]));

    const seasonObj = seasonId ? seasonMap.get(seasonId) : undefined;
    const categoryObj = categoryId ? catMap.get(categoryId) : undefined;

    const seasonLabel = seasonObj ? seasonObj.name : language === 'hr' ? 'Sve sezone' : 'All seasons';
    const categoryLabel = categoryObj
      ? categoryObj.name
      : language === 'hr'
        ? 'Sve kategorije'
        : 'All categories';

    const scopedCategories = allCategories.filter((c) => {
      if (assignedCatIds && !assignedCatIds.has(c.id)) return false;
      if (seasonId && c.season_id !== seasonId) return false;
      if (categoryId && c.id !== categoryId) return false;
      return true;
    });
    const scopedCatIds = new Set(scopedCategories.map((c) => c.id));

    const scopedPlayers = playersRes.rows
      .map(mapPlayer)
      .filter((p) => scopedCatIds.has(p.category_id))
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));

    const hr = language === 'hr';

    if (type === ReportType.ATTENDANCE) {
      const allAttendance = attRes.rows.map(mapAttendance);
      const columns = hr
        ? [
            'Igrač',
            'Kategorija',
            'Sezona',
            'Evidencija',
            'Prisutan',
            'Kasni',
            'Opravdano',
            'Odsutan',
            'Prisutnost %',
            'Pros. ocjena treninga',
          ]
        : [
            'Player',
            'Category',
            'Season',
            'Records',
            'Present',
            'Late',
            'Excused',
            'Absent',
            'Attendance %',
            'Avg Training Rating',
          ];

      const rows = scopedPlayers.map((p) => {
        const cat = catMap.get(p.category_id);
        const season = cat ? seasonMap.get(cat.season_id) : undefined;
        const records = allAttendance.filter(
          (a) =>
            a.player_id === p.id &&
            (!seasonId || a.season_id === seasonId) &&
            (!categoryId || a.category_id === categoryId)
        );
        const present = records.filter((r) => r.status === AttendanceStatus.PRESENT).length;
        const late = records.filter((r) => r.status === AttendanceStatus.LATE).length;
        const excused = records.filter((r) => r.status === AttendanceStatus.EXCUSED).length;
        const absent = records.filter((r) => r.status === AttendanceStatus.ABSENT).length;
        const rate = records.length > 0 ? Math.round(((present + late) / records.length) * 100) : 0;
        const rated = records.filter((r) => r.training_rating !== null);
        const avgTrainingRating =
          rated.length > 0
            ? `${(rated.reduce((s, r) => s + (r.training_rating ?? 0), 0) / rated.length).toFixed(2)}/10`
            : '—';
        return [
          `${p.first_name} ${p.last_name}`,
          cat?.name ?? '',
          season?.name ?? '',
          records.length,
          present,
          late,
          excused,
          absent,
          records.length > 0 ? `${rate}%` : '—',
          avgTrainingRating,
        ];
      });
      return {
        type,
        generated_at: new Date().toISOString(),
        school_name: school?.name ?? '',
        season_label: seasonLabel,
        category_label: categoryLabel,
        period_label: periodLabel ?? (dateFrom || dateTo ? `${dateFrom ?? ''} – ${dateTo ?? ''}` : undefined),
        columns,
        rows,
      };
    }

    if (type === ReportType.PERFORMANCE) {
      const allEvals = evalRes.rows.map(mapEvaluation);
      const allPlans = planRes.rows.map(mapDevelopmentPlan);
      const columns = hr
        ? [
            'Igrač',
            'Kategorija',
            'Sezona',
            'Broj ocjena',
            'Tehnika',
            'Taktika',
            'Fizika',
            'Mentalno',
            'Osnovna',
            'Korekcija',
            'Ukupno',
            'Pohvale',
            'Opomene',
            'Aktivni planovi',
            'Ostvareni planovi',
          ]
        : [
            'Player',
            'Category',
            'Season',
            'Evaluations',
            'Technical',
            'Tactical',
            'Physical',
            'Mental',
            'Base Avg',
            'Adjustment',
            'Overall Avg',
            'Praises',
            'Warnings',
            'Active Plans',
            'Achieved Plans',
          ];

      const rows = scopedPlayers.map((p) => {
        const cat = catMap.get(p.category_id);
        const season = cat ? seasonMap.get(cat.season_id) : undefined;
        const evals = allEvals.filter(
          (ev) =>
            ev.player_id === p.id &&
            (!seasonId || ev.season_id === seasonId) &&
            (!categoryId || ev.category_id === categoryId)
        );
        const plans = allPlans.filter(
          (dp) =>
            dp.player_id === p.id &&
            (!seasonId || dp.season_id === seasonId) &&
            (!categoryId || dp.category_id === categoryId)
        );
        const avg = (getter: (e: PlayerEvaluation) => number) =>
          evals.length > 0
            ? Number((evals.reduce((s, e) => s + getter(e), 0) / evals.length).toFixed(2))
            : '—';
        const adjAvgNum =
          evals.length > 0
            ? Number((evals.reduce((s, e) => s + e.comment_adjustment, 0) / evals.length).toFixed(2))
            : null;
        const adjFormatted =
          adjAvgNum === null ? '—' : adjAvgNum > 0 ? `+${adjAvgNum.toFixed(2)}` : adjAvgNum.toFixed(2);
        let praiseCount = 0;
        let warningCount = 0;
        for (const ev of evals) {
          for (const code of ev.remark_tags) {
            if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.POSITIVE) {
              praiseCount += 1;
            } else if (EVALUATION_REMARK_CATALOG[code]?.sentiment === EvaluationRemarkSentiment.NEGATIVE) {
              warningCount += 1;
            }
          }
        }
        return [
          `${p.first_name} ${p.last_name}`,
          cat?.name ?? '',
          season?.name ?? '',
          evals.length,
          avg((e) => e.technical_rating),
          avg((e) => e.tactical_rating),
          avg((e) => e.physical_rating),
          avg((e) => e.mental_rating),
          avg((e) => e.base_rating),
          adjFormatted,
          avg((e) => e.overall_rating),
          praiseCount,
          warningCount,
          plans.filter((pl) => pl.status === DevelopmentPlanStatus.ACTIVE).length,
          plans.filter((pl) => pl.status === DevelopmentPlanStatus.ACHIEVED).length,
        ];
      });
      return {
        type,
        generated_at: new Date().toISOString(),
        school_name: school?.name ?? '',
        season_label: seasonLabel,
        category_label: categoryLabel,
        columns,
        rows,
      };
    }

    if (type === ReportType.MATCHES) {
      const allApps = appRes.rows.map(mapMatchAppearance);
      const columns = hr
        ? [
            'Igrač',
            'Kategorija',
            'Sezona',
            'Nastupi',
            'Početnih 11',
            'Minute',
            'Golovi',
            'Asistencije',
            'Žuti',
            'Crveni',
          ]
        : ['Player', 'Category', 'Season', 'Appearances', 'Starts', 'Minutes', 'Goals', 'Assists', 'Yellow', 'Red'];
      const rows = scopedPlayers.map((p) => {
        const cat = catMap.get(p.category_id);
        const season = cat ? seasonMap.get(cat.season_id) : undefined;
        const apps = allApps.filter(
          (app) =>
            app.player_id === p.id &&
            (!seasonId || app.season_id === seasonId) &&
            (!categoryId || app.category_id === categoryId)
        );
        return [
          `${p.first_name} ${p.last_name}`,
          cat?.name ?? '',
          season?.name ?? '',
          apps.length,
          apps.filter((a) => a.started).length,
          apps.reduce((s, a) => s + a.minutes_played, 0),
          apps.reduce((s, a) => s + a.goals, 0),
          apps.reduce((s, a) => s + a.assists, 0),
          apps.reduce((s, a) => s + a.yellow_cards, 0),
          apps.reduce((s, a) => s + a.red_cards, 0),
        ];
      });
      return {
        type,
        generated_at: new Date().toISOString(),
        school_name: school?.name ?? '',
        season_label: seasonLabel,
        category_label: categoryLabel,
        columns,
        rows,
      };
    }

    // ROSTER
    const columns = hr
      ? ['Ime', 'Prezime', 'Datum rođenja', 'Pozicija', 'Noga', 'Status', 'Kategorija', 'Sezona', 'Datum dolaska']
      : ['First Name', 'Last Name', 'Date of Birth', 'Position', 'Foot', 'Status', 'Category', 'Season', 'Joined Date'];
    const rows = scopedPlayers.map((p) => {
      const cat = catMap.get(p.category_id);
      const season = cat ? seasonMap.get(cat.season_id) : undefined;
      return [
        p.first_name,
        p.last_name,
        p.date_of_birth,
        p.position,
        p.dominant_foot,
        p.status,
        cat?.name ?? '',
        season?.name ?? '',
        p.joined_date,
      ];
    });
    return {
      type,
      generated_at: new Date().toISOString(),
      school_name: school?.name ?? '',
      season_label: seasonLabel,
      category_label: categoryLabel,
      columns,
      rows,
    };
  }

  private async buildParentChildProfile(detailed: PlayerWithDetails): Promise<ParentChildProfile> {
    const [attendanceHistory, evaluations, developmentPlans, matchHistory] = await Promise.all([
      this.getPlayerAttendanceHistory(detailed.id, detailed.school_id),
      this.listPlayerEvaluations(detailed.id, detailed.school_id),
      this.listPlayerDevelopmentPlans(detailed.id, detailed.school_id),
      this.getPlayerMatchHistory(detailed.id, detailed.school_id),
    ]);

    const attTotal = attendanceHistory.length;
    const attPresent = attendanceHistory.filter((h) => h.status === AttendanceStatus.PRESENT).length;
    const attLate = attendanceHistory.filter((h) => h.status === AttendanceStatus.LATE).length;
    const attAbsent = attendanceHistory.filter((h) => h.status === AttendanceStatus.ABSENT).length;
    const attExcused = attendanceHistory.filter((h) => h.status === AttendanceStatus.EXCUSED).length;
    const attRate = attTotal > 0 ? Math.round(((attPresent + attLate) / attTotal) * 100) : null;
    const ratedAttendance = attendanceHistory.filter((h) => h.training_rating !== null);
    const avgTrainingRating =
      ratedAttendance.length > 0
        ? Number(
            (
              ratedAttendance.reduce((sum, h) => sum + (h.training_rating ?? 0), 0) /
              ratedAttendance.length
            ).toFixed(2)
          )
        : null;

    const playedMatches = matchHistory.filter((m) => m.played);

    return {
      player: {
        id: detailed.id,
        school_id: detailed.school_id,
        first_name: detailed.first_name,
        last_name: detailed.last_name,
        date_of_birth: detailed.date_of_birth,
        gender: detailed.gender,
        position: detailed.position,
        dominant_foot: detailed.dominant_foot,
        joined_date: detailed.joined_date,
        status: detailed.status,
        category_id: detailed.category_id,
        category_name: detailed.category_name,
        age_group: detailed.age_group,
        season_id: detailed.season_id,
        season_name: detailed.season_name,
        history: detailed.history,
      },
      attendance: {
        history: attendanceHistory,
        summary: {
          total: attTotal,
          present: attPresent,
          late: attLate,
          absent: attAbsent,
          excused: attExcused,
          rate: attRate,
          avg_training_rating: avgTrainingRating,
        },
      },
      evaluations,
      development_plans: developmentPlans,
      matches: {
        history: matchHistory,
        summary: {
          appearances: playedMatches.length,
          minutes_played: playedMatches.reduce((acc, m) => acc + m.minutes_played, 0),
          goals: playedMatches.reduce((acc, m) => acc + m.goals, 0),
          assists: playedMatches.reduce((acc, m) => acc + m.assists, 0),
        },
      },
    };
  }

  public async getParentChildrenProfiles(
    parentUserId: string,
    schoolId: string
  ): Promise<ParentChildProfile[]> {
    if (!isUuid(parentUserId) || !isUuid(schoolId)) return [];
    const res = await this.pool.query(
      `SELECT p.*
       FROM public.parent_player_links ppl
       JOIN public.players p ON p.id = ppl.player_id
       WHERE ppl.parent_user_id = $1 AND ppl.school_id = $2 AND p.school_id = $2
       ORDER BY p.last_name ASC, p.first_name ASC`,
      [parentUserId, schoolId]
    );
    if (res.rows.length === 0) return [];
    const detailedList = await this.hydratePlayersWithDetails(this.pool, res.rows.map(mapPlayer));
    return Promise.all(detailedList.map((d) => this.buildParentChildProfile(d)));
  }

  public async getParentChildProfileByPlayerId(playerId: string): Promise<ParentChildProfile | null> {
    const detailed = await this.getPlayerDetailsById(playerId);
    if (!detailed) return null;
    return this.buildParentChildProfile(detailed);
  }
}
