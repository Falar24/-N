import type { DeletionRequest, DeletionResult } from '../../shared/training-deletion.ts';
import { tournamentRatings } from '../tournament-ratings.ts';
import { percentage } from '../../shared/analytics-format.ts';
import type { TrainingRosterRevision } from '../../shared/training-roster.ts';
import { attendanceCoverageForRecords, type AttendanceMembership } from '../training-attendance-coverage.ts';
import { legacyStaffDashboard } from '../dashboard.ts';
import type { DashboardGlobal, DashboardScopeQuery } from '../../shared/dashboard.ts';
import type { AnalyticsData } from '../analytics.ts';
import { emptyDashboardOperations, type DashboardOperationsData } from '../dashboard-operations-data.ts';
import type { AnalyticsScope } from '../../shared/analytics.ts';
import { analyticsCategories, buildAnalyticsOverview } from '../analytics.ts';
import type { EvaluationFrequency, PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import type { PeriodicAssessmentFilters } from './repository.ts';
import type { AbilityRatings, BaselineCorrection, SeasonSemester, SemesterBaseline, SemesterKind } from '../../shared/semester.ts';
import { normalizeEvaluation, normalizedScore, type EventDiscipline, type ScoringRuleVersion } from '../../shared/scoring.ts';
import { summarizeAppearances } from '../../shared/match-events.ts';
import type { Tournament, MatchEventFields } from '../../shared/match-events.ts';
import crypto from 'node:crypto';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DevelopmentPlanStatus,
  EvaluationRemarkCode,
  MatchStatus,
  PlayerPosition,
  PlayerStatus,
  TrainingStatus,
  UserRole,
  type AnalyticsOverview,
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
    start_time: row.start_time == null ? null : String(row.start_time),
    end_time: row.end_time == null ? null : String(row.end_time),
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
  const record = rawAttendance(row);
  const { rating_scale, ...attendance } = record;
  return { ...attendance, training_rating: record.training_rating === null ? null : normalizedScore(record.training_rating, rating_scale) };
}

function rawAttendance(row: Record<string, unknown>): AttendanceRecord {
  return {
    id: String(row.id),
    school_id: String(row.school_id),
    training_session_id: String(row.training_session_id),
    player_id: String(row.player_id),
    category_id: String(row.category_id),
    season_id: String(row.season_id),
    status: row.status as AttendanceStatus,
    absence_reason: row.absence_reason as AbsenceReason,
    rating_scale: Number(row.rating_scale) === 10 ? 10 : 5,
    training_rating: row.training_rating == null ? null : Number(row.training_rating),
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
  private readonly pool: QueryableDb;
  private readonly scopedBusiness: boolean;
  private readonly transaction: <T>(run: (db: QueryableDb) => Promise<T>) => Promise<T>;

  private readonly parentContext: boolean;

  constructor(connection: PgConnectionLike | { transactionClient: QueryableDb; parentContext?: boolean }) {
    this.parentContext = 'transactionClient' in connection && connection.parentContext === true;
    this.scopedBusiness = 'transactionClient' in connection;
    if ('transactionClient' in connection) {
      this.pool = connection.transactionClient;
      this.transaction = (run) => run(connection.transactionClient);
    } else {
      this.pool = connection;
      this.transaction = (run) => withPgTransaction(connection, run);
    }
  }

  private get readSchema() { return this.parentContext ? 'academy_parent' : 'public'; }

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

  public async requiresPasswordChange(userId: string): Promise<boolean> {
    const { rows: [schema] } = await this.pool.query("SELECT to_regclass('public.user_auth_security') AS security");
    if (!schema?.security) return false;
    const pending = await this.pool.query(
      'SELECT 1 FROM public.user_auth_security WHERE user_id = $1 AND must_change_password', [userId],
    );
    return Boolean(pending.rowCount);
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
    if (this.scopedBusiness) {
      const { rows } = await this.pool.query<{ category_id: string }>(
        'SELECT category_id FROM public.academy_training_staff($1) WHERE user_id = $2', [schoolId, userId]);
      return new Set(rows.map((row) => row.category_id));
    }
    if (!isUuid(userId) || !isUuid(schoolId)) return new Set();
    const res = await this.pool.query(
      'SELECT category_id FROM public.coach_category_assignments WHERE user_id = $1 AND school_id = $2',
      [userId, schoolId]
    );
    return new Set(res.rows.map((r) => String(r.category_id)));
  }

  public async getLinkedPlayerIdsForParent(parentUserId: string, schoolId: string): Promise<Set<string>> {
    if (!isUuid(parentUserId) || !isUuid(schoolId)) return new Set();
    if (this.scopedBusiness) {
      const { rows } = await this.pool.query<{ player_id: string }>(
        'SELECT public.academy_parent_children($1,$2) AS player_id', [parentUserId, schoolId]);
      return new Set(rows.map(({ player_id }) => player_id));
    }
    const res = await this.pool.query(
      'SELECT player_id FROM public.parent_player_links WHERE parent_user_id = $1 AND school_id = $2',
      [parentUserId, schoolId]
    );
    return new Set(res.rows.map((r) => String(r.player_id)));
  }

  public async getDashboardSummary(user: User, scopedSchoolId: string, filters: DashboardScopeQuery = {}): Promise<DashboardSummary> {
    if (user.role === UserRole.SUPERADMIN) {
      if (this.scopedBusiness) {
        const totals = await this.getDashboardGlobal('0001-01-01', '0001-01-01');
        return { role: user.role, total_schools: Number(totals.schools.total), active_schools: Number(totals.schools.active),
          total_users: Number(totals.users.active) + Number(totals.users.inactive) };
      }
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

    if (user.role === UserRole.PARENT) {
      const school = (await this.getSchoolById(scopedSchoolId))!;
      const schoolSeasons = await this.listSeasons(scopedSchoolId);
      const activeSeason = schoolSeasons.find((s) => s.is_current) ?? schoolSeasons[0] ?? null;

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

    return legacyStaffDashboard(this, user, scopedSchoolId, filters);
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
      return await this.transaction(async (client) => {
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
      return await this.transaction(async (client) => {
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
      return await this.transaction(async (client) => {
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
      `SELECT * FROM ${this.readSchema}.season_semesters WHERE school_id = $1 AND season_id = $2 ORDER BY start_date`, [schoolId, seasonId]);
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
      `SELECT ${this.scopedBusiness
        ? `school_id,season_id,kind,player_id,category_id,training_id,evaluation_id,training_date,
           technical_rating,tactical_rating,physical_rating,mental_rating,overall_rating,sport_adjustment,
           public.academy_baseline_history(school_id,season_id,kind,player_id) AS history`
        : '*'} FROM public.semester_baselines WHERE school_id = $1 AND ($2::uuid IS NULL OR season_id = $2)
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

  public async correctTrainingBaseline(trainingId: string, playerId: string, ratings: AbilityRatings, reason: string) {
    const { technical_rating, tactical_rating, physical_rating, mental_rating } = ratings;
    const { rows: [row] } = await this.pool.query(
      'SELECT * FROM public.academy_correct_training_baseline($1,$2,$3::smallint[],$4)',
      [trainingId, playerId, [technical_rating, tactical_rating, physical_rating, mental_rating], reason],
    );
    return row ? this.mapSemesterBaseline(row) : null;
  }

  public async listSeasons(schoolId: string): Promise<Season[]> {
    if (!isUuid(schoolId)) return [];
    const res = await this.pool.query(
      `SELECT * FROM ${this.readSchema}.seasons WHERE school_id = $1 ORDER BY name DESC`,
      [schoolId]
    );
    return res.rows.map(mapSeason);
  }

  public async getSeasonById(seasonId: string): Promise<Season | null> {
    if (!isUuid(seasonId)) return null;
    const res = await this.pool.query(`SELECT * FROM ${this.readSchema}.seasons WHERE id = $1 LIMIT 1`, [seasonId]);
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
      return await this.transaction(async (client) => {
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
      return await this.transaction(async (client) => {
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
    if (this.scopedBusiness) {
      const { rows } = await db.query<{ category: CategoryWithDetails }>(
        'SELECT public.academy_business_category_details(c.id) AS category FROM unnest($1::uuid[]) c(id)',
        [categories.map((category) => category.id)],
      );
      return rows.flatMap(({ category }) => category ? [category] : []);
    }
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
    const res = await this.pool.query(`SELECT * FROM ${this.readSchema}.categories WHERE id = $1 LIMIT 1`, [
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
      return await this.transaction(async (client) => {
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
      return await this.transaction(async (client) => {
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
         FROM ${this.readSchema}.categories c
         LEFT JOIN ${this.readSchema}.seasons s ON s.id = c.season_id
         WHERE c.id = ANY($1::uuid[])`,
        [catIds]
      ),
      db.query(
        `SELECT h.*, c.name AS category_name, c.age_group, s.name AS season_name
         FROM ${this.readSchema}.player_category_history h
         LEFT JOIN ${this.readSchema}.categories c ON c.id = h.category_id
         LEFT JOIN ${this.readSchema}.seasons s ON s.id = h.season_id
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

  public async getPlayerForParentReport(schoolId: string, playerId: string, categories: string[]) {
    if (!this.scopedBusiness || this.parentContext) return this.getPlayerById(playerId);
    const { rows: [player] } = await this.pool.query(
      'SELECT * FROM public.academy_reporting_players($1,$2,$3) WHERE id=$4',
      [schoolId, categories, [playerId], playerId],
    );
    return player ? mapPlayer(player) : null;
  }

  public async getPlayerCategoryIdsForReport(schoolId: string, playerId: string): Promise<Set<string>> {
    if (!isUuid(playerId)) return new Set();
    const res = await this.pool.query(
      `SELECT category_id FROM ${this.readSchema}.players WHERE school_id = $1 AND id = $2
       UNION SELECT category_id FROM ${this.readSchema}.player_category_history WHERE school_id = $1 AND player_id = $2`,
      [schoolId, playerId]
    );
    return new Set(res.rows.map((row) => String(row.category_id)));
  }

  public async getPlayerById(playerId: string): Promise<Player | null> {
    if (!isUuid(playerId)) return null;
    const res = await this.pool.query(`SELECT * FROM ${this.readSchema}.players WHERE id = $1 LIMIT 1`, [playerId]);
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
      return await this.transaction(async (client) => {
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
    return this.transaction(async (client) => {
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
       FROM ${this.readSchema}.attendance_records ar
       JOIN ${this.readSchema}.training_sessions ts ON ts.id = ar.training_session_id AND ts.school_id = ar.school_id
       LEFT JOIN ${this.readSchema}.categories c ON c.id = ar.category_id
       LEFT JOIN ${this.readSchema}.seasons s ON s.id = ar.season_id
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
      this.scopedBusiness ? db.query(
        'SELECT * FROM public.academy_training_participants($1,false) ORDER BY last_name, first_name', [training.id],
      ) : db.query(
        `SELECT p.*
         FROM public.players p
         WHERE p.school_id = $1
           AND (
             (NOT EXISTS (SELECT 1 FROM public.training_roster_revisions WHERE training_id = $3)
               AND p.category_id = $2 AND p.status IN ('active', 'injured'))
             OR EXISTS (SELECT 1 FROM public.training_roster_members m WHERE m.training_id = $3 AND m.player_id = p.id
               AND m.version = (SELECT max(version) FROM public.training_roster_revisions WHERE training_id = $3))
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

    const [catRes, seasonRes, coachRes, catCoachRes, attRes, activePlayersRes, coverageInputs] = await Promise.all([
      db.query('SELECT id, name, age_group FROM public.categories WHERE id = ANY($1::uuid[])', [catIds]),
      db.query('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])', [seasonIds]),
      this.scopedBusiness ? db.query(
        'SELECT DISTINCT a.* FROM unnest($1::uuid[]) t(id) CROSS JOIN LATERAL public.academy_training_author(t.id) a', [trainingIds],
      ) : db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [coachIds]),
      this.scopedBusiness ? db.query(
        `SELECT * FROM public.academy_training_staff($1) WHERE category_id = ANY($2::uuid[])
         ORDER BY CASE WHEN assignment_role='HEAD_COACH' THEN 0 ELSE 1 END,last_name,first_name`,
        [trainings[0].school_id, catIds],
      ) : db.query(
        `SELECT cca.category_id, cca.assignment_role, u.id AS user_id, u.first_name, u.last_name, u.email
         FROM public.coach_category_assignments cca
         JOIN public.users u ON u.id = cca.user_id
         WHERE cca.category_id = ANY($1::uuid[])
         ORDER BY CASE WHEN cca.assignment_role = 'HEAD_COACH' THEN 0 ELSE 1 END, u.last_name ASC, u.first_name ASC`,
        [catIds]
      ),
      db.query(
        `SELECT ${this.scopedBusiness ? '*' : 'training_session_id, player_id, status, training_rating, rating_scale'}
         FROM public.attendance_records
         WHERE training_session_id = ANY($1::uuid[])`,
        [trainingIds]
      ),
      this.scopedBusiness ? null : db.query(
        `SELECT id, category_id, school_id
         FROM public.players
         WHERE category_id = ANY($1::uuid[])
           AND status IN ('active', 'injured')`,
        [catIds]
      ),
      this.scopedBusiness ? db.query<AttendanceMembership & {
        id: string; confirmed_roster: string[] | null; discipline: EventDiscipline[];
      }>(
        `SELECT t.id, ${this.rosterProjection('t')},
           ARRAY(SELECT row_to_json(h) FROM public.player_category_history h
             WHERE h.school_id=t.school_id AND h.category_id=t.category_id AND h.season_id=t.season_id) AS history,
           ARRAY(SELECT row_to_json(p) FROM public.academy_training_participants(t.id,true) p) AS players,
           ARRAY(SELECT row_to_json(d) FROM public.event_discipline d
             WHERE d.event_id=t.id AND d.event_type='training' AND d.school_id=t.school_id
               AND d.category_id=t.category_id AND d.season_id=t.season_id) AS discipline
         FROM public.training_sessions t WHERE t.id=ANY($1::uuid[])`, [trainingIds],
      ) : null,
    ]);

    const membershipByEvent = new Map(coverageInputs?.rows.map((row) => [row.id, row]));
    const coverageRecords = new Map<string, AttendanceRecord[]>();
    if (this.scopedBusiness) {
      for (const row of attRes.rows) {
        const record = mapAttendance(row);
        const evidence = coverageRecords.get(record.training_session_id) ?? [];
        evidence.push(record);
        coverageRecords.set(record.training_session_id, evidence);
      }
    }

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
    for (const row of activePlayersRes?.rows ?? []) {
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

      const membership = membershipByEvent.get(training.id);
      const coverage = membership && attendanceCoverageForRecords({
        ...training, confirmed_roster: membership.confirmed_roster ?? undefined,
      }, membership, coverageRecords.get(training.id) ?? [], membership.discipline);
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
          // The legacy recorded count still drives sports summaries. Display
          // a denominator only when its coverage numerator is comparable.
          total_players: coverage ? (recorded === coverage.recorded ? coverage.expected : null) : rosterPlayerIds.size,
          ...(coverage ? { coverage } : {}),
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
        this.scopedBusiness
          ? `(coach_id = $${coachParamIdx} OR category_id IN (SELECT category_id FROM public.academy_training_staff($1) WHERE user_id = $${coachParamIdx}))`
          : `(coach_id = $${coachParamIdx} OR category_id IN (SELECT category_id FROM public.coach_category_assignments WHERE school_id = $1 AND user_id = $${coachParamIdx}))`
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
    if (this.scopedBusiness) {
      const { rows } = await this.pool.query(
        `SELECT DISTINCT user_id, first_name, last_name FROM (
           SELECT user_id, first_name, last_name FROM public.academy_training_staff($1)
           UNION ALL SELECT a.id, a.first_name, a.last_name FROM public.training_sessions t
             CROSS JOIN LATERAL public.academy_training_author(t.id) a WHERE t.school_id=$1
         ) people ORDER BY first_name,last_name,user_id`, [schoolId]);
      return rows.map((row) => ({ user_id: String(row.user_id), name: `${row.first_name} ${row.last_name}` }));
    }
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
    const res = await this.pool.query(`SELECT * FROM ${this.readSchema}.training_sessions WHERE id = $1 LIMIT 1`, [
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

  public async trainingDeletion(id: string, actorId: string, request: DeletionRequest): Promise<DeletionResult> {
    const { rows } = await this.pool.query(
      'SELECT public.academy_controlled_training_delete($1,$2,$3,$4,$5) AS result',
      [id, request.preview, request.revision, request.reason, this.scopedBusiness ? null : actorId]
    );
    return rows[0].result;
  }

  private rosterProjection(alias: 't' | 'fact', subject?: number) {
    return `(SELECT ARRAY(SELECT m.player_id FROM ${this.readSchema}.training_roster_members m
      WHERE m.training_id = r.training_id AND m.version = r.version
        ${subject ? `AND m.player_id = $${subject}::uuid` : ''})
      FROM ${this.readSchema}.training_roster_revisions r WHERE r.training_id = ${alias}.id
      ORDER BY r.version DESC LIMIT 1) AS confirmed_roster`;
  }

  private async rosterRevisions(db: QueryableDb, training: TrainingSession): Promise<TrainingRosterRevision[]> {
    const { rows } = await db.query(
      `SELECT r.version, r.confirmed_by, r.confirmed_at, r.reason,
         ARRAY(SELECT player_id FROM public.training_roster_members m
           WHERE m.training_id = r.training_id AND m.version = r.version ORDER BY m.player_id) AS player_ids
       FROM public.training_roster_revisions r
       WHERE r.training_id = $1 AND r.school_id = $2 AND r.category_id = $3 AND r.season_id = $4
       ORDER BY r.version DESC`, [training.id, training.school_id, training.category_id, training.season_id]);
    return rows.map((row) => ({ version: Number(row.version), playerIds: row.player_ids as string[],
      confirmedBy: String(row.confirmed_by), confirmedAt: toIso(row.confirmed_at), reason: row.reason ? String(row.reason) : null }));
  }

  public listTrainingRosterRevisions(training: TrainingSession) {
    return this.rosterRevisions(this.pool, training);
  }

  private async rosterEvidence(db: QueryableDb, training: TrainingSession): Promise<string[]> {
    if (this.scopedBusiness) {
      const { rows } = await db.query<{ player_id: string }>('SELECT * FROM public.academy_training_evidence($1)', [training.id]);
      return rows.map((row) => row.player_id);
    }
    const { rows } = await db.query(
      `SELECT player_id FROM public.attendance_records WHERE training_session_id = $1 AND school_id = $2
       UNION SELECT player_id FROM public.player_evaluations WHERE training_id = $1 AND school_id = $2
       UNION SELECT player_id FROM public.event_discipline WHERE event_type = 'training' AND event_id = $1 AND school_id = $2`,
      [training.id, training.school_id]);
    return rows.map((row) => String(row.player_id));
  }

  public trainingRosterEvidence(training: TrainingSession) {
    return this.rosterEvidence(this.pool, training);
  }

  public async saveTrainingRoster(training: TrainingSession, revision: TrainingRosterRevision) {
    if (this.scopedBusiness) {
      const { rows } = await this.pool.query(
        'SELECT public.academy_confirm_training_roster($1,$2,$3,$4) AS saved',
        [training.id, revision.version, revision.playerIds, revision.reason],
      );
      if (!rows[0].saved) throw new RepositoryError(403, 'A selected player is outside your school or assigned categories');
      return;
    }
    await this.transaction(async (db) => {
      const { rows } = await db.query(
        'SELECT id FROM public.training_sessions WHERE id = $1 AND school_id = $2 AND category_id = $3 AND season_id = $4 AND session_date = $5::date AND status <> \'cancelled\' FOR UPDATE',
        [training.id, training.school_id, training.category_id, training.season_id, training.session_date]);
      if (!rows.length) throw new RepositoryError(409, 'Training changed; reload before confirming');
      const [current] = await this.rosterRevisions(db, training);
      if ((current?.version ?? 0) + 1 !== revision.version) throw new RepositoryError(409, 'Roster changed; reload before confirming');
      const actor = (await db.query(
        "SELECT role FROM public.users WHERE id = $1 AND school_id = $2 AND active AND role IN ('SCHOOL_ADMIN', 'HEAD_COACH') FOR SHARE",
        [revision.confirmedBy, training.school_id])).rows[0];
      if (!actor) throw new RepositoryError(403, 'Roster confirmation is forbidden');
      const retained = new Set(current?.playerIds);
      const additions = revision.playerIds.filter((id) => !retained.has(id));
      const addedPlayers = (await db.query(
        'SELECT category_id FROM public.players WHERE school_id = $1 AND id = ANY($2::uuid[]) FOR SHARE',
        [training.school_id, additions])).rows;
      if (addedPlayers.length !== additions.length) throw new RepositoryError(403, 'Selected player is unavailable');
      if (actor.role === UserRole.HEAD_COACH) {
        const categories = [...new Set([training.category_id, ...addedPlayers.map((row) => String(row.category_id))])];
        const assigned = (await db.query(
          'SELECT category_id FROM public.coach_category_assignments WHERE user_id = $1 AND school_id = $2 AND category_id = ANY($3::uuid[]) FOR SHARE',
          [revision.confirmedBy, training.school_id, categories])).rows;
        if (new Set(assigned.map((row) => String(row.category_id))).size !== categories.length) {
          throw new RepositoryError(403, 'A selected category is no longer assigned');
        }
      }
      const selected = new Set(revision.playerIds);
      if ((await this.rosterEvidence(db, training)).some((id) => !selected.has(id))) {
        throw new RepositoryError(409, 'Resolve existing player records before excluding them from the roster');
      }
      await db.query(
        `INSERT INTO public.training_roster_revisions (training_id, school_id, category_id, season_id, version, confirmed_by, confirmed_at, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [training.id, training.school_id, training.category_id, training.season_id, revision.version,
          revision.confirmedBy, revision.confirmedAt, revision.reason]);
      await db.query(
        `INSERT INTO public.training_roster_members (training_id, version, school_id, player_id)
         SELECT $1,$2,$3, player_id FROM unnest($4::uuid[]) AS player_id`,
        [training.id, revision.version, training.school_id, revision.playerIds]);
    });
  }

  public async getTrainingAttendanceMembership(training: TrainingSession): Promise<AttendanceMembership> {
    const result = await this.pool.query(
      `WITH members AS (
         SELECT school_id, category_id, season_id, player_id, valid_from, valid_to
         FROM public.player_category_history
         WHERE school_id = $1 AND category_id = $2 AND season_id = $3
       )
       SELECT ARRAY(SELECT row_to_json(h) FROM members h) AS history,
              ARRAY(SELECT row_to_json(p) FROM (
                ${this.scopedBusiness
                  ? 'SELECT id, category_id, joined_date, status FROM public.academy_training_participants($4,true)'
                  : `SELECT id, category_id, joined_date, status FROM public.players
                     WHERE school_id = $1 AND (category_id = $2 OR id IN (SELECT player_id FROM members))`}
              ) p) AS players`, [training.school_id, training.category_id, training.season_id,
      ...(this.scopedBusiness ? [training.id] : [])]);
    return result.rows[0] as AttendanceMembership;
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
    return this.transaction(async (client) => {
      if (this.scopedBusiness && !(await client.query(
        'SELECT public.academy_lock_training($1,false) AS locked', [trainingId],
      )).rows[0]?.locked) return null;
      const trRes = await client.query(
        `SELECT * FROM public.training_sessions WHERE id = $1 LIMIT 1${this.scopedBusiness ? '' : ' FOR UPDATE'}`, [trainingId],
      );
      if (!trRes.rows[0]) return null;
      let training = mapTraining(trRes.rows[0]);

      const [confirmed] = await this.rosterRevisions(client, training);
      if (confirmed && input.entries.some((entry) => !confirmed.playerIds.includes(entry.player_id))) {
        throw new RepositoryError(409, 'Attendance player is outside the confirmed roster');
      }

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
        if (this.scopedBusiness) {
          if (!(await client.query('SELECT public.academy_training_complete($1) AS completed', [training.id])).rows[0]?.completed) {
            throw new RepositoryError(409, 'Training changed before completion');
          }
          training = (await this.getTrainingById(training.id))!;
        } else {
          const updRes = await client.query(
            `UPDATE public.training_sessions
             SET status = 'completed', updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [training.id]
          );
          training = mapTraining(updRes.rows[0]);
        }
      }

      const [detailedList, roster] = await Promise.all([
        this.hydrateTrainingsWithDetails(client, [training]),
        this.getTrainingAttendanceRosterTx(client, training),
      ]);
      return { training: detailedList[0], roster };
    });
  }

  private async individualDisplayDetails(db: QueryableDb, ids: string[], resource: 'evaluation' | 'plan') {
    const { rows } = await db.query<{
      id: string; first_name: string; last_name: string; position: PlayerPosition; author_name: string;
    }>('SELECT * FROM public.academy_individual_identities($1,$2)', [ids, resource]);
    return new Map(rows.map(({ id, first_name, last_name, position, author_name }) => [id, {
      player_first_name: first_name, player_last_name: last_name, player_position: position, author_name,
    }]));
  }

  private async hydrateEvaluationsWithDetails(
    db: QueryableDb,
    evals: PlayerEvaluation[]
  ): Promise<PlayerEvaluationWithDetails[]> {
    if (evals.length === 0) return [];
    if (this.parentContext) {
      return Promise.all(evals.map(async (record) => {
        const [player, category, season] = await Promise.all([
          this.getPlayerById(record.player_id), this.getCategoryById(record.category_id), this.getSeasonById(record.season_id),
        ]);
        return { ...record, player_first_name: player?.first_name ?? '', player_last_name: player?.last_name ?? '',
          player_position: player?.position ?? PlayerPosition.MF, category_name: category?.name ?? '',
          season_name: season?.name ?? '', evaluator_name: '' };
      }));
    }
    if (this.scopedBusiness) {
      const [identities, categories, seasons] = await Promise.all([
        this.individualDisplayDetails(db, evals.map((row) => row.id), 'evaluation'),
        db.query<{ id: string; name: string }>('SELECT id, name FROM public.categories WHERE id = ANY($1::uuid[])',
          [[...new Set(evals.map((row) => row.category_id))]]),
        db.query<{ id: string; name: string }>('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])',
          [[...new Set(evals.map((row) => row.season_id))]]),
      ]);
      const categoryNames = new Map(categories.rows.map((row) => [row.id, row.name]));
      const seasonNames = new Map(seasons.rows.map((row) => [row.id, row.name]));
      return evals.flatMap((ev) => {
        const identity = identities.get(ev.id);
        if (!identity) return [];
        const { author_name: evaluator_name, ...player } = identity;
        return [{ ...ev, ...player, evaluator_name, category_name: categoryNames.get(ev.category_id) ?? '',
          season_name: seasonNames.get(ev.season_id) ?? '' }];
      });
    }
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
    const result = await this.pool.query(`SELECT * FROM ${this.readSchema}.scoring_rule_versions WHERE school_id = $1 ORDER BY effective_on`, [schoolId]);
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
      `SELECT * FROM ${this.readSchema}.event_discipline WHERE school_id = $1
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

  private async withTournamentRatings(rows: PlayerEvaluationWithDetails[], school: string,
    filters: { playerId?: string; seasonId?: string; categoryId?: string; trainingId?: string; assignedCatIds?: Set<string> | null }) {
    if (filters.trainingId) return rows;
    const events = await this.readTournaments(this.pool,
      'school_id=$1 AND teams IS NOT NULL AND ($2::uuid[] IS NULL OR category_id=ANY($2))',
      [school, filters.assignedCatIds ? [...filters.assignedCatIds] : null], filters.playerId);
    const ratings = tournamentRatings(events.filter(t => (!filters.categoryId || t.category_id === filters.categoryId) &&
      (!filters.seasonId || t.season_id === filters.seasonId)));
    if (!ratings.length) return rows;
    const schema = this.readSchema;
    const { rows: names } = await this.pool.query(`SELECT p.id, p.first_name, p.last_name, p.position,
      c.id category_id, c.name category_name, s.name season_name
      FROM unnest($2::uuid[], $3::uuid[]) AS r(player_id,category_id)
      JOIN ${schema}.players p ON p.id=r.player_id AND p.school_id=$1
      JOIN ${schema}.categories c ON c.id=r.category_id AND c.school_id=$1
      JOIN ${schema}.seasons s ON s.id=c.season_id AND s.school_id=$1`,
    [school, ratings.map(r => r.player_id), ratings.map(r => r.category_id)]);
    const identities = new Map(names.map(row => [row.id + ':' + row.category_id, row]));
    return [...rows, ...ratings.map(r => {
      const row = identities.get(r.player_id + ':' + r.category_id);
      return { ...r, player_first_name: row?.first_name ?? '', player_last_name: row?.last_name ?? '',
        player_position: row?.position ?? PlayerPosition.MF, category_name: row?.category_name ?? '',
        season_name: row?.season_name ?? '', evaluator_name: '' };
    })].sort((a,b) => b.evaluation_date.localeCompare(a.evaluation_date));
  }

  public async listPlayerEvaluations(
    playerId: string,
    schoolId: string
  ): Promise<PlayerEvaluationWithDetails[]> {
    if (!isUuid(playerId) || !isUuid(schoolId)) return [];
    const res = await this.pool.query(
      `SELECT * FROM ${this.readSchema}.player_evaluations
       WHERE player_id = $1 AND school_id = $2
       ORDER BY evaluation_date DESC`,
      [playerId, schoolId]
    );
    const hydrated = await this.hydrateEvaluationsWithDetails(this.pool, res.rows.map(mapEvaluation));
    if (!this.parentContext) return this.withTournamentRatings(hydrated, schoolId, { playerId });
    const names = new Map(res.rows.map((row) => [row.id, String(row.evaluator_name ?? '')]));
    return this.withTournamentRatings(hydrated.map((row) => ({ ...row, evaluator_name: names.get(row.id) ?? '' })), schoolId, { playerId });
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
    return this.withTournamentRatings(await this.hydrateEvaluationsWithDetails(this.pool, res.rows.map(mapEvaluation)), schoolId, filters);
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
         remark_tags, overall_rating, strengths, improvement_areas, notes, is_demo, training_id, rating_scale
         , match_id, tournament_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::text[], $16, $17, $18, $19, FALSE, $20, 10
         , $21, $22)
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
        input.training_id ?? null,
        input.match_id ?? null, input.tournament_id ?? null,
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
    return this.transaction(async (client) => {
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
    if (this.parentContext) {
      return Promise.all(plans.map(async (record) => {
        const [player, category, season] = await Promise.all([
          this.getPlayerById(record.player_id), this.getCategoryById(record.category_id), this.getSeasonById(record.season_id),
        ]);
        return { ...record, player_first_name: player?.first_name ?? '', player_last_name: player?.last_name ?? '',
          player_position: player?.position ?? PlayerPosition.MF, category_name: category?.name ?? '',
          season_name: season?.name ?? '', created_by_name: '' };
      }));
    }
    if (this.scopedBusiness) {
      const [identities, categories, seasons] = await Promise.all([
        this.individualDisplayDetails(db, plans.map((row) => row.id), 'plan'),
        db.query<{ id: string; name: string }>('SELECT id, name FROM public.categories WHERE id = ANY($1::uuid[])',
          [[...new Set(plans.map((row) => row.category_id))]]),
        db.query<{ id: string; name: string }>('SELECT id, name FROM public.seasons WHERE id = ANY($1::uuid[])',
          [[...new Set(plans.map((row) => row.season_id))]]),
      ]);
      const categoryNames = new Map(categories.rows.map((row) => [row.id, row.name]));
      const seasonNames = new Map(seasons.rows.map((row) => [row.id, row.name]));
      return plans.flatMap((plan) => {
        const identity = identities.get(plan.id);
        if (!identity) return [];
        const { author_name: created_by_name, ...player } = identity;
        return [{ ...plan, ...player, created_by_name, category_name: categoryNames.get(plan.category_id) ?? '',
          season_name: seasonNames.get(plan.season_id) ?? '' }];
      });
    }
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
      `SELECT * FROM ${this.readSchema}.development_plans
       WHERE player_id = $1 AND school_id = $2
       ORDER BY created_at DESC`,
      [playerId, schoolId]
    );
    const hydrated = await this.hydrateDevelopmentPlansWithDetails(this.pool, res.rows.map(mapDevelopmentPlan));
    if (!this.parentContext) return hydrated;
    const names = new Map(res.rows.map((row) => [row.id, String(row.created_by_name ?? '')]));
    return hydrated.map((row) => ({ ...row, created_by_name: names.get(row.id) ?? '' }));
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
      conditions.push(`dp.category_id = ANY(${arrParam})`);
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
    return this.transaction(async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM public.development_plans WHERE id = $1 FOR UPDATE',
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

  public async getCompetitionPlayer(kind: 'match' | 'tournament', event: string, player: string) {
    if (!isUuid(event) || !isUuid(player)) return null;
    const { rows: [value] } = await this.pool.query<
      Pick<Player, 'id' | 'school_id' | 'first_name' | 'last_name'> & { category_id: string | null }
    >('SELECT * FROM public.academy_competition_player($1,$2,$3)', [kind, event, player]);
    return value ?? null;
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
       FROM ${this.readSchema}.match_appearances ma
       JOIN ${this.readSchema}.matches m ON m.id = ma.match_id AND m.school_id = ma.school_id
       LEFT JOIN ${this.readSchema}.categories c ON c.id = ma.category_id
       LEFT JOIN ${this.readSchema}.seasons s ON s.id = ma.season_id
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
      this.scopedBusiness ? db.query('SELECT * FROM public.academy_match_roster($1)', [match.id]) : db.query(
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
      this.scopedBusiness ? db.query(
        'SELECT DISTINCT a.* FROM unnest($1::uuid[]) m(id) CROSS JOIN LATERAL public.academy_match_author(m.id) a',
        [matches.map((m) => m.id)],
      ) : db.query('SELECT id, first_name, last_name FROM public.users WHERE id = ANY($1::uuid[])', [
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

  private async readTournaments(db: QueryableDb, where: string, values: unknown[], playerId?: string): Promise<Tournament[]> {
    const result = await db.query(
      `SELECT t.*, (SELECT jsonb_agg(jsonb_build_object('player_id',p.player_id,'team_id',p.team_id,
         'invited',p.invited,'played',p.played,'rating',p.rating) ORDER BY p.player_id)
         FROM ${this.readSchema}.tournament_players p WHERE p.tournament_id=t.id AND p.team_id IS NOT NULL
         ${playerId ? `AND p.player_id = $${values.length + 1}::uuid` : ''}) AS members,
         ARRAY(SELECT player_id FROM ${this.readSchema}.tournament_players p
        WHERE p.invited AND p.tournament_id = t.id ${playerId ? `AND p.player_id = $${values.length + 1}::uuid` : ''} ORDER BY player_id) AS player_ids
       FROM ${this.readSchema}.tournaments t WHERE ${where} ORDER BY start_date DESC, name`, playerId ? [...values, playerId] : values
    );
    return result.rows.map((row) => ({
      ...row,
      members: row.members ?? [],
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
    return this.transaction(async (db) => {
      const saved = await db.query(`INSERT INTO public.tournaments (
        id, school_id, category_id, season_id, name, organizer, location, start_date, end_date,
        participant_count, duration_minutes, placement, status, notes, teams, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, organizer = EXCLUDED.organizer, location = EXCLUDED.location,
        start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
        participant_count = EXCLUDED.participant_count, duration_minutes = EXCLUDED.duration_minutes,
        placement = EXCLUDED.placement, status = EXCLUDED.status, notes = EXCLUDED.notes,
        teams = EXCLUDED.teams, revision = EXCLUDED.revision
      WHERE tournaments.school_id = EXCLUDED.school_id AND tournaments.category_id = EXCLUDED.category_id
        AND ((tournaments.teams IS NULL AND EXCLUDED.teams IS NULL)
          OR (tournaments.teams IS NOT NULL AND tournaments.revision = EXCLUDED.revision - 1))`,
      [t.id, t.school_id, t.category_id, t.season_id, t.name, t.organizer, t.location,
        t.start_date, t.end_date, t.participant_count, t.duration_minutes, t.placement, t.status, t.notes,
        JSON.stringify(t.teams) ?? null, t.revision ?? 0]);
      if (!saved.rowCount) throw new RepositoryError(409, 'Tournament changed; reload and try again');
      if (t.members && t.teams) {
        const params = [t.id, t.school_id, t.category_id, t.season_id, JSON.stringify(t.members)];
        const rows = 'jsonb_to_recordset($5::jsonb) AS r(player_id uuid,team_id text,invited boolean,played boolean,rating smallint)';
        await db.query('DELETE FROM public.tournament_players WHERE tournament_id=$1 AND NOT (player_id=ANY($2::uuid[]))',
          [t.id, t.members.map(m => m.player_id)]);
        await db.query(`WITH roster AS (SELECT * FROM ${rows}),
          changed AS (UPDATE public.tournament_players p SET team_id=r.team_id, invited=r.invited,
            played=r.played, rating=r.rating FROM roster r WHERE p.tournament_id=$1 AND p.player_id=r.player_id
            RETURNING p.player_id)
          INSERT INTO public.tournament_players(tournament_id,school_id,category_id,season_id,player_id,team_id,invited,played,rating)
          SELECT $1,$2,$3,$4,r.* FROM roster r WHERE NOT EXISTS (SELECT FROM changed c WHERE c.player_id=r.player_id)`, params);
        return t;
      }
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
    const res = await this.pool.query(`SELECT * FROM ${this.readSchema}.matches WHERE id = $1 LIMIT 1`, [matchId]);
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
    return this.transaction(async (client) => {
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

  public async getAnalyticsOverview(schoolId: string, scope: AnalyticsScope): Promise<AnalyticsOverview> {
    return buildAnalyticsOverview(schoolId, scope, await this.getAnalyticsData(schoolId, scope));
  }

  public async getAnalyticsData(schoolId: string, scope: AnalyticsScope): Promise<AnalyticsData> {
    const [seasons, categoryRows] = await Promise.all([
      this.listSeasons(schoolId),
      this.pool.query(
        `SELECT * FROM ${this.readSchema}.categories WHERE school_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2))`,
        [schoolId, scope.assignedCatIds ? [...scope.assignedCatIds] : null]
      ),
    ]);
    const categories = analyticsCategories(categoryRows.rows.map(mapCategory), schoolId, scope);
    const categoryIds = categories.map((item) => item.id);
    const seasonIds = [...new Set(categories.map((item) => item.season_id))];
    const childId = scope.parentReport ? scope.playerId : undefined;
    if (this.parentContext && !childId) throw new RepositoryError(403, 'Child scope is required');
    const scopedRows = (table: string, perPlayer = false) => {
      const args: unknown[] = [schoolId, categoryIds, seasonIds];
      const rosterSubject = this.scopedBusiness && childId && table === 'training_sessions' ? args.push(childId) : undefined;
      const byChild = perPlayer && childId ? ` AND player_id = $${args.push(childId)}::uuid` : '';
      return this.pool.query(
        `SELECT ${this.scopedBusiness && !this.parentContext && table === 'semester_baselines'
          ? `fact.school_id,fact.season_id,fact.kind,fact.player_id,fact.category_id,fact.training_id,fact.evaluation_id,fact.training_date,fact.technical_rating,fact.tactical_rating,fact.physical_rating,fact.mental_rating,fact.overall_rating,fact.sport_adjustment,'[]'::jsonb AS history`
          : 'fact.*'}${table === 'training_sessions' ? ', ' + this.rosterProjection('fact', rosterSubject) : ''} FROM ${this.readSchema}.${table} fact WHERE school_id = $1 AND category_id = ANY($2::uuid[]) AND season_id = ANY($3::uuid[])
         AND EXISTS (SELECT 1 FROM ${this.readSchema}.categories c WHERE c.id = fact.category_id AND c.season_id = fact.season_id AND c.school_id = $1)${byChild}`,
        args
      );
    };
    const [history, trainings, attendance, matches, appearances, evaluations, plans, discipline, baselines, periodic, tournaments, semesters, rules] =
      await Promise.all([
        scopedRows('player_category_history', true), scopedRows('training_sessions'), scopedRows('attendance_records', true),
        scopedRows('matches'), scopedRows('match_appearances', true), scopedRows('player_evaluations', true),
        childId ? { rows: [] } : scopedRows('development_plans'), scopedRows('event_discipline', true), scopedRows('semester_baselines', true),
        scopedRows('periodic_player_evaluations', true),
        childId ? this.readTournaments(this.pool, 'school_id = $1 AND category_id = ANY($2::uuid[])', [schoolId, categoryIds], childId)
          : this.readTournaments(this.pool, `school_id = $1 AND category_id = ANY($2::uuid[]) AND season_id = ANY($3::uuid[])
          AND EXISTS (SELECT 1 FROM ${this.readSchema}.categories c WHERE c.id = t.category_id AND c.season_id = t.season_id AND c.school_id = $1)`, [schoolId, categoryIds, seasonIds]),
        this.pool.query(`SELECT * FROM ${this.readSchema}.season_semesters WHERE school_id = $1 AND season_id = ANY($2::uuid[])`,
          [schoolId, seasonIds]),
        this.listScoringRules(schoolId),
      ]);
    const playerIds = [...new Set([...tournaments.flatMap(t => t.player_ids), ...([history, attendance, appearances, evaluations, plans, discipline, baselines, periodic]
      .flatMap(({ rows }) => rows.map((row) => String(row.player_id)))), ...trainings.rows.flatMap((row) => (row.confirmed_roster ?? []) as string[])])];
    const players = this.parentContext
      ? await this.pool.query('SELECT * FROM academy_parent.players WHERE school_id=$1 AND id=$2', [schoolId, childId])
      : this.scopedBusiness
      ? await this.pool.query('SELECT * FROM public.academy_reporting_players($1,$2,$3) WHERE ($4::uuid IS NULL OR id=$4)',
          [schoolId, categoryIds, playerIds, childId ?? null])
      : await this.pool.query(
      childId ? 'SELECT * FROM public.players WHERE school_id = $1 AND id = $2'
        : 'SELECT * FROM public.players WHERE school_id = $1 AND (category_id = ANY($2::uuid[]) OR id = ANY($3::uuid[]))',
      childId ? [schoolId, childId] : [schoolId, categoryIds, playerIds]
    );
    return {
      seasons, categories, players: players.rows.map(mapPlayer),
      history: history.rows.map((row) => ({
        school_id: String(row.school_id), season_id: String(row.season_id), category_id: String(row.category_id),
        player_id: String(row.player_id), valid_from: toDateStr(row.valid_from), valid_to: row.valid_to ? toDateStr(row.valid_to) : null,
      })),
      trainings: trainings.rows.map((row) => ({ ...mapTraining(row), confirmed_roster: (row.confirmed_roster ?? undefined) as string[] | undefined })), attendance: attendance.rows.map(rawAttendance),
      matches: matches.rows.map(mapMatch), appearances: appearances.rows.map(mapMatchAppearance),
      evaluations: evaluations.rows.map(rawEvaluation), plans: plans.rows.map(mapDevelopmentPlan),
      tournaments,
      semesters: semesters.rows.map((row) => ({ ...row, start_date: toDateStr(row.start_date), end_date: toDateStr(row.end_date) } as SeasonSemester)),
      baselines: baselines.rows.map((row) => this.mapSemesterBaseline(row)),
      periodic: periodic.rows.map((row) => this.mapPeriodicAssessment(row)),
      rules, discipline: discipline.rows.map((row) => this.mapDiscipline(row)),
    };
  }

  public async getDashboardCategories(schoolId: string, assignments: Set<string> | null) {
    const result = await this.pool.query(
      'SELECT * FROM public.categories WHERE school_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2))',
      [schoolId, assignments ? [...assignments] : null]);
    return result.rows.map(mapCategory);
  }

  public async countDashboardCoaches(schoolId: string, categoryIds: Set<string>, assignedOnly: boolean) {
    const result = await this.pool.query(
      this.scopedBusiness ? 'SELECT public.academy_dashboard_coaches($1,$2,$3) AS count' :
      `SELECT COUNT(*)::int AS count FROM public.users u WHERE u.school_id = $1 AND u.active
       AND u.role IN ('HEAD_COACH', 'ASSISTANT_COACH') AND (NOT $3::boolean OR EXISTS (
         SELECT 1 FROM public.coach_category_assignments a WHERE a.school_id = $1 AND a.user_id = u.id AND a.category_id = ANY($2::uuid[])
       ))`, [schoolId, [...categoryIds], assignedOnly]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async getDashboardGlobal(from: string, to: string): Promise<DashboardGlobal> {
    const result = await this.pool.query(
      this.scopedBusiness ? 'SELECT * FROM public.academy_dashboard_aggregate($1,$2)' :
      `SELECT
         (SELECT json_build_object('total', COUNT(*), 'active', COUNT(*) FILTER (WHERE active),
           'inactive', COUNT(*) FILTER (WHERE NOT active), 'registered', COUNT(*) FILTER
           (WHERE (created_at AT TIME ZONE 'Europe/Zagreb')::date BETWEEN $1::date AND $2::date)) FROM public.schools) AS schools,
         (SELECT json_build_object('active', COUNT(*) FILTER (WHERE active), 'inactive', COUNT(*) FILTER (WHERE NOT active),
           'registered', COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/Zagreb')::date BETWEEN $1::date AND $2::date),
           'byRole', (SELECT COALESCE(json_object_agg(role, count), '{}'::json) FROM
             (SELECT role, COUNT(*) AS count FROM public.users GROUP BY role) AS roles)) FROM public.users) AS users,
         (SELECT COUNT(*)::int FROM public.players WHERE status = 'active') AS "activePlayers",
         (SELECT COUNT(*)::int FROM public.users WHERE active AND role IN ('HEAD_COACH', 'ASSISTANT_COACH')) AS "activeCoaches",
         (SELECT COUNT(*)::int FROM public.categories) AS categories,
         (SELECT COUNT(*)::int FROM public.training_sessions WHERE status = 'completed' AND session_date BETWEEN $1::date AND $2::date) AS "completedTrainings",
         (SELECT COUNT(*)::int FROM public.matches WHERE status = 'completed' AND match_date BETWEEN $1::date AND $2::date) AS "completedMatches"`,
      [from, to]);
    return result.rows[0] as DashboardGlobal;
  }

  public async getDashboardOperations(schoolId: string, categories: Category[], today: string, through: string, calendarOnly = false): Promise<DashboardOperationsData> {
    if (!categories.length) return emptyDashboardOperations();
    // Every fact joins the authorized category and its own season before projection.
    const scope = (alias: string) => `JOIN scope s ON s.id = ${alias}.category_id AND s.season_id = ${alias}.season_id
      WHERE ${alias}.school_id = $1`;
    const result = await this.pool.query(
      `WITH scope AS (
        SELECT c.id, c.season_id FROM public.categories c JOIN public.seasons season
          ON season.id = c.season_id AND season.school_id = c.school_id
        WHERE c.school_id = $1 AND c.id = ANY($2::uuid[]) AND season.end_date >= $3::date
      ), training AS (
        SELECT t.id, t.school_id, t.category_id, t.season_id, t.title, t.session_date, t.start_time, t.end_time, t.location, t.status, t.unavailable_records, ${this.rosterProjection('t')}
        FROM public.training_sessions t ${scope('t')} AND t.session_date <= $4::date AND (NOT $5::boolean OR t.session_date >= $3::date)
      ), matches AS (
        SELECT m.id, m.category_id, m.season_id, m.opponent, m.match_date, m.kickoff_time, m.location, m.status,
          m.tournament_id, m.goals_for, m.goals_against, m.penalties_for, m.penalties_against, m.unavailable_records
        FROM public.matches m ${scope('m')} AND m.match_date <= $4::date AND (NOT $5::boolean OR m.match_date >= $3::date)
      ), tournaments AS (
        SELECT t.id, t.category_id, t.season_id, t.name, t.location, t.start_date, t.end_date, t.status,
          t.unavailable_records, t.teams,
          ARRAY(SELECT json_build_object('player_id',p.player_id,'team_id',p.team_id,'invited',p.invited,
            'played',p.played,'rating',p.rating) FROM public.tournament_players p
            WHERE NOT $5::boolean AND p.school_id=t.school_id AND p.category_id=t.category_id
              AND p.season_id=t.season_id AND p.tournament_id=t.id AND p.team_id IS NOT NULL AND p.played) AS members
        FROM public.tournaments t ${scope('t')} AND t.start_date <= $4::date
      ), membership AS (
        SELECT h.school_id, h.player_id, h.category_id, h.season_id, h.valid_from, h.valid_to
        FROM public.player_category_history h ${scope('h')}
      ), attendance AS (
        SELECT a.training_session_id, a.player_id, a.category_id, a.season_id, a.status, a.training_rating
        FROM public.attendance_records a
        JOIN training t ON t.id = a.training_session_id AND t.category_id = a.category_id AND t.season_id = a.season_id
        WHERE a.school_id = $1 AND t.status = 'completed' AND t.session_date <= $3::date
      )
      SELECT
        ARRAY(SELECT row_to_json(t) FROM training t) AS trainings,
        ARRAY(SELECT row_to_json(m) FROM matches m) AS matches,
        ARRAY(SELECT row_to_json(t) FROM tournaments t) AS tournaments,
        ARRAY(SELECT row_to_json(h) FROM membership h) AS history,
        ARRAY(SELECT row_to_json(p) FROM (
          SELECT id, category_id, joined_date, status FROM
          ${this.scopedBusiness
            ? `public.academy_reporting_players($1,ARRAY(SELECT id FROM scope),
                ARRAY(SELECT player_id FROM membership UNION SELECT player_id FROM attendance
                  UNION SELECT unnest(confirmed_roster) FROM training))`
            : `public.players WHERE school_id = $1 AND (category_id IN (SELECT id FROM scope)
                OR id IN (SELECT player_id FROM membership UNION SELECT player_id FROM attendance))`}
        ) p) AS players,
        ARRAY(SELECT row_to_json(a) FROM attendance a) AS attendance,
        ARRAY(SELECT row_to_json(a) FROM (
          SELECT a.match_id, a.player_id, a.category_id, a.season_id, a.played
          FROM public.match_appearances a
          JOIN matches m ON m.id = a.match_id AND m.category_id = a.category_id AND m.season_id = a.season_id
          WHERE NOT $5::boolean AND a.school_id = $1 AND a.played AND m.tournament_id IS NOT NULL AND m.match_date <= $3::date
        ) a) AS appearances,
        ARRAY(SELECT row_to_json(e) FROM (
          SELECT e.training_id, e.match_id, e.tournament_id, e.player_id, e.category_id, e.season_id
          FROM public.player_evaluations e ${scope('e')} AND NOT $5::boolean AND (
            e.training_id IN (SELECT id FROM training WHERE status = 'completed' AND session_date <= $3::date)
            OR e.tournament_id IN (SELECT id FROM tournaments WHERE status = 'completed' AND end_date <= $3::date))
        ) e) AS evaluations,
        ARRAY(SELECT row_to_json(p) FROM (
          SELECT p.id, p.title, p.player_id, p.category_id, p.season_id, p.target_date, p.status, p.progress_percent
          FROM public.development_plans p ${scope('p')} AND p.status = 'active' AND p.progress_percent < 100
            AND p.target_date <= GREATEST($4::date, $3::date + 7)
        ) p) AS plans,
        ARRAY(SELECT row_to_json(sem) FROM public.season_semesters sem
          WHERE sem.school_id = $1 AND sem.season_id IN (SELECT season_id FROM scope)) AS semesters,
        ARRAY(SELECT row_to_json(b) FROM (
          SELECT b.player_id, b.category_id, b.season_id, b.kind FROM public.semester_baselines b ${scope('b')} AND NOT $5::boolean
        ) b) AS baselines,
        ARRAY(SELECT row_to_json(p) FROM (
          SELECT p.player_id, p.category_id, p.season_id, p.semester_kind, p.kind, p.period_start, p.period_end
          FROM public.periodic_player_evaluations p ${scope('p')} AND
            (p.kind = 'final' OR (p.kind = 'periodic' AND p.period_end >= $3::date))
        ) p) AS periodic,
        ARRAY(SELECT row_to_json(d) FROM (
          SELECT d.event_id, d.event_type, d.player_id, d.category_id, d.season_id, d.status, d.expected
          FROM public.event_discipline d
          JOIN training t ON t.id = d.event_id AND t.category_id = d.category_id AND t.season_id = d.season_id
          WHERE d.school_id = $1 AND d.event_type = 'training' AND t.status = 'completed' AND t.session_date <= $3::date
        ) d) AS discipline,
        ARRAY(SELECT row_to_json(f) FROM (
          SELECT f.category_id, f.frequency FROM public.category_evaluation_frequency f ${scope('f')}
        ) f) AS frequencies`,
      [schoolId, categories.map((item) => item.id), today, through, calendarOnly]);
    const { frequencies, ...facts } = result.rows[0] as Omit<DashboardOperationsData, 'categories' | 'frequencies'> & {
      frequencies: { category_id: string; frequency: EvaluationFrequency }[];
    };
    return { ...facts, categories, frequencies: new Map(frequencies.map((item) => [item.category_id, item.frequency])) };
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
    const attRate = percentage(attPresent + attLate, attTotal);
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
    if (this.parentContext) {
      const ids = await this.getLinkedPlayerIdsForParent(parentUserId, schoolId);
      const { rows } = await this.pool.query(
        'SELECT * FROM academy_parent.players WHERE school_id=$1 AND id=ANY($2::uuid[]) ORDER BY last_name,first_name,id',
        [schoolId, [...ids]],
      );
      const detailed = await this.hydratePlayersWithDetails(this.pool, rows.map(mapPlayer));
      return Promise.all(detailed.map((player) => this.buildParentChildProfile(player)));
    }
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
