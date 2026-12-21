import type { AnalyticsDetails } from './analytics.ts';
import type { RatingScale } from './scoring.ts';
import type { EvaluationEventFields, MatchEventFields } from './match-events.ts';
export const UserRole = {
  SUPERADMIN: 'SUPERADMIN',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  HEAD_COACH: 'HEAD_COACH',
  ASSISTANT_COACH: 'ASSISTANT_COACH',
  PARENT: 'PARENT',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const PlayerStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  INJURED: 'injured',
  ARCHIVED: 'archived',
} as const;
export type PlayerStatus = (typeof PlayerStatus)[keyof typeof PlayerStatus];

export const DominantFoot = {
  RIGHT: 'right',
  LEFT: 'left',
  BOTH: 'both',
} as const;
export type DominantFoot = (typeof DominantFoot)[keyof typeof DominantFoot];

export const PlayerPosition = {
  GK: 'GK',
  DF: 'DF',
  MF: 'MF',
  FW: 'FW',
} as const;
export type PlayerPosition = (typeof PlayerPosition)[keyof typeof PlayerPosition];

export const PlayerGender = {
  M: 'M',
  F: 'F',
  OTHER: 'other',
} as const;
export type PlayerGender = (typeof PlayerGender)[keyof typeof PlayerGender];

export const CoachAssignmentRole = {
  HEAD_COACH: 'HEAD_COACH',
  ASSISTANT_COACH: 'ASSISTANT_COACH',
} as const;
export type CoachAssignmentRole = (typeof CoachAssignmentRole)[keyof typeof CoachAssignmentRole];

export interface School {
  id: string;
  name: string;
  short_name: string;
  logo: string | null;
  address: string;
  city: string;
  country: string;
  contact_email: string;
  phone: string;
  active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface User {
  id: string;
  auth_user_id?: string | null;
  school_id: string;
  first_name: string;
  last_name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface LinkedPlayerSummary {
  player_id: string;
  first_name: string;
  last_name: string;
  category_name: string;
  season_name: string;
}

export interface PublicUser {
  id: string;
  school_id: string;
  first_name: string;
  last_name: string;
  email: string;
  role: UserRole;
  active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
  assigned_categories?: CoachCategoryAssignmentSummary[];
  linked_players?: LinkedPlayerSummary[];
}

export interface Season {
  id: string;
  school_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  school_id: string;
  season_id: string;
  name: string;
  age_group: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CoachCategoryAssignment {
  id: string;
  school_id: string;
  category_id: string;
  user_id: string;
  assignment_role: CoachAssignmentRole;
  created_at: string;
}

export interface CoachCategoryAssignmentSummary {
  category_id: string;
  category_name: string;
  season_id: string;
  season_name: string;
  assignment_role: CoachAssignmentRole;
}

export interface CategoryCoachInfo {
  user_id: string;
  first_name: string;
  last_name: string;
  email: string;
  assignment_role: CoachAssignmentRole;
}

export interface CategoryWithDetails extends Category {
  season_name: string;
  head_coaches: CategoryCoachInfo[];
  head_coach: CategoryCoachInfo | null;
  assistant_coaches: CategoryCoachInfo[];
  player_count: number;
}

export interface Player {
  id: string;
  school_id: string;
  category_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: PlayerGender;
  position: PlayerPosition;
  dominant_foot: DominantFoot;
  joined_date: string;
  status: PlayerStatus;
  notes: string;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface PlayerCategoryHistory {
  id: string;
  school_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  valid_from: string;
  valid_to: string | null;
  notes: string;
  created_at: string;
}

export interface PlayerCategoryHistoryWithDetails extends PlayerCategoryHistory {
  category_name: string;
  age_group: string;
  season_name: string;
}

export interface PlayerWithDetails extends Player {
  category_name: string;
  age_group: string;
  season_id: string;
  season_name: string;
  history: PlayerCategoryHistoryWithDetails[];
}

export const TrainingStatus = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type TrainingStatus = (typeof TrainingStatus)[keyof typeof TrainingStatus];

export const TrainingFocus = {
  TECHNICAL: 'technical',
  TACTICAL: 'tactical',
  CONDITIONING: 'conditioning',
  MATCH_PREP: 'match_prep',
  RECOVERY: 'recovery',
  UNKNOWN: 'unknown',
} as const;
export type TrainingFocus = (typeof TrainingFocus)[keyof typeof TrainingFocus];

export const AttendanceStatus = {
  PRESENT: 'present',
  LATE: 'late',
  ABSENT: 'absent',
  EXCUSED: 'excused',
} as const;
export type AttendanceStatus = (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

export const AbsenceReason = {
  NONE: 'none',
  ILLNESS: 'illness',
  INJURY: 'injury',
  SCHOOL_OBLIGATIONS: 'school_obligations',
  FAMILY: 'family',
  OTHER: 'other',
} as const;
export type AbsenceReason = (typeof AbsenceReason)[keyof typeof AbsenceReason];

export interface TrainingSession {
  confirmed_roster?: string[];
  id: string;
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
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface TrainingAttendanceSummary {
  total_players: number | null;
  coverage?: import('./dashboard.ts').TrainingAttendanceCoverage;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  rated_count: number;
  avg_training_rating: number | null;
}

export interface TrainingSessionWithDetails extends TrainingSession {
  category_name: string;
  age_group: string;
  season_name: string;
  coach_name: string;
  duration_minutes: number | null;
  category_coaches: CategoryCoachInfo[];
  attendance_summary: TrainingAttendanceSummary;
}

export const TrainingPeriodType = {
  DAY: 'day',
  WEEK: 'week',
  MONTH: 'month',
  QUARTER: 'quarter',
  HALF_YEAR: 'half_year',
  YEAR: 'year',
  SEASON: 'season',
  CUSTOM: 'custom',
  ALL: 'all',
} as const;
export type TrainingPeriodType = (typeof TrainingPeriodType)[keyof typeof TrainingPeriodType];

export interface TrainingsPeriodSummary {
  total_trainings: number;
  completed_trainings: number;
  scheduled_trainings: number;
  cancelled_trainings: number;
  total_duration_minutes: number | null;
  avg_duration_minutes: number | null;
  total_present: number;
  total_absent: number;
  total_recorded: number;
  attendance_rate: number | null;
}

export interface TrainingCoachOption {
  user_id: string;
  name: string;
}

export interface TrainingListResponse {
  trainings: TrainingSessionWithDetails[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  summary: TrainingsPeriodSummary;
  available_coaches: TrainingCoachOption[];
}

export interface AttendanceRecord {
  original_training_rating?: number;
  rating_scale?: RatingScale;
  id: string;
  school_id: string;
  training_session_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  status: AttendanceStatus;
  absence_reason: AbsenceReason;
  training_rating: number | null;
  notes: string;
  recorded_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface AttendanceRosterItem {
  player_id: string;
  first_name: string;
  last_name: string;
  position: PlayerPosition;
  player_status: PlayerStatus;
  record: AttendanceRecord | null;
}

export interface PlayerAttendanceHistoryItem {
  rating_scale?: RatingScale;
  id: string;
  training_session_id: string;
  training_title: string;
  session_date: string;
  category_id: string;
  category_name: string;
  season_id: string;
  season_name: string;
  status: AttendanceStatus;
  absence_reason: AbsenceReason;
  training_rating: number | null;
  notes: string;
}

// ---------------------------------------------------------------------------
// Phase 3: Performance Evaluations, Player Development & Matches
// ---------------------------------------------------------------------------

export const DevelopmentFocus = {
  TECHNICAL: 'technical',
  TACTICAL: 'tactical',
  PHYSICAL: 'physical',
  MENTAL: 'mental',
} as const;
export type DevelopmentFocus = (typeof DevelopmentFocus)[keyof typeof DevelopmentFocus];

export const DevelopmentPlanStatus = {
  ACTIVE: 'active',
  ACHIEVED: 'achieved',
  PAUSED: 'paused',
} as const;
export type DevelopmentPlanStatus =
  (typeof DevelopmentPlanStatus)[keyof typeof DevelopmentPlanStatus];

export const MatchStatus = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type MatchStatus = (typeof MatchStatus)[keyof typeof MatchStatus];

export const EvaluationRemarkSentiment = {
  POSITIVE: 'positive',
  NEGATIVE: 'negative',
} as const;
export type EvaluationRemarkSentiment =
  (typeof EvaluationRemarkSentiment)[keyof typeof EvaluationRemarkSentiment];

export const EvaluationRemarkCode = {
  WORK_ETHIC: 'WORK_ETHIC',
  TEAM_PLAY: 'TEAM_PLAY',
  DISCIPLINE_FOCUS: 'DISCIPLINE_FOCUS',
  GAME_IMPACT: 'GAME_IMPACT',
  LACK_OF_FOCUS: 'LACK_OF_FOCUS',
  ATTITUDE_DISCIPLINE: 'ATTITUDE_DISCIPLINE',
  EFFORT_DROP: 'EFFORT_DROP',
  TACTICAL_NEGLIGENCE: 'TACTICAL_NEGLIGENCE',
} as const;
export type EvaluationRemarkCode =
  (typeof EvaluationRemarkCode)[keyof typeof EvaluationRemarkCode];

export const EVALUATION_REMARK_CATALOG: Record<
  EvaluationRemarkCode,
  { code: EvaluationRemarkCode; sentiment: EvaluationRemarkSentiment; weight: number }
> = {
  [EvaluationRemarkCode.WORK_ETHIC]: {
    code: EvaluationRemarkCode.WORK_ETHIC,
    sentiment: EvaluationRemarkSentiment.POSITIVE,
    weight: 0.5,
  },
  [EvaluationRemarkCode.TEAM_PLAY]: {
    code: EvaluationRemarkCode.TEAM_PLAY,
    sentiment: EvaluationRemarkSentiment.POSITIVE,
    weight: 0.5,
  },
  [EvaluationRemarkCode.DISCIPLINE_FOCUS]: {
    code: EvaluationRemarkCode.DISCIPLINE_FOCUS,
    sentiment: EvaluationRemarkSentiment.POSITIVE,
    weight: 0,
  },
  [EvaluationRemarkCode.GAME_IMPACT]: {
    code: EvaluationRemarkCode.GAME_IMPACT,
    sentiment: EvaluationRemarkSentiment.POSITIVE,
    weight: 0.5,
  },
  [EvaluationRemarkCode.LACK_OF_FOCUS]: {
    code: EvaluationRemarkCode.LACK_OF_FOCUS,
    sentiment: EvaluationRemarkSentiment.NEGATIVE,
    weight: -0.5,
  },
  [EvaluationRemarkCode.ATTITUDE_DISCIPLINE]: {
    code: EvaluationRemarkCode.ATTITUDE_DISCIPLINE,
    sentiment: EvaluationRemarkSentiment.NEGATIVE,
    weight: 0,
  },
  [EvaluationRemarkCode.EFFORT_DROP]: {
    code: EvaluationRemarkCode.EFFORT_DROP,
    sentiment: EvaluationRemarkSentiment.NEGATIVE,
    weight: -0.5,
  },
  [EvaluationRemarkCode.TACTICAL_NEGLIGENCE]: {
    code: EvaluationRemarkCode.TACTICAL_NEGLIGENCE,
    sentiment: EvaluationRemarkSentiment.NEGATIVE,
    weight: -0.5,
  },
};

export interface PlayerEvaluation extends EvaluationEventFields {
  original_scores?: Record<string, unknown>;
  rating_scale?: RatingScale;
  id: string;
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
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface PlayerEvaluationWithDetails extends PlayerEvaluation {
  player_first_name: string;
  player_last_name: string;
  player_position: PlayerPosition;
  category_name: string;
  season_name: string;
  evaluator_name: string;
}

export interface DevelopmentPlan {
  id: string;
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
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface DevelopmentPlanWithDetails extends DevelopmentPlan {
  player_first_name: string;
  player_last_name: string;
  player_position: PlayerPosition;
  category_name: string;
  season_name: string;
  created_by_name: string;
}

export interface MatchSession extends MatchEventFields {
  id: string;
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
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface MatchSummaryStats {
  recorded_performance?: ReturnType<typeof import('./match-events.ts').summarizeAppearances>;
  total_players: number;
  appearances_recorded: number;
  players_played: number;
  total_goals: number;
  total_assists: number;
}

export interface MatchSessionWithDetails extends MatchSession {
  category_name: string;
  age_group: string;
  season_name: string;
  coach_name: string;
  stats_summary: MatchSummaryStats;
}

export interface MatchAppearance {
  unknown_stats?: ('minutes_played' | 'goals' | 'assists')[];
  id: string;
  school_id: string;
  match_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  played: boolean;
  started: boolean;
  minutes_played: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  notes: string;
  recorded_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface MatchRosterItem {
  player_id: string;
  first_name: string;
  last_name: string;
  position: PlayerPosition;
  player_status: PlayerStatus;
  appearance: MatchAppearance | null;
}

export interface PlayerMatchHistoryItem {
  tournament_id?: string | null;
  unknown_stats?: ('minutes_played' | 'goals' | 'assists')[];
  id: string;
  match_id: string;
  opponent: string;
  competition: string;
  match_date: string;
  is_home: boolean;
  match_status: MatchStatus;
  goals_for: number | null;
  goals_against: number | null;
  category_id: string;
  category_name: string;
  season_id: string;
  season_name: string;
  played: boolean;
  started: boolean;
  minutes_played: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  notes: string;
}

export interface DashboardSummary {
  role: UserRole;
  school_name?: string;
  school_short_name?: string;
  school_logo?: string | null;
  total_schools?: number;
  active_schools?: number;
  total_users?: number;
  coach_count?: number;
  category_count?: number;
  player_count?: number;
  training_count?: number;
  completed_training_count?: number;
  attendance_rate?: number | null;
  match_count?: number;
  completed_match_count?: number;
  evaluation_count?: number;
  active_development_plans_count?: number;
  linked_children_count?: number;
  active_season_name?: string | null;
  assigned_categories?: Pick<CategoryWithDetails, 'id' | 'name' | 'age_group' | 'season_name' | 'player_count'>[];
}

// ---------------------------------------------------------------------------
// Phase 4: Analytics, Reports & Parent Portal
// ---------------------------------------------------------------------------

export interface ParentPlayerLink {
  id: string;
  school_id: string;
  parent_user_id: string;
  player_id: string;
  relationship: 'parent' | 'guardian';
  created_at: string;
}

export interface AnalyticsCategoryBreakdown {
  category_id: string;
  category_name: string;
  age_group: string;
  season_id: string;
  season_name: string;
  player_count: number;
  training_count: number;
  completed_training_count: number;
  attendance_rate: number | null;
  avg_training_rating: number | null;
  match_count: number;
  completed_match_count: number;
  wins: number;
  draws: number;
  losses: number;
  goals_for: number | null;
  goals_against: number | null;
  evaluation_count: number;
  avg_overall_rating: number | null;
  positive_remarks_count: number;
  negative_remarks_count: number;
  active_plans_count: number;
  achieved_plans_count: number;
}

export interface AnalyticsTopContributor {
  player_id: string;
  first_name: string;
  last_name: string;
  category_name: string;
  season_name: string;
  position: PlayerPosition;
  appearances: number;
  minutes_played: number | null;
  goals: number | null;
  assists: number | null;
  latest_overall_rating: number | null;
}

export interface AnalyticsOverview {
  details: AnalyticsDetails;
  scope_season_id: string | null;
  scope_category_id: string | null;
  summary: {
    active_players: number;
    total_players: number;
    training_count: number;
    completed_training_count: number;
    attendance_rate: number | null;
    match_count: number;
    completed_match_count: number;
    wins: number;
    draws: number;
    losses: number;
    goals_for: number | null;
    goals_against: number | null;
    evaluation_count: number;
    avg_overall_rating: number | null;
    positive_remarks_count: number;
    negative_remarks_count: number;
    active_plans_count: number;
    achieved_plans_count: number;
    paused_plans_count: number;
    plan_completion_rate: number | null;
  };
  evaluation_averages: {
    technical: number | null;
    tactical: number | null;
    physical: number | null;
    mental: number | null;
    overall: number | null;
  };
  remarks_summary: {
    total_positive: number;
    total_negative: number;
    net_adjustment_avg: number | null;
    by_code: Record<EvaluationRemarkCode, number>;
  };
  attendance_breakdown: {
    total_records: number;
    present: number;
    late: number;
    excused: number;
    absent: number;
    rated_records: number;
    avg_training_rating: number | null;
    reasons: Record<AbsenceReason, number>;
  };
  category_breakdown: AnalyticsCategoryBreakdown[];
  top_contributors: AnalyticsTopContributor[];
}

export const ReportType = {
  ATTENDANCE: 'attendance',
  PERFORMANCE: 'performance',
  MATCHES: 'matches',
  ROSTER: 'roster',
  SCORING: 'scoring',
} as const;
export type ReportType = (typeof ReportType)[keyof typeof ReportType];

export interface ReportPreview {
  type: ReportType;
  generated_at: string;
  school_name: string;
  season_label: string;
  category_label: string;
  period_label?: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface ParentChildProfile {
  player: {
    id: string;
    school_id: string;
    first_name: string;
    last_name: string;
    date_of_birth: string;
    gender: PlayerGender;
    position: PlayerPosition;
    dominant_foot: DominantFoot;
    joined_date: string;
    status: PlayerStatus;
    category_id: string;
    category_name: string;
    age_group: string;
    season_id: string;
    season_name: string;
    history: PlayerCategoryHistoryWithDetails[];
  };
  attendance: {
    history: PlayerAttendanceHistoryItem[];
    summary: {
      total: number;
      present: number;
      late: number;
      absent: number;
      excused: number;
      rate: number | null;
      avg_training_rating: number | null;
    };
  };
  evaluations: PlayerEvaluationWithDetails[];
  development_plans: DevelopmentPlanWithDetails[];
  matches: {
    history: PlayerMatchHistoryItem[];
    summary: {
      appearances: number;
      minutes_played: number;
      goals: number;
      assists: number;
    };
  };
}
