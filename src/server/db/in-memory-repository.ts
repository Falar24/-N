import { createHash } from 'node:crypto';
import type { DeletionRequest, DeletionResult } from '../../shared/training-deletion.ts';
import { tournamentRatings } from '../tournament-ratings.ts';
import type { TrainingRosterRevision } from '../../shared/training-roster.ts';
import type { AttendanceMembership } from '../training-attendance-coverage.ts';
import { legacyStaffDashboard } from '../dashboard.ts';
import type { DashboardGlobal, DashboardScopeQuery } from '../../shared/dashboard.ts';
import { getTodayInZagreb } from '../../shared/training-dates.ts';
import type { AnalyticsData } from '../analytics.ts';
import { emptyDashboardOperations, type DashboardOperationsData } from '../dashboard-operations-data.ts';
import type { AnalyticsScope } from '../../shared/analytics.ts';
import { analyticsCategories, buildAnalyticsOverview } from '../analytics.ts';
import { abilityMean, type EvaluationFrequency, type PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import type { PeriodicAssessmentFilters } from './repository.ts';
import { pickAbilityRatings, rangesOverlap, semesterOnDate, type BaselineCorrection, type SeasonSemester, type SemesterBaseline, type SemesterKind } from '../../shared/semester.ts';
import { normalizeEvaluation, type EventDiscipline, type ScoringRuleVersion } from '../../shared/scoring.ts';
import type { Tournament } from '../../shared/match-events.ts';
import crypto from 'node:crypto';
import {
  AttendanceStatus,
  CoachAssignmentRole,
  DevelopmentPlanStatus,
  MatchStatus,
  TrainingStatus,
  UserRole,
  type AnalyticsOverview,
  type AttendanceRecord,
  type AttendanceRosterItem,
  type Category,
  type CategoryWithDetails,
  type DashboardSummary,
  type DevelopmentPlan,
  type DevelopmentPlanWithDetails,
  type MatchAppearance,
  type MatchRosterItem,
  type MatchSession,
  type MatchSessionWithDetails,
  type ParentChildProfile,
  type Player,
  type PlayerAttendanceHistoryItem,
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
import type { AcademyDataStore } from './store.ts';

export class InMemoryRepository implements AcademyRepository {
  public readonly storageBackend = 'memory' as const;
  public readonly store: AcademyDataStore;

  constructor(store: AcademyDataStore) {
    this.store = store;
  }

  public async ping(): Promise<boolean> {
    return true;
  }

  public async isTokenRevoked(jti: string): Promise<boolean> {
    return this.store.revokedTokenIds.has(jti);
  }

  public async revokeToken(jti: string): Promise<void> {
    this.store.revokedTokenIds.add(jti);
  }

  public async findUserById(userId: string): Promise<User | null> {
    return this.store.users.get(userId) ?? null;
  }

  public async findUserByEmail(email: string): Promise<User | null> {
    return this.store.findUserByEmail(email) ?? null;
  }

  public async findUserByAuthUserId(authUserId: string): Promise<User | null> {
    for (const user of this.store.users.values()) {
      if (user.auth_user_id === authUserId) {
        return user;
      }
    }
    return null;
  }

  public async linkAuthUserId(userId: string, authUserId: string): Promise<void> {
    const user = this.store.users.get(userId);
    if (!user || user.auth_user_id) return;
    user.auth_user_id = authUserId;
    user.updated_at = new Date().toISOString();
  }

  public async toPublicUser(user: User, includeAssignments = true): Promise<PublicUser> {
    return this.store.toPublicUser(user, includeAssignments);
  }

  public async getAssignedCategoryIdsForCoach(userId: string, schoolId: string): Promise<Set<string>> {
    return this.store.getAssignedCategoryIdsForCoach(userId, schoolId);
  }

  public async getLinkedPlayerIdsForParent(parentUserId: string, schoolId: string): Promise<Set<string>> {
    return this.store.getLinkedPlayerIdsForParent(parentUserId, schoolId);
  }

  public async getDashboardSummary(user: User, scopedSchoolId: string, filters: DashboardScopeQuery = {}): Promise<DashboardSummary> {
    if (user.role === UserRole.SUPERADMIN) {
      const allSchools = Array.from(this.store.schools.values());
      const activeSchools = allSchools.filter((s) => s.active);
      return {
        role: user.role,
        total_schools: allSchools.length,
        active_schools: activeSchools.length,
        total_users: this.store.users.size,
      };
    }

    if (user.role === UserRole.PARENT) {
      const school = this.store.schools.get(scopedSchoolId)!;
      const schoolSeasons = Array.from(this.store.seasons.values()).filter(
        (s) => s.school_id === scopedSchoolId
      );
      const activeSeason = schoolSeasons.find((s) => s.is_current) ?? schoolSeasons[0] ?? null;

      const linkedIds = this.store.getLinkedPlayerIdsForParent(user.id, scopedSchoolId);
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
    return this.store.schools.has(schoolId);
  }

  public async getSchoolById(schoolId: string): Promise<School | null> {
    return this.store.schools.get(schoolId) ?? null;
  }

  public async listSchoolsWithCounts(): Promise<SchoolWithCounts[]> {
    return Array.from(this.store.schools.values()).map((school) => {
      const userCount = Array.from(this.store.users.values()).filter(
        (u) => u.school_id === school.id
      ).length;
      const playerCount = Array.from(this.store.players.values()).filter(
        (p) => p.school_id === school.id
      ).length;
      const categoryCount = Array.from(this.store.categories.values()).filter(
        (c) => c.school_id === school.id
      ).length;
      return {
        ...school,
        user_count: userCount,
        player_count: playerCount,
        category_count: categoryCount,
      };
    });
  }

  public async createSchoolWithDefaults(
    input: CreateSchoolInput
  ): Promise<{ school: School; initial_admin: PublicUser | null }> {
    // Validate email uniqueness upfront so school + season are never left orphaned on conflict
    if (input.initial_admin) {
      const emailNormalized = input.initial_admin.email.trim().toLowerCase();
      if (this.store.findUserByEmail(emailNormalized)) {
        throw new RepositoryError(409, 'Admin email already exists');
      }
    }

    const now = new Date().toISOString();
    const schoolId = crypto.randomUUID();
    const school: School = {
      id: schoolId,
      name: input.name,
      short_name: input.short_name,
      logo: null,
      address: input.address,
      city: input.city,
      country: input.country,
      contact_email: input.contact_email,
      phone: input.phone,
      active: true,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    this.store.schools.set(schoolId, school);

    const seasonId = crypto.randomUUID();
    this.store.seasons.set(seasonId, {
      id: seasonId,
      school_id: schoolId,
      name: '2026/27',
      start_date: '2026-08-01',
      end_date: '2027-06-30',
      is_current: true,
      active: true,
      created_at: now,
      updated_at: now,
    });

    let createdAdmin: PublicUser | null = null;
    if (input.initial_admin) {
      const adminId = crypto.randomUUID();
      const adminUser: User = {
        id: adminId,
        auth_user_id: input.initial_admin.auth_user_id ?? null,
        school_id: schoolId,
        first_name: input.initial_admin.first_name,
        last_name: input.initial_admin.last_name,
        email: input.initial_admin.email.trim().toLowerCase(),
        password_hash: input.initial_admin.password_hash,
        role: UserRole.SCHOOL_ADMIN,
        active: true,
        is_demo: false,
        created_at: now,
        updated_at: now,
      };
      this.store.users.set(adminId, adminUser);
      createdAdmin = this.store.toPublicUser(adminUser);
    }

    return { school, initial_admin: createdAdmin };
  }

  public async updateSchoolStatus(schoolId: string, active: boolean): Promise<School | null> {
    const school = this.store.schools.get(schoolId);
    if (!school) return null;
    school.active = active;
    school.updated_at = new Date().toISOString();
    return school;
  }

  public async updateSchoolProfile(schoolId: string, patch: UpdateSchoolInput): Promise<School | null> {
    const school = this.store.schools.get(schoolId);
    if (!school) return null;
    if (patch.name !== undefined) school.name = patch.name;
    if (patch.short_name !== undefined) school.short_name = patch.short_name;
    if (patch.address !== undefined) school.address = patch.address;
    if (patch.city !== undefined) school.city = patch.city;
    if (patch.country !== undefined) school.country = patch.country;
    if (patch.contact_email !== undefined) school.contact_email = patch.contact_email;
    if (patch.phone !== undefined) school.phone = patch.phone;
    school.updated_at = new Date().toISOString();
    return school;
  }

  public async updateSchoolLogo(schoolId: string, logo: string | null): Promise<School | null> {
    const school = this.store.schools.get(schoolId);
    if (!school) return null;
    school.logo = logo;
    school.updated_at = new Date().toISOString();
    return school;
  }

  public async listUsers(schoolId?: string): Promise<PublicUser[]> {
    const all = Array.from(this.store.users.values());
    const filtered = schoolId ? all.filter((u) => u.school_id === schoolId) : all;
    return filtered.map((u) => this.store.toPublicUser(u));
  }

  public async createUser(input: CreateUserInput): Promise<PublicUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (this.store.findUserByEmail(normalizedEmail)) {
      throw new RepositoryError(409, 'A user with this email already exists');
    }

    const validLinkedPlayerIds: string[] = [];
    if (input.role === UserRole.PARENT && Array.isArray(input.linked_player_ids)) {
      for (const pId of input.linked_player_ids) {
        const player = this.store.players.get(pId);
        if (!player || player.school_id !== input.school_id) {
          throw new RepositoryError(403, 'Forbidden: Linked player does not belong to target school');
        }
        validLinkedPlayerIds.push(player.id);
      }
    }

    const validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> = [];
    if (
      Array.isArray(input.category_assignments) &&
      (input.role === UserRole.HEAD_COACH || input.role === UserRole.ASSISTANT_COACH)
    ) {
      for (const item of input.category_assignments) {
        const cat = this.store.categories.get(item.category_id);
        if (!cat || cat.school_id !== input.school_id) {
          throw new RepositoryError(403, 'Forbidden: Category does not belong to target school');
        }
        validAssignments.push({ category_id: cat.id, assignment_role: item.assignment_role });
      }
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const newUser: User = {
      id: userId,
      auth_user_id: input.auth_user_id ?? null,
      school_id: input.school_id,
      first_name: input.first_name,
      last_name: input.last_name,
      email: normalizedEmail,
      password_hash: input.password_hash,
      role: input.role,
      active: input.active,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };

    this.store.users.set(userId, newUser);
    if (validAssignments.length > 0) {
      this.store.setCoachCategoryAssignments(input.school_id, userId, validAssignments);
    }
    if (input.role === UserRole.PARENT && validLinkedPlayerIds.length > 0) {
      this.store.setParentPlayerLinks(input.school_id, userId, validLinkedPlayerIds);
    }

    return this.store.toPublicUser(newUser);
  }

  public async updateUser(userId: string, patch: UpdateUserInput): Promise<PublicUser | null> {
    const targetUser = this.store.users.get(userId);
    if (!targetUser) return null;

    const nextRole = patch.role ?? targetUser.role;

    const validLinkedPlayerIds: string[] | null =
      nextRole === UserRole.PARENT && Array.isArray(patch.linked_player_ids) ? [] : null;
    if (validLinkedPlayerIds !== null) {
      for (const pId of patch.linked_player_ids!) {
        const player = this.store.players.get(pId);
        if (!player || player.school_id !== targetUser.school_id) {
          throw new RepositoryError(403, 'Forbidden: Linked player does not belong to user school');
        }
        validLinkedPlayerIds.push(player.id);
      }
    }

    let validAssignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }> | null =
      null;
    if (Array.isArray(patch.category_assignments)) {
      validAssignments = [];
      for (const item of patch.category_assignments) {
        const cat = this.store.categories.get(item.category_id);
        if (!cat || cat.school_id !== targetUser.school_id) {
          throw new RepositoryError(403, 'Forbidden: Category does not belong to user school');
        }
        validAssignments.push({ category_id: cat.id, assignment_role: item.assignment_role });
      }
    }

    if (patch.email !== undefined) {
      const normalized = patch.email.trim().toLowerCase();
      const existing = this.store.findUserByEmail(normalized);
      if (existing && existing.id !== targetUser.id) {
        throw new RepositoryError(409, 'Email is already in use by another account');
      }
      targetUser.email = normalized;
    }

    if (patch.auth_user_id !== undefined) targetUser.auth_user_id = patch.auth_user_id;
    if (patch.first_name !== undefined) targetUser.first_name = patch.first_name;
    if (patch.last_name !== undefined) targetUser.last_name = patch.last_name;
    if (patch.role !== undefined) targetUser.role = patch.role;
    if (patch.active !== undefined) targetUser.active = patch.active;
    if (patch.password_hash !== undefined) targetUser.password_hash = patch.password_hash;
    targetUser.updated_at = new Date().toISOString();

    if (validAssignments !== null) {
      this.store.setCoachCategoryAssignments(targetUser.school_id, targetUser.id, validAssignments);
    } else if (nextRole !== UserRole.HEAD_COACH && nextRole !== UserRole.ASSISTANT_COACH) {
      this.store.setCoachCategoryAssignments(targetUser.school_id, targetUser.id, []);
    }

    if (validLinkedPlayerIds !== null) {
      this.store.setParentPlayerLinks(targetUser.school_id, targetUser.id, validLinkedPlayerIds);
    } else if (nextRole !== UserRole.PARENT) {
      this.store.setParentPlayerLinks(targetUser.school_id, targetUser.id, []);
    }

    return this.store.toPublicUser(targetUser);
  }

  public async getEvaluationFrequency(schoolId: string, categoryId: string) {
    return this.store.evaluationFrequencies.get(`${schoolId}:${categoryId}`) ?? 'monthly';
  }

  public async saveEvaluationFrequency(schoolId: string, categoryId: string, seasonId: string, frequency: EvaluationFrequency) {
    const category = this.store.categories.get(categoryId);
    if (!category || category.school_id !== schoolId || category.season_id !== seasonId) {
      throw new RepositoryError(403, 'Invalid category scope');
    }
    this.store.evaluationFrequencies.set(`${schoolId}:${categoryId}`, frequency);
  }

  public async listPeriodicAssessments(schoolId: string, filters: PeriodicAssessmentFilters) {
    const players = filters.playerIds && new Set(filters.playerIds);
    return [...this.store.periodicAssessments.values()].filter((item) => item.school_id === schoolId &&
      (!filters.seasonId || item.season_id === filters.seasonId) &&
      (!filters.semesterKind || item.semester_kind === filters.semesterKind) &&
      (!filters.categoryId || item.category_id === filters.categoryId) &&
      (!players || players.has(item.player_id)));
  }

  public async createPeriodicAssessment(assessment: PeriodicAssessment) {
    const duplicate = [...this.store.periodicAssessments.values()].some((item) => item.school_id === assessment.school_id &&
      item.season_id === assessment.season_id && item.semester_kind === assessment.semester_kind &&
      item.player_id === assessment.player_id && item.kind === assessment.kind &&
      (item.kind === 'final' || (item.kind === 'periodic' && item.period_start === assessment.period_start && item.period_end === assessment.period_end)));
    if (duplicate) throw new RepositoryError(409, 'This player already has a confirmed evaluation for the period');
    const stored = { ...assessment, overall_rating: abilityMean(assessment) };
    this.store.periodicAssessments.set(stored.id, stored);
    return stored;
  }

  public async listSemesters(schoolId: string, seasonId: string) {
    return [...this.store.semesters.values()].filter((semester) => semester.school_id === schoolId && semester.season_id === seasonId);
  }

  public async saveSemester(semester: SeasonSemester) {
    const key = `${semester.school_id}:${semester.season_id}:${semester.kind}`;
    const season = this.store.seasons.get(semester.season_id);
    if (!season || season.school_id !== semester.school_id || semester.start_date < season.start_date ||
      semester.end_date > season.end_date || semester.end_date < semester.start_date) {
      throw new RepositoryError(400, 'Semester dates must be inside the season');
    }
    const existing = this.store.semesters.get(key);
    if (existing?.start_date === semester.start_date && existing.end_date === semester.end_date) return existing;
    const overlaps = [...this.store.semesters.values()].some((candidate) =>
      candidate.school_id === semester.school_id && candidate.season_id === semester.season_id &&
      candidate.kind !== semester.kind && rangesOverlap(candidate, semester));
    if (overlaps) throw new RepositoryError(409, 'Semesters cannot overlap');
    if ([...this.store.semesterBaselines.values()].some((baseline) =>
      baseline.school_id === semester.school_id && baseline.season_id === semester.season_id && baseline.kind === semester.kind)) {
      throw new RepositoryError(409, 'Semester has confirmed baselines');
    }
    if ([...this.store.periodicAssessments.values()].some((item) =>
      item.school_id === semester.school_id && item.season_id === semester.season_id && item.semester_kind === semester.kind)) {
      throw new RepositoryError(409, 'Half-season has confirmed assessments');
    }
    this.store.semesters.set(key, semester);
    return semester;
  }

  public async listSemesterBaselines(schoolId: string, filters: { seasonId?: string; playerId?: string; kind?: SemesterKind }) {
    return [...this.store.semesterBaselines.values()].filter((baseline) => baseline.school_id === schoolId &&
      (!filters.seasonId || baseline.season_id === filters.seasonId) &&
      (!filters.playerId || baseline.player_id === filters.playerId) && (!filters.kind || baseline.kind === filters.kind));
  }

  public async correctSemesterBaseline(scope: Pick<SemesterBaseline, 'school_id' | 'season_id' | 'kind' | 'player_id'>,
    change: Omit<BaselineCorrection, 'previous'>, overall: number) {
    const key = `${scope.school_id}:${scope.season_id}:${scope.kind}:${scope.player_id}`;
    const baseline = this.store.semesterBaselines.get(key);
    if (!baseline) return null;
    const corrected = { ...baseline, ...change.ratings, overall_rating: overall,
      history: [...baseline.history, { ...change, previous: pickAbilityRatings(baseline) }] };
    this.store.semesterBaselines.set(key, corrected);
    return corrected;
  }

  public async listSeasons(schoolId: string): Promise<Season[]> {
    return Array.from(this.store.seasons.values())
      .filter((s) => s.school_id === schoolId)
      .sort((a, b) => b.name.localeCompare(a.name));
  }

  public async getSeasonById(seasonId: string): Promise<Season | null> {
    return this.store.seasons.get(seasonId) ?? null;
  }

  public async findSeasonByName(schoolId: string, name: string): Promise<Season | null> {
    const normalized = name.trim().toLowerCase();
    for (const existing of this.store.seasons.values()) {
      if (existing.school_id === schoolId && existing.name.toLowerCase() === normalized) {
        return existing;
      }
    }
    return null;
  }

  public async createSeason(input: CreateSeasonInput): Promise<Season> {
    if (input.is_current) {
      for (const existing of this.store.seasons.values()) {
        if (existing.school_id === input.school_id) {
          existing.is_current = false;
        }
      }
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const season: Season = {
      id,
      school_id: input.school_id,
      name: input.name,
      start_date: input.start_date,
      end_date: input.end_date,
      is_current: input.is_current,
      active: true,
      created_at: now,
      updated_at: now,
    };
    this.store.seasons.set(id, season);
    return season;
  }

  public async updateSeason(seasonId: string, patch: UpdateSeasonInput): Promise<Season | null> {
    const season = this.store.seasons.get(seasonId);
    if (!season) return null;
    if (patch.name !== undefined) season.name = patch.name;
    if (patch.active !== undefined) season.active = patch.active;
    if (patch.is_current === true) {
      for (const existing of this.store.seasons.values()) {
        if (existing.school_id === season.school_id) {
          existing.is_current = existing.id === season.id;
        }
      }
    } else if (patch.is_current === false) {
      season.is_current = false;
    }
    season.updated_at = new Date().toISOString();
    return season;
  }

  public async listCategories(
    schoolId: string,
    filters: { seasonId?: string; assignedCatIds: Set<string> | null }
  ): Promise<CategoryWithDetails[]> {
    return Array.from(this.store.categories.values())
      .filter((cat) => {
        if (cat.school_id !== schoolId) return false;
        if (filters.seasonId && cat.season_id !== filters.seasonId) return false;
        if (filters.assignedCatIds && !filters.assignedCatIds.has(cat.id)) return false;
        return true;
      })
      .map((cat) => this.store.getCategoryWithDetails(cat));
  }

  public async getCategoryById(categoryId: string): Promise<Category | null> {
    return this.store.categories.get(categoryId) ?? null;
  }

  public async getCategoryDetailsById(categoryId: string): Promise<CategoryWithDetails | null> {
    const cat = this.store.categories.get(categoryId);
    return cat ? this.store.getCategoryWithDetails(cat) : null;
  }

  public async createCategory(input: CreateCategoryInput): Promise<CategoryWithDetails> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const category: Category = {
      id,
      school_id: input.school_id,
      season_id: input.season_id,
      name: input.name,
      age_group: input.age_group,
      active: input.active,
      created_at: now,
      updated_at: now,
    };
    this.store.categories.set(id, category);
    const headIds = input.head_coach_ids ?? (input.head_coach_id ? [input.head_coach_id] : []);
    this.store.setCategoryCoaches(
      input.school_id,
      id,
      headIds,
      input.assistant_coach_ids
    );
    return this.store.getCategoryWithDetails(category);
  }

  public async updateCategory(
    categoryId: string,
    patch: UpdateCategoryInput
  ): Promise<CategoryWithDetails | null> {
    const category = this.store.categories.get(categoryId);
    if (!category) return null;

    if (patch.name !== undefined) category.name = patch.name;
    if (patch.age_group !== undefined) category.age_group = patch.age_group;
    if (patch.active !== undefined) category.active = patch.active;
    if (patch.season_id !== undefined) category.season_id = patch.season_id;
    if (patch.head_coach_ids !== undefined || patch.head_coach_id !== undefined || patch.assistant_coach_ids !== undefined) {
      const headIds = patch.head_coach_ids ?? (patch.head_coach_id !== undefined ? (patch.head_coach_id ? [patch.head_coach_id] : []) : undefined);
      this.store.setCategoryCoaches(
        category.school_id,
        category.id,
        headIds ?? [],
        patch.assistant_coach_ids ?? []
      );
    }
    category.updated_at = new Date().toISOString();
    return this.store.getCategoryWithDetails(category);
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
    return Array.from(this.store.players.values())
      .filter((player) => {
        if (player.school_id !== schoolId) return false;
        if (filters.assignedCatIds && !filters.assignedCatIds.has(player.category_id)) return false;
        if (filters.categoryId && player.category_id !== filters.categoryId) return false;
        if (filters.status && player.status !== filters.status) return false;
        if (filters.seasonId) {
          const cat = this.store.categories.get(player.category_id);
          const hasSeasonInHistory = Array.from(this.store.playerHistory.values()).some(
            (h) =>
              h.player_id === player.id &&
              h.school_id === schoolId &&
              h.season_id === filters.seasonId
          );
          if (cat?.season_id !== filters.seasonId && !hasSeasonInHistory) return false;
        }
        return true;
      })
      .map((player) => this.store.getPlayerWithDetails(player));
  }

  public async getPlayerCategoryIdsForReport(schoolId: string, playerId: string): Promise<Set<string>> {
    const player = this.store.players.get(playerId);
    if (!player || player.school_id !== schoolId) return new Set();
    return new Set([player.category_id, ...[...this.store.playerHistory.values()]
      .filter((item) => item.school_id === schoolId && item.player_id === playerId).map((item) => item.category_id)]);
  }

  public async getPlayerById(playerId: string): Promise<Player | null> {
    return this.store.players.get(playerId) ?? null;
  }

  public async getPlayerDetailsById(playerId: string): Promise<PlayerWithDetails | null> {
    const player = this.store.players.get(playerId);
    return player ? this.store.getPlayerWithDetails(player) : null;
  }

  public async createPlayer(input: CreatePlayerInput): Promise<PlayerWithDetails> {
    const now = new Date().toISOString();
    const playerId = crypto.randomUUID();
    const player: Player = {
      id: playerId,
      school_id: input.school_id,
      category_id: input.category_id,
      first_name: input.first_name,
      last_name: input.last_name,
      date_of_birth: input.date_of_birth,
      gender: input.gender,
      position: input.position,
      dominant_foot: input.dominant_foot,
      joined_date: input.joined_date,
      status: input.status,
      notes: input.notes,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    this.store.players.set(playerId, player);

    const historyId = crypto.randomUUID();
    this.store.playerHistory.set(historyId, {
      id: historyId,
      school_id: input.school_id,
      player_id: playerId,
      category_id: input.category_id,
      season_id: input.season_id,
      valid_from: input.joined_date,
      valid_to: null,
      notes: `Početna registracija u ${input.category_name}`,
      created_at: now,
    });

    return this.store.getPlayerWithDetails(player);
  }

  public async updatePlayer(playerId: string, patch: UpdatePlayerInput): Promise<PlayerWithDetails | null> {
    const player = this.store.players.get(playerId);
    if (!player) return null;

    if (patch.first_name !== undefined) player.first_name = patch.first_name;
    if (patch.last_name !== undefined) player.last_name = patch.last_name;
    if (patch.date_of_birth !== undefined) player.date_of_birth = patch.date_of_birth;
    if (patch.gender !== undefined) player.gender = patch.gender;
    if (patch.position !== undefined) player.position = patch.position;
    if (patch.dominant_foot !== undefined) player.dominant_foot = patch.dominant_foot;
    if (patch.joined_date !== undefined) player.joined_date = patch.joined_date;
    if (patch.status !== undefined) player.status = patch.status;
    if (patch.notes !== undefined) player.notes = patch.notes;
    player.updated_at = new Date().toISOString();

    return this.store.getPlayerWithDetails(player);
  }

  public async changePlayerCategory(
    playerId: string,
    input: ChangePlayerCategoryInput
  ): Promise<PlayerWithDetails | null> {
    const player = this.store.players.get(playerId);
    if (!player) return null;
    const targetCategory = this.store.categories.get(input.new_category_id);
    if (!targetCategory) return null;

    for (const entry of this.store.playerHistory.values()) {
      if (entry.player_id === player.id && entry.school_id === player.school_id && entry.valid_to === null) {
        entry.valid_to = input.effective_date;
      }
    }

    const now = new Date().toISOString();
    const newHistId = crypto.randomUUID();
    this.store.playerHistory.set(newHistId, {
      id: newHistId,
      school_id: player.school_id,
      player_id: player.id,
      category_id: targetCategory.id,
      season_id: targetCategory.season_id,
      valid_from: input.effective_date,
      valid_to: null,
      notes: input.notes && input.notes.trim() ? input.notes.trim() : `Prijelaz u ${targetCategory.name}`,
      created_at: now,
    });

    player.category_id = targetCategory.id;
    player.updated_at = now;

    return this.store.getPlayerWithDetails(player);
  }

  public async getPlayerAttendanceHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerAttendanceHistoryItem[]> {
    return this.store.getPlayerAttendanceHistory(playerId, schoolId, seasonId);
  }

  public async listTrainings(
    schoolId: string,
    filters: ListTrainingsFilters
  ): Promise<TrainingSessionWithDetails[]> {
    const sortDir = filters.sortDir === 'asc' ? 'asc' : 'desc';
    const q = filters.search?.trim().toLowerCase() ?? '';

    const items = Array.from(this.store.trainingSessions.values())
      .filter((tr) => {
        if (tr.school_id !== schoolId) return false;
        if (filters.assignedCatIds && !filters.assignedCatIds.has(tr.category_id)) return false;
        if (filters.categoryId && tr.category_id !== filters.categoryId) return false;
        if (filters.seasonId && tr.season_id !== filters.seasonId) return false;
        if (filters.status && tr.status !== filters.status) return false;
        if (filters.focusArea && tr.focus_area !== filters.focusArea) return false;
        if (filters.dateFrom && tr.session_date < filters.dateFrom) return false;
        if (filters.dateTo && tr.session_date > filters.dateTo) return false;
        return true;
      })
      .map((tr) => this.store.getTrainingWithDetails(tr))
      .filter((tr) => {
        if (filters.coachId) {
          const matchesLead = tr.coach_id === filters.coachId;
          const matchesCategoryCoach = tr.category_coaches.some(
            (c) => c.user_id === filters.coachId
          );
          if (!matchesLead && !matchesCategoryCoach) return false;
        }
        if (q) {
          const coachNames = tr.category_coaches
            .map((c) => `${c.first_name} ${c.last_name}`.toLowerCase())
            .join(' ');
          const matchesSearch =
            tr.title.toLowerCase().includes(q) ||
            tr.location.toLowerCase().includes(q) ||
            tr.notes.toLowerCase().includes(q) ||
            tr.category_name.toLowerCase().includes(q) ||
            tr.season_name.toLowerCase().includes(q) ||
            tr.coach_name.toLowerCase().includes(q) ||
            coachNames.includes(q);
          if (!matchesSearch) return false;
        }
        return true;
      });

    items.sort((a, b) => {
      const cmp =
        a.session_date.localeCompare(b.session_date) ||
        (a.start_time ?? '').localeCompare(b.start_time ?? '');
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return items;
  }

  public async listTrainingCoachOptions(
    schoolId: string,
    assignedCatIds: Set<string> | null
  ): Promise<TrainingCoachOption[]> {
    const coachMap = new Map<string, TrainingCoachOption>();

    for (const assignment of this.store.coachAssignments.values()) {
      if (assignment.school_id !== schoolId) continue;
      if (assignedCatIds && !assignedCatIds.has(assignment.category_id)) continue;
      const user = this.store.users.get(assignment.user_id);
      if (!user || user.school_id !== schoolId) continue;
      coachMap.set(user.id, {
        user_id: user.id,
        name: `${user.first_name} ${user.last_name}`,
      });
    }

    for (const tr of this.store.trainingSessions.values()) {
      if (tr.school_id !== schoolId) continue;
      if (assignedCatIds && !assignedCatIds.has(tr.category_id)) continue;
      const user = this.store.users.get(tr.coach_id);
      if (!user || user.school_id !== schoolId) continue;
      coachMap.set(user.id, {
        user_id: user.id,
        name: `${user.first_name} ${user.last_name}`,
      });
    }

    return Array.from(coachMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
  }

  public async getTrainingById(trainingId: string): Promise<TrainingSession | null> {
    return this.store.trainingSessions.get(trainingId) ?? null;
  }

  public async getTrainingDetailsById(trainingId: string): Promise<TrainingSessionWithDetails | null> {
    const training = this.store.trainingSessions.get(trainingId);
    return training ? this.store.getTrainingWithDetails(training) : null;
  }

  public async createTraining(input: CreateTrainingInput): Promise<TrainingSessionWithDetails> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const training: TrainingSession = {
      id,
      school_id: input.school_id,
      category_id: input.category_id,
      season_id: input.season_id,
      coach_id: input.coach_id,
      title: input.title,
      session_date: input.session_date,
      start_time: input.start_time,
      end_time: input.end_time,
      location: input.location,
      focus_area: input.focus_area,
      status: input.status,
      notes: input.notes,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    this.store.trainingSessions.set(id, training);
    return this.store.getTrainingWithDetails(training);
  }

  public async updateTraining(
    trainingId: string,
    patch: UpdateTrainingInput
  ): Promise<TrainingSessionWithDetails | null> {
    const training = this.store.trainingSessions.get(trainingId);
    if (!training) return null;
    if (patch.session_date !== undefined && patch.session_date !== training.session_date &&
      [...this.store.semesterBaselines.values()].some((baseline) => baseline.training_id === training.id)) {
      throw new RepositoryError(409, 'Baseline training date is fixed');
    }

    if (patch.title !== undefined) training.title = patch.title;
    if (patch.session_date !== undefined) training.session_date = patch.session_date;
    if (patch.start_time !== undefined) training.start_time = patch.start_time;
    if (patch.end_time !== undefined) training.end_time = patch.end_time;
    if (patch.location !== undefined) training.location = patch.location;
    if (patch.focus_area !== undefined) training.focus_area = patch.focus_area;
    if (patch.status !== undefined) training.status = patch.status;
    if (patch.notes !== undefined) training.notes = patch.notes;
    training.updated_at = new Date().toISOString();

    return this.store.getTrainingWithDetails(training);
  }

  private readonly deletionAudit = new Map<string, object>();

  public async trainingDeletion(id: string, actorId: string, request: DeletionRequest): Promise<DeletionResult> {
    const t = this.store.trainingSessions.get(id);
    const user = this.store.users.get(actorId);
    if (!t || !user?.active) return null;
    const assigned = this.store.getUserCategoryAssignments(actorId, t.school_id)
      .some(a => a.category_id === t.category_id && a.assignment_role === 'HEAD_COACH');
    if (user.role !== 'SUPERADMIN' && (user.school_id !== t.school_id ||
      !(user.role === 'SCHOOL_ADMIN' || (user.role === 'HEAD_COACH' && assigned)))) return null;

    const attendance = [...this.store.attendanceRecords].filter(([, a]) => a.training_session_id === id);
    const evaluations = [...this.store.playerEvaluations].filter(([, e]) => e.training_id === id);
    const discipline = [...this.eventDiscipline].filter(([, d]) => d.event_type === 'training' && d.event_id === id);
    const baselines = [...this.store.semesterBaselines].filter(([, b]) => b.training_id === id);
    const revisions = this.store.trainingRosterRevisions.get(id) ?? [];
    if (user.role === 'SUPERADMIN' && (evaluations.length || revisions.length)) return null;
    const category = this.store.categories.get(t.category_id)!.name;
    const counts = {
      attendance: attendance.length, ratings: attendance.filter(([, a]) => a.training_rating != null).length,
      evaluations: evaluations.length, discipline: discipline.length, baselines: baselines.length,
      revisions: revisions.length, members: revisions.reduce((sum, r) => sum + r.playerIds.length, 0),
    };
    const revision = createHash('sha256').update(JSON.stringify([
      t, actorId, user.role, category, attendance, evaluations, discipline, baselines, revisions,
    ])).digest('hex');
    const linked = Object.values(counts).some(Boolean);
    if (request.preview) return { title: t.title, date: t.session_date, category, counts, revision, protected: linked };
    if (request.revision !== revision || (linked && !request.reason) || this.deletionAudit.has(id)) return { conflict: true };

    this.deletionAudit.set(id, { title: t.title, date: t.session_date, school: t.school_id, category: t.category_id,
      season: t.season_id, actorId, role: user.role, deletedAt: new Date(), reason: request.reason, counts });
    for (const [key] of baselines) this.store.semesterBaselines.delete(key);
    for (const [key] of evaluations) this.store.playerEvaluations.delete(key);
    for (const [key] of discipline) this.eventDiscipline.delete(key);
    for (const [key] of attendance) this.store.attendanceRecords.delete(key);
    this.store.trainingRosterRevisions.delete(id);
    this.store.trainingSessions.delete(id);
    return { success: true, id };
  }

  public async listTrainingRosterRevisions(training: TrainingSession): Promise<TrainingRosterRevision[]> {
    const current = this.store.trainingSessions.get(training.id);
    return current?.school_id === training.school_id && current.category_id === training.category_id && current.season_id === training.season_id
      ? structuredClone(this.store.trainingRosterRevisions.get(training.id) ?? []) : [];
  }

  public async trainingRosterEvidence(training: TrainingSession): Promise<string[]> {
    return this.rosterEvidence(training);
  }

  private rosterEvidence(training: TrainingSession): string[] {
    return [...new Set([
      ...[...this.store.attendanceRecords.values()].filter((row) => row.school_id === training.school_id && row.training_session_id === training.id),
      ...[...this.store.playerEvaluations.values()].filter((row) => row.school_id === training.school_id && row.training_id === training.id),
      ...[...this.eventDiscipline.values()].filter((row) => row.school_id === training.school_id && row.event_type === 'training' && row.event_id === training.id),
    ].map((row) => row.player_id))];
  }

  public async saveTrainingRoster(training: TrainingSession, revision: TrainingRosterRevision) {
    const current = this.store.trainingSessions.get(training.id);
    if (!current || current.school_id !== training.school_id || current.category_id !== training.category_id ||
      current.season_id !== training.season_id || current.session_date !== training.session_date || current.status === 'cancelled') {
      throw new RepositoryError(409, 'Training changed; reload before confirming');
    }
    const previous = this.store.trainingRosterRevisions.get(training.id) ?? [];
    if ((previous[0]?.version ?? 0) + 1 !== revision.version) throw new RepositoryError(409, 'Roster changed; reload before confirming');
    const actor = this.store.users.get(revision.confirmedBy);
    if (!actor?.active || actor.school_id !== training.school_id ||
      (actor.role !== UserRole.SCHOOL_ADMIN && actor.role !== UserRole.HEAD_COACH)) {
      throw new RepositoryError(403, 'Roster confirmation is forbidden');
    }
    const previousMembers = new Set(previous[0]?.playerIds);
    const assignments = actor.role === UserRole.HEAD_COACH
      ? this.store.getAssignedCategoryIdsForCoach(actor.id, training.school_id) : null;
    if (assignments && !assignments.has(training.category_id)) throw new RepositoryError(403, 'Training category is no longer assigned');
    for (const id of revision.playerIds) {
      if (previousMembers.has(id)) continue;
      const player = this.store.players.get(id);
      if (!player || player.school_id !== training.school_id || (assignments && !assignments.has(player.category_id))) {
        throw new RepositoryError(403, 'Selected player is unavailable');
      }
    }
    const selected = new Set(revision.playerIds);
    if (this.rosterEvidence(training).some((id) => !selected.has(id))) {
      throw new RepositoryError(409, 'Resolve existing player records before excluding them from the roster');
    }
    this.store.trainingRosterRevisions.set(training.id, [structuredClone(revision), ...previous]);
  }

  public async getTrainingAttendanceMembership(training: TrainingSession): Promise<AttendanceMembership> {
    const history = [...this.store.playerHistory.values()].filter((row) => row.school_id === training.school_id &&
      row.category_id === training.category_id && row.season_id === training.season_id);
    const historicalIds = new Set(history.map((row) => row.player_id));
    const players = [...this.store.players.values()].filter((player) => player.school_id === training.school_id &&
      (player.category_id === training.category_id || historicalIds.has(player.id)));
    return { players, history };
  }

  public async getTrainingAttendance(
    trainingId: string
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null> {
    const training = this.store.trainingSessions.get(trainingId);
    if (!training) return null;
    return {
      training: this.store.getTrainingWithDetails(training),
      roster: this.store.getTrainingAttendanceRoster(training),
    };
  }

  public async upsertTrainingAttendance(
    trainingId: string,
    input: UpsertAttendanceInput
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null> {
    const training = this.store.trainingSessions.get(trainingId);
    if (!training) return null;

    const confirmed = this.store.trainingRosterRevisions.get(trainingId)?.[0];
    if (confirmed && input.entries.some((entry) => !confirmed.playerIds.includes(entry.player_id))) {
      throw new RepositoryError(409, 'Attendance player is outside the confirmed roster');
    }

    const now = new Date().toISOString();
    for (const entry of input.entries) {
      if (!entry.discipline) continue;
      const previous = this.eventDiscipline.get([training.school_id, 'training', training.id, entry.player_id].join(':'));
      if ((previous?.changed_at ?? null) !== (entry.discipline_previous_at ?? null)) {
        throw new RepositoryError(409, 'Attendance changed; reload and try again');
      }
    }

    for (const entry of input.entries) {
      let existingRecord: AttendanceRecord | undefined;
      for (const rec of this.store.attendanceRecords.values()) {
        if (
          rec.training_session_id === training.id &&
          rec.player_id === entry.player_id &&
          rec.school_id === training.school_id
        ) {
          existingRecord = rec;
          break;
        }
      }

      if (existingRecord) {
        existingRecord.status = entry.status;
        existingRecord.absence_reason = entry.absence_reason;
        if (entry.training_rating !== undefined) {
          if (existingRecord.rating_scale !== 10 && existingRecord.training_rating !== null) {
            existingRecord.original_training_rating ??= existingRecord.training_rating;
          }
          existingRecord.rating_scale = 10;
          existingRecord.training_rating = entry.training_rating;
        }
        existingRecord.notes = entry.notes;
        existingRecord.recorded_by_user_id = input.recorded_by_user_id;
        existingRecord.updated_at = now;
      } else {
        const recId = crypto.randomUUID();
        this.store.attendanceRecords.set(recId, {
          id: recId,
          school_id: training.school_id,
          training_session_id: training.id,
          player_id: entry.player_id,
          category_id: training.category_id,
          season_id: training.season_id,
          status: entry.status,
          absence_reason: entry.absence_reason,
          training_rating: entry.training_rating ?? null,
          rating_scale: 10,
          notes: entry.notes,
          recorded_by_user_id: input.recorded_by_user_id,
          created_at: now,
          updated_at: now,
        });
      }
    }

    for (const entry of input.entries) {
      if (entry.discipline) void this.saveEventDiscipline(entry.discipline, entry.discipline_previous_at ?? null);
    }

    if (input.mark_completed && training.status !== TrainingStatus.CANCELLED) {
      training.status = TrainingStatus.COMPLETED;
      training.updated_at = now;
    }

    return {
      training: this.store.getTrainingWithDetails(training),
      roster: this.store.getTrainingAttendanceRoster(training),
    };
  }

  public async listPlayerEvaluations(
    playerId: string,
    schoolId: string
  ): Promise<PlayerEvaluationWithDetails[]> {
    return [...this.store.playerEvaluations.values(), ...tournamentRatings([...this.tournaments.values()])]
      .filter((ev) => ev.player_id === playerId && ev.school_id === schoolId)
      .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date))
      .map((ev) => this.store.getEvaluationWithDetails(ev));
  }

  private readonly scoringRules = new Map<string, ScoringRuleVersion>();
  private readonly eventDiscipline = new Map<string, EventDiscipline>();

  public async listScoringRules(schoolId: string) {
    return [...this.scoringRules.values()].filter((rule) => rule.school_id === schoolId);
  }

  public async createScoringRules(rule: ScoringRuleVersion) {
    if ([...this.scoringRules.values()].some((existing) =>
      existing.school_id === rule.school_id && existing.effective_on === rule.effective_on)) {
      throw new RepositoryError(409, 'A scoring rule already starts on this date');
    }
    this.scoringRules.set(rule.id, rule);
  }

  public async listEventDiscipline(schoolId: string, filters: { playerId?: string; eventId?: string }) {
    return [...this.eventDiscipline.values()].filter((record) => record.school_id === schoolId &&
      (!filters.playerId || record.player_id === filters.playerId) && (!filters.eventId || record.event_id === filters.eventId));
  }

  public async saveEventDiscipline(change: Omit<EventDiscipline, 'history'>, previousAt: string | null) {
    const key = [change.school_id, change.event_type, change.event_id, change.player_id].join(':');
    const previous = this.eventDiscipline.get(key);
    if ((previous?.changed_at ?? null) !== previousAt) {
      throw new RepositoryError(409, 'Attendance changed; reload and try again');
    }
    const history = previous ? [...previous.history, {
      status: previous.status, expected: previous.expected, reason: previous.reason,
      late_minutes: previous.late_minutes, reason_code: previous.reason_code, changed_by: previous.changed_by, changed_at: previous.changed_at,
    }] : [];
    const result = { ...change, rule_id: previous?.rules_pinned ? previous.rule_id : change.rule_id, rules_pinned: Boolean(previous?.rules_pinned || change.rules_pinned), history };
    this.eventDiscipline.set(key, result);
    return result;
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
    return [...this.store.playerEvaluations.values(), ...tournamentRatings([...this.tournaments.values()])]
      .filter((ev) => {
        if (ev.school_id !== schoolId) return false;
        if (filters.assignedCatIds) {
          const player = this.store.players.get(ev.player_id);
          const canSeeViaCurrentPlayer = !ev.match_id && !ev.tournament_id && !ev.training_id && player && filters.assignedCatIds.has(player.category_id);
          if (!filters.assignedCatIds.has(ev.category_id) && !canSeeViaCurrentPlayer) return false;
        }
        if (filters.categoryId && ev.category_id !== filters.categoryId) return false;
        if (filters.seasonId && ev.season_id !== filters.seasonId) return false;
        if (filters.trainingId && ev.training_id !== filters.trainingId) return false;
        if (filters.playerId && ev.player_id !== filters.playerId) return false;
        return true;
      })
      .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date))
      .map((ev) => this.store.getEvaluationWithDetails(ev));
  }

  public async getEvaluationById(evaluationId: string): Promise<PlayerEvaluation | null> {
    const evaluation = this.store.playerEvaluations.get(evaluationId);
    return evaluation ? normalizeEvaluation(evaluation) : null;
  }

  public async createEvaluation(input: CreateEvaluationInput): Promise<PlayerEvaluationWithDetails> {
    if ((input.match_id || input.tournament_id || input.training_id) && [...this.store.playerEvaluations.values()].some((evaluation) =>
      evaluation.player_id === input.player_id && ((input.match_id && evaluation.match_id === input.match_id) ||
        (input.tournament_id && evaluation.tournament_id === input.tournament_id) ||
        (input.training_id && evaluation.training_id === input.training_id)))) {
      throw new RepositoryError(409, 'An evaluation already exists for this player and event');
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const evaluation: PlayerEvaluation = {
      id,
      rating_scale: 10,
      training_id: input.training_id,
      match_id: input.match_id,
      tournament_id: input.tournament_id,
      school_id: input.school_id,
      player_id: input.player_id,
      category_id: input.category_id,
      season_id: input.season_id,
      evaluator_user_id: input.evaluator_user_id,
      evaluation_date: input.evaluation_date,
      period_label: input.period_label,
      technical_rating: input.technical_rating,
      tactical_rating: input.tactical_rating,
      physical_rating: input.physical_rating,
      mental_rating: input.mental_rating,
      base_rating: input.base_rating,
      comment_adjustment: input.comment_adjustment,
      remark_tags: input.remark_tags,
      overall_rating: input.overall_rating,
      strengths: input.strengths,
      improvement_areas: input.improvement_areas,
      notes: input.notes,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    const fixture = input.training_id ? this.store.trainingSessions.get(input.training_id) : undefined;
    if (fixture) {
      const semesters = [...this.store.semesters.values()].filter((item) =>
        item.school_id === input.school_id && item.season_id === input.season_id);
      const semester = semesterOnDate(semesters, fixture.session_date);
      if (semester) {
        const presence = this.eventDiscipline.get(`${input.school_id}:training:${fixture.id}:${input.player_id}`);
        const attendance = this.store.getTrainingAttendanceRoster(fixture).find((item) => item.player_id === input.player_id)?.record;
        const present = presence?.status ? !presence.status.startsWith('absent_')
          : attendance?.status === 'present' || attendance?.status === 'late';
        if (!present || fixture.status === 'cancelled') throw new RepositoryError(400, 'Training evaluation requires confirmed attendance');
        const key = `${input.school_id}:${input.season_id}:${semester.kind}:${input.player_id}`;
        if (!this.store.semesterBaselines.has(key)) {
          this.store.semesterBaselines.set(key, {
            school_id: input.school_id, season_id: input.season_id, category_id: input.category_id,
            kind: semester.kind, player_id: input.player_id, training_id: fixture.id, evaluation_id: id,
            training_date: fixture.session_date, ...pickAbilityRatings(evaluation), overall_rating: evaluation.overall_rating, sport_adjustment: evaluation.comment_adjustment, history: [],
          });
        }
      }
    }
    this.store.playerEvaluations.set(id, evaluation);
    return this.store.getEvaluationWithDetails(evaluation);
  }

  public async updateEvaluation(
    evaluationId: string,
    patch: UpdateEvaluationInput
  ): Promise<PlayerEvaluationWithDetails | null> {
    const ev = this.store.playerEvaluations.get(evaluationId);
    if (!ev) return null;

    const changesRating = patch.technical_rating !== undefined || patch.tactical_rating !== undefined ||
      patch.physical_rating !== undefined || patch.mental_rating !== undefined || patch.remark_tags !== undefined;
    if (changesRating && ev.rating_scale !== 10) {
      if ([patch.technical_rating, patch.tactical_rating, patch.physical_rating, patch.mental_rating].some((value) => value === undefined)) {
        throw new RepositoryError(400, 'Enter all four ratings to update a historical evaluation');
      }
      ev.original_scores = {
        technical_rating: ev.technical_rating, tactical_rating: ev.tactical_rating,
        physical_rating: ev.physical_rating, mental_rating: ev.mental_rating,
        base_rating: ev.base_rating, overall_rating: ev.overall_rating, comment_adjustment: ev.comment_adjustment,
        remark_tags: ev.remark_tags, rating_scale: 5,
      };
      ev.rating_scale = 10;
    }

    if (patch.remark_tags !== undefined) ev.remark_tags = patch.remark_tags;
    if (patch.evaluation_date !== undefined) ev.evaluation_date = patch.evaluation_date;
    if (patch.period_label !== undefined) ev.period_label = patch.period_label;
    if (patch.technical_rating !== undefined) ev.technical_rating = patch.technical_rating;
    if (patch.tactical_rating !== undefined) ev.tactical_rating = patch.tactical_rating;
    if (patch.physical_rating !== undefined) ev.physical_rating = patch.physical_rating;
    if (patch.mental_rating !== undefined) ev.mental_rating = patch.mental_rating;
    if (patch.strengths !== undefined) ev.strengths = patch.strengths;
    if (patch.improvement_areas !== undefined) ev.improvement_areas = patch.improvement_areas;
    if (patch.notes !== undefined) ev.notes = patch.notes;

    if (changesRating) {
      Object.assign(ev, patch.recomputeScores(ev.technical_rating, ev.tactical_rating,
        ev.physical_rating, ev.mental_rating, ev.remark_tags));
    }
    ev.updated_at = new Date().toISOString();

    return this.store.getEvaluationWithDetails(ev);
  }

  public async listPlayerDevelopmentPlans(
    playerId: string,
    schoolId: string
  ): Promise<DevelopmentPlanWithDetails[]> {
    return Array.from(this.store.developmentPlans.values())
      .filter((dp) => dp.player_id === playerId && dp.school_id === schoolId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((dp) => this.store.getDevelopmentPlanWithDetails(dp));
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
    return Array.from(this.store.developmentPlans.values())
      .filter((dp) => {
        if (dp.school_id !== schoolId) return false;
        if (filters.assignedCatIds && !filters.assignedCatIds.has(dp.category_id)) return false;
        if (filters.categoryId && dp.category_id !== filters.categoryId) return false;
        if (filters.seasonId && dp.season_id !== filters.seasonId) return false;
        if (filters.playerId && dp.player_id !== filters.playerId) return false;
        if (filters.status && dp.status !== filters.status) return false;
        return true;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((dp) => this.store.getDevelopmentPlanWithDetails(dp));
  }

  public async getDevelopmentPlanById(planId: string): Promise<DevelopmentPlan | null> {
    return this.store.developmentPlans.get(planId) ?? null;
  }

  public async createDevelopmentPlan(
    input: CreateDevelopmentPlanInput
  ): Promise<DevelopmentPlanWithDetails> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const plan: DevelopmentPlan = {
      id,
      school_id: input.school_id,
      player_id: input.player_id,
      category_id: input.category_id,
      season_id: input.season_id,
      created_by_user_id: input.created_by_user_id,
      title: input.title,
      focus_area: input.focus_area,
      target_date: input.target_date,
      status: input.status,
      progress_percent:
        input.status === DevelopmentPlanStatus.ACHIEVED ? 100 : input.progress_percent,
      goal_description: input.goal_description,
      action_steps: input.action_steps,
      coach_feedback: input.coach_feedback,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    this.store.developmentPlans.set(id, plan);
    return this.store.getDevelopmentPlanWithDetails(plan);
  }

  public async updateDevelopmentPlan(
    planId: string,
    patch: UpdateDevelopmentPlanInput
  ): Promise<DevelopmentPlanWithDetails | null> {
    const plan = this.store.developmentPlans.get(planId);
    if (!plan) return null;

    if (patch.title !== undefined) plan.title = patch.title;
    if (patch.focus_area !== undefined) plan.focus_area = patch.focus_area;
    if (patch.target_date !== undefined) plan.target_date = patch.target_date;
    if (patch.status !== undefined) plan.status = patch.status;
    if (patch.progress_percent !== undefined) plan.progress_percent = patch.progress_percent;
    if (plan.status === DevelopmentPlanStatus.ACHIEVED) plan.progress_percent = 100;
    if (patch.goal_description !== undefined) plan.goal_description = patch.goal_description;
    if (patch.action_steps !== undefined) plan.action_steps = patch.action_steps;
    if (patch.coach_feedback !== undefined) plan.coach_feedback = patch.coach_feedback;
    plan.updated_at = new Date().toISOString();

    return this.store.getDevelopmentPlanWithDetails(plan);
  }

  public async getPlayerMatchHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerMatchHistoryItem[]> {
    return this.store.getPlayerMatchHistory(playerId, schoolId, seasonId);
  }

  private readonly tournaments = new Map<string, Tournament>();

  public async listTournaments(schoolId: string, assignedCatIds: Set<string> | null) {
    return [...this.tournaments.values()].filter((event) =>
      event.school_id === schoolId && (!assignedCatIds || assignedCatIds.has(event.category_id)));
  }

  public async getTournament(id: string) {
    return this.tournaments.get(id) ?? null;
  }

  public async saveTournament(tournament: Tournament) {
    this.tournaments.set(tournament.id, tournament);
    return tournament;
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
    return Array.from(this.store.matches.values())
      .filter((m) => {
        if (m.school_id !== schoolId) return false;
        if (filters.assignedCatIds && !filters.assignedCatIds.has(m.category_id)) return false;
        if (filters.categoryId && m.category_id !== filters.categoryId) return false;
        if (filters.seasonId && m.season_id !== filters.seasonId) return false;
        if (filters.status && m.status !== filters.status) return false;
        return true;
      })
      .sort((a, b) => b.match_date.localeCompare(a.match_date) || b.kickoff_time.localeCompare(a.kickoff_time))
      .map((m) => this.store.getMatchWithDetails(m));
  }

  public async getMatchById(matchId: string): Promise<MatchSession | null> {
    return this.store.matches.get(matchId) ?? null;
  }

  public async getMatchDetailsById(matchId: string): Promise<MatchSessionWithDetails | null> {
    const match = this.store.matches.get(matchId);
    return match ? this.store.getMatchWithDetails(match) : null;
  }

  public async createMatch(input: CreateMatchInput): Promise<MatchSessionWithDetails> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const match: MatchSession = {
      ...input,
      id,
      school_id: input.school_id,
      category_id: input.category_id,
      season_id: input.season_id,
      coach_id: input.coach_id,
      opponent: input.opponent,
      competition: input.competition,
      match_date: input.match_date,
      kickoff_time: input.kickoff_time,
      location: input.location,
      is_home: input.is_home,
      status: input.status,
      goals_for: input.goals_for,
      goals_against: input.goals_against,
      notes: input.notes,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };
    this.store.matches.set(id, match);
    return this.store.getMatchWithDetails(match);
  }

  public async updateMatch(matchId: string, patch: UpdateMatchInput): Promise<MatchSessionWithDetails | null> {
    const match = this.store.matches.get(matchId);
    if (!match) return null;

    if (patch.opponent !== undefined) match.opponent = patch.opponent;
    if (patch.competition !== undefined) match.competition = patch.competition;
    if (patch.match_date !== undefined) match.match_date = patch.match_date;
    if (patch.kickoff_time !== undefined) match.kickoff_time = patch.kickoff_time;
    if (patch.location !== undefined) match.location = patch.location;
    if (patch.is_home !== undefined) match.is_home = patch.is_home;
    if (patch.status !== undefined) match.status = patch.status;
    if (patch.goals_for !== undefined) match.goals_for = patch.goals_for;
    if (patch.goals_against !== undefined) match.goals_against = patch.goals_against;
    if (patch.notes !== undefined) match.notes = patch.notes;
    for (const field of ['competition_type', 'stage', 'duration_minutes', 'penalties_for', 'penalties_against'] as const) {
      if (patch[field] !== undefined) Object.assign(match, { [field]: patch[field] });
    }
    match.updated_at = new Date().toISOString();

    return this.store.getMatchWithDetails(match);
  }

  public async getMatchAppearances(
    matchId: string
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null> {
    const match = this.store.matches.get(matchId);
    if (!match) return null;
    return {
      match: this.store.getMatchWithDetails(match),
      roster: this.store.getMatchRoster(match),
    };
  }

  public async upsertMatchAppearances(
    matchId: string,
    input: UpsertMatchAppearancesInput
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null> {
    const match = this.store.matches.get(matchId);
    if (!match) return null;

    const now = new Date().toISOString();
    for (const entry of input.entries) {
      let existingApp: MatchAppearance | undefined;
      for (const app of this.store.matchAppearances.values()) {
        if (
          app.match_id === match.id &&
          app.player_id === entry.player_id &&
          app.school_id === match.school_id
        ) {
          existingApp = app;
          break;
        }
      }

      if (existingApp) {
        existingApp.played = entry.played;
        existingApp.started = entry.started;
        existingApp.unknown_stats = entry.unknown_stats;
        existingApp.minutes_played = entry.minutes_played;
        existingApp.goals = entry.goals;
        existingApp.assists = entry.assists;
        existingApp.yellow_cards = entry.yellow_cards;
        existingApp.red_cards = entry.red_cards;
        existingApp.notes = entry.notes;
        existingApp.recorded_by_user_id = input.recorded_by_user_id;
        existingApp.updated_at = now;
      } else {
        const appId = crypto.randomUUID();
        this.store.matchAppearances.set(appId, {
          id: appId,
          school_id: match.school_id,
          match_id: match.id,
          player_id: entry.player_id,
          category_id: match.category_id,
          season_id: match.season_id,
          played: entry.played,
          started: entry.started,
          minutes_played: entry.minutes_played,
          unknown_stats: entry.unknown_stats,
          goals: entry.goals,
          assists: entry.assists,
          yellow_cards: entry.yellow_cards,
          red_cards: entry.red_cards,
          notes: entry.notes,
          recorded_by_user_id: input.recorded_by_user_id,
          created_at: now,
          updated_at: now,
        });
      }
    }

    if (match.penalties_for != null &&
      ((input.goals_for !== undefined && input.goals_for !== match.goals_for) ||
       (input.goals_against !== undefined && input.goals_against !== match.goals_against))) {
      match.penalties_for = match.penalties_against = null;
    }
    if (input.goals_for !== undefined) match.goals_for = input.goals_for;
    if (input.goals_against !== undefined) match.goals_against = input.goals_against;
    if (input.mark_completed && match.status !== MatchStatus.CANCELLED) {
      match.status = MatchStatus.COMPLETED;
    }
    match.updated_at = now;

    return {
      match: this.store.getMatchWithDetails(match),
      roster: this.store.getMatchRoster(match),
    };
  }

  public async getAnalyticsOverview(schoolId: string, scope: AnalyticsScope): Promise<AnalyticsOverview> {
    return buildAnalyticsOverview(schoolId, scope, await this.getAnalyticsData(schoolId, scope));
  }

  public async getAnalyticsData(schoolId: string, scope: AnalyticsScope): Promise<AnalyticsData> {
    const store = this.store;
    const categories = analyticsCategories([...store.categories.values()], schoolId, scope);
    const categorySeasons = new Map(categories.map((item) => [item.id, item.season_id]));
    const childId = scope.parentReport ? scope.playerId : undefined;
    const facts = <T extends { school_id: string; category_id: string; season_id: string }>(values: Iterable<T>) =>
      [...values].filter((item) => item.school_id === schoolId && categorySeasons.get(item.category_id) === item.season_id);
    const records = <T extends { school_id: string; category_id: string; season_id: string; player_id: string }>(values: Iterable<T>) =>
      facts(values).filter((item) => !childId || item.player_id === childId);
    const history = records(store.playerHistory.values());
    const attendance = records(store.attendanceRecords.values());
    const appearances = records(store.matchAppearances.values());
    const evaluations = records(store.playerEvaluations.values());
    const plans = childId ? [] : records(store.developmentPlans.values());
    const baselines = records(store.semesterBaselines.values());
    const periodic = records(store.periodicAssessments.values());
    const discipline = records(this.eventDiscipline.values());
    const trainings = facts(store.trainingSessions.values()).map((item) => ({ ...item,
      confirmed_roster: store.trainingRosterRevisions.get(item.id)?.[0]?.playerIds }));
    const playerIds = new Set([...([history, attendance, appearances, evaluations, plans, discipline, baselines, periodic]
      .flatMap((items) => items.map((item) => item.player_id))), ...trainings.flatMap((item) => item.confirmed_roster ?? [])]);
    return {
      seasons: [...store.seasons.values()].filter((item) => item.school_id === schoolId), categories,
      players: [...store.players.values()].filter((item) => item.school_id === schoolId &&
        (childId ? item.id === childId : categorySeasons.has(item.category_id) || playerIds.has(item.id))),
      history, trainings, attendance,
      matches: facts(store.matches.values()), appearances, evaluations, plans,
      tournaments: facts(this.tournaments.values()).map((item) => childId ? { ...item, members: item.members?.filter(m => m.player_id === childId), player_ids: item.player_ids.filter((id) => id === childId) } : item),
      semesters: [...store.semesters.values()].filter((item) => item.school_id === schoolId),
      baselines, periodic, rules: [...this.scoringRules.values()].filter((item) => item.school_id === schoolId), discipline,
    };
  }

  public async getDashboardCategories(schoolId: string, assignments: Set<string> | null) {
    return analyticsCategories([...this.store.categories.values()], schoolId, { assignedCatIds: assignments });
  }

  public async countDashboardCoaches(schoolId: string, categoryIds: Set<string>, assignedOnly: boolean) {
    const users = new Set([...this.store.coachAssignments.values()].filter((item) =>
      item.school_id === schoolId && categoryIds.has(item.category_id)).map((item) => item.user_id));
    return [...this.store.users.values()].filter((item) => item.school_id === schoolId && item.active &&
      (item.role === UserRole.HEAD_COACH || item.role === UserRole.ASSISTANT_COACH) &&
      (!assignedOnly || users.has(item.id))).length;
  }

  public async getDashboardGlobal(from: string, to: string): Promise<DashboardGlobal> {
    const schools = [...this.store.schools.values()];
    const users = [...this.store.users.values()];
    const activeSchools = schools.filter((item) => item.active).length;
    const activeUsers = users.filter((item) => item.active).length;
    const byRole: DashboardGlobal['users']['byRole'] = {};
    for (const item of users) byRole[item.role] = (byRole[item.role] ?? 0) + 1;
    const inRange = (date: string) => date >= from && date <= to;
    const registered = (date: string) => inRange(getTodayInZagreb(new Date(date)));
    return {
      schools: { total: schools.length, active: activeSchools, inactive: schools.length - activeSchools,
        registered: schools.filter((item) => registered(item.created_at)).length },
      users: { active: activeUsers, inactive: users.length - activeUsers, byRole,
        registered: users.filter((item) => registered(item.created_at)).length },
      activePlayers: [...this.store.players.values()].filter((item) => item.status === 'active').length,
      activeCoaches: users.filter((item) => item.active && (item.role === UserRole.HEAD_COACH || item.role === UserRole.ASSISTANT_COACH)).length,
      categories: this.store.categories.size,
      completedTrainings: [...this.store.trainingSessions.values()].filter((item) => item.status === TrainingStatus.COMPLETED && inRange(item.session_date)).length,
      completedMatches: [...this.store.matches.values()].filter((item) => item.status === MatchStatus.COMPLETED && inRange(item.match_date)).length,
    };
  }

  public async getDashboardOperations(schoolId: string, categories: Category[], today: string, through: string, calendarOnly = false): Promise<DashboardOperationsData> {
    if (!categories.length) return emptyDashboardOperations();
    const data = await this.getAnalyticsData(schoolId, { assignedCatIds: new Set(categories.map((item) => item.id)) });
    const inWindow = (date: string) => date <= through && (!calendarOnly || date >= today);
    return { ...data, trainings: data.trainings.filter((item) => inWindow(item.session_date)),
      matches: data.matches.filter((item) => inWindow(item.match_date)),
      tournaments: data.tournaments.filter((item) => item.start_date <= through),
      frequencies: new Map(categories.flatMap((item) => {
        const frequency = this.store.evaluationFrequencies.get(schoolId + ':' + item.id);
        return frequency ? [[item.id, frequency] as const] : [];
      })),
    };
  }

  public async getParentChildrenProfiles(
    parentUserId: string,
    schoolId: string
  ): Promise<ParentChildProfile[]> {
    const linkedPlayerIds = this.store.getLinkedPlayerIdsForParent(parentUserId, schoolId);
    return Promise.all(Array.from(linkedPlayerIds)
      .map((playerId) => this.store.players.get(playerId))
      .filter((p): p is Player => Boolean(p && p.school_id === schoolId))
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
      .map(player => this.childProfile(player)));
  }

  public async getParentChildProfileByPlayerId(playerId: string): Promise<ParentChildProfile | null> {
    const player = this.store.players.get(playerId);
    return player ? this.childProfile(player) : null;
  }

  private async childProfile(player: Player) {
    return { ...this.store.getParentChildProfile(player),
      evaluations: await this.listPlayerEvaluations(player.id, player.school_id) };
  }
}
