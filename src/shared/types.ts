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
  id: string;
  school_id: string;
  category_id: string;
  season_id: string;
  coach_id: string;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  location: string;
  focus_area: TrainingFocus;
  status: TrainingStatus;
  notes: string;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface TrainingAttendanceSummary {
  total_players: number;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
}

export interface TrainingSessionWithDetails extends TrainingSession {
  category_name: string;
  age_group: string;
  season_name: string;
  coach_name: string;
  attendance_summary: TrainingAttendanceSummary;
}

export interface AttendanceRecord {
  id: string;
  school_id: string;
  training_session_id: string;
  player_id: string;
  category_id: string;
  season_id: string;
  status: AttendanceStatus;
  absence_reason: AbsenceReason;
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
  active_season_name?: string | null;
  assigned_categories?: CategoryWithDetails[];
}

/**
 * Architectural extension contracts reserved for upcoming phases (Phases 3+).
 */
export interface FutureModuleContracts {
  parent_player_links: {
    id: string;
    school_id: string;
    parent_user_id: string;
    player_id: string;
  };
  player_evaluations: {
    id: string;
    school_id: string;
    player_id: string;
    category_id: string;
    season_id: string;
    evaluator_user_id: string;
  };
  development_plans: {
    id: string;
    school_id: string;
    player_id: string;
    season_id: string;
  };
  matches: {
    id: string;
    school_id: string;
    category_id: string;
    season_id: string;
  };
}
