import type { DeletionRequest, DeletionResult } from '../../shared/training-deletion.ts';
import type { TrainingRosterRevision } from '../../shared/training-roster.ts';
import type { AttendanceMembership } from '../training-attendance-coverage.ts';
import type { DashboardGlobal, DashboardScopeQuery } from '../../shared/dashboard.ts';
import type { AnalyticsData } from '../analytics.ts';
import type { DashboardOperationsData } from '../dashboard-operations-data.ts';
import type { AnalyticsScope } from '../../shared/analytics.ts';
import type { EvaluationFrequency, PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import type { BaselineCorrection, SeasonSemester, SemesterBaseline, SemesterKind } from '../../shared/semester.ts';
import type { EventDiscipline, ScoringRuleVersion } from '../../shared/scoring.ts';
import type { EvaluationEventFields, MatchEventFields, Tournament } from '../../shared/match-events.ts';
import type {
  AbsenceReason,
  AnalyticsOverview,
  AttendanceRosterItem,
  AttendanceStatus,
  Category,
  CategoryWithDetails,
  CoachAssignmentRole,
  DashboardSummary,
  DevelopmentFocus,
  DevelopmentPlan,
  DevelopmentPlanStatus,
  DevelopmentPlanWithDetails,
  DominantFoot,
  EvaluationRemarkCode,
  MatchRosterItem,
  MatchSession,
  MatchSessionWithDetails,
  MatchStatus,
  ParentChildProfile,
  Player,
  PlayerAttendanceHistoryItem,
  PlayerEvaluation,
  PlayerEvaluationWithDetails,
  PlayerGender,
  PlayerMatchHistoryItem,
  PlayerPosition,
  PlayerStatus,
  PlayerWithDetails,
  PublicUser,
  School,
  Season,
  TrainingCoachOption,
  TrainingFocus,
  TrainingSession,
  TrainingSessionWithDetails,
  TrainingStatus,
  User,
  UserRole,
} from '../../shared/types.ts';

export class RepositoryError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface SchoolWithCounts extends School {
  user_count: number;
  player_count: number;
  category_count: number;
}

export interface CreateSchoolInput {
  name: string;
  short_name: string;
  address: string;
  city: string;
  country: string;
  contact_email: string;
  phone: string;
  initial_admin?: {
    auth_user_id?: string | null;
    first_name: string;
    last_name: string;
    email: string;
    password_hash: string;
  };
}

export interface UpdateSchoolInput {
  name?: string;
  short_name?: string;
  address?: string;
  city?: string;
  country?: string;
  contact_email?: string;
  phone?: string;
}

export interface CreateUserInput {
  auth_user_id?: string | null;
  school_id: string;
  first_name: string;
  last_name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  active: boolean;
  category_assignments?: Array<{ category_id: string; assignment_role: CoachAssignmentRole }>;
  linked_player_ids?: string[];
}

export interface UpdateUserInput {
  auth_user_id?: string | null;
  first_name?: string;
  last_name?: string;
  email?: string;
  role?: UserRole;
  active?: boolean;
  password_hash?: string;
  category_assignments?: Array<{ category_id: string; assignment_role: CoachAssignmentRole }>;
  linked_player_ids?: string[];
}

export interface CreateSeasonInput {
  school_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
}

export interface UpdateSeasonInput {
  name?: string;
  active?: boolean;
  is_current?: boolean;
}

export interface CreateCategoryInput {
  school_id: string;
  season_id: string;
  name: string;
  age_group: string;
  active: boolean;
  head_coach_ids: string[];
  head_coach_id?: string | null;
  assistant_coach_ids: string[];
}

export interface UpdateCategoryInput {
  name?: string;
  age_group?: string;
  season_id?: string;
  active?: boolean;
  head_coach_ids?: string[];
  head_coach_id?: string | null;
  assistant_coach_ids?: string[];
}

export interface CreatePlayerInput {
  school_id: string;
  category_id: string;
  season_id: string;
  category_name: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: PlayerGender;
  position: PlayerPosition;
  dominant_foot: DominantFoot;
  joined_date: string;
  status: PlayerStatus;
  notes: string;
}

export interface UpdatePlayerInput {
  first_name?: string;
  last_name?: string;
  date_of_birth?: string;
  gender?: PlayerGender;
  position?: PlayerPosition;
  dominant_foot?: DominantFoot;
  joined_date?: string;
  status?: PlayerStatus;
  notes?: string;
}

export interface ChangePlayerCategoryInput {
  new_category_id: string;
  effective_date: string;
  notes?: string;
}

export interface CreateTrainingInput {
  school_id: string;
  category_id: string;
  season_id: string;
  coach_id: string;
  title: string;
  session_date: string;
  start_time: string | null;
  end_time: string | null;
  location: string;
  focus_area: TrainingFocus;
  status: TrainingStatus;
  notes: string;
}

export interface UpdateTrainingInput {
  title?: string;
  session_date?: string;
  start_time?: string | null;
  end_time?: string | null;
  location?: string;
  focus_area?: TrainingFocus;
  status?: TrainingStatus;
  notes?: string;
}

export interface ListTrainingsFilters {
  assignedCatIds: Set<string> | null;
  categoryId?: string;
  seasonId?: string;
  status?: string;
  focusArea?: string;
  coachId?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  sortDir?: 'asc' | 'desc';
}

export interface UpsertAttendanceEntry {
  discipline?: Omit<EventDiscipline, 'history'>;
  discipline_previous_at?: string | null;
  player_id: string;
  status: AttendanceStatus;
  absence_reason: AbsenceReason;
  training_rating?: number | null;
  notes: string;
}

export interface UpsertAttendanceInput {
  recorded_by_user_id: string;
  entries: UpsertAttendanceEntry[];
  mark_completed: boolean;
}

export interface PeriodicAssessmentFilters {
  seasonId?: string;
  semesterKind?: SemesterKind;
  categoryId?: string;
  playerIds?: string[];
}

export interface CreateEvaluationInput extends EvaluationEventFields {
  school_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  evaluator_user_id: string;
  evaluation_date: string;
  period_label: string;
  technical_rating: number;
  tactical_rating: number;
  physical_rating: number;
  mental_rating: number;
  base_rating: number;
  comment_adjustment: number;
  remark_tags: EvaluationRemarkCode[];
  overall_rating: number;
  strengths: string;
  improvement_areas: string;
  notes: string;
}

export interface UpdateEvaluationInput {
  evaluation_date?: string;
  period_label?: string;
  technical_rating?: number;
  tactical_rating?: number;
  physical_rating?: number;
  mental_rating?: number;
  remark_tags?: EvaluationRemarkCode[];
  strengths?: string;
  improvement_areas?: string;
  notes?: string;
  recomputeScores: (
    technical: number,
    tactical: number,
    physical: number,
    mental: number,
    remarkTags: EvaluationRemarkCode[]
  ) => { base_rating: number; comment_adjustment: number; overall_rating: number };
}

export interface CreateDevelopmentPlanInput {
  school_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  created_by_user_id: string;
  title: string;
  focus_area: DevelopmentFocus;
  target_date: string;
  status: DevelopmentPlanStatus;
  progress_percent: number;
  goal_description: string;
  action_steps: string;
  coach_feedback: string;
}

export interface UpdateDevelopmentPlanInput {
  title?: string;
  focus_area?: DevelopmentFocus;
  target_date?: string;
  status?: DevelopmentPlanStatus;
  progress_percent?: number;
  goal_description?: string;
  action_steps?: string;
  coach_feedback?: string;
}

export interface CreateMatchInput extends MatchEventFields {
  school_id: string;
  category_id: string;
  season_id: string;
  coach_id: string;
  opponent: string;
  competition: string;
  match_date: string;
  kickoff_time: string;
  location: string;
  is_home: boolean;
  status: MatchStatus;
  goals_for: number | null;
  goals_against: number | null;
  notes: string;
}

export interface UpdateMatchInput extends Omit<MatchEventFields, 'tournament_id'> {
  opponent?: string;
  competition?: string;
  match_date?: string;
  kickoff_time?: string;
  location?: string;
  is_home?: boolean;
  status?: MatchStatus;
  goals_for?: number | null;
  goals_against?: number | null;
  notes?: string;
}

export interface UpsertMatchAppearanceEntry {
  unknown_stats?: ('minutes_played' | 'goals' | 'assists')[];
  player_id: string;
  played: boolean;
  started: boolean;
  minutes_played: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  notes: string;
}

export interface UpsertMatchAppearancesInput {
  recorded_by_user_id: string;
  entries: UpsertMatchAppearanceEntry[];
  goals_for?: number;
  goals_against?: number;
  mark_completed: boolean;
}

export interface AcademyRepository {
  readonly storageBackend: 'database' | 'memory';

  // Health / readiness
  ping(): Promise<boolean>;

  // Auth & security helpers
  isTokenRevoked(jti: string): Promise<boolean>;
  revokeToken(jti: string): Promise<void>;
  findUserById(userId: string): Promise<User | null>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserByAuthUserId(authUserId: string): Promise<User | null>;
  requiresPasswordChange?(userId: string): Promise<boolean>;
  linkAuthUserId(userId: string, authUserId: string): Promise<void>;
  toPublicUser(user: User, includeAssignments?: boolean): Promise<PublicUser>;
  getAssignedCategoryIdsForCoach(userId: string, schoolId: string): Promise<Set<string>>;
  getLinkedPlayerIdsForParent(parentUserId: string, schoolId: string): Promise<Set<string>>;

  // Dashboard
  getDashboardCategories(schoolId: string, assignments: Set<string> | null): Promise<Category[]>;
  getDashboardGlobal(from: string, to: string): Promise<DashboardGlobal>;
  countDashboardCoaches(schoolId: string, categoryIds: Set<string>, assignedOnly: boolean): Promise<number>;
  getAnalyticsData(schoolId: string, scope: AnalyticsScope): Promise<AnalyticsData>;
  getDashboardOperations(schoolId: string, categories: Category[], today: string, through: string, calendarOnly?: boolean): Promise<DashboardOperationsData>;
  getDashboardSummary(user: User, scopedSchoolId: string, filters?: DashboardScopeQuery): Promise<DashboardSummary>;

  // Schools
  hasSchool(schoolId: string): Promise<boolean>;
  getSchoolById(schoolId: string): Promise<School | null>;
  listSchoolsWithCounts(): Promise<SchoolWithCounts[]>;
  createSchoolWithDefaults(
    input: CreateSchoolInput
  ): Promise<{ school: School; initial_admin: PublicUser | null }>;
  updateSchoolStatus(schoolId: string, active: boolean): Promise<School | null>;
  updateSchoolProfile(schoolId: string, patch: UpdateSchoolInput): Promise<School | null>;
  updateSchoolLogo(schoolId: string, logo: string | null): Promise<School | null>;

  // Users
  listUsers(schoolId?: string): Promise<PublicUser[]>;
  createUser(input: CreateUserInput): Promise<PublicUser>;
  updateUser(userId: string, patch: UpdateUserInput): Promise<PublicUser | null>;

  // Seasons
  getEvaluationFrequency(schoolId: string, categoryId: string): Promise<EvaluationFrequency>;
  saveEvaluationFrequency(schoolId: string, categoryId: string, seasonId: string, frequency: EvaluationFrequency): Promise<void>;
  listPeriodicAssessments(schoolId: string, filters: PeriodicAssessmentFilters): Promise<PeriodicAssessment[]>;
  createPeriodicAssessment(assessment: PeriodicAssessment): Promise<PeriodicAssessment>;
  listSemesters(schoolId: string, seasonId: string): Promise<SeasonSemester[]>;
  saveSemester(semester: SeasonSemester): Promise<SeasonSemester>;
  listSemesterBaselines(schoolId: string, filters: { seasonId?: string; playerId?: string; kind?: SemesterKind }): Promise<SemesterBaseline[]>;
  correctSemesterBaseline(scope: Pick<SemesterBaseline, 'school_id' | 'season_id' | 'kind' | 'player_id'>,
    change: Omit<BaselineCorrection, 'previous'>, overall: number): Promise<SemesterBaseline | null>;
  listSeasons(schoolId: string): Promise<Season[]>;
  getSeasonById(seasonId: string): Promise<Season | null>;
  findSeasonByName(schoolId: string, name: string): Promise<Season | null>;
  createSeason(input: CreateSeasonInput): Promise<Season>;
  updateSeason(seasonId: string, patch: UpdateSeasonInput): Promise<Season | null>;

  // Categories
  listCategories(
    schoolId: string,
    filters: { seasonId?: string; assignedCatIds: Set<string> | null }
  ): Promise<CategoryWithDetails[]>;
  getCategoryById(categoryId: string): Promise<Category | null>;
  getCategoryDetailsById(categoryId: string): Promise<CategoryWithDetails | null>;
  createCategory(input: CreateCategoryInput): Promise<CategoryWithDetails>;
  updateCategory(categoryId: string, patch: UpdateCategoryInput): Promise<CategoryWithDetails | null>;

  // Players
  listPlayers(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      status?: string;
    }
  ): Promise<PlayerWithDetails[]>;
  getPlayerForParentReport?(schoolId: string, playerId: string, categories: string[]): Promise<Player | null>;
  getPlayerCategoryIdsForReport(schoolId: string, playerId: string): Promise<Set<string>>;
  getPlayerById(playerId: string): Promise<Player | null>;
  getPlayerDetailsById(playerId: string): Promise<PlayerWithDetails | null>;
  createPlayer(input: CreatePlayerInput): Promise<PlayerWithDetails>;
  updatePlayer(playerId: string, patch: UpdatePlayerInput): Promise<PlayerWithDetails | null>;
  changePlayerCategory(
    playerId: string,
    input: ChangePlayerCategoryInput
  ): Promise<PlayerWithDetails | null>;

  // Trainings & Attendance
  getPlayerAttendanceHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerAttendanceHistoryItem[]>;
  listTrainings(
    schoolId: string,
    filters: ListTrainingsFilters
  ): Promise<TrainingSessionWithDetails[]>;
  listTrainingCoachOptions(
    schoolId: string,
    assignedCatIds: Set<string> | null
  ): Promise<TrainingCoachOption[]>;
  getTrainingById(trainingId: string): Promise<TrainingSession | null>;
  getTrainingDetailsById(trainingId: string): Promise<TrainingSessionWithDetails | null>;
  createTraining(input: CreateTrainingInput): Promise<TrainingSessionWithDetails>;
  updateTraining(trainingId: string, patch: UpdateTrainingInput): Promise<TrainingSessionWithDetails | null>;
  trainingDeletion(id: string, actorId: string, request: DeletionRequest): Promise<DeletionResult>;
  listTrainingRosterRevisions(training: TrainingSession): Promise<TrainingRosterRevision[]>;
  saveTrainingRoster(training: TrainingSession, revision: TrainingRosterRevision): Promise<void>;
  trainingRosterEvidence(training: TrainingSession): Promise<string[]>;
  getTrainingAttendanceMembership(training: TrainingSession): Promise<AttendanceMembership>;
  getTrainingAttendance(
    trainingId: string
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null>;
  upsertTrainingAttendance(
    trainingId: string,
    input: UpsertAttendanceInput
  ): Promise<{ training: TrainingSessionWithDetails; roster: AttendanceRosterItem[] } | null>;

  // Evaluations
  listScoringRules(schoolId: string): Promise<ScoringRuleVersion[]>;
  createScoringRules(rules: ScoringRuleVersion): Promise<void>;
  listEventDiscipline(schoolId: string, filters: { playerId?: string; eventId?: string }): Promise<EventDiscipline[]>;
  saveEventDiscipline(record: Omit<EventDiscipline, 'history'>, previousAt: string | null): Promise<EventDiscipline>;
  listPlayerEvaluations(playerId: string, schoolId: string): Promise<PlayerEvaluationWithDetails[]>;
  listEvaluations(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      playerId?: string;
      trainingId?: string;
    }
  ): Promise<PlayerEvaluationWithDetails[]>;
  getEvaluationById(evaluationId: string): Promise<PlayerEvaluation | null>;
  createEvaluation(input: CreateEvaluationInput): Promise<PlayerEvaluationWithDetails>;
  updateEvaluation(
    evaluationId: string,
    patch: UpdateEvaluationInput
  ): Promise<PlayerEvaluationWithDetails | null>;

  // Development Plans
  listPlayerDevelopmentPlans(playerId: string, schoolId: string): Promise<DevelopmentPlanWithDetails[]>;
  listDevelopmentPlans(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      playerId?: string;
      status?: string;
    }
  ): Promise<DevelopmentPlanWithDetails[]>;
  getDevelopmentPlanById(planId: string): Promise<DevelopmentPlan | null>;
  createDevelopmentPlan(input: CreateDevelopmentPlanInput): Promise<DevelopmentPlanWithDetails>;
  updateDevelopmentPlan(
    planId: string,
    patch: UpdateDevelopmentPlanInput
  ): Promise<DevelopmentPlanWithDetails | null>;

  // Matches & Appearances
  getCompetitionPlayer?(kind: 'match' | 'tournament', event: string, player: string):
    Promise<Pick<Player, 'id' | 'school_id' | 'first_name' | 'last_name'> & { category_id: string | null } | null>;
  getPlayerMatchHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): Promise<PlayerMatchHistoryItem[]>;
  listTournaments(schoolId: string, assignedCatIds: Set<string> | null): Promise<Tournament[]>;
  getTournament(id: string): Promise<Tournament | null>;
  saveTournament(tournament: Tournament): Promise<Tournament>;
  listMatches(
    schoolId: string,
    filters: {
      assignedCatIds: Set<string> | null;
      categoryId?: string;
      seasonId?: string;
      status?: string;
    }
  ): Promise<MatchSessionWithDetails[]>;
  getMatchById(matchId: string): Promise<MatchSession | null>;
  getMatchDetailsById(matchId: string): Promise<MatchSessionWithDetails | null>;
  createMatch(input: CreateMatchInput): Promise<MatchSessionWithDetails>;
  updateMatch(matchId: string, patch: UpdateMatchInput): Promise<MatchSessionWithDetails | null>;
  getMatchAppearances(
    matchId: string
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null>;
  upsertMatchAppearances(
    matchId: string,
    input: UpsertMatchAppearancesInput
  ): Promise<{ match: MatchSessionWithDetails; roster: MatchRosterItem[] } | null>;

  // Analytics, Reports & Parent Portal
  getAnalyticsOverview(
    schoolId: string,
    opts: AnalyticsScope
  ): Promise<AnalyticsOverview>;

  getParentChildrenProfiles(parentUserId: string, schoolId: string): Promise<ParentChildProfile[]>;
  getParentChildProfileByPlayerId(playerId: string): Promise<ParentChildProfile | null>;
}
