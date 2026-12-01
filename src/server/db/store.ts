import crypto from 'node:crypto';
import {
  AbsenceReason,
  AttendanceStatus,
  CoachAssignmentRole,
  DominantFoot,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  TrainingFocus,
  TrainingStatus,
  UserRole,
  type AttendanceRecord,
  type AttendanceRosterItem,
  type Category,
  type CategoryCoachInfo,
  type CategoryWithDetails,
  type CoachCategoryAssignment,
  type CoachCategoryAssignmentSummary,
  type Player,
  type PlayerAttendanceHistoryItem,
  type PlayerCategoryHistory,
  type PlayerCategoryHistoryWithDetails,
  type PlayerWithDetails,
  type PublicUser,
  type School,
  type Season,
  type TrainingSession,
  type TrainingSessionWithDetails,
  type User,
} from '../../shared/types.ts';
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
  public revokedTokenIds = new Set<string>();

  public toPublicUser(user: User, includeAssignments = true): PublicUser {
    const { password_hash: _ignored, ...rest } = user;
    const publicUser: PublicUser = { ...rest };
    if (includeAssignments) {
      publicUser.assigned_categories = this.getUserCategoryAssignments(user.id, user.school_id);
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
    let headCoach: CategoryCoachInfo | null = null;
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
        headCoach = info;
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
      head_coach: headCoach,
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
      // If assigning HEAD_COACH, ensure only one HEAD_COACH per category by demoting/removing previous HEAD_COACH on that category if different user
      if (item.assignment_role === CoachAssignmentRole.HEAD_COACH) {
        for (const [existingId, existing] of this.coachAssignments.entries()) {
          if (
            existing.school_id === schoolId &&
            existing.category_id === item.category_id &&
            existing.assignment_role === CoachAssignmentRole.HEAD_COACH
          ) {
            this.coachAssignments.delete(existingId);
          }
        }
      }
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
    headCoachId: string | null,
    assistantCoachIds: string[]
  ): void {
    for (const [id, assignment] of this.coachAssignments.entries()) {
      if (assignment.category_id === categoryId && assignment.school_id === schoolId) {
        this.coachAssignments.delete(id);
      }
    }

    const now = new Date().toISOString();
    if (headCoachId) {
      const id = crypto.randomUUID();
      this.coachAssignments.set(id, {
        id,
        school_id: schoolId,
        category_id: categoryId,
        user_id: headCoachId,
        assignment_role: CoachAssignmentRole.HEAD_COACH,
        created_at: now,
      });
    }

    const uniqueAssistants = Array.from(new Set(assistantCoachIds)).filter((cid) => cid !== headCoachId);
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

    for (const item of roster) {
      if (!item.record) continue;
      recorded += 1;
      if (item.record.status === AttendanceStatus.PRESENT) present += 1;
      else if (item.record.status === AttendanceStatus.LATE) late += 1;
      else if (item.record.status === AttendanceStatus.ABSENT) absent += 1;
      else if (item.record.status === AttendanceStatus.EXCUSED) excused += 1;
    }

    return {
      ...training,
      category_name: category?.name ?? '',
      age_group: category?.age_group ?? '',
      season_name: season?.name ?? '',
      coach_name: coach ? `${coach.first_name} ${coach.last_name}` : '',
      attendance_summary: {
        total_players: roster.length,
        recorded,
        present,
        late,
        absent,
        excused,
      },
    };
  }

  public getTrainingAttendanceRoster(training: TrainingSession): AttendanceRosterItem[] {
    const recordByPlayerId = new Map<string, AttendanceRecord>();
    for (const rec of this.attendanceRecords.values()) {
      if (rec.training_session_id === training.id && rec.school_id === training.school_id) {
        recordByPlayerId.set(rec.player_id, rec);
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
        notes: rec.notes,
      });
    }
    return items.sort((a, b) => b.session_date.localeCompare(a.session_date));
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
      notes: '',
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
      notes: 'Zakašnjenje 10 min',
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
      notes: '',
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
      notes: '',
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
      notes: '',
      recorded_by_user_id: adminBId,
      created_at: now,
      updated_at: now,
    },
  ];

  for (const att of demoAttendance) {
    store.attendanceRecords.set(att.id, att);
  }

  return store;
}
