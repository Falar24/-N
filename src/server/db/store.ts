import type { EvaluationFrequency, PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import type { SeasonSemester, SemesterBaseline } from '../../shared/semester.ts';
import { normalizeEvaluation, normalizedScore } from '../../shared/scoring.ts';
import { summarizeAppearances } from '../../shared/match-events.ts';
import crypto from 'node:crypto';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DevelopmentFocus,
  DevelopmentPlanStatus,
  DominantFoot,
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkCode,
  EvaluationRemarkSentiment,
  MatchStatus,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  ReportType,
  TrainingFocus,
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
  type CoachCategoryAssignment,
  type CoachCategoryAssignmentSummary,
  type DevelopmentPlan,
  type DevelopmentPlanWithDetails,
  type LinkedPlayerSummary,
  type MatchAppearance,
  type MatchRosterItem,
  type MatchSession,
  type MatchSessionWithDetails,
  type ParentChildProfile,
  type ParentPlayerLink,
  type Player,
  type PlayerAttendanceHistoryItem,
  type PlayerCategoryHistory,
  type PlayerCategoryHistoryWithDetails,
  type PlayerEvaluation,
  type PlayerEvaluationWithDetails,
  type PlayerMatchHistoryItem,
  type PlayerWithDetails,
  type PublicUser,
  type ReportPreview,
  type School,
  type Season,
  type TrainingSession,
  type TrainingSessionWithDetails,
  type User,
} from '../../shared/types.ts';
import { computeTrainingDurationMinutes } from '../../shared/training-dates.ts';
import { hashPassword } from '../security/auth.ts';

export class AcademyDataStore {
  public schools = new Map<string, School>();
  public users = new Map<string, User>();
  public seasons = new Map<string, Season>();
  public categories = new Map<string, Category>();
  public coachAssignments = new Map<string, CoachCategoryAssignment>();
  public players = new Map<string, Player>();
  public playerHistory = new Map<string, PlayerCategoryHistory>();
  public trainingSessions = new Map<string, TrainingSession>();
  public attendanceRecords = new Map<string, AttendanceRecord>();
  public playerEvaluations = new Map<string, PlayerEvaluation>();
  public evaluationFrequencies = new Map<string, EvaluationFrequency>();
  public periodicAssessments = new Map<string, PeriodicAssessment>();
  public semesters = new Map<string, SeasonSemester>();
  public semesterBaselines = new Map<string, SemesterBaseline>();
  public developmentPlans = new Map<string, DevelopmentPlan>();
  public matches = new Map<string, MatchSession>();
  public matchAppearances = new Map<string, MatchAppearance>();
  public parentPlayerLinks = new Map<string, ParentPlayerLink>();
  public revokedTokenIds = new Set<string>();

  public toPublicUser(user: User, includeAssignments = true): PublicUser {
    const { password_hash: _ignoredPassword, auth_user_id: _ignoredAuthId, ...rest } = user;
    const publicUser: PublicUser = { ...rest };
    if (includeAssignments) {
      publicUser.assigned_categories = this.getUserCategoryAssignments(user.id, user.school_id);
      if (user.role === UserRole.PARENT) {
        publicUser.linked_players = this.getLinkedPlayersForParent(user.id, user.school_id);
      }
    }
    return publicUser;
  }

  public getUserCategoryAssignments(userId: string, schoolId: string): CoachCategoryAssignmentSummary[] {
    const results: CoachCategoryAssignmentSummary[] = [];
    for (const assignment of this.coachAssignments.values()) {
      if (assignment.user_id !== userId || assignment.school_id !== schoolId) continue;
      const category = this.categories.get(assignment.category_id);
      if (!category || category.school_id !== schoolId) continue;
      const season = this.seasons.get(category.season_id);
      results.push({
        category_id: category.id,
        category_name: category.name,
        season_id: category.season_id,
        season_name: season?.name ?? '',
        assignment_role: assignment.assignment_role,
      });
    }
    return results;
  }

  public getAssignedCategoryIdsForCoach(userId: string, schoolId: string): Set<string> {
    const ids = new Set<string>();
    for (const assignment of this.coachAssignments.values()) {
      if (assignment.user_id === userId && assignment.school_id === schoolId) {
        ids.add(assignment.category_id);
      }
    }
    return ids;
  }

  public getCategoryWithDetails(category: Category): CategoryWithDetails {
    const season = this.seasons.get(category.season_id);
    const headCoaches: CategoryCoachInfo[] = [];
    const assistantCoaches: CategoryCoachInfo[] = [];

    for (const assignment of this.coachAssignments.values()) {
      if (assignment.category_id !== category.id || assignment.school_id !== category.school_id) continue;
      const coach = this.users.get(assignment.user_id);
      if (!coach || coach.school_id !== category.school_id) continue;
      const info: CategoryCoachInfo = {
        user_id: coach.id,
        first_name: coach.first_name,
        last_name: coach.last_name,
        email: coach.email,
        assignment_role: assignment.assignment_role,
      };
      if (assignment.assignment_role === CoachAssignmentRole.HEAD_COACH) {
        headCoaches.push(info);
      } else {
        assistantCoaches.push(info);
      }
    }

    let playerCount = 0;
    for (const player of this.players.values()) {
      if (player.school_id === category.school_id && player.category_id === category.id) {
        playerCount += 1;
      }
    }

    return {
      ...category,
      season_name: season?.name ?? '',
      head_coaches: headCoaches,
      head_coach: headCoaches[0] ?? null,
      assistant_coaches: assistantCoaches,
      player_count: playerCount,
    };
  }

  public getPlayerWithDetails(player: Player): PlayerWithDetails {
    const category = this.categories.get(player.category_id);
    const season = category ? this.seasons.get(category.season_id) : undefined;
    const history: PlayerCategoryHistoryWithDetails[] = [];

    for (const entry of this.playerHistory.values()) {
      if (entry.player_id !== player.id || entry.school_id !== player.school_id) continue;
      const histCat = this.categories.get(entry.category_id);
      const histSeason = this.seasons.get(entry.season_id);
      history.push({
        ...entry,
        category_name: histCat?.name ?? '',
        age_group: histCat?.age_group ?? '',
        season_name: histSeason?.name ?? '',
      });
    }

    history.sort((a, b) => a.valid_from.localeCompare(b.valid_from) || a.created_at.localeCompare(b.created_at));

    return {
      ...player,
      category_name: category?.name ?? '',
      age_group: category?.age_group ?? '',
      season_id: category?.season_id ?? '',
      season_name: season?.name ?? '',
      history,
    };
  }

  public findUserByEmail(email: string): User | undefined {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) return user;
    }
    return undefined;
  }

  public setCoachCategoryAssignments(
    schoolId: string,
    userId: string,
    assignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }>
  ): void {
    // Remove existing assignments for this user within this school
    for (const [id, assignment] of this.coachAssignments.entries()) {
      if (assignment.user_id === userId && assignment.school_id === schoolId) {
        this.coachAssignments.delete(id);
      }
    }

    const now = new Date().toISOString();
    for (const item of assignments) {
      const cat = this.categories.get(item.category_id);
      if (!cat || cat.school_id !== schoolId) continue;
      const id = crypto.randomUUID();
      this.coachAssignments.set(id, {
        id,
        school_id: schoolId,
        category_id: item.category_id,
        user_id: userId,
        assignment_role: item.assignment_role,
        created_at: now,
      });
    }
  }

  public setCategoryCoaches(
    schoolId: string,
    categoryId: string,
    headCoachIds: string[] | string | null,
    assistantCoachIds: string[]
  ): void {
    for (const [id, assignment] of this.coachAssignments.entries()) {
      if (assignment.category_id === categoryId && assignment.school_id === schoolId) {
        this.coachAssignments.delete(id);
      }
    }

    const heads = Array.isArray(headCoachIds)
      ? headCoachIds
      : headCoachIds
      ? [headCoachIds]
      : [];

    const now = new Date().toISOString();
    const uniqueHeads = Array.from(new Set(heads));
    for (const headId of uniqueHeads) {
      const id = crypto.randomUUID();
      this.coachAssignments.set(id, {
        id,
        school_id: schoolId,
        category_id: categoryId,
        user_id: headId,
        assignment_role: CoachAssignmentRole.HEAD_COACH,
        created_at: now,
      });
    }

    const uniqueAssistants = Array.from(new Set(assistantCoachIds)).filter((cid) => !uniqueHeads.includes(cid));
    for (const assistantId of uniqueAssistants) {
      const id = crypto.randomUUID();
      this.coachAssignments.set(id, {
        id,
        school_id: schoolId,
        category_id: categoryId,
        user_id: assistantId,
        assignment_role: CoachAssignmentRole.ASSISTANT_COACH,
        created_at: now,
      });
    }
  }

  public getTrainingWithDetails(training: TrainingSession): TrainingSessionWithDetails {
    const category = this.categories.get(training.category_id);
    const season = this.seasons.get(training.season_id);
    const coach = this.users.get(training.coach_id);

    const roster = this.getTrainingAttendanceRoster(training);
    let recorded = 0;
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let ratedCount = 0;
    let ratingSum = 0;

    for (const item of roster) {
      if (!item.record) continue;
      recorded += 1;
      if (item.record.status === AttendanceStatus.PRESENT) present += 1;
      else if (item.record.status === AttendanceStatus.LATE) late += 1;
      else if (item.record.status === AttendanceStatus.ABSENT) absent += 1;
      else if (item.record.status === AttendanceStatus.EXCUSED) excused += 1;
      if (item.record.training_rating !== null) {
        ratedCount += 1;
        ratingSum += item.record.training_rating;
      }
    }

    const categoryCoaches: CategoryCoachInfo[] = [];
    for (const assignment of this.coachAssignments.values()) {
      if (assignment.category_id !== training.category_id || assignment.school_id !== training.school_id) continue;
      const assignedCoach = this.users.get(assignment.user_id);
      if (!assignedCoach || assignedCoach.school_id !== training.school_id) continue;
      categoryCoaches.push({
        user_id: assignedCoach.id,
        first_name: assignedCoach.first_name,
        last_name: assignedCoach.last_name,
        email: assignedCoach.email,
        assignment_role: assignment.assignment_role,
      });
    }
    categoryCoaches.sort(
      (a, b) =>
        (a.assignment_role === b.assignment_role
          ? 0
          : a.assignment_role === CoachAssignmentRole.HEAD_COACH
            ? -1
            : 1) ||
        a.last_name.localeCompare(b.last_name) ||
        a.first_name.localeCompare(b.first_name)
    );

    return {
      ...training,
      category_name: category?.name ?? '',
      age_group: category?.age_group ?? '',
      season_name: season?.name ?? '',
      coach_name: coach ? `${coach.first_name} ${coach.last_name}` : '',
      duration_minutes: computeTrainingDurationMinutes(training.start_time, training.end_time),
      category_coaches: categoryCoaches,
      attendance_summary: {
        total_players: roster.length,
        recorded,
        present,
        late,
        absent,
        excused,
        rated_count: ratedCount,
        avg_training_rating: ratedCount > 0 ? Number((ratingSum / ratedCount).toFixed(2)) : null,
      },
    };
  }

  public getTrainingAttendanceRoster(training: TrainingSession): AttendanceRosterItem[] {
    const recordByPlayerId = new Map<string, AttendanceRecord>();
    for (const rec of this.attendanceRecords.values()) {
      if (rec.training_session_id === training.id && rec.school_id === training.school_id) {
        recordByPlayerId.set(rec.player_id, {
          ...rec, training_rating: rec.training_rating === null ? null : normalizedScore(rec.training_rating, rec.rating_scale),
        });
      }
    }

    const rosterPlayers = new Map<string, Player>();
    for (const player of this.players.values()) {
      if (player.school_id !== training.school_id) continue;
      const inCategoryNow =
        player.category_id === training.category_id &&
        (player.status === PlayerStatus.ACTIVE || player.status === PlayerStatus.INJURED);
      if (inCategoryNow || recordByPlayerId.has(player.id)) {
        rosterPlayers.set(player.id, player);
      }
    }

    return Array.from(rosterPlayers.values())
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
      .map((player) => ({
        player_id: player.id,
        first_name: player.first_name,
        last_name: player.last_name,
        position: player.position,
        player_status: player.status,
        record: recordByPlayerId.get(player.id) ?? null,
      }));
  }

  public getPlayerAttendanceHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): PlayerAttendanceHistoryItem[] {
    const items: PlayerAttendanceHistoryItem[] = [];
    for (const rec of this.attendanceRecords.values()) {
      if (rec.player_id !== playerId || rec.school_id !== schoolId) continue;
      if (seasonId && rec.season_id !== seasonId) continue;
      const training = this.trainingSessions.get(rec.training_session_id);
      if (!training || training.school_id !== schoolId) continue;
      const category = this.categories.get(rec.category_id);
      const season = this.seasons.get(rec.season_id);
      items.push({
        id: rec.id,
        training_session_id: training.id,
        training_title: training.title,
        session_date: training.session_date,
        category_id: rec.category_id,
        category_name: category?.name ?? '',
        season_id: rec.season_id,
        season_name: season?.name ?? '',
        status: rec.status,
        absence_reason: rec.absence_reason,
        training_rating: rec.training_rating === null ? null : normalizedScore(rec.training_rating, rec.rating_scale),
        notes: rec.notes,
      });
    }
    return items.sort((a, b) => b.session_date.localeCompare(a.session_date));
  }

  public getEvaluationWithDetails(ev: PlayerEvaluation): PlayerEvaluationWithDetails {
    const player = this.players.get(ev.player_id);
    const category = this.categories.get(ev.category_id);
    const season = this.seasons.get(ev.season_id);
    const evaluator = this.users.get(ev.evaluator_user_id);

    return {
      ...normalizeEvaluation(ev),
      player_first_name: player?.first_name ?? '',
      player_last_name: player?.last_name ?? '',
      player_position: player?.position ?? PlayerPosition.MF,
      category_name: category?.name ?? '',
      season_name: season?.name ?? '',
      evaluator_name: evaluator ? `${evaluator.first_name} ${evaluator.last_name}` : '',
    };
  }

  public getDevelopmentPlanWithDetails(plan: DevelopmentPlan): DevelopmentPlanWithDetails {
    const player = this.players.get(plan.player_id);
    const category = this.categories.get(plan.category_id);
    const season = this.seasons.get(plan.season_id);
    const creator = this.users.get(plan.created_by_user_id);

    return {
      ...plan,
      player_first_name: player?.first_name ?? '',
      player_last_name: player?.last_name ?? '',
      player_position: player?.position ?? PlayerPosition.MF,
      category_name: category?.name ?? '',
      season_name: season?.name ?? '',
      created_by_name: creator ? `${creator.first_name} ${creator.last_name}` : '',
    };
  }

  public getMatchRoster(match: MatchSession): MatchRosterItem[] {
    const appearanceByPlayerId = new Map<string, MatchAppearance>();
    for (const app of this.matchAppearances.values()) {
      if (app.match_id === match.id && app.school_id === match.school_id) {
        appearanceByPlayerId.set(app.player_id, app);
      }
    }

    const rosterPlayers = new Map<string, Player>();
    for (const player of this.players.values()) {
      if (player.school_id !== match.school_id) continue;
      const inCategoryNow =
        player.category_id === match.category_id &&
        (player.status === PlayerStatus.ACTIVE || player.status === PlayerStatus.INJURED);
      if (inCategoryNow || appearanceByPlayerId.has(player.id)) {
        rosterPlayers.set(player.id, player);
      }
    }

    return Array.from(rosterPlayers.values())
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
      .map((player) => ({
        player_id: player.id,
        first_name: player.first_name,
        last_name: player.last_name,
        position: player.position,
        player_status: player.status,
        appearance: appearanceByPlayerId.get(player.id) ?? null,
      }));
  }

  public getMatchWithDetails(match: MatchSession): MatchSessionWithDetails {
    const category = this.categories.get(match.category_id);
    const season = this.seasons.get(match.season_id);
    const coach = this.users.get(match.coach_id);
    const roster = this.getMatchRoster(match);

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

    return {
      ...match,
      category_name: category?.name ?? '',
      age_group: category?.age_group ?? '',
      season_name: season?.name ?? '',
      coach_name: coach ? `${coach.first_name} ${coach.last_name}` : '',
      stats_summary: {
        total_players: roster.length,
        appearances_recorded: appearancesRecorded,
        players_played: playersPlayed,
        total_goals: totalGoals,
        total_assists: totalAssists,
        recorded_performance: summarizeAppearances(roster.flatMap((item) => item.appearance ? [item.appearance] : [])),
      },
    };
  }

  public getPlayerMatchHistory(
    playerId: string,
    schoolId: string,
    seasonId?: string
  ): PlayerMatchHistoryItem[] {
    const items: PlayerMatchHistoryItem[] = [];
    for (const app of this.matchAppearances.values()) {
      if (app.player_id !== playerId || app.school_id !== schoolId) continue;
      if (seasonId && app.season_id !== seasonId) continue;
      const match = this.matches.get(app.match_id);
      if (!match || match.school_id !== schoolId) continue;
      const category = this.categories.get(app.category_id);
      const season = this.seasons.get(app.season_id);
      items.push({
        id: app.id,
        match_id: match.id,
        opponent: match.opponent,
        competition: match.competition,
        match_date: match.match_date,
        is_home: match.is_home,
        match_status: match.status,
        goals_for: match.goals_for,
        goals_against: match.goals_against,
        category_id: app.category_id,
        category_name: category?.name ?? '',
        season_id: app.season_id,
        season_name: season?.name ?? '',
        played: app.played,
        started: app.started,
        minutes_played: app.minutes_played,
        unknown_stats: app.unknown_stats,
        tournament_id: match.tournament_id,
        goals: app.goals,
        assists: app.assists,
        yellow_cards: app.yellow_cards,
        red_cards: app.red_cards,
        notes: app.notes,
      });
    }
    return items.sort((a, b) => b.match_date.localeCompare(a.match_date));
  }

  public getLinkedPlayerIdsForParent(parentUserId: string, schoolId: string): Set<string> {
    const ids = new Set<string>();
    for (const link of this.parentPlayerLinks.values()) {
      if (link.parent_user_id === parentUserId && link.school_id === schoolId) {
        ids.add(link.player_id);
      }
    }
    return ids;
  }

  public getLinkedPlayersForParent(parentUserId: string, schoolId: string): LinkedPlayerSummary[] {
    const results: LinkedPlayerSummary[] = [];
    for (const link of this.parentPlayerLinks.values()) {
      if (link.parent_user_id !== parentUserId || link.school_id !== schoolId) continue;
      const player = this.players.get(link.player_id);
      if (!player || player.school_id !== schoolId) continue;
      const category = this.categories.get(player.category_id);
      const season = category ? this.seasons.get(category.season_id) : undefined;
      results.push({
        player_id: player.id,
        first_name: player.first_name,
        last_name: player.last_name,
        category_name: category?.name ?? '',
        season_name: season?.name ?? '',
      });
    }
    return results.sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  }

  public setParentPlayerLinks(schoolId: string, parentUserId: string, playerIds: string[]): void {
    for (const [id, link] of this.parentPlayerLinks.entries()) {
      if (link.parent_user_id === parentUserId && link.school_id === schoolId) {
        this.parentPlayerLinks.delete(id);
      }
    }

    const now = new Date().toISOString();
    const uniqueIds = Array.from(new Set(playerIds));
    for (const playerId of uniqueIds) {
      const player = this.players.get(playerId);
      if (!player || player.school_id !== schoolId) continue;
      const id = crypto.randomUUID();
      this.parentPlayerLinks.set(id, {
        id,
        school_id: schoolId,
        parent_user_id: parentUserId,
        player_id: playerId,
        relationship: 'parent',
        created_at: now,
      });
    }
  }

  public getParentChildProfile(player: Player): ParentChildProfile {
    const detailed = this.getPlayerWithDetails(player);
    const attendanceHistory = this.getPlayerAttendanceHistory(player.id, player.school_id);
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

    const evaluations = Array.from(this.playerEvaluations.values())
      .filter((ev) => ev.player_id === player.id && ev.school_id === player.school_id)
      .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date))
      .map((ev) => this.getEvaluationWithDetails(ev));

    const developmentPlans = Array.from(this.developmentPlans.values())
      .filter((dp) => dp.player_id === player.id && dp.school_id === player.school_id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((dp) => this.getDevelopmentPlanWithDetails(dp));

    const matchHistory = this.getPlayerMatchHistory(player.id, player.school_id);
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

  public getAnalyticsOverview(
    schoolId: string,
    opts: { assignedCatIds: Set<string> | null; seasonId?: string; categoryId?: string }
  ): AnalyticsOverview {
    const { assignedCatIds, seasonId, categoryId } = opts;

    const scopedCategories = Array.from(this.categories.values()).filter((c) => {
      if (c.school_id !== schoolId) return false;
      if (assignedCatIds && !assignedCatIds.has(c.id)) return false;
      if (seasonId && c.season_id !== seasonId) return false;
      if (categoryId && c.id !== categoryId) return false;
      return true;
    });
    const scopedCatIds = new Set(scopedCategories.map((c) => c.id));

    const scopedPlayers = Array.from(this.players.values()).filter((p) => {
      if (p.school_id !== schoolId) return false;
      if (!scopedCatIds.has(p.category_id)) return false;
      return true;
    });

    const scopedTrainings = Array.from(this.trainingSessions.values()).filter((tr) => {
      if (tr.school_id !== schoolId) return false;
      if (!scopedCatIds.has(tr.category_id)) return false;
      if (seasonId && tr.season_id !== seasonId) return false;
      return true;
    });

    const scopedAttendance = Array.from(this.attendanceRecords.values()).filter((a) => {
      if (a.school_id !== schoolId) return false;
      if (!scopedCatIds.has(a.category_id)) return false;
      if (seasonId && a.season_id !== seasonId) return false;
      return true;
    }).map((record) => ({ ...record, training_rating: record.training_rating === null ? null : normalizedScore(record.training_rating, record.rating_scale) }));

    const scopedMatches = Array.from(this.matches.values()).filter((m) => {
      if (m.school_id !== schoolId) return false;
      if (!scopedCatIds.has(m.category_id)) return false;
      if (seasonId && m.season_id !== seasonId) return false;
      return true;
    });

    const scopedEvaluations = Array.from(this.playerEvaluations.values()).filter((ev) => {
      if (ev.school_id !== schoolId) return false;
      if (!scopedCatIds.has(ev.category_id)) return false;
      if (seasonId && ev.season_id !== seasonId) return false;
      return true;
    }).map(normalizeEvaluation);

    const scopedPlans = Array.from(this.developmentPlans.values()).filter((dp) => {
      if (dp.school_id !== schoolId) return false;
      if (!scopedCatIds.has(dp.category_id)) return false;
      if (seasonId && dp.season_id !== seasonId) return false;
      return true;
    });

    const presentCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.PRESENT).length;
    const lateCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.LATE).length;
    const excusedCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.EXCUSED).length;
    const absentCount = scopedAttendance.filter((a) => a.status === AttendanceStatus.ABSENT).length;
    const attendanceRate =
      scopedAttendance.length > 0
        ? Math.round(((presentCount + lateCount) / scopedAttendance.length) * 100)
        : null;
    const ratedAttendance = scopedAttendance.filter((a) => a.training_rating !== null);
    const avgAttendanceTrainingRating =
      ratedAttendance.length > 0
        ? Number(
            (
              ratedAttendance.reduce((s, a) => s + (a.training_rating ?? 0), 0) /
              ratedAttendance.length
            ).toFixed(2)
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

    const round1 = (val: number) => Number(val.toFixed(2));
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
        const season = this.seasons.get(cat.season_id);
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
          completed_training_count: catTrainings.filter((t) => t.status === TrainingStatus.COMPLETED).length,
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

    const scopedMatchAppearances = Array.from(this.matchAppearances.values()).filter((app) => {
      if (app.school_id !== schoolId || !app.played) return false;
      if (!scopedCatIds.has(app.category_id)) return false;
      if (seasonId && app.season_id !== seasonId) return false;
      return true;
    });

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

    const topContributors: AnalyticsTopContributor[] = Array.from(contribMap.entries())
      .map(([playerId, stats]) => {
        const player = this.players.get(playerId);
        if (!player || player.school_id !== schoolId) return null;
        const cat = this.categories.get(player.category_id);
        const season = cat ? this.seasons.get(cat.season_id) : undefined;
        const latestEval = Array.from(this.playerEvaluations.values())
          .filter((ev) => ev.player_id === player.id && ev.school_id === schoolId)
          .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date))[0];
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
          latest_overall_rating: latestEval ? normalizeEvaluation(latestEval).overall_rating : null,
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
        completed_training_count: scopedTrainings.filter((t) => t.status === TrainingStatus.COMPLETED).length,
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

  public buildReportPreview(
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
  ): ReportPreview {
    const { type, language, assignedCatIds, seasonId, categoryId, dateFrom, dateTo, periodLabel } = opts;
    const school = this.schools.get(schoolId);
    const seasonObj = seasonId ? this.seasons.get(seasonId) : undefined;
    const categoryObj = categoryId ? this.categories.get(categoryId) : undefined;

    const seasonLabel = seasonObj
      ? seasonObj.name
      : language === 'hr'
        ? 'Sve sezone'
        : 'All seasons';
    const categoryLabel = categoryObj
      ? categoryObj.name
      : language === 'hr'
        ? 'Sve kategorije'
        : 'All categories';

    const scopedCategories = Array.from(this.categories.values()).filter((c) => {
      if (c.school_id !== schoolId) return false;
      if (assignedCatIds && !assignedCatIds.has(c.id)) return false;
      if (seasonId && c.season_id !== seasonId) return false;
      if (categoryId && c.id !== categoryId) return false;
      return true;
    });
    const scopedCatIds = new Set(scopedCategories.map((c) => c.id));

    const scopedPlayers = Array.from(this.players.values())
      .filter((p) => p.school_id === schoolId && scopedCatIds.has(p.category_id))
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));

    const hr = language === 'hr';

    if (type === ReportType.ATTENDANCE) {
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
        const cat = this.categories.get(p.category_id);
        const season = cat ? this.seasons.get(cat.season_id) : undefined;
        const records = Array.from(this.attendanceRecords.values()).filter((a) => {
          if (a.school_id !== schoolId) return false;
          if (a.player_id !== p.id) return false;
          if (seasonId && a.season_id !== seasonId) return false;
          if (categoryId && a.category_id !== categoryId) return false;
          if (assignedCatIds && !assignedCatIds.has(a.category_id)) return false;
          const tr = this.trainingSessions.get(a.training_session_id);
          if (!tr || tr.school_id !== schoolId) return false;
          if (assignedCatIds && !assignedCatIds.has(tr.category_id)) return false;
          if (tr.status !== TrainingStatus.COMPLETED) return false;
          if (dateFrom && tr.session_date < dateFrom) return false;
          if (dateTo && tr.session_date > dateTo) return false;
          return true;
        });
        const present = records.filter((r) => r.status === AttendanceStatus.PRESENT).length;
        const late = records.filter((r) => r.status === AttendanceStatus.LATE).length;
        const excused = records.filter((r) => r.status === AttendanceStatus.EXCUSED).length;
        const absent = records.filter((r) => r.status === AttendanceStatus.ABSENT).length;
        const rate = records.length > 0 ? Math.round(((present + late) / records.length) * 100) : 0;
        const rated = records.filter((r) => r.training_rating !== null);
        const avgTrainingRating =
          rated.length > 0
            ? `${(rated.reduce((s, r) => s + normalizedScore(r.training_rating ?? 0, r.rating_scale), 0) / rated.length).toFixed(2)}/10`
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
        const cat = this.categories.get(p.category_id);
        const season = cat ? this.seasons.get(cat.season_id) : undefined;
        const evals = Array.from(this.playerEvaluations.values()).filter(
          (ev) =>
            ev.school_id === schoolId &&
            ev.player_id === p.id &&
            (!seasonId || ev.season_id === seasonId) &&
            (!categoryId || ev.category_id === categoryId)
        ).map(normalizeEvaluation);
        const plans = Array.from(this.developmentPlans.values()).filter(
          (dp) =>
            dp.school_id === schoolId &&
            dp.player_id === p.id &&
            (!seasonId || dp.season_id === seasonId) &&
            (!categoryId || dp.category_id === categoryId)
        );
        const avg = (getter: (e: PlayerEvaluation) => number) =>
          evals.length > 0 ? Number((evals.reduce((s, e) => s + getter(e), 0) / evals.length).toFixed(2)) : '—';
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
      const columns = hr
        ? ['Igrač', 'Kategorija', 'Sezona', 'Nastupi', 'Početnih 11', 'Minute', 'Golovi', 'Asistencije', 'Žuti', 'Crveni']
        : ['Player', 'Category', 'Season', 'Appearances', 'Starts', 'Minutes', 'Goals', 'Assists', 'Yellow', 'Red'];
      const rows = scopedPlayers.map((p) => {
        const cat = this.categories.get(p.category_id);
        const season = cat ? this.seasons.get(cat.season_id) : undefined;
        const apps = Array.from(this.matchAppearances.values()).filter(
          (app) =>
            app.school_id === schoolId &&
            app.player_id === p.id &&
            app.played &&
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
      const cat = this.categories.get(p.category_id);
      const season = cat ? this.seasons.get(cat.season_id) : undefined;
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
}

export function createSeededStore(): AcademyDataStore {
  const store = new AcademyDataStore();
  const now = new Date().toISOString();

  // School A: Demo Nogometna škola
  const schoolAId = 'school-demo-a';
  store.schools.set(schoolAId, {
    id: schoolAId,
    name: 'Demo Nogometna škola',
    short_name: 'DEMO FC',
    logo: '/src/assets/images/demo_academy_crest_1796160791442.jpg',
    address: 'Sportska aleja 10 (Demo)',
    city: 'Zagreb',
    country: 'Hrvatska',
    contact_email: 'kontakt@demo-skola.example',
    phone: '+385 1 000 0001',
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  // School B: Demo Akademija B (for multi-tenant isolation verification)
  const schoolBId = 'school-demo-b';
  store.schools.set(schoolBId, {
    id: schoolBId,
    name: 'Demo Akademija Jug',
    short_name: 'DEMO JUG',
    logo: null,
    address: 'Stadionska 22 (Demo)',
    city: 'Split',
    country: 'Hrvatska',
    contact_email: 'info@demo-jug.example',
    phone: '+385 21 000 0002',
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  // Users
  const demoPasswordHash = hashPassword('DemoPass2026!');
  const superAdminHash = hashPassword('SuperAdmin2026!');

  const superAdminId = 'user-superadmin-1';
  store.users.set(superAdminId, {
    id: superAdminId,
    school_id: schoolAId,
    first_name: 'Platform',
    last_name: 'Superadmin (Demo)',
    email: 'superadmin@academy-platform.hr',
    password_hash: superAdminHash,
    role: UserRole.SUPERADMIN,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const adminAId = 'user-demo-admin-a';
  store.users.set(adminAId, {
    id: adminAId,
    school_id: schoolAId,
    first_name: 'Marko',
    last_name: 'Admin (Demo)',
    email: 'admin@demo-skola.hr',
    password_hash: demoPasswordHash,
    role: UserRole.SCHOOL_ADMIN,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const headCoachAId = 'user-demo-head-coach-a';
  store.users.set(headCoachAId, {
    id: headCoachAId,
    school_id: schoolAId,
    first_name: 'Ivan',
    last_name: 'Glavni Trener (Demo)',
    email: 'glavni.trener@demo-skola.hr',
    password_hash: demoPasswordHash,
    role: UserRole.HEAD_COACH,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const assistantCoachAId = 'user-demo-assistant-coach-a';
  store.users.set(assistantCoachAId, {
    id: assistantCoachAId,
    school_id: schoolAId,
    first_name: 'Petar',
    last_name: 'Pomoćni Trener (Demo)',
    email: 'pomocni.trener@demo-skola.hr',
    password_hash: demoPasswordHash,
    role: UserRole.ASSISTANT_COACH,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const adminBId = 'user-demo-admin-b';
  store.users.set(adminBId, {
    id: adminBId,
    school_id: schoolBId,
    first_name: 'Ana',
    last_name: 'Jug Admin (Demo)',
    email: 'admin@demo-jug.hr',
    password_hash: demoPasswordHash,
    role: UserRole.SCHOOL_ADMIN,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const parentAId = 'user-demo-parent-a';
  store.users.set(parentAId, {
    id: parentAId,
    school_id: schoolAId,
    first_name: 'Marija',
    last_name: 'Horvat (Demo Roditelj)',
    email: 'roditelj@demo-skola.hr',
    password_hash: demoPasswordHash,
    role: UserRole.PARENT,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  const parentBId = 'user-demo-parent-b';
  store.users.set(parentBId, {
    id: parentBId,
    school_id: schoolBId,
    first_name: 'Marko',
    last_name: 'Perić (Demo Roditelj)',
    email: 'roditelj@demo-jug.hr',
    password_hash: demoPasswordHash,
    role: UserRole.PARENT,
    active: true,
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  // Seasons for School A
  const seasonA25Id = 'season-demo-a-25-26';
  const seasonA26Id = 'season-demo-a-26-27';
  const seasonA27Id = 'season-demo-a-27-28';

  store.seasons.set(seasonA25Id, {
    id: seasonA25Id,
    school_id: schoolAId,
    name: '2025/26',
    start_date: '2025-08-01',
    end_date: '2026-06-30',
    is_current: false,
    active: true,
    created_at: now,
    updated_at: now,
  });

  store.seasons.set(seasonA26Id, {
    id: seasonA26Id,
    school_id: schoolAId,
    name: '2026/27',
    start_date: '2026-08-01',
    end_date: '2027-06-30',
    is_current: true,
    active: true,
    created_at: now,
    updated_at: now,
  });

  store.seasons.set(seasonA27Id, {
    id: seasonA27Id,
    school_id: schoolAId,
    name: '2027/28',
    start_date: '2027-08-01',
    end_date: '2028-06-30',
    is_current: false,
    active: true,
    created_at: now,
    updated_at: now,
  });

  // Seasons for School B
  const seasonB26Id = 'season-demo-b-26-27';
  store.seasons.set(seasonB26Id, {
    id: seasonB26Id,
    school_id: schoolBId,
    name: '2026/27',
    start_date: '2026-08-01',
    end_date: '2027-06-30',
    is_current: true,
    active: true,
    created_at: now,
    updated_at: now,
  });

  // Categories for School A (Season 2025/26 historical)
  const catA25U9 = 'cat-demo-a-25-u9';
  const catA25U11 = 'cat-demo-a-25-u11';

  store.categories.set(catA25U9, {
    id: catA25U9,
    school_id: schoolAId,
    season_id: seasonA25Id,
    name: 'U9 (Demo)',
    age_group: 'U9',
    active: true,
    created_at: now,
    updated_at: now,
  });

  store.categories.set(catA25U11, {
    id: catA25U11,
    school_id: schoolAId,
    season_id: seasonA25Id,
    name: 'U11 (Demo)',
    age_group: 'U11',
    active: true,
    created_at: now,
    updated_at: now,
  });

  // Categories for School A (Current Season 2026/27: U9, U11, U13)
  const catA26U9 = 'cat-demo-a-26-u9';
  const catA26U11 = 'cat-demo-a-26-u11';
  const catA26U13 = 'cat-demo-a-26-u13';

  store.categories.set(catA26U9, {
    id: catA26U9,
    school_id: schoolAId,
    season_id: seasonA26Id,
    name: 'U9 (Demo)',
    age_group: 'U9',
    active: true,
    created_at: now,
    updated_at: now,
  });

  store.categories.set(catA26U11, {
    id: catA26U11,
    school_id: schoolAId,
    season_id: seasonA26Id,
    name: 'U11 (Demo)',
    age_group: 'U11',
    active: true,
    created_at: now,
    updated_at: now,
  });

  store.categories.set(catA26U13, {
    id: catA26U13,
    school_id: schoolAId,
    season_id: seasonA26Id,
    name: 'U13 (Demo)',
    age_group: 'U13',
    active: true,
    created_at: now,
    updated_at: now,
  });

  // Categories for School B
  const catB26U15 = 'cat-demo-b-26-u15';
  store.categories.set(catB26U15, {
    id: catB26U15,
    school_id: schoolBId,
    season_id: seasonB26Id,
    name: 'U15 Jug (Demo)',
    age_group: 'U15',
    active: true,
    created_at: now,
    updated_at: now,
  });

  // Multi-category coach assignments in School A
  // Head Coach Ivan assigned to U9 and U11 (multi-category!)
  // Assistant Coach Petar assigned to U11 and U13 (multi-category!)
  store.setCategoryCoaches(schoolAId, catA26U9, headCoachAId, []);
  store.setCategoryCoaches(schoolAId, catA26U11, headCoachAId, [assistantCoachAId]);
  store.setCategoryCoaches(schoolAId, catA26U13, null, [assistantCoachAId]);

  // Demo Players for School A
  const demoPlayers: Array<{
    id: string;
    first_name: string;
    last_name: string;
    date_of_birth: string;
    gender: PlayerGender;
    position: PlayerPosition;
    dominant_foot: DominantFoot;
    joined_date: string;
    status: PlayerStatus;
    category_id: string;
    notes: string;
    previous?: { category_id: string; season_id: string; valid_from: string; valid_to: string; notes: string };
  }> = [
    {
      id: 'player-demo-1',
      first_name: 'Luka (Demo)',
      last_name: 'Kovač',
      date_of_birth: '2018-04-12',
      gender: PlayerGender.M,
      position: PlayerPosition.MF,
      dominant_foot: DominantFoot.RIGHT,
      joined_date: '2025-09-01',
      status: PlayerStatus.ACTIVE,
      category_id: catA26U9,
      notes: 'DEMO igrač — U9 selekcija',
    },
    {
      id: 'player-demo-2',
      first_name: 'Noa (Demo)',
      last_name: 'Babić',
      date_of_birth: '2018-09-20',
      gender: PlayerGender.M,
      position: PlayerPosition.GK,
      dominant_foot: DominantFoot.RIGHT,
      joined_date: '2025-09-05',
      status: PlayerStatus.ACTIVE,
      category_id: catA26U9,
      notes: 'DEMO vratar — U9 selekcija',
    },
    {
      id: 'player-demo-3',
      first_name: 'Matej (Demo)',
      last_name: 'Horvat',
      date_of_birth: '2016-02-14',
      gender: PlayerGender.M,
      position: PlayerPosition.FW,
      dominant_foot: DominantFoot.LEFT,
      joined_date: '2025-08-20',
      status: PlayerStatus.ACTIVE,
      category_id: catA26U11,
      notes: 'DEMO igrač — prijelaz iz U9 u U11',
      previous: {
        category_id: catA25U9,
        season_id: seasonA25Id,
        valid_from: '2025-08-20',
        valid_to: '2026-06-30',
        notes: 'Sezona 2025/26 — U9 (Demo)',
      },
    },
    {
      id: 'player-demo-4',
      first_name: 'Jakov (Demo)',
      last_name: 'Novak',
      date_of_birth: '2016-07-03',
      gender: PlayerGender.M,
      position: PlayerPosition.DF,
      dominant_foot: DominantFoot.BOTH,
      joined_date: '2025-08-25',
      status: PlayerStatus.INJURED,
      category_id: catA26U11,
      notes: 'DEMO igrač — status ozlijeđen (bez medicinskih podataka)',
    },
    {
      id: 'player-demo-5',
      first_name: 'David (Demo)',
      last_name: 'Jurić',
      date_of_birth: '2014-05-19',
      gender: PlayerGender.M,
      position: PlayerPosition.MF,
      dominant_foot: DominantFoot.RIGHT,
      joined_date: '2025-08-18',
      status: PlayerStatus.ACTIVE,
      category_id: catA26U13,
      notes: 'DEMO igrač — prijelaz iz U11 u U13',
      previous: {
        category_id: catA25U11,
        season_id: seasonA25Id,
        valid_from: '2025-08-18',
        valid_to: '2026-06-30',
        notes: 'Sezona 2025/26 — U11 (Demo)',
      },
    },
    {
      id: 'player-demo-6',
      first_name: 'Filip (Demo)',
      last_name: 'Knežević',
      date_of_birth: '2014-11-08',
      gender: PlayerGender.M,
      position: PlayerPosition.DF,
      dominant_foot: DominantFoot.LEFT,
      joined_date: '2026-08-15',
      status: PlayerStatus.ACTIVE,
      category_id: catA26U13,
      notes: 'DEMO igrač — U13 selekcija',
    },
  ];

  for (const p of demoPlayers) {
    store.players.set(p.id, {
      id: p.id,
      school_id: schoolAId,
      category_id: p.category_id,
      first_name: p.first_name,
      last_name: p.last_name,
      date_of_birth: p.date_of_birth,
      gender: p.gender,
      position: p.position,
      dominant_foot: p.dominant_foot,
      joined_date: p.joined_date,
      status: p.status,
      notes: p.notes,
      is_demo: true,
      created_at: now,
      updated_at: now,
    });

    if (p.previous) {
      const prevHistId = `hist-prev-${p.id}`;
      store.playerHistory.set(prevHistId, {
        id: prevHistId,
        school_id: schoolAId,
        player_id: p.id,
        category_id: p.previous.category_id,
        season_id: p.previous.season_id,
        valid_from: p.previous.valid_from,
        valid_to: p.previous.valid_to,
        notes: p.previous.notes,
        created_at: now,
      });
    }

    const currentCat = store.categories.get(p.category_id)!;
    const currentHistId = `hist-curr-${p.id}`;
    store.playerHistory.set(currentHistId, {
      id: currentHistId,
      school_id: schoolAId,
      player_id: p.id,
      category_id: p.category_id,
      season_id: currentCat.season_id,
      valid_from: p.previous ? '2026-08-01' : p.joined_date,
      valid_to: null,
      notes: p.previous ? `Prijelaz u ${currentCat.name}` : `Početna registracija u ${currentCat.name}`,
      created_at: now,
    });
  }

  // Demo Player for School B (for multi-tenant isolation test)
  const playerBId = 'player-demo-b-1';
  store.players.set(playerBId, {
    id: playerBId,
    school_id: schoolBId,
    category_id: catB26U15,
    first_name: 'Toni (Demo Jug)',
    last_name: 'Perić',
    date_of_birth: '2012-03-10',
    gender: PlayerGender.M,
    position: PlayerPosition.FW,
    dominant_foot: DominantFoot.RIGHT,
    joined_date: '2026-08-10',
    status: PlayerStatus.ACTIVE,
    notes: 'DEMO igrač Škole B — izolirani podatak',
    is_demo: true,
    created_at: now,
    updated_at: now,
  });

  store.playerHistory.set('hist-demo-b-1', {
    id: 'hist-demo-b-1',
    school_id: schoolBId,
    player_id: playerBId,
    category_id: catB26U15,
    season_id: seasonB26Id,
    valid_from: '2026-08-10',
    valid_to: null,
    notes: 'Početna registracija Škola B',
    created_at: now,
  });

  // ---------------------------------------------------------------------------
  // Phase 2 Demo Data: Training Sessions & Attendance Records
  // ---------------------------------------------------------------------------
  const demoTrainings: TrainingSession[] = [
    {
      id: 'train-demo-a-25-u9-1',
      school_id: schoolAId,
      category_id: catA25U9,
      season_id: seasonA25Id,
      coach_id: headCoachAId,
      title: 'Završni tehnički trening 25/26 (Demo)',
      session_date: '2026-05-18',
      start_time: '17:30',
      end_time: '18:45',
      location: 'Pomoćni teren 1',
      focus_area: TrainingFocus.TECHNICAL,
      status: TrainingStatus.COMPLETED,
      notes: 'Povijesni demo trening iz sezone 2025/26',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'train-demo-a-26-u9-1',
      school_id: schoolAId,
      category_id: catA26U9,
      season_id: seasonA26Id,
      coach_id: headCoachAId,
      title: 'Kontrola lopte i dodavanja (Demo)',
      session_date: '2026-11-26',
      start_time: '17:00',
      end_time: '18:15',
      location: 'Teren A (umjetna trava)',
      focus_area: TrainingFocus.TECHNICAL,
      status: TrainingStatus.COMPLETED,
      notes: 'DEMO trening U9 selekcije',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'train-demo-a-26-u11-1',
      school_id: schoolAId,
      category_id: catA26U11,
      season_id: seasonA26Id,
      coach_id: headCoachAId,
      title: 'Pozicijska igra 4v4 + 2 (Demo)',
      session_date: '2026-11-28',
      start_time: '18:30',
      end_time: '19:45',
      location: 'Glavni teren',
      focus_area: TrainingFocus.TACTICAL,
      status: TrainingStatus.COMPLETED,
      notes: 'DEMO trening U11 selekcije',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'train-demo-a-26-u13-1',
      school_id: schoolAId,
      category_id: catA26U13,
      season_id: seasonA26Id,
      coach_id: assistantCoachAId,
      title: 'Brzinska izdržljivost i završnice (Demo)',
      session_date: '2026-11-29',
      start_time: '19:00',
      end_time: '20:30',
      location: 'Teren B',
      focus_area: TrainingFocus.CONDITIONING,
      status: TrainingStatus.COMPLETED,
      notes: 'DEMO trening U13 selekcije',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'train-demo-a-26-u11-2',
      school_id: schoolAId,
      category_id: catA26U11,
      season_id: seasonA26Id,
      coach_id: headCoachAId,
      title: 'Priprema za turnir — prekidi (Demo)',
      session_date: '2026-12-03',
      start_time: '18:30',
      end_time: '19:45',
      location: 'Glavni teren',
      focus_area: TrainingFocus.MATCH_PREP,
      status: TrainingStatus.SCHEDULED,
      notes: 'Planirani DEMO trening',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'train-demo-b-26-u15-1',
      school_id: schoolBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      coach_id: adminBId,
      title: 'Taktički blok Škola B (Demo)',
      session_date: '2026-11-27',
      start_time: '18:00',
      end_time: '19:30',
      location: 'Stadion Jug',
      focus_area: TrainingFocus.TACTICAL,
      status: TrainingStatus.COMPLETED,
      notes: 'Izolirani trening Škole B',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const t of demoTrainings) {
    store.trainingSessions.set(t.id, t);
  }

  const demoAttendance: AttendanceRecord[] = [
    // Historical 2025/26 record for Matej Horvat (now in U11, was in U9 in 25/26)
    {
      id: 'att-demo-1',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-25-u9-1',
      player_id: 'player-demo-3',
      category_id: catA25U9,
      season_id: seasonA25Id,
      status: AttendanceStatus.PRESENT,
      absence_reason: AbsenceReason.NONE,
      training_rating: 5,
      notes: 'Odličan angažman u sezoni 2025/26',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    // U9 2026/27
    {
      id: 'att-demo-2',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u9-1',
      player_id: 'player-demo-1',
      category_id: catA26U9,
      season_id: seasonA26Id,
      status: AttendanceStatus.PRESENT,
      absence_reason: AbsenceReason.NONE,
      training_rating: 4,
      notes: 'Vrlo dobar rad s loptom i brze reakcije',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'att-demo-3',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u9-1',
      player_id: 'player-demo-2',
      category_id: catA26U9,
      season_id: seasonA26Id,
      status: AttendanceStatus.LATE,
      absence_reason: AbsenceReason.NONE,
      training_rating: 3,
      notes: 'Zakašnjenje 10 min, solidno odradio ostatak treninga',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    // U11 2026/27
    {
      id: 'att-demo-4',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u11-1',
      player_id: 'player-demo-3',
      category_id: catA26U11,
      season_id: seasonA26Id,
      status: AttendanceStatus.PRESENT,
      absence_reason: AbsenceReason.NONE,
      training_rating: 5,
      notes: 'Visok intenzitet i fokus tijekom cijelog treninga',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'att-demo-5',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u11-1',
      player_id: 'player-demo-4',
      category_id: catA26U11,
      season_id: seasonA26Id,
      status: AttendanceStatus.EXCUSED,
      absence_reason: AbsenceReason.INJURY,
      training_rating: null,
      notes: 'Pošteda po dogovoru s trenerom',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    // U13 2026/27
    {
      id: 'att-demo-6',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u13-1',
      player_id: 'player-demo-5',
      category_id: catA26U13,
      season_id: seasonA26Id,
      status: AttendanceStatus.PRESENT,
      absence_reason: AbsenceReason.NONE,
      training_rating: 4,
      notes: 'Kvalitetna taktička disciplina u igri na dva gola',
      recorded_by_user_id: assistantCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'att-demo-7',
      school_id: schoolAId,
      training_session_id: 'train-demo-a-26-u13-1',
      player_id: 'player-demo-6',
      category_id: catA26U13,
      season_id: seasonA26Id,
      status: AttendanceStatus.ABSENT,
      absence_reason: AbsenceReason.SCHOOL_OBLIGATIONS,
      training_rating: null,
      notes: 'Školski projekt',
      recorded_by_user_id: assistantCoachAId,
      created_at: now,
      updated_at: now,
    },
    // School B isolated attendance
    {
      id: 'att-demo-b-1',
      school_id: schoolBId,
      training_session_id: 'train-demo-b-26-u15-1',
      player_id: playerBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      status: AttendanceStatus.PRESENT,
      absence_reason: AbsenceReason.NONE,
      training_rating: 8,
      rating_scale: 10,
      notes: 'Dobar tempo u fazi tranzicije',
      recorded_by_user_id: adminBId,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const att of demoAttendance) {
    store.attendanceRecords.set(att.id, att);
  }

  // ---------------------------------------------------------------------------
  // Phase 3 Demo Data: Evaluations, Development Plans, Matches & Appearances
  // ---------------------------------------------------------------------------
  const demoEvaluations: PlayerEvaluation[] = [
    {
      id: 'eval-demo-1',
      school_id: schoolAId,
      player_id: 'player-demo-3',
      category_id: catA25U9,
      season_id: seasonA25Id,
      evaluator_user_id: headCoachAId,
      evaluation_date: '2026-06-05',
      period_label: 'Završna evaluacija 2025/26 (Demo)',
      technical_rating: 4,
      tactical_rating: 3,
      physical_rating: 4,
      mental_rating: 5,
      base_rating: 4.0,
      comment_adjustment: 0.2,
      remark_tags: [EvaluationRemarkCode.WORK_ETHIC],
      overall_rating: 4.2,
      strengths: 'Izvrstan prvi dodir i motivacija na treningu',
      improvement_areas: 'Pozicioniranje bez lopte',
      notes: 'Spreman za prijelaz u U11 selekciju',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'eval-demo-2',
      school_id: schoolAId,
      player_id: 'player-demo-3',
      category_id: catA26U11,
      season_id: seasonA26Id,
      evaluator_user_id: headCoachAId,
      evaluation_date: '2026-11-20',
      period_label: 'Jesenski ciklus 2026 (Demo)',
      technical_rating: 4,
      tactical_rating: 4,
      physical_rating: 4,
      mental_rating: 5,
      base_rating: 4.3,
      comment_adjustment: 0.4,
      remark_tags: [EvaluationRemarkCode.WORK_ETHIC, EvaluationRemarkCode.GAME_IMPACT],
      overall_rating: 4.7,
      strengths: 'Utrčavanja u prostor i realizacija lijevom nogom',
      improvement_areas: 'Donos odluka pod visokim presingom',
      notes: 'Napredak vidljiv u igri 4v4',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'eval-demo-3',
      school_id: schoolAId,
      player_id: 'player-demo-1',
      category_id: catA26U9,
      season_id: seasonA26Id,
      evaluator_user_id: headCoachAId,
      evaluation_date: '2026-11-22',
      period_label: 'Jesenski ciklus 2026 (Demo)',
      technical_rating: 4,
      tactical_rating: 4,
      physical_rating: 3,
      mental_rating: 4,
      base_rating: 3.8,
      comment_adjustment: 0,
      remark_tags: [EvaluationRemarkCode.TEAM_PLAY, EvaluationRemarkCode.LACK_OF_FOCUS],
      overall_rating: 3.8,
      strengths: 'Pregled igre i kratko dodavanje',
      improvement_areas: 'Brzina reakcije u tranziciji',
      notes: 'Kontinuiran napredak u U9',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'eval-demo-4',
      school_id: schoolAId,
      player_id: 'player-demo-5',
      category_id: catA26U13,
      season_id: seasonA26Id,
      evaluator_user_id: assistantCoachAId,
      evaluation_date: '2026-11-25',
      period_label: 'Jesenski ciklus 2026 (Demo)',
      technical_rating: 5,
      tactical_rating: 4,
      physical_rating: 4,
      mental_rating: 4,
      base_rating: 4.3,
      comment_adjustment: 0.2,
      remark_tags: [EvaluationRemarkCode.DISCIPLINE_FOCUS],
      overall_rating: 4.5,
      strengths: 'Kontrola tempa i promjena strane',
      improvement_areas: 'Završni pas u zadnjoj trećini',
      notes: 'Lider veznog reda U13',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'eval-demo-b-1',
      rating_scale: 10,
      school_id: schoolBId,
      player_id: playerBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      evaluator_user_id: adminBId,
      evaluation_date: '2026-11-20',
      period_label: 'Jesenski ciklus Jug (Demo)',
      technical_rating: 8,
      tactical_rating: 8,
      physical_rating: 8,
      mental_rating: 8,
      base_rating: 8.0,
      comment_adjustment: 0,
      remark_tags: [],
      overall_rating: 8.0,
      strengths: 'Igra leđima prema golu',
      improvement_areas: 'Suradnja s krilima',
      notes: 'Izolirani zapis Škole B',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const ev of demoEvaluations) {
    store.playerEvaluations.set(ev.id, ev);
  }

  const demoPlans: DevelopmentPlan[] = [
    {
      id: 'plan-demo-1',
      school_id: schoolAId,
      player_id: 'player-demo-3',
      category_id: catA26U11,
      season_id: seasonA26Id,
      created_by_user_id: headCoachAId,
      title: 'Primanje lopte u polokretu i igra slabijom nogom (Demo)',
      focus_area: DevelopmentFocus.TECHNICAL,
      target_date: '2027-03-15',
      status: DevelopmentPlanStatus.ACTIVE,
      progress_percent: 65,
      goal_description: 'Povećati sigurnost prijema lopte desnom nogom pod pritiskom suparnika.',
      action_steps: '15 minuta individualnih vježbi prijema i okreta prije ekipnog treninga.',
      coach_feedback: 'Uočljiv pomak u zadnja tri tjedna.',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'plan-demo-2',
      school_id: schoolAId,
      player_id: 'player-demo-1',
      category_id: catA26U9,
      season_id: seasonA26Id,
      created_by_user_id: headCoachAId,
      title: 'Brzina donošenja odluka prije prijema (Demo)',
      focus_area: DevelopmentFocus.TACTICAL,
      target_date: '2027-02-28',
      status: DevelopmentPlanStatus.ACTIVE,
      progress_percent: 45,
      goal_description: 'Skeniranje prostora preko ramena prije dolaska lopte.',
      action_steps: 'Vježbe u rondo zoni s ograničenjem na dva dodira.',
      coach_feedback: 'Sve češće bira jednostavno rješenje prema naprijed.',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'plan-demo-b-1',
      school_id: schoolBId,
      player_id: playerBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      created_by_user_id: adminBId,
      title: 'Razvojni cilj Škole B (Demo)',
      focus_area: DevelopmentFocus.PHYSICAL,
      target_date: '2027-04-01',
      status: DevelopmentPlanStatus.ACTIVE,
      progress_percent: 50,
      goal_description: 'Izolirani razvojni plan Škole B',
      action_steps: 'Rad na eksplozivnosti',
      coach_feedback: '',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const plan of demoPlans) {
    store.developmentPlans.set(plan.id, plan);
  }

  const demoMatches: MatchSession[] = [
    {
      id: 'match-demo-a-25-u9-1',
      school_id: schoolAId,
      category_id: catA25U9,
      season_id: seasonA25Id,
      coach_id: headCoachAId,
      opponent: 'NK Maksimir U9 (Demo)',
      competition: 'Proljetni turnir 2026',
      match_date: '2026-05-24',
      kickoff_time: '10:00',
      location: 'Stadion Istok',
      is_home: true,
      status: MatchStatus.COMPLETED,
      goals_for: 3,
      goals_against: 1,
      notes: 'Povijesna demo utakmica iz sezone 2025/26',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'match-demo-a-26-u11-1',
      school_id: schoolAId,
      category_id: catA26U11,
      season_id: seasonA26Id,
      coach_id: headCoachAId,
      opponent: 'NK Trešnjevka U11 (Demo)',
      competition: 'Liga mladeži ZG',
      match_date: '2026-11-22',
      kickoff_time: '10:30',
      location: 'Glavni teren',
      is_home: true,
      status: MatchStatus.COMPLETED,
      goals_for: 2,
      goals_against: 2,
      notes: 'Vrlo dinamična utakmica s dobrim presingom u drugom poluvremenu.',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'match-demo-a-26-u11-2',
      school_id: schoolAId,
      category_id: catA26U11,
      season_id: seasonA26Id,
      coach_id: headCoachAId,
      opponent: 'NK Jarun U11 (Demo)',
      competition: 'Liga mladeži ZG',
      match_date: '2026-12-06',
      kickoff_time: '11:00',
      location: 'Sportski centar Jarun',
      is_home: false,
      status: MatchStatus.SCHEDULED,
      goals_for: null,
      goals_against: null,
      notes: 'Okupljanje 45 minuta prije početka.',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'match-demo-b-26-u15-1',
      school_id: schoolBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      coach_id: adminBId,
      opponent: 'HNK Dalmacija U15 (Demo)',
      competition: 'Dalmatinska liga',
      match_date: '2026-11-23',
      kickoff_time: '14:00',
      location: 'Stadion Jug',
      is_home: true,
      status: MatchStatus.COMPLETED,
      goals_for: 1,
      goals_against: 0,
      notes: 'Izolirana utakmica Škole B',
      is_demo: true,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const m of demoMatches) {
    store.matches.set(m.id, m);
  }

  const demoAppearances: MatchAppearance[] = [
    {
      id: 'mapp-demo-1',
      school_id: schoolAId,
      match_id: 'match-demo-a-25-u9-1',
      player_id: 'player-demo-3',
      category_id: catA25U9,
      season_id: seasonA25Id,
      played: true,
      started: true,
      minutes_played: 45,
      goals: 2,
      assists: 1,
      yellow_cards: 0,
      red_cards: 0,
      notes: 'Igrač utakmice u U9 uzrastu',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'mapp-demo-2',
      school_id: schoolAId,
      match_id: 'match-demo-a-26-u11-1',
      player_id: 'player-demo-3',
      category_id: catA26U11,
      season_id: seasonA26Id,
      played: true,
      started: true,
      minutes_played: 55,
      goals: 1,
      assists: 1,
      yellow_cards: 0,
      red_cards: 0,
      notes: 'Pogodak iz polukontre',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'mapp-demo-3',
      school_id: schoolAId,
      match_id: 'match-demo-a-26-u11-1',
      player_id: 'player-demo-4',
      category_id: catA26U11,
      season_id: seasonA26Id,
      played: false,
      started: false,
      minutes_played: 0,
      goals: 0,
      assists: 0,
      yellow_cards: 0,
      red_cards: 0,
      notes: 'Izostanak zbog poštede',
      recorded_by_user_id: headCoachAId,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'mapp-demo-b-1',
      school_id: schoolBId,
      match_id: 'match-demo-b-26-u15-1',
      player_id: playerBId,
      category_id: catB26U15,
      season_id: seasonB26Id,
      played: true,
      started: true,
      minutes_played: 70,
      goals: 1,
      assists: 0,
      yellow_cards: 0,
      red_cards: 0,
      notes: 'Izolirani nastup Škole B',
      recorded_by_user_id: adminBId,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const app of demoAppearances) {
    store.matchAppearances.set(app.id, app);
  }

  // Phase 4 Demo Data: Parent-Player Links
  store.parentPlayerLinks.set('plink-demo-a-1', {
    id: 'plink-demo-a-1',
    school_id: schoolAId,
    parent_user_id: parentAId,
    player_id: 'player-demo-3',
    relationship: 'parent',
    created_at: now,
  });

  store.parentPlayerLinks.set('plink-demo-b-1', {
    id: 'plink-demo-b-1',
    school_id: schoolBId,
    parent_user_id: parentBId,
    player_id: playerBId,
    relationship: 'parent',
    created_at: now,
  });

  return store;
}
