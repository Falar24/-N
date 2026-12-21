import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import {
  AbsenceReason,
  AttendanceStatus,
  DevelopmentFocus,
  DevelopmentPlanStatus,
  DominantFoot,
  EvaluationRemarkCode,
  MatchStatus,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  ReportType,
  TrainingFocus,
  TrainingStatus,
  UserRole,
} from '../src/shared/types.ts';

async function startTestServer() {
  const store = createSeededStore();
  const { app } = createApp(new InMemoryRepository(store));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    store,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function api(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('1. User registration/creation & login validation', async () => {
  const ctx = await startTestServer();
  try {
    // Reject invalid password
    const badLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    // Login as School A Admin
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminLogin.status, 200);
    assert.ok(adminLogin.json.token);
    assert.equal(adminLogin.json.user.role, UserRole.SCHOOL_ADMIN);
    assert.equal(adminLogin.json.user.school_id, 'school-demo-a');

    // Register a new coach user inside School A
    const createCoach = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminLogin.json.token,
      body: {
        first_name: 'Novi',
        last_name: 'Trener',
        email: 'novi.trener@demo-skola.hr',
        password: 'NewCoachPassword2026!',
        role: UserRole.HEAD_COACH,
        category_assignments: [
          { category_id: 'cat-demo-a-26-u9', assignment_role: 'HEAD_COACH' },
          { category_id: 'cat-demo-a-26-u13', assignment_role: 'ASSISTANT_COACH' },
        ],
      },
    });
    assert.equal(createCoach.status, 201);
    assert.equal(createCoach.json.user.assigned_categories.length, 2);

    // Login with the newly registered coach
    const newCoachLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'novi.trener@demo-skola.hr', password: 'NewCoachPassword2026!' },
    });
    assert.equal(newCoachLogin.status, 200);
    assert.equal(newCoachLogin.json.user.email, 'novi.trener@demo-skola.hr');
  } finally {
    await ctx.close();
  }
});

test('2. Logout invalidates active session token', async () => {
  const ctx = await startTestServer();
  try {
    const login = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(login.status, 200);
    const token = login.json.token as string;

    const beforeLogout = await api(ctx.baseUrl, '/api/auth/me', { token });
    assert.equal(beforeLogout.status, 200);

    const logout = await api(ctx.baseUrl, '/api/auth/logout', { method: 'POST', token });
    assert.equal(logout.status, 200);

    const afterLogout = await api(ctx.baseUrl, '/api/auth/me', { token });
    assert.equal(afterLogout.status, 401);
  } finally {
    await ctx.close();
  }
});

test('3. RBAC enforcement across roles', async () => {
  const ctx = await startTestServer();
  try {
    const assistantLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(assistantLogin.status, 200);
    const assistantToken = assistantLogin.json.token as string;

    // Assistant coach cannot create users, categories, or players
    const createUserAttempt = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: assistantToken,
      body: {
        first_name: 'X',
        last_name: 'Y',
        email: 'x@demo-skola.hr',
        password: 'Password123!',
        role: UserRole.ASSISTANT_COACH,
      },
    });
    assert.equal(createUserAttempt.status, 403);

    const createCatAttempt = await api(ctx.baseUrl, '/api/categories', {
      method: 'POST',
      token: assistantToken,
      body: { name: 'U15', age_group: 'U15', season_id: 'season-demo-a-26-27' },
    });
    assert.equal(createCatAttempt.status, 403);

    const createPlayerAttempt = await api(ctx.baseUrl, '/api/players', {
      method: 'POST',
      token: assistantToken,
      body: {
        first_name: 'Test',
        last_name: 'Player',
        date_of_birth: '2015-01-01',
        category_id: 'cat-demo-a-26-u11',
        position: PlayerPosition.MF,
        dominant_foot: DominantFoot.RIGHT,
        joined_date: '2026-09-01',
        status: PlayerStatus.ACTIVE,
      },
    });
    assert.equal(createPlayerAttempt.status, 403);

    // School Admin cannot create a SUPERADMIN or list all platform schools
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const adminToken = adminLogin.json.token as string;

    const listSchoolsAttempt = await api(ctx.baseUrl, '/api/schools', { token: adminToken });
    assert.equal(listSchoolsAttempt.status, 403);

    const elevateAttempt = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        first_name: 'Fake',
        last_name: 'Super',
        email: 'fake.super@demo-skola.hr',
        password: 'Password123!',
        role: UserRole.SUPERADMIN,
      },
    });
    assert.equal(elevateAttempt.status, 403);
  } finally {
    await ctx.close();
  }
});

test('4 & 5. Own school access succeeds while School A user is strictly blocked from School B data', async () => {
  const ctx = await startTestServer();
  try {
    const adminALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const tokenA = adminALogin.json.token as string;

    // Own school A data succeeds
    const ownSchool = await api(ctx.baseUrl, '/api/schools/current', { token: tokenA });
    assert.equal(ownSchool.status, 200);
    assert.equal(ownSchool.json.school.id, 'school-demo-a');

    const ownPlayers = await api(ctx.baseUrl, '/api/players', { token: tokenA });
    assert.equal(ownPlayers.status, 200);
    assert.ok(ownPlayers.json.players.length > 0);
    assert.ok(ownPlayers.json.players.every((p: { school_id: string }) => p.school_id === 'school-demo-a'));

    // Attempting to access School B by ID or query param MUST fail with 403
    const crossSchoolGet = await api(ctx.baseUrl, '/api/schools/school-demo-b', { token: tokenA });
    assert.equal(crossSchoolGet.status, 403);

    const crossSchoolQuery = await api(ctx.baseUrl, '/api/players?schoolId=school-demo-b', { token: tokenA });
    assert.equal(crossSchoolQuery.status, 403);

    const crossPlayerGet = await api(ctx.baseUrl, '/api/players/player-demo-b-1', { token: tokenA });
    assert.equal(crossPlayerGet.status, 403);

    const crossSchoolPatch = await api(ctx.baseUrl, '/api/schools/school-demo-b', {
      method: 'PATCH',
      token: tokenA,
      body: { name: 'Hacked Name' },
    });
    assert.equal(crossSchoolPatch.status, 403);

    const crossCategoryGet = await api(ctx.baseUrl, '/api/categories/cat-demo-b-26-u15', { token: tokenA });
    assert.equal(crossCategoryGet.status, 403);

    const crossPlayerCreate = await api(ctx.baseUrl, '/api/players', {
      method: 'POST',
      token: tokenA,
      body: {
        first_name: 'Intruder',
        last_name: 'Test',
        date_of_birth: '2012-01-01',
        category_id: 'cat-demo-b-26-u15',
        position: PlayerPosition.FW,
        dominant_foot: DominantFoot.RIGHT,
        joined_date: '2026-09-01',
        status: PlayerStatus.ACTIVE,
      },
    });
    assert.equal(crossPlayerCreate.status, 403);
  } finally {
    await ctx.close();
  }
});

test('6, 7 & 8. Create category, add player, and change player category preserving history', async () => {
  const ctx = await startTestServer();
  try {
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const token = adminLogin.json.token as string;

    // Create a dynamic category in 2027/28 season (e.g. U15)
    const createCat = await api(ctx.baseUrl, '/api/categories', {
      method: 'POST',
      token,
      body: {
        name: 'U15 (Demo)',
        age_group: 'U15',
        season_id: 'season-demo-a-27-28',
        head_coach_id: 'user-demo-head-coach-a',
        assistant_coach_ids: ['user-demo-assistant-coach-a'],
      },
    });
    assert.equal(createCat.status, 201);
    const u15CatId = createCat.json.category.id as string;

    // Add a new player to U13 (2026/27)
    const addPlayer = await api(ctx.baseUrl, '/api/players', {
      method: 'POST',
      token,
      body: {
        first_name: 'Karlo (Test)',
        last_name: 'Barić',
        date_of_birth: '2013-05-10',
        gender: PlayerGender.M,
        category_id: 'cat-demo-a-26-u13',
        position: PlayerPosition.MF,
        dominant_foot: DominantFoot.LEFT,
        joined_date: '2026-08-15',
        status: PlayerStatus.ACTIVE,
      },
    });
    assert.equal(addPlayer.status, 201);
    const playerId = addPlayer.json.player.id as string;
    assert.equal(addPlayer.json.player.history.length, 1);

    // Transition player to U15 (2027/28) and verify history is preserved
    const changeCat = await api(ctx.baseUrl, `/api/players/${playerId}/change-category`, {
      method: 'POST',
      token,
      body: {
        new_category_id: u15CatId,
        effective_date: '2027-08-01',
        notes: 'Promaknuće u U15 za sezonu 2027/28',
      },
    });
    assert.equal(changeCat.status, 200);
    assert.equal(changeCat.json.player.category_id, u15CatId);
    assert.equal(changeCat.json.player.history.length, 2);
    assert.equal(changeCat.json.player.history[0].category_id, 'cat-demo-a-26-u13');
    assert.equal(changeCat.json.player.history[0].valid_to, '2027-08-01');
    assert.equal(changeCat.json.player.history[1].category_id, u15CatId);
    assert.equal(changeCat.json.player.history[1].valid_to, null);
  } finally {
    await ctx.close();
  }
});

test('9. Deactivating a user blocks active token and future logins', async () => {
  const ctx = await startTestServer();
  try {
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const adminToken = adminLogin.json.token as string;

    const coachLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(coachLogin.status, 200);
    const coachToken = coachLogin.json.token as string;

    // Deactivate assistant coach
    const deactivate = await api(ctx.baseUrl, '/api/users/user-demo-assistant-coach-a', {
      method: 'PATCH',
      token: adminToken,
      body: { active: false },
    });
    assert.equal(deactivate.status, 200);
    assert.equal(deactivate.json.user.active, false);

    // Existing token is immediately rejected
    const activeTokenCheck = await api(ctx.baseUrl, '/api/players', { token: coachToken });
    assert.equal(activeTokenCheck.status, 403);

    // Future login attempt is rejected
    const reloginAttempt = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(reloginAttempt.status, 403);
  } finally {
    await ctx.close();
  }
});

test('10. Phase 2 RBAC: Trainings creation/editing respects role and assigned categories', async () => {
  const ctx = await startTestServer();
  try {
    const [headLogin, assistantLogin, adminLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const headToken = headLogin.json.token as string;
    const assistantToken = assistantLogin.json.token as string;
    const adminToken = adminLogin.json.token as string;

    // Head coach can create training for assigned category (U11)
    const headCreate = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: headToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        title: 'U11 Završni trening tjedna',
        session_date: '2026-12-05',
        start_time: '18:00',
        end_time: '19:15',
        location: 'Teren A',
        focus_area: TrainingFocus.TACTICAL,
      },
    });
    assert.equal(headCreate.status, 201);
    const createdTrainingId = headCreate.json.training.id as string;
    assert.equal(headCreate.json.training.status, TrainingStatus.SCHEDULED);

    // Head coach can edit their own assigned category training
    const headPatch = await api(ctx.baseUrl, `/api/trainings/${createdTrainingId}`, {
      method: 'PATCH',
      token: headToken,
      body: { location: 'Glavni teren' },
    });
    assert.equal(headPatch.status, 200);
    assert.equal(headPatch.json.training.location, 'Glavni teren');

    // Head coach cannot create training for unassigned category (U13)
    const headUnassigned = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: headToken,
      body: {
        category_id: 'cat-demo-a-26-u13',
        title: 'Nedozvoljeni trening',
        session_date: '2026-12-05',
        start_time: '18:00',
        end_time: '19:00',
      },
    });
    assert.equal(headUnassigned.status, 403);

    // Assistant coach cannot create or edit trainings
    const assistantCreate = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: assistantToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        title: 'Pomoćni pokušaj',
        session_date: '2026-12-06',
        start_time: '18:00',
        end_time: '19:00',
      },
    });
    assert.equal(assistantCreate.status, 403);

    // School Admin can create training for any category in their school (including U13)
    const adminCreate = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: adminToken,
      body: {
        category_id: 'cat-demo-a-26-u13',
        title: 'Admin trening U13',
        session_date: '2026-12-07',
        start_time: '19:00',
        end_time: '20:15', focus_area: TrainingFocus.TECHNICAL,
      },
    });
    assert.equal(adminCreate.status, 201);
  } finally {
    await ctx.close();
  }
});

test('11. Phase 2 Attendance & absence reasons recording and normalization', async () => {
  const ctx = await startTestServer();
  try {
    const assistantLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const assistantToken = assistantLogin.json.token as string;

    // Assistant coach can take attendance on assigned scheduled training (U11)
    const recordRes = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: assistantToken,
      body: {
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            status: AttendanceStatus.PRESENT,
            absence_reason: AbsenceReason.ILLNESS, // should be normalized to 'none'
            notes: 'Redovno prisutan',
          },
          {
            player_id: 'player-demo-4',
            status: AttendanceStatus.EXCUSED,
            absence_reason: AbsenceReason.INJURY,
            notes: 'Oporavak koljena',
          },
        ],
      },
    });
    assert.equal(recordRes.status, 200);
    assert.equal(recordRes.json.training.status, TrainingStatus.COMPLETED);
    assert.equal(recordRes.json.training.attendance_summary.recorded, 2);
    assert.equal(recordRes.json.training.attendance_summary.present, 1);
    assert.equal(recordRes.json.training.attendance_summary.excused, 1);

    const matejEntry = recordRes.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-3'
    );
    const jakovEntry = recordRes.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-4'
    );
    assert.equal(matejEntry.record.absence_reason, AbsenceReason.NONE);
    assert.equal(jakovEntry.record.absence_reason, AbsenceReason.INJURY);

    // Assistant coach cannot access unassigned category training (U9)
    const unassignedGet = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u9-1/attendance', {
      token: assistantToken,
    });
    assert.equal(unassignedGet.status, 403);
  } finally {
    await ctx.close();
  }
});

test('12. Phase 2 Multi-tenant isolation blocks cross-school training & attendance access', async () => {
  const ctx = await startTestServer();
  try {
    const adminALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const tokenA = adminALogin.json.token as string;

    const getOtherTraining = await api(ctx.baseUrl, '/api/trainings/train-demo-b-26-u15-1', {
      token: tokenA,
    });
    assert.equal(getOtherTraining.status, 403);

    const getOtherRoster = await api(
      ctx.baseUrl,
      '/api/trainings/train-demo-b-26-u15-1/attendance',
      { token: tokenA }
    );
    assert.equal(getOtherRoster.status, 403);

    const postOtherAttendance = await api(
      ctx.baseUrl,
      '/api/trainings/train-demo-b-26-u15-1/attendance',
      {
        method: 'POST',
        token: tokenA,
        body: {
          entries: [{ player_id: 'player-demo-b-1', status: AttendanceStatus.PRESENT }],
        },
      }
    );
    assert.equal(postOtherAttendance.status, 403);

    const createCrossSchoolTraining = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: tokenA,
      body: {
        category_id: 'cat-demo-b-26-u15',
        title: 'Cross-tenant training attempt',
        session_date: '2026-12-08',
        start_time: '18:00',
        end_time: '19:00',
      },
    });
    assert.equal(createCrossSchoolTraining.status, 403);

    // Injecting School B player into School A attendance payload MUST fail with 403
    const crossPlayerInAttendance = await api(
      ctx.baseUrl,
      '/api/trainings/train-demo-a-26-u11-2/attendance',
      {
        method: 'POST',
        token: tokenA,
        body: {
          entries: [{ player_id: 'player-demo-b-1', status: AttendanceStatus.PRESENT }],
        },
      }
    );
    assert.equal(crossPlayerInAttendance.status, 403);
  } finally {
    await ctx.close();
  }
});

test('13. Phase 2 Player attendance history preserved across category/season transitions & dashboard stats', async () => {
  const ctx = await startTestServer();
  try {
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const token = adminLogin.json.token as string;

    // Dashboard exposes training counts & attendance rate
    const dash = await api(ctx.baseUrl, '/api/dashboard', { token });
    assert.equal(dash.status, 200);
    assert.ok((dash.json.training_count ?? 0) >= 4);
    assert.ok((dash.json.completed_training_count ?? 0) >= 3);
    assert.equal(typeof dash.json.attendance_rate, 'number');

    // Matej Horvat (player-demo-3) already has 2025/26 U9 and 2026/27 U11 attendance
    const beforeHistory = await api(ctx.baseUrl, '/api/players/player-demo-3/attendance', { token });
    assert.equal(beforeHistory.status, 200);
    assert.equal(beforeHistory.json.history.length, 2);
    assert.ok(
      beforeHistory.json.history.some(
        (h: { season_name: string; category_id: string }) =>
          h.season_name === '2025/26' && h.category_id === 'cat-demo-a-25-u9'
      )
    );

    // Transition Matej Horvat to U13 (2026/27) and confirm historical attendance stays intact
    const moveRes = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token,
      body: {
        new_category_id: 'cat-demo-a-26-u13',
        effective_date: '2026-12-10',
        notes: 'Prijelaz u U13 za napredak',
      },
    });
    assert.equal(moveRes.status, 200);

    const afterHistory = await api(ctx.baseUrl, '/api/players/player-demo-3/attendance', { token });
    assert.equal(afterHistory.status, 200);
    assert.equal(afterHistory.json.history.length, 2);
    assert.ok(
      afterHistory.json.history.some(
        (h: { season_name: string; category_id: string }) =>
          h.season_name === '2025/26' && h.category_id === 'cat-demo-a-25-u9'
      )
    );
    assert.ok(
      afterHistory.json.history.some(
        (h: { season_name: string; category_id: string }) =>
          h.season_name === '2026/27' && h.category_id === 'cat-demo-a-26-u11'
      )
    );
  } finally {
    await ctx.close();
  }
});

test('14. Phase 3 RBAC: Performance evaluations scoring and coach ownership checks', async () => {
  const ctx = await startTestServer();
  try {
    const [headLogin, assistantLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const headToken = headLogin.json.token as string;
    const assistantToken = assistantLogin.json.token as string;

    // Head coach creates evaluation for assigned category player (player-demo-3 in U11)
    const headEval = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        evaluation_date: '2026-12-01',
        period_label: 'Zimski kontrolni ciklus',
        technical_rating: 5,
        tactical_rating: 4,
        physical_rating: 4,
        mental_rating: 5,
        strengths: 'Kontrola lopte pod pritiskom',
        improvement_areas: 'Brzina oslobađanja lopte',
      },
    });
    assert.equal(headEval.status, 201);
    assert.equal(headEval.json.evaluation.overall_rating, 4.5);

    // Assistant coach creates evaluation on assigned category U13 player (player-demo-5)
    const assistantEval = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: assistantToken,
      body: {
        player_id: 'player-demo-5',
        evaluation_date: '2026-12-01',
        period_label: 'Zimska procjena',
        technical_rating: 4,
        tactical_rating: 4,
        physical_rating: 4,
        mental_rating: 4,
      },
    });
    assert.equal(assistantEval.status, 201);

    // Assistant coach can edit their own evaluation
    const assistantPatchOwn = await api(ctx.baseUrl, `/api/evaluations/${assistantEval.json.evaluation.id}`, {
      method: 'PATCH',
      token: assistantToken,
      body: { tactical_rating: 5 },
    });
    assert.equal(assistantPatchOwn.status, 200);
    assert.equal(assistantPatchOwn.json.evaluation.overall_rating, 4.25);

    // Assistant coach CANNOT edit Head Coach's evaluation (eval-demo-2)
    const assistantPatchOther = await api(ctx.baseUrl, '/api/evaluations/eval-demo-2', {
      method: 'PATCH',
      token: assistantToken,
      body: { technical_rating: 1 },
    });
    assert.equal(assistantPatchOther.status, 403);

    // Head coach CANNOT evaluate unassigned U13 player (player-demo-5)
    const headUnassigned = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-5',
        evaluation_date: '2026-12-01',
        period_label: 'Nedozvoljeno',
        technical_rating: 3,
        tactical_rating: 3,
        physical_rating: 3,
        mental_rating: 3,
      },
    });
    assert.equal(headUnassigned.status, 403);
  } finally {
    await ctx.close();
  }
});

test('15. Phase 3 RBAC: Development plans creation, completion, and assistant restriction', async () => {
  const ctx = await startTestServer();
  try {
    const [headLogin, assistantLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const headToken = headLogin.json.token as string;
    const assistantToken = assistantLogin.json.token as string;

    // Head coach creates development plan for player-demo-3 (U11)
    const createPlan = await api(ctx.baseUrl, '/api/development-plans', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        title: 'Razvoj slabije lijeve noge',
        focus_area: DevelopmentFocus.TECHNICAL,
        target_date: '2027-02-28',
        progress_percent: 30,
        goal_description: 'Povećati točnost dodavanja slabijom nogom.',
      },
    });
    assert.equal(createPlan.status, 201);
    const planId = createPlan.json.plan.id as string;
    assert.equal(createPlan.json.plan.status, DevelopmentPlanStatus.ACTIVE);

    // Marking plan ACHIEVED normalizes progress_percent to 100
    const completePlan = await api(ctx.baseUrl, `/api/development-plans/${planId}`, {
      method: 'PATCH',
      token: headToken,
      body: { status: DevelopmentPlanStatus.ACHIEVED, progress_percent: 85 },
    });
    assert.equal(completePlan.status, 200);
    assert.equal(completePlan.json.plan.status, DevelopmentPlanStatus.ACHIEVED);
    assert.equal(completePlan.json.plan.progress_percent, 100);

    // Assistant coach can view plans in assigned category, but CANNOT create or update plans
    const listPlans = await api(ctx.baseUrl, '/api/development-plans', { token: assistantToken });
    assert.equal(listPlans.status, 200);

    const assistantCreatePlan = await api(ctx.baseUrl, '/api/development-plans', {
      method: 'POST',
      token: assistantToken,
      body: {
        player_id: 'player-demo-3',
        title: 'Nedozvoljeni plan',
        focus_area: DevelopmentFocus.TACTICAL,
        target_date: '2027-02-28',
      },
    });
    assert.equal(assistantCreatePlan.status, 403);

    const assistantPatchPlan = await api(ctx.baseUrl, `/api/development-plans/${planId}`, {
      method: 'PATCH',
      token: assistantToken,
      body: { progress_percent: 50 },
    });
    assert.equal(assistantPatchPlan.status, 403);
  } finally {
    await ctx.close();
  }
});

test('16. Phase 3 RBAC: Matches & match appearances recording', async () => {
  const ctx = await startTestServer();
  try {
    const [headLogin, assistantLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const headToken = headLogin.json.token as string;
    const assistantToken = assistantLogin.json.token as string;

    // Head coach creates a match for U11
    const createMatch = await api(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      token: headToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        opponent: 'NK Sesvete U11 (Test)',
        competition: 'Zimski kup',
        match_date: '2026-12-14',
        kickoff_time: '10:30',
        location: 'Teren 1',
        is_home: true,
      },
    });
    assert.equal(createMatch.status, 201);
    const matchId = createMatch.json.match.id as string;

    // Assistant coach CANNOT create or edit match fixtures directly
    const assistantCreateMatch = await api(ctx.baseUrl, '/api/matches', {
      method: 'POST',
      token: assistantToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        opponent: 'NK X',
        match_date: '2026-12-15',
      },
    });
    assert.equal(assistantCreateMatch.status, 403);

    const assistantPatchMatch = await api(ctx.baseUrl, `/api/matches/${matchId}`, {
      method: 'PATCH',
      token: assistantToken,
      body: { opponent: 'Promijenjeno' },
    });
    assert.equal(assistantPatchMatch.status, 403);

    // Assistant coach CAN record appearances and score for assigned category match
    const recordAppearances = await api(ctx.baseUrl, `/api/matches/${matchId}/appearances`, {
      method: 'POST',
      token: assistantToken,
      body: {
        goals_for: 2,
        goals_against: 1,
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            played: true,
            started: true,
            minutes_played: 60,
            goals: 2,
            assists: 0,
            yellow_cards: 0,
            red_cards: 0,
          },
          {
            player_id: 'player-demo-4',
            played: false,
            started: false,
            minutes_played: 0,
            goals: 0,
            assists: 0,
            yellow_cards: 0,
            red_cards: 0,
          },
        ],
      },
    });
    assert.equal(recordAppearances.status, 200);
    assert.equal(recordAppearances.json.match.status, MatchStatus.COMPLETED);
    assert.equal(recordAppearances.json.match.goals_for, 2);
    assert.equal(recordAppearances.json.match.goals_against, 1);
    assert.equal(recordAppearances.json.match.stats_summary.appearances_recorded, 2);
    assert.equal(recordAppearances.json.match.stats_summary.players_played, 1);
    assert.equal(recordAppearances.json.match.stats_summary.total_goals, 2);
  } finally {
    await ctx.close();
  }
});

test('17. Phase 3 Multi-tenant isolation blocks cross-school evaluations, plans, and matches', async () => {
  const ctx = await startTestServer();
  try {
    const adminALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const tokenA = adminALogin.json.token as string;

    assert.equal(
      (
        await api(ctx.baseUrl, '/api/evaluations/eval-demo-b-1', {
          method: 'PATCH',
          token: tokenA,
          body: { technical_rating: 5 },
        })
      ).status,
      403
    );

    assert.equal(
      (
        await api(ctx.baseUrl, '/api/evaluations', {
          method: 'POST',
          token: tokenA,
          body: {
            player_id: 'player-demo-b-1',
            evaluation_date: '2026-12-01',
            period_label: 'Cross school',
            technical_rating: 3,
            tactical_rating: 3,
            physical_rating: 3,
            mental_rating: 3,
          },
        })
      ).status,
      403
    );

    assert.equal(
      (
        await api(ctx.baseUrl, '/api/development-plans/plan-demo-b-1', {
          method: 'PATCH',
          token: tokenA,
          body: { progress_percent: 90 },
        })
      ).status,
      403
    );

    assert.equal(
      (
        await api(ctx.baseUrl, '/api/development-plans', {
          method: 'POST',
          token: tokenA,
          body: {
            player_id: 'player-demo-b-1',
            title: 'Cross school plan',
            focus_area: DevelopmentFocus.TECHNICAL,
            target_date: '2027-01-01',
          },
        })
      ).status,
      403
    );

    assert.equal((await api(ctx.baseUrl, '/api/matches/match-demo-b-26-u15-1', { token: tokenA })).status, 403);
    assert.equal(
      (await api(ctx.baseUrl, '/api/matches/match-demo-b-26-u15-1/appearances', { token: tokenA })).status,
      403
    );
    assert.equal(
      (
        await api(ctx.baseUrl, '/api/matches/match-demo-a-26-u11-2/appearances', {
          method: 'POST',
          token: tokenA,
          body: {
            entries: [
              {
                player_id: 'player-demo-b-1',
                played: true,
                started: true,
                minutes_played: 30,
                goals: 1,
                assists: 0,
              },
            ],
          },
        })
      ).status,
      403
    );
  } finally {
    await ctx.close();
  }
});

test('18. Phase 3 Cross-season player history & dashboard summary integration', async () => {
  const ctx = await startTestServer();
  try {
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const token = adminLogin.json.token as string;

    // Dashboard returns Phase 3 summary metrics for the active season (2026/27)
    const dash = await api(ctx.baseUrl, '/api/dashboard', { token });
    assert.equal(dash.status, 200);
    assert.ok((dash.json.match_count ?? 0) >= 2);
    assert.ok((dash.json.completed_match_count ?? 0) >= 1);
    assert.ok((dash.json.evaluation_count ?? 0) >= 3);
    assert.ok((dash.json.active_development_plans_count ?? 0) >= 2);

    // Transition player-demo-3 to U13 (2026/27) and confirm historical 2025/26 U9 evaluation, plan, and match remain intact
    const moveRes = await api(ctx.baseUrl, '/api/players/player-demo-3/change-category', {
      method: 'POST',
      token,
      body: {
        new_category_id: 'cat-demo-a-26-u13',
        effective_date: '2026-12-15',
        notes: 'Sezonski napredak',
      },
    });
    assert.equal(moveRes.status, 200);

    const [evalHist, planHist, matchHist] = await Promise.all([
      api(ctx.baseUrl, '/api/players/player-demo-3/evaluations', { token }),
      api(ctx.baseUrl, '/api/players/player-demo-3/development-plans', { token }),
      api(ctx.baseUrl, '/api/players/player-demo-3/matches', { token }),
    ]);

    assert.equal(evalHist.status, 200);
    assert.ok(
      evalHist.json.evaluations.some(
        (e: { id: string; season_name: string; category_id: string }) =>
          e.id === 'eval-demo-1' && e.season_name === '2025/26' && e.category_id === 'cat-demo-a-25-u9'
      )
    );

    assert.equal(planHist.status, 200);
    assert.ok(planHist.json.plans.some((p: { id: string }) => p.id === 'plan-demo-1'));

    assert.equal(matchHist.status, 200);
    assert.ok(
      matchHist.json.history.some(
        (m: { id: string; season_name: string; category_id: string }) =>
          m.id === 'mapp-demo-1' && m.season_name === '2025/26' && m.category_id === 'cat-demo-a-25-u9'
      )
    );
  } finally {
    await ctx.close();
  }
});

test('19. Phase 4 Parent Portal RBAC, child ownership, and admin linking', async () => {
  const ctx = await startTestServer();
  try {
    const [parentLogin, adminLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'roditelj@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    assert.equal(parentLogin.status, 200);
    assert.equal(parentLogin.json.user.role, UserRole.PARENT);
    const parentToken = parentLogin.json.token as string;
    const adminToken = adminLogin.json.token as string;

    // Parent dashboard exposes linked_children_count
    const dash = await api(ctx.baseUrl, '/api/dashboard', { token: parentToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.json.linked_children_count, 1);

    // Parent sees ONLY linked child (player-demo-3) and internal coach notes are omitted
    const childrenRes = await api(ctx.baseUrl, '/api/parent/children', { token: parentToken });
    assert.equal(childrenRes.status, 200);
    assert.equal(childrenRes.json.children.length, 1);
    assert.equal(childrenRes.json.children[0].player.id, 'player-demo-3');
    assert.equal('notes' in childrenRes.json.children[0].player, false);
    assert.ok(childrenRes.json.children[0].attendance.history.length >= 2);
    assert.ok(childrenRes.json.children[0].evaluations.length >= 2);
    assert.ok(childrenRes.json.children[0].development_plans.length >= 1);
    assert.ok(childrenRes.json.children[0].matches.history.length >= 2);

    // Parent can fetch linked child detail endpoints (with internal player.notes scrubbed)
    const linkedDetail = await api(ctx.baseUrl, '/api/players/player-demo-3', { token: parentToken });
    assert.equal(linkedDetail.status, 200);
    assert.equal(linkedDetail.json.player.notes, '');

    // Parent CANNOT access unlinked child even in the same school (player-demo-1)
    assert.equal(
      (await api(ctx.baseUrl, '/api/parent/children/player-demo-1', { token: parentToken })).status,
      403
    );
    assert.equal(
      (await api(ctx.baseUrl, '/api/players/player-demo-1', { token: parentToken })).status,
      403
    );
    assert.equal(
      (await api(ctx.baseUrl, '/api/players/player-demo-1/attendance', { token: parentToken })).status,
      403
    );

    // Parent CANNOT access academy-wide lists, analytics, reports, or mutations
    assert.equal((await api(ctx.baseUrl, '/api/players', { token: parentToken })).status, 403);
    assert.equal((await api(ctx.baseUrl, '/api/analytics', { token: parentToken })).status, 403);
    const stats = '/api/analytics?seasonId=season-demo-a-26-27&statSource=periodic&statSemester=autumn';
    assert.equal((await api(ctx.baseUrl, stats, { token: parentToken })).status, 403);
    assert.equal((await api(ctx.baseUrl, '/api/reports/preview', { token: parentToken })).status, 403);
    assert.equal(
      (
        await api(ctx.baseUrl, '/api/players/player-demo-3', {
          method: 'PATCH',
          token: parentToken,
          body: { first_name: 'Hacked' },
        })
      ).status,
      403
    );

    // School Admin cannot link a cross-school player to School A parent
    const crossLinkAttempt = await api(ctx.baseUrl, '/api/users/user-demo-parent-a', {
      method: 'PATCH',
      token: adminToken,
      body: {
        linked_player_ids: ['player-demo-3', 'player-demo-b-1'],
      },
    });
    assert.equal(crossLinkAttempt.status, 403);

    // School Admin can link a second same-school child (player-demo-4)
    const validLinkUpdate = await api(ctx.baseUrl, '/api/users/user-demo-parent-a', {
      method: 'PATCH',
      token: adminToken,
      body: {
        linked_player_ids: ['player-demo-3', 'player-demo-4'],
      },
    });
    assert.equal(validLinkUpdate.status, 200);
    assert.equal(validLinkUpdate.json.user.linked_players.length, 2);

    const updatedChildren = await api(ctx.baseUrl, '/api/parent/children', { token: parentToken });
    assert.equal(updatedChildren.status, 200);
    assert.equal(updatedChildren.json.children.length, 2);
  } finally {
    await ctx.close();
  }
});

test('20. Phase 4 Parent cross-tenant isolation between School A and School B', async () => {
  const ctx = await startTestServer();
  try {
    const [parentALogin, parentBLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'roditelj@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'roditelj@demo-jug.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const tokenA = parentALogin.json.token as string;
    const tokenB = parentBLogin.json.token as string;

    // School A parent blocked from School B child
    assert.equal(
      (await api(ctx.baseUrl, '/api/parent/children/player-demo-b-1', { token: tokenA })).status,
      403
    );
    assert.equal(
      (await api(ctx.baseUrl, '/api/players/player-demo-b-1', { token: tokenA })).status,
      403
    );

    // School B parent sees only School B child and is blocked from School A child
    const childrenB = await api(ctx.baseUrl, '/api/parent/children', { token: tokenB });
    assert.equal(childrenB.status, 200);
    assert.equal(childrenB.json.children.length, 1);
    assert.equal(childrenB.json.children[0].player.id, 'player-demo-b-1');

    assert.equal(
      (await api(ctx.baseUrl, '/api/parent/children/player-demo-3', { token: tokenB })).status,
      403
    );
  } finally {
    await ctx.close();
  }
});

test('21. Phase 4 Analytics aggregation, coach category scoping, and tenant isolation', async () => {
  const ctx = await startTestServer();
  try {
    const [adminLogin, headLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);

    const adminToken = adminLogin.json.token as string;
    const headToken = headLogin.json.token as string;

    // Admin sees all School A categories including U13
    const adminAnalytics = await api(ctx.baseUrl, '/api/analytics', { token: adminToken });
    assert.equal(adminAnalytics.status, 200);
    assert.ok(adminAnalytics.json.analytics.summary.active_players >= 4);
    assert.ok(adminAnalytics.json.analytics.summary.evaluation_count >= 3);
    assert.ok(
      adminAnalytics.json.analytics.category_breakdown.some(
        (c: { category_id: string }) => c.category_id === 'cat-demo-a-26-u13'
      )
    );

    // Head coach Ivan sees ONLY assigned categories (U9, U11) and NOT U13
    const coachAnalytics = await api(ctx.baseUrl, '/api/analytics', { token: headToken });
    assert.equal(coachAnalytics.status, 200);
    assert.ok(
      coachAnalytics.json.analytics.category_breakdown.every(
        (c: { category_id: string }) => c.category_id !== 'cat-demo-a-26-u13'
      )
    );

    const dateScope = await api(ctx.baseUrl,
      '/api/analytics?categoryId=cat-demo-a-26-u11&dateFrom=2026-11-22&dateTo=2026-11-22', { token: headToken });
    assert.equal(dateScope.status, 200);
    assert.deepEqual(dateScope.json.analytics.details.period, { dateFrom: '2026-11-22', dateTo: '2026-11-22' });
    assert.equal(dateScope.json.analytics.top_contributors[0].latest_overall_rating, null);
    assert.equal((await api(ctx.baseUrl, '/api/analytics?dateFrom=2026-11-31', { token: headToken })).status, 400);

    const unauthorizedPlayer = await api(ctx.baseUrl,
      '/api/analytics?categoryId=cat-demo-a-26-u11&playerId=player-demo-5', { token: headToken });
    assert.equal(unauthorizedPlayer.status, 200);
    assert.equal(unauthorizedPlayer.json.analytics.details.dashboard.rows.length, 0);
    assert.equal(unauthorizedPlayer.json.analytics.summary.evaluation_count, 0);

    const statisticsUrl = '/api/analytics?seasonId=season-demo-a-26-27&statSource=periodic&statSemester=autumn';
    const statsResponse = await api(ctx.baseUrl, statisticsUrl + '&categoryId=cat-demo-a-26-u11', { token: headToken });
    assert.equal(statsResponse.status, 200);
    assert.deepEqual(Object.keys(statsResponse.json), ['statistics']);
    assert.equal((await api(ctx.baseUrl, statisticsUrl + '&categoryId=cat-demo-a-26-u13', { token: headToken })).status, 403);
    assert.equal((await api(ctx.baseUrl, statisticsUrl + '&schoolId=school-demo-b', { token: adminToken })).status, 403);

    // Coach cannot filter analytics by unassigned category (U13)
    const unassignedFilter = await api(ctx.baseUrl, '/api/analytics?categoryId=cat-demo-a-26-u13', {
      token: headToken,
    });
    assert.equal(unassignedFilter.status, 403);

    // Cross-school analytics access blocked
    assert.equal(
      (await api(ctx.baseUrl, '/api/analytics?schoolId=school-demo-b', { token: adminToken })).status,
      403
    );
    assert.equal(
      (await api(ctx.baseUrl, '/api/analytics?categoryId=cat-demo-b-26-u15', { token: adminToken })).status,
      403
    );
  } finally {
    await ctx.close();
  }
});

test('22. Phase 4 Reports preview, CSV formula-injection neutralization, and cross-school protection', async () => {
  const ctx = await startTestServer();
  try {
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    const token = adminLogin.json.token as string;

    // Create a player with formula-like prefix to verify CSV formula neutralization
    const formulaPlayer = await api(ctx.baseUrl, '/api/players', {
      method: 'POST',
      token,
      body: {
        first_name: '=CMD("calc")',
        last_name: 'Sigurnost',
        date_of_birth: '2015-04-04',
        gender: PlayerGender.M,
        category_id: 'cat-demo-a-26-u11',
        position: PlayerPosition.MF,
        dominant_foot: DominantFoot.RIGHT,
        joined_date: '2026-09-01',
        status: PlayerStatus.ACTIVE,
      },
    });
    assert.equal(formulaPlayer.status, 201);

    // All 4 report types render previews cleanly
    for (const type of [
      ReportType.ATTENDANCE,
      ReportType.PERFORMANCE,
      ReportType.MATCHES,
      ReportType.ROSTER,
    ]) {
      const preview = await api(ctx.baseUrl, `/api/reports/preview?type=${type}&lang=hr`, { token });
      assert.equal(preview.status, 200);
      assert.ok(preview.json.report.columns.length >= 5);
      assert.ok(preview.json.report.rows.length >= 1);
    }

    // CSV download includes UTF-8 BOM and prefixes formula values with single quote
    const csvRes = await fetch(`${ctx.baseUrl}/api/reports/csv?type=roster&lang=hr`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(csvRes.status, 200);
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    assert.ok(csvText.includes("'=CMD("));

    // Cross-school report requests return 403
    assert.equal(
      (await api(ctx.baseUrl, '/api/reports/preview?type=roster&schoolId=school-demo-b', { token })).status,
      403
    );
    const crossCsv = await fetch(
      `${ctx.baseUrl}/api/reports/csv?type=roster&categoryId=cat-demo-b-26-u15`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(crossCsv.status, 403);
  } finally {
    await ctx.close();
  }
});

test('23. Structured evaluation praises & warnings weighting, clamping, validation, analytics & report integration', async () => {
  const ctx = await startTestServer();
  try {
    const headLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(headLogin.status, 200);
    const headToken = headLogin.json.token as string;

    // 1. Positive remarks (+0.4) & server ignores forged overall_rating/comment_adjustment
    const posEval = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        evaluation_date: '2026-12-16',
        period_label: 'Pohvale test',
        technical_rating: 5,
        tactical_rating: 4,
        physical_rating: 4,
        mental_rating: 4,
        remark_tags: [
          EvaluationRemarkCode.WORK_ETHIC,
          EvaluationRemarkCode.TEAM_PLAY,
          EvaluationRemarkCode.WORK_ETHIC, // duplicate should be deduplicated
        ],
        overall_rating: 1.0,
        base_rating: 1.0,
        comment_adjustment: -4.0,
      },
    });
    assert.equal(posEval.status, 201);
    assert.equal(posEval.json.evaluation.base_rating, 4.25);
    assert.equal(posEval.json.evaluation.comment_adjustment, 1);
    assert.equal(posEval.json.evaluation.overall_rating, 5.25);
    assert.deepEqual(posEval.json.evaluation.remark_tags, [
      EvaluationRemarkCode.WORK_ETHIC,
      EvaluationRemarkCode.TEAM_PLAY,
    ]);
    const evalId = posEval.json.evaluation.id as string;

    // 2. PATCH updates remark_tags to a sports warning and a discipline warning -> 4.25 - 0.5 = 3.75
    const patchNeg = await api(ctx.baseUrl, `/api/evaluations/${evalId}`, {
      method: 'PATCH',
      token: headToken,
      body: {
        remark_tags: [
          EvaluationRemarkCode.LACK_OF_FOCUS,
          EvaluationRemarkCode.ATTITUDE_DISCIPLINE,
        ],
      },
    });
    assert.equal(patchNeg.status, 200);
    assert.equal(patchNeg.json.evaluation.base_rating, 4.25);
    assert.equal(patchNeg.json.evaluation.comment_adjustment, -0.5);
    assert.equal(patchNeg.json.evaluation.overall_rating, 3.75);

    // 3. Clamping lower bound (1.0) and upper bound (10.0)
    const minClamp = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        evaluation_date: '2026-12-17',
        period_label: 'Donja granica',
        technical_rating: 1,
        tactical_rating: 1,
        physical_rating: 1,
        mental_rating: 1,
        remark_tags: [EvaluationRemarkCode.EFFORT_DROP],
      },
    });
    assert.equal(minClamp.status, 201);
    assert.equal(minClamp.json.evaluation.base_rating, 1.0);
    assert.equal(minClamp.json.evaluation.comment_adjustment, -0.5);
    assert.equal(minClamp.json.evaluation.overall_rating, 1.0);

    const maxClamp = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        evaluation_date: '2026-12-18',
        period_label: 'Gornja granica',
        technical_rating: 10,
        tactical_rating: 10,
        physical_rating: 10,
        mental_rating: 10,
        remark_tags: [EvaluationRemarkCode.GAME_IMPACT],
      },
    });
    assert.equal(maxClamp.status, 201);
    assert.equal(maxClamp.json.evaluation.base_rating, 10);
    assert.equal(maxClamp.json.evaluation.comment_adjustment, 0.5);
    assert.equal(maxClamp.json.evaluation.overall_rating, 10);

    // 4. Invalid remark_tags returns 400
    const badRemark = await api(ctx.baseUrl, '/api/evaluations', {
      method: 'POST',
      token: headToken,
      body: {
        player_id: 'player-demo-3',
        evaluation_date: '2026-12-19',
        period_label: 'Neispravan kod',
        technical_rating: 3,
        tactical_rating: 3,
        physical_rating: 3,
        mental_rating: 3,
        remark_tags: ['INVALID_REMARK'],
      },
    });
    assert.equal(badRemark.status, 400);

    // 5. Analytics aggregates remarks_summary & category counts accurately
    const analyticsRes = await api(ctx.baseUrl, '/api/analytics?categoryId=cat-demo-a-26-u11', {
      token: headToken,
    });
    assert.equal(analyticsRes.status, 200);
    const analytics = analyticsRes.json.analytics;
    assert.ok(analytics.remarks_summary.total_positive >= 1);
    assert.ok(analytics.remarks_summary.total_negative >= 3);
    assert.ok(analytics.remarks_summary.by_code[EvaluationRemarkCode.GAME_IMPACT] >= 1);
    assert.ok(analytics.remarks_summary.by_code[EvaluationRemarkCode.EFFORT_DROP] >= 1);
    assert.equal(typeof analytics.remarks_summary.net_adjustment_avg, 'number');
    assert.ok(analytics.category_breakdown[0].positive_remarks_count >= 1);
    assert.ok(analytics.category_breakdown[0].negative_remarks_count >= 3);

    // 6. Performance report includes Base, Adjustment, Praises, and Warnings columns
    const perfReportHr = await api(
      ctx.baseUrl,
      '/api/reports/preview?type=performance&categoryId=cat-demo-a-26-u11&lang=hr',
      { token: headToken }
    );
    assert.equal(perfReportHr.status, 200);
    assert.ok(perfReportHr.json.report.columns.includes('Osnovna'));
    assert.ok(perfReportHr.json.report.columns.includes('Korekcija'));
    assert.ok(perfReportHr.json.report.columns.includes('Pohvale'));
    assert.ok(perfReportHr.json.report.columns.includes('Opomene'));
  } finally {
    await ctx.close();
  }
});

test('24. Training attendance performance ratings (1-10), comments, normalization, analytics, parent & report integration', async () => {
  const ctx = await startTestServer();
  try {
    const [headLogin, parentLogin] = await Promise.all([
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
      }),
      api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'roditelj@demo-skola.hr', password: 'DemoPass2026!' },
      }),
    ]);
    assert.equal(headLogin.status, 200);
    assert.equal(parentLogin.status, 200);
    const headToken = headLogin.json.token as string;
    const parentToken = parentLogin.json.token as string;

    // 1. Invalid training_rating rejected with 400
    for (const invalidRating of [0, 11, 3.5, 'odlican']) {
      const badRes = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
        method: 'POST',
        token: headToken,
        body: {
          entries: [
            {
              player_id: 'player-demo-3',
              status: AttendanceStatus.PRESENT,
              training_rating: invalidRating,
              notes: 'Test neispravne ocjene',
            },
          ],
        },
      });
      assert.equal(badRes.status, 400);
    }

    // 2. Record PRESENT with rating 4 + comment, and ABSENT with forged rating 5 (must normalize to null)
    const saveRes = await api(ctx.baseUrl, '/api/trainings/train-demo-a-26-u11-2/attendance', {
      method: 'POST',
      token: headToken,
      body: {
        mark_completed: true,
        entries: [
          {
            player_id: 'player-demo-3',
            status: AttendanceStatus.PRESENT,
            training_rating: 4,
            notes: 'Vrlo aktivan u igri na skraćenom prostoru',
          },
          {
            player_id: 'player-demo-4',
            status: AttendanceStatus.ABSENT,
            absence_reason: AbsenceReason.FAMILY,
            training_rating: 5, // must normalize to null because player was absent
            notes: 'Obiteljske obveze',
          },
        ],
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.training.attendance_summary.rated_count, 1);
    assert.equal(saveRes.json.training.attendance_summary.avg_training_rating, 4);

    const matejRoster = saveRes.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-3'
    );
    const jakovRoster = saveRes.json.roster.find(
      (r: { player_id: string }) => r.player_id === 'player-demo-4'
    );
    assert.equal(matejRoster.record.training_rating, 4);
    assert.equal(matejRoster.record.notes, 'Vrlo aktivan u igri na skraćenom prostoru');
    assert.equal(jakovRoster.record.training_rating, null);
    assert.equal(jakovRoster.record.notes, 'Obiteljske obveze');

    // 3. Player attendance history & summary include rating + comment + avg_training_rating
    const playerHist = await api(ctx.baseUrl, '/api/players/player-demo-3/attendance', {
      token: headToken,
    });
    assert.equal(playerHist.status, 200);
    assert.equal(typeof playerHist.json.summary.avg_training_rating, 'number');
    assert.ok(
      playerHist.json.history.some(
        (h: { training_session_id: string; training_rating: number | null; notes: string }) =>
          h.training_session_id === 'train-demo-a-26-u11-2' &&
          h.training_rating === 4 &&
          h.notes === 'Vrlo aktivan u igri na skraćenom prostoru'
      )
    );

    // 4. Parent Portal exposes ratings and redacts internal attendance fields
    const parentRes = await api(ctx.baseUrl, '/api/parent/children', { token: parentToken });
    assert.equal(parentRes.status, 200);
    const matejParent = parentRes.json.children[0];
    assert.equal(typeof matejParent.attendance.summary.avg_training_rating, 'number');
    assert.ok(
      matejParent.attendance.history.some(
        (h: { training_session_id: string; training_rating: number | null; notes: string }) =>
          h.training_session_id === 'train-demo-a-26-u11-2' &&
          h.training_rating === 4 &&
          !Object.hasOwn(h, 'notes') && !Object.hasOwn(h, 'absence_reason')
      )
    );

    // 5. Analytics & Attendance Report include average training rating
    const analyticsRes = await api(ctx.baseUrl, '/api/analytics?categoryId=cat-demo-a-26-u11', {
      token: headToken,
    });
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.json.analytics.attendance_breakdown.avg_training_rating, 7);
    assert.equal(analyticsRes.json.analytics.attendance_breakdown.rated_records, 2);
    assert.equal(analyticsRes.json.analytics.category_breakdown[0].avg_training_rating, 7);

    const attReportHr = await api(
      ctx.baseUrl,
      '/api/reports/preview?type=attendance&categoryId=cat-demo-a-26-u11&lang=hr',
      { token: headToken }
    );
    assert.equal(attReportHr.status, 200);
    assert.ok(attReportHr.json.report.columns.includes('Pros. ocjena treninga'));
  } finally {
    await ctx.close();
  }
});

test('Tournament fixtures, optional stats and evaluations stay scoped and unique', async () => {
  const ctx = await startTestServer();
  try {
    async function login(email: string) {
      const result = await api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST', body: { email, password: 'DemoPass2026!' },
      });
      assert.equal(result.status, 200);
      return result.json.token as string;
    }
    const token = await login('admin@demo-skola.hr');
    const other = await login('admin@demo-jug.hr');
    const assistant = await login('pomocni.trener@demo-skola.hr');
    const write = (path: string, body: unknown, as = token, method = 'POST') =>
      api(ctx.baseUrl, path, { method, token: as, body });
    const details = {
      name: 'Turnir tri dana', category_id: 'cat-demo-a-26-u11', organizer: 'Škola', location: 'Teren',
      start_date: '2026-12-10', end_date: '2026-12-12', participant_count: 8, duration_minutes: 20,
      status: 'scheduled', player_ids: ['player-demo-3'],
    };
    assert.equal((await write('/api/tournaments', details, assistant)).status, 403);
    assert.equal((await write('/api/tournaments', { ...details, player_ids: ['not-a-player'] })).status, 403);
    const created = await write('/api/tournaments', details);
    assert.equal(created.status, 201);
    const event = created.json.tournament;
    assert.deepEqual(event.player_ids, ['player-demo-3']);
    assert.equal((await api(ctx.baseUrl, '/api/tournaments', { token: other })).json.tournaments.length, 0);
    assert.equal((await write(`/api/tournaments/${event.id}`, details, other, 'PATCH')).status, 403);
    const fixture = {
      category_id: details.category_id, opponent: 'Gosti', match_date: '2026-12-11', kickoff_time: '10:00',
    };
    const game = { ...fixture, tournament_id: event.id, stage: 'placement' };
    assert.equal((await write('/api/matches', { ...game, match_date: '2026-12-13' })).status, 400);
    assert.equal((await write('/api/matches', game, other)).status, 403);
    const match = await write('/api/matches', game);
    assert.equal(match.status, 201);
    assert.equal(match.json.match.duration_minutes, 20);
    const matchId = match.json.match.id;
    assert.equal(match.json.match.stats_summary.players_played, 0);
    assert.equal((await write(`/api/matches/${matchId}`, {
      goals_for: 1, goals_against: 0, penalties_for: 4, penalties_against: 3,
    }, token, 'PATCH')).status, 400);
    const scored = await write(`/api/matches/${matchId}`, {
      status: 'completed', goals_for: 1, goals_against: 1, penalties_for: 4, penalties_against: 3,
    }, token, 'PATCH');
    assert.equal(scored.status, 200);
    assert.equal(scored.json.match.penalties_for, 4);
    const appearances = await write(`/api/matches/${matchId}/appearances`, { entries: [{ player_id: 'player-demo-3', played: true, goals: 0 }] });
    assert.equal(appearances.status, 200);
    assert.deepEqual(appearances.json.match.stats_summary.recorded_performance.minutes_played, { total: 0, count: 0 });
    assert.deepEqual(appearances.json.match.stats_summary.recorded_performance.goals, { total: 0, count: 1 });

    const rating = {
      player_id: 'player-demo-3', evaluation_date: '2026-12-12', period_label: 'Turnir',
      technical_rating: 5, tactical_rating: 3, physical_rating: 4, mental_rating: 4,
    };
    assert.equal((await write('/api/evaluations', { ...rating, match_id: matchId })).status, 400);
    const tournamentEvaluation = await write('/api/evaluations', { ...rating, tournament_id: event.id });
    assert.equal(tournamentEvaluation.status, 201);
    const evaluation = tournamentEvaluation.json.evaluation;
    assert.equal(evaluation.overall_rating, 4);
    assert.equal((await write('/api/evaluations', { ...rating, tournament_id: event.id })).status, 409);
    assert.equal((await write(`/api/evaluations/${evaluation.id}`, { technical_rating: 1 }, assistant, 'PATCH')).status, 403);
    const updated = await write(`/api/evaluations/${evaluation.id}`, { technical_rating: 1 }, token, 'PATCH');
    assert.equal(updated.json.evaluation.id, evaluation.id);
    assert.equal(updated.json.evaluation.overall_rating, 3);

    const regular = await write('/api/matches', { ...fixture, competition: 'Lokalni kup', competition_type: 'cup', duration_minutes: 50 });
    assert.equal(regular.status, 201);
    assert.equal(regular.json.match.competition, 'Lokalni kup');
    const regularRating = { ...rating, match_id: regular.json.match.id };
    assert.equal((await write('/api/evaluations', regularRating)).status, 201);
    assert.equal((await write('/api/evaluations', regularRating)).status, 409);
  } finally {
    await ctx.close();
  }
});

type ScoredEvent = Awaited<ReturnType<typeof import('../src/server/scoring.ts').playerScoring>>['events'][number];

test('Event scoring prioritizes detailed training evaluation, audits corrections, and isolates private data', async () => {
  const ctx = await startTestServer();
  try {
    async function login(email: string) {
      const result = await api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST', body: { email, password: 'DemoPass2026!' },
      });
      assert.equal(result.status, 200);
      return result.json.token as string;
    }
    const token = await login('admin@demo-skola.hr');
    const assistant = await login('pomocni.trener@demo-skola.hr');
    const parent = await login('roditelj@demo-skola.hr');
    const other = await login('admin@demo-jug.hr');
    const write = (route: string, body: unknown, as = token, method = 'POST') =>
      api(ctx.baseUrl, route, { token: as, method, body });
    const futureRule = { effective_on: '2099-01-01', late_cap: 9, late_deduction: 0.5, absence_score: 1, late_discipline: 60 };
    assert.equal((await write('/api/scoring/rules', { ...futureRule, late_deduction: 0.3 })).status, 400);
    assert.equal((await write('/api/scoring/rules', { ...futureRule, effective_on: '2020-01-01' })).status, 400);
    assert.equal((await write('/api/scoring/rules', futureRule, assistant)).status, 403);
    assert.equal((await write('/api/scoring/rules', futureRule)).status, 201);
    assert.equal((await write('/api/scoring/rules', futureRule)).status, 409);
    assert.deepEqual((await api(ctx.baseUrl, '/api/scoring/rules', { token: other })).json.rules, []);
    const player_id = 'player-demo-3';
    const training_id = 'train-demo-a-26-u11-2';
    const event = `/api/scoring/events/training/${training_id}`;
    const scoring = `/api/players/${player_id}/scoring`;
    const posted = await write(`/api/trainings/${training_id}/attendance`, {
      entries: [{ player_id, status: 'late', training_rating: 6 }],
    });
    assert.equal(posted.status, 200);
    const rating = {
      player_id, training_id, evaluation_date: '2026-11-25', period_label: 'Detaljna procjena',
      technical_rating: 10, tactical_rating: 10, physical_rating: 10, mental_rating: 10,
    };
    assert.equal((await write('/api/evaluations', { ...rating, physical_rating: 11 })).status, 400);
    const detailed = await write('/api/evaluations', rating);
    assert.equal(detailed.status, 201);
    assert.equal((await write('/api/evaluations', rating)).status, 409);
    assert.equal((await write(`/api/evaluations/${detailed.json.evaluation.id}`, { physical_rating: 10.1 }, token, 'PATCH')).status, 400);
    assert.equal((await write(event, { player_id, status: 'late_unexcused', expected: true, late_minutes: 8, reason: 'interno' }, assistant)).status, 200);
    const afterLate = (await api(ctx.baseUrl, scoring, { token })).json.events.find((item: ScoredEvent) => item.event_id === training_id);
    assert.deepEqual(afterLate.scores, { sport: 10, final: 8, discipline: 50 });
    assert.equal((await write(event, { player_id, status: 'late_excused', expected: true }, assistant)).status, 403);
    const corrected = await write(event, { player_id, status: 'late_excused', expected: true, late_minutes: 8, reason: 'privatno' });
    assert.equal(corrected.status, 200);
    assert.equal(corrected.json.record.history.at(-1).status, 'late_unexcused');
    assert.ok(corrected.json.record.history.at(-1).changed_by);
    const afterCorrection = (await api(ctx.baseUrl, scoring, { token: parent })).json.events.find((item: ScoredEvent) => item.event_id === training_id);
    assert.deepEqual(afterCorrection.scores, { sport: 10, final: 10, discipline: 100 });
    assert.equal(afterCorrection.reason, undefined);
    assert.equal((await api(ctx.baseUrl, event, { token: parent })).status, 403);
    assert.equal((await api(ctx.baseUrl, scoring, { token: other })).status, 403);
    assert.equal((await write(event, { player_id: 'player-demo-5', status: 'on_time', expected: true })).status, 403);

    const tournament = await write('/api/tournaments', {
      name: 'Turnir tri dana', category_id: 'cat-demo-a-26-u11', start_date: '2026-11-01', end_date: '2026-11-03',
      participant_count: 8, duration_minutes: 20, status: 'completed', player_ids: [player_id],
    });
    assert.equal(tournament.status, 201);
    const tournament_id = tournament.json.tournament.id;
    const tournamentRoute = `/api/scoring/events/tournament/${tournament_id}`;
    for (const match_date of ['2026-11-01', '2026-11-03']) {
      const fixture = await write('/api/matches', {
        tournament_id, category_id: 'cat-demo-a-26-u11', stage: 'group', opponent: 'Gosti', match_date, kickoff_time: '10:00',
      });
      assert.equal(fixture.status, 201);
      assert.equal((await write(`/api/scoring/events/match/${fixture.json.match.id}`, {
        player_id, status: 'absent_unexcused', expected: true,
      })).status, 404);
    }
    assert.equal((await write(tournamentRoute, { player_id: 'player-demo-4', status: 'absent_unexcused', expected: true })).status, 400);
    assert.equal((await write(tournamentRoute, { player_id, status: 'absent_unexcused', expected: true })).status, 200);
    const summary = await api(ctx.baseUrl, scoring + '?from=2026-11-01&to=2026-11-03', { token });
    assert.equal(summary.json.events.filter((item: ScoredEvent) => item.event_id === tournament_id).length, 1);
    assert.equal(summary.json.events.find((item: ScoredEvent) => item.event_id === tournament_id).scores.final, 0);
    const report = await api(ctx.baseUrl, '/api/reports/preview?type=scoring&categoryId=cat-demo-a-26-u11&lang=en', { token });
    assert.equal(report.status, 200);
    assert.ok(report.json.report.columns.includes('Final average /10'));
    const csv = await fetch(ctx.baseUrl + '/api/reports/csv?type=scoring&categoryId=cat-demo-a-26-u11&lang=en',
      { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /Final average \/10/);
  } finally {
    await ctx.close();
  }
});

test('Semester baselines follow confirmed attendance, survive category changes, and stay independent of discipline', async () => {
  const ctx = await startTestServer();
  try {
    async function login(email: string) {
      const result = await api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST', body: { email, password: 'DemoPass2026!' },
      });
      assert.equal(result.status, 200);
      return result.json.token as string;
    }
    const token = await login('admin@demo-skola.hr');
    const assistant = await login('pomocni.trener@demo-skola.hr');
    const outside = await login('admin@demo-jug.hr');
    const parent = await login('roditelj@demo-skola.hr');
    const head = await login('glavni.trener@demo-skola.hr');
    const write = (route: string, body: unknown, as = token, method = 'POST') =>
      api(ctx.baseUrl, route, { token: as, method, body });
    const read = (route: string, as = token) => api(ctx.baseUrl, route, { token: as });
    const term = '/api/seasons/season-demo-a-26-27/semesters';
    const autumn = { start_date: '2026-10-01', end_date: '2026-10-31' };
    const spring = { start_date: '2026-11-30', end_date: '2027-06-30' };
    assert.deepEqual((await read(term)).json.semesters, []);
    assert.equal((await write(term + '/autumn', autumn, head, 'PATCH')).status, 403);
    assert.equal((await write(term + '/autumn', autumn, outside, 'PATCH')).status, 403);
    assert.equal((await write(term + '/autumn', { ...autumn, start_date: '2026-09-31' }, token, 'PATCH')).status, 400);
    assert.equal((await write(term + '/autumn', autumn, token, 'PATCH')).status, 200);
    assert.equal((await write(term + '/spring', { ...spring, start_date: autumn.end_date }, token, 'PATCH')).status, 409);
    assert.equal((await write(term + '/spring', spring, token, 'PATCH')).status, 200);
    assert.equal((await read(term)).json.semesters.length, 2);

    const playerId = 'player-demo-3';
    const lateJoiner = 'player-demo-4';
    const initialRatings = { technical_rating: 7, tactical_rating: 6, physical_rating: 8, mental_rating: 7 };
    const nextRatings = { technical_rating: 8, tactical_rating: 7, physical_rating: 8, mental_rating: 7 };
    const ratingsOf = ({ technical_rating, tactical_rating, physical_rating, mental_rating }: typeof initialRatings) =>
      ({ technical_rating, tactical_rating, physical_rating, mental_rating });
    async function training(date: string, category_id = 'cat-demo-a-26-u11') {
      const created = await write('/api/trainings', {
        category_id, title: 'Trening polusezone', session_date: date, start_time: '10:00', end_time: '11:00', focus_area: TrainingFocus.TECHNICAL,
      });
      assert.equal(created.status, 201);
      return created.json.training.id as string;
    }
    const editorPath = (id: string) => `/api/trainings/${id}/evaluation-editor`;
    const getPlayer = async (id: string, wanted = playerId) => {
      const result = await read(editorPath(id));
      assert.equal(result.status, 200);
      return result.json.players.find((item: { id: string }) => item.id === wanted);
    };
    const confirm = (id: string, ratings = initialRatings, player_id = playerId) => write('/api/evaluations', {
      ...ratings, training_id: id, player_id, evaluation_date: '2020-01-01', period_label: 'Potvrđena evaluacija',
    });
    const attendance = (id: string, entries: { player_id: string; status: string; training_rating?: number }[]) =>
      write(`/api/trainings/${id}/attendance`, { entries });

    const missed = await training('2026-10-01');
    assert.equal((await attendance(missed, [{ player_id: playerId, status: 'excused' }])).status, 200);
    assert.equal((await confirm(missed)).status, 400);
    assert.equal((await getPlayer(missed)).baseline, null);
    const first = await training('2026-10-02');
    assert.equal((await confirm(first)).status, 400);
    await attendance(first, [{ player_id: playerId, status: 'present', training_rating: 2 }]);
    assert.equal((await confirm(first, { ...initialRatings, tactical_rating: 0 })).status, 400);
    assert.equal((await confirm(first, { ...initialRatings, tactical_rating: 11 })).status, 400);
    assert.equal((await getPlayer(first)).baseline, null);
    const confirmed = await confirm(first);
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.json.evaluation.evaluation_date, '2026-10-02');
    assert.equal((await confirm(first)).status, 409);
    const baseline = (await getPlayer(first)).baseline;
    assert.equal(baseline.training_id, first);
    assert.deepEqual(ratingsOf(baseline), initialRatings);
    assert.equal((await write(term + '/autumn', { ...autumn, end_date: '2026-10-30' }, token, 'PATCH')).status, 409);
    assert.equal((await write(`/api/trainings/${first}`, { session_date: '2026-10-03' }, token, 'PATCH')).status, 409);

    const second = await training('2026-10-04');
    await attendance(second, [{ player_id: playerId, status: 'late' }, { player_id: lateJoiner, status: 'present' }]);
    assert.deepEqual(ratingsOf((await getPlayer(second)).baseline), initialRatings);
    assert.equal((await getPlayer(second, lateJoiner)).baseline, null);
    const discipline = await write(`/api/scoring/events/training/${second}`, {
      player_id: playerId, expected: true, status: 'late_unexcused', late_minutes: 5,
    });
    assert.equal(discipline.status, 200);
    assert.equal((await confirm(second, nextRatings)).status, 201);
    assert.equal((await getPlayer(second, lateJoiner)).evaluation, null);
    assert.equal((await confirm(second, { ...initialRatings, mental_rating: 10 }, lateJoiner)).status, 201);
    const secondRow = await getPlayer(second);
    assert.deepEqual(ratingsOf(secondRow.evaluation), nextRatings);
    assert.deepEqual(secondRow.scores, { sport: 7.5, final: 6.5, discipline: 50 });
    assert.equal((await getPlayer(second, lateJoiner)).baseline.training_id, second);

    const third = await training('2026-10-06');
    assert.equal((await read(editorPath(third), outside)).status, 403);
    assert.equal((await read(editorPath(third), parent)).status, 403);
    assert.deepEqual(ratingsOf((await getPlayer(third)).baseline), initialRatings);
    assert.equal((await getPlayer(third)).evaluation, null);
    assert.equal((await getPlayer(second)).evaluation.id, secondRow.evaluation.id);

    const correctionPath = `${editorPath(third)}/${playerId}/baseline`;
    const correction = { ratings: { ...initialRatings, technical_rating: 9 }, reason: 'Ispravak pogrešnog unosa' };
    assert.equal((await write(correctionPath, correction, assistant, 'PATCH')).status, 403);
    assert.equal((await write(correctionPath, { ...correction, reason: ' ' }, token, 'PATCH')).status, 400);
    const corrected = await write(correctionPath, correction, head, 'PATCH');
    assert.equal(corrected.status, 200);
    assert.equal(corrected.json.baseline.history.length, 1);
    assert.deepEqual(corrected.json.baseline.history[0].previous, initialRatings);
    assert.equal(corrected.json.baseline.history[0].reason, correction.reason);
    assert.deepEqual(ratingsOf((await getPlayer(first)).evaluation), initialRatings);
    assert.deepEqual(ratingsOf((await getPlayer(second)).evaluation), nextRatings);

    assert.equal((await write(`/api/players/${playerId}/change-category`, {
      new_category_id: 'cat-demo-a-26-u13', effective_date: '2026-10-07', notes: 'Promjena kategorije',
    })).status, 200);
    const transferred = await training('2026-10-08', 'cat-demo-a-26-u13');
    await attendance(transferred, [{ player_id: playerId, status: 'present' }]);
    assert.equal((await getPlayer(transferred)).baseline.training_id, first);
    assert.deepEqual(ratingsOf((await getPlayer(transferred)).baseline), correction.ratings);
    assert.equal((await confirm(transferred, correction.ratings)).status, 201);
    assert.equal((await read(editorPath(transferred), head)).status, 403);

    const afterBreak = await training('2026-12-03', 'cat-demo-a-26-u13');
    await attendance(afterBreak, [{ player_id: playerId, status: 'present' }]);
    assert.equal((await getPlayer(afterBreak)).baseline, null);
    assert.equal((await confirm(afterBreak, nextRatings)).status, 201);
    assert.equal((await getPlayer(afterBreak)).baseline.kind, 'spring');

    const progress = await read(`/api/players/${playerId}/semester-progress?seasonId=season-demo-a-26-27`);
    assert.equal(progress.status, 200);
    assert.equal(progress.json.progress.length, 2);
    const fallProgress = progress.json.progress[1];
    assert.equal(fallProgress.baseline.training_id, first);
    assert.equal(fallProgress.count, 3);
    assert.equal(fallProgress.summary.sport, (7 + 7.5 + 7.5) / 3);
    assert.equal(fallProgress.summary.final, (7 + 6.5 + 7.5) / 3);
    assert.equal(fallProgress.latest.date, '2026-10-08');

    await attendance(afterBreak, [{ player_id: playerId, status: 'absent' }]);
    const absentRow = await getPlayer(afterBreak);
    assert.deepEqual(absentRow.scores, { sport: null, final: 0, discipline: 0 });
    assert.deepEqual(ratingsOf(absentRow.baseline), nextRatings);
    assert.equal((await write(`/api/evaluations/${absentRow.evaluation.id}`, initialRatings, token, 'PATCH')).status, 400);
  } finally {
    await ctx.close();
  }
});

test('Periodic assessment and daily training proposals stay separate across dates, semesters and schools', async () => {
  const ctx = await startTestServer();
  try {
    async function login(email: string) {
      const result = await api(ctx.baseUrl, '/api/auth/login', {
        method: 'POST', body: { email, password: 'DemoPass2026!' },
      });
      assert.equal(result.status, 200);
      return result.json.token as string;
    }
    const token = await login('admin@demo-skola.hr');
    const assistant = await login('pomocni.trener@demo-skola.hr');
    const outside = await login('admin@demo-jug.hr');
    const parent = await login('roditelj@demo-skola.hr');
    const head = await login('glavni.trener@demo-skola.hr');
    const write = (route: string, body: unknown, as = token, method = 'POST') =>
      api(ctx.baseUrl, route, { token: as, method, body });
    const read = (route: string, as = token) => api(ctx.baseUrl, route, { token: as });
    const categoryId = 'cat-demo-a-26-u11';
    const category = '/api/categories/' + categoryId;
    const endpoint = category + '/periodic-evaluations';
    const settings = category + '/evaluation-frequency';
    const autumn = { start_date: '2026-10-01', end_date: '2026-11-30' };
    const spring = { start_date: '2026-12-01', end_date: '2027-06-30' };
    const terms = '/api/seasons/season-demo-a-26-27/semesters';
    assert.equal((await write(terms + '/autumn', autumn, token, 'PATCH')).status, 200);
    assert.equal((await write(terms + '/spring', spring, token, 'PATCH')).status, 200);
    assert.equal((await read(settings)).json.frequency, 'monthly');
    assert.equal((await write(settings, { frequency: 'weekly' }, assistant, 'PATCH')).status, 403);
    assert.equal((await write(settings, { frequency: 'weekly' }, outside, 'PATCH')).status, 403);
    assert.equal((await write(settings, { frequency: 'weekly' }, token, 'PATCH')).status, 200);
    assert.equal((await read(settings, head)).json.frequency, 'weekly');
    assert.equal((await read('/api/categories/cat-demo-a-26-u13/evaluation-frequency')).json.frequency, 'monthly');
    assert.equal((await read('/api/categories/cat-demo-a-26-u13/periodic-evaluations', head)).status, 403);
    assert.equal((await read(endpoint, outside)).status, 403);
    assert.equal((await read(endpoint, parent)).status, 403);

    const player_id = 'player-demo-3';
    const otherPlayer = 'player-demo-4';
    const baseline = { technical_rating: 6, tactical_rating: 7, physical_rating: 6, mental_rating: 7 };
    const review = { technical_rating: 9, tactical_rating: 8, physical_rating: 8, mental_rating: 9 };
    const six = { technical_rating: 6, tactical_rating: 6, physical_rating: 6, mental_rating: 6 };
    async function createTraining(date: string) {
      const result = await write('/api/trainings', {
        category_id: categoryId, title: 'Provjera prijedloga treninga', session_date: date, start_time: '10:00', end_time: '11:00', focus_area: TrainingFocus.TECHNICAL,
      });
      assert.equal(result.status, 201);
      return result.json.training.id as string;
    }
    const attendance = (id: string) => `/api/trainings/${id}/attendance`;
    const suggestion = async (id: string) => {
      const response = await read(attendance(id));
      assert.equal(response.status, 200);
      return response.json.suggestions[player_id];
    };

    const first = await createTraining('2026-10-02');
    assert.deepEqual(await suggestion(first), { rating: 6, source: 'default', hasBaseline: false });
    await write(attendance(first), { entries: [{ player_id, status: 'present' }] });
    const baselineSave = await write('/api/evaluations', {
      ...baseline, training_id: first, player_id, evaluation_date: '2026-10-02', period_label: 'Početna',
      remark_tags: ['GAME_IMPACT'],
    });
    assert.equal(baselineSave.status, 201);
    assert.equal(baselineSave.json.evaluation.overall_rating, 7);
    const before = await createTraining('2026-10-06');
    assert.deepEqual(await suggestion(before), { rating: 7, source: 'baseline', hasBaseline: true });
    const storedDaily = await write(attendance(before), { entries: [{ player_id, status: 'present', training_rating: 5 }] });
    assert.equal(storedDaily.status, 200);

    const originalProgress = (await read(`/api/players/${player_id}/semester-progress`)).json.progress[0];
    const window = { period_start: '2026-10-01', period_end: '2026-10-07' };
    const scope = '?kind=periodic&semester_kind=autumn&period_start=2026-10-01&period_end=2026-10-07';
    const beforeWorkspace = (await read(endpoint + scope)).json;
    assert.equal(beforeWorkspace.roster.find((row: { id: string }) => row.id === player_id).baseline.technical_rating, 6);
    assert.equal(beforeWorkspace.roster.find((row: { id: string }) => row.id === otherPlayer).baseline, null);
    const regular = { ...window, player_id, kind: 'periodic', semester_kind: 'autumn', evaluation_date: '2026-10-07',
      ratings: review, notes: 'Interna bilješka trenera', overall_rating: 1 };
    assert.equal((await write(endpoint, { ...regular, ratings: { ...review, tactical_rating: 11 } })).status, 400);
    assert.equal((await write(endpoint, { ...regular, player_id: 'player-demo-5' })).status, 403);
    const confirmed = await write(endpoint, regular, head);
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.json.assessment.overall_rating, 8.5);
    assert.equal((await write(endpoint, regular)).status, 409);
    const partial = (await read(endpoint + scope)).json;
    assert.equal(partial.periods[0].completed, 1);
    assert.equal(partial.periods[0].pending, 1);
    assert.equal((await write(endpoint, { ...regular, player_id: otherPlayer, ratings: six })).status, 201);
    assert.equal((await read(endpoint + scope)).json.periods[0].pending, 0);

    const after = await createTraining('2026-10-11');
    const sameDay = await createTraining('2026-10-07');
    assert.equal((await suggestion(after)).rating, 9);
    assert.equal((await suggestion(sameDay)).rating, 7);
    assert.equal((await suggestion(before)).rating, 7);
    const savedQuick = (await read(attendance(before))).json.roster.find((row: { player_id: string }) => row.player_id === player_id);
    assert.equal(savedQuick.record.training_rating, 5);

    assert.equal((await write(endpoint, { ...regular, kind: 'extraordinary', evaluation_date: '2026-10-09', ratings: six })).status, 201);
    const final = {
      ...regular, kind: 'final', evaluation_date: '2026-11-30',
      period_start: autumn.start_date, period_end: autumn.end_date, ratings: { ...six, physical_rating: 1 },
    };
    assert.equal((await write(endpoint, final)).status, 201);
    assert.equal((await write(endpoint, final)).status, 409);
    const afterFinal = await createTraining('2026-11-30');
    const newSemester = await createTraining('2026-12-03');
    assert.equal((await suggestion(afterFinal)).rating, 9);
    assert.deepEqual(await suggestion(newSemester), { rating: 6, source: 'default', hasBaseline: false });

    assert.equal((await write(settings, { frequency: 'on_demand' }, token, 'PATCH')).status, 200);
    assert.equal((await read(endpoint + scope)).json.periods[0].completed, 2);
    const progress = (await read(`/api/players/${player_id}/semester-progress`)).json;
    assert.deepEqual(new Set(progress.assessments.map((item: { kind: string }) => item.kind)), new Set(['periodic', 'final', 'extraordinary']));
    assert.equal(progress.assessments.some((item: object) => Object.hasOwn(item, 'notes')), false);
    assert.equal(progress.progress[0].count, originalProgress.count);
    assert.deepEqual(progress.progress[0].summary, originalProgress.summary);
    assert.equal(progress.progress[0].baseline.technical_rating, 6);

    await write(attendance(after), { entries: [{ player_id, status: 'present', training_rating: 9 }] });
    assert.equal((await write(`/api/scoring/events/training/${after}`, {
      player_id, expected: true, status: 'late_unexcused', late_minutes: 4,
    })).status, 200);
    const scoring = await read(`/api/players/${player_id}/scoring?from=2026-10-11&to=2026-10-11`);
    assert.deepEqual(scoring.json.summary, { sport: 9, final: 8, discipline: 50 });
    assert.equal((await suggestion(after)).rating, 9);
    assert.equal((await read(endpoint + scope, parent)).status, 403);
  } finally {
    await ctx.close();
  }
});

test('Tournament rosters separate invitation, participation and one optional overall score', async () => {
  const ctx = await startTestServer();
  try {
    const login = async (email: string) => (await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST', body: { email, password: 'DemoPass2026!' },
    })).json.token;
    const token = await login('admin@demo-skola.hr');
    const other = await login('admin@demo-jug.hr');
    const assistant = await login('pomocni.trener@demo-skola.hr');
    const team = { id: 'a', name: 'Plavi', placement: null };
    const player_id = 'player-demo-3';
    const member = { player_id, team_id: 'a', invited: false, played: false, rating: null };
    const body = { name: 'Kup', location: 'Park', start_date: '2026-12-10', end_date: '2026-12-10',
      category_id: 'cat-demo-a-26-u11', teams: [team], members: [member], status: 'completed' };
    const save = (data: unknown, as = token, id = '') => api(ctx.baseUrl, '/api/tournaments' + (id ? '/' + id : ''),
      { method: id ? 'PATCH' : 'POST', token: as, body: data });
    for (const actor of [other, assistant]) assert.equal((await save(body, actor)).status, 403);
    assert.equal((await save({ ...body, members: [{ ...member, player_id: 'other' }] })).status, 403);
    for (const members of [[member, member], [{ ...member, played: true }], [{ ...member, rating: 7 }],
      ...[0, 11, 3.5].map(rating => [{ ...member, invited: true, played: true, rating }])]) {
      assert.equal((await save({ ...body, members })).status, 400);
    }
    const created = await save(body);
    assert.equal(created.status, 201);
    let event = created.json.tournament;
    assert.deepEqual(event.player_ids, []);
    const teams = [{ ...team, placement: '1. mjesto' }, { id: 'b', name: 'Bijeli', placement: 'Polufinale (1/2)' }];
    const moved = { ...member, team_id: 'b', invited: true };
    assert.equal((await save({ ...event, teams, members: [member, moved] }, token, event.id)).status, 400);
    for (const next of [moved, ...[null, 1, 10].map(rating => ({ ...moved, played: true, rating }))]) {
      const result = await save({ ...event, teams, members: [next] }, token, event.id);
      assert.equal(result.status, 200);
      event = result.json.tournament;
      assert.deepEqual(event.members, [next]);
      assert.deepEqual(event.player_ids, [player_id]);
      const { analytics } = (await api(ctx.baseUrl, '/api/analytics?categoryId=' + body.category_id, { token })).json;
      assert.equal(analytics.details.tournaments.length, 1);
      assert.deepEqual(analytics.details.tournaments[0].teams, [
        { ...teams[0], invited: 0, played: 0 }, { ...teams[1], invited: 1, played: Number(next.played) },
      ]);
      const points = analytics.details.evaluations.filter((item: { source: string }) => item.source === 'tournament');
      assert.deepEqual(points.map((item: { overall: number }) => item.overall), next.rating ? [next.rating] : []);
    }
    const performance = await api(ctx.baseUrl, '/api/evaluations?playerId=' + player_id, { token });
    assert.equal(performance.status, 200);
    const ratings = performance.json.evaluations.filter((e: { tournament_id: string }) => e.tournament_id === event.id);
    assert.equal(ratings.length, 1);
    assert.equal(ratings[0].overall_rating, 10);
    assert.equal(ratings[0].technical_rating, null);
    assert.equal((await save({ ...event, members: [] }, token, event.id)).status, 400);
    assert.equal((await save({ ...event, teams: [teams[1]] }, token, event.id)).status, 400);
    assert.equal((await save({ ...event, teams: [{ ...team, placement: '5. mjesto' }, teams[1]] }, token, event.id)).status, 400);
    assert.equal((await save({ ...event, revision: 1 }, token, event.id)).status, 409);
    assert.equal((await save(event, other, event.id)).status, 403);
    assert.equal((await api(ctx.baseUrl, '/api/tournaments', { token: other })).json.tournaments.length, 0);
  } finally { await ctx.close(); }
});

test('Historical training counts attendance and ratings without fabricating a time, focus or duration', async () => {
  const ctx = await startTestServer();
  try {
    const { token } = (await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST', body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    })).json;
    const write = (body: object, url = '/api/trainings', method = 'POST') =>
      api(ctx.baseUrl, url, { token, method, body });
    const data = { category_id: 'cat-demo-a-26-u11', title: 'Povijesni trening', session_date: '2026-09-10',
      start_time: null, end_time: null, focus_area: 'unknown', status: 'completed' };
    const times = { start_time: '18:00', end_time: '19:15' };
    for (const patch of [{ status: 'scheduled' }, { ...times, status: 'scheduled' },
      { ...times, status: 'scheduled', focus_area: undefined }, { status: 'scheduled', focus_area: 'technical' },
      { session_date: '2099-12-01' }, { start_time: '09:00' }, { end_time: '11:00' }]) {
      assert.equal((await write({ ...data, ...patch })).status, 400);
    }
    const created = await write(data);
    assert.equal(created.status, 201);
    const path = '/api/trainings/' + created.json.training.id;
    assert.equal(created.json.training.duration_minutes, null);
    const attend = (status: AttendanceStatus) => write({ entries: [
      { player_id: 'player-demo-3', status, training_rating: 8 },
      { player_id: 'player-demo-4', status: 'absent', absence_reason: 'family' },
    ] }, path + '/attendance');
    const present = await attend(AttendanceStatus.PRESENT);
    assert.equal(present.status, 200);
    assert.equal(present.json.training.attendance_summary.present, 1);
    const late = await attend(AttendanceStatus.LATE);
    assert.equal(late.status, 200);
    assert.equal(late.json.training.attendance_summary.late, 1);
    assert.equal(late.json.training.attendance_summary.absent, 1);
    assert.equal(late.json.training.attendance_summary.avg_training_rating, 8);
    const query = '?categoryId=' + data.category_id + '&dateFrom=' + data.session_date + '&dateTo=' + data.session_date;
    const metrics = async () => (await api(ctx.baseUrl, '/api/analytics' + query, { token })).json.analytics.details.training;
    const summary = async () => (await api(ctx.baseUrl, '/api/trainings' + query, { token })).json.summary;
    assert.equal((await metrics()).completed, 1);
    assert.equal((await metrics()).average_minutes, null);
    assert.equal((await summary()).total_duration_minutes, null);
    assert.equal((await summary()).avg_duration_minutes, null);
    assert.equal((await write({ ...data, ...times, focus_area: 'technical' })).status, 201);
    const mixed = await metrics();
    assert.equal(mixed.completed, 2);
    assert.equal(mixed.known_duration_count, 1);
    assert.equal(mixed.average_minutes, 75);
    assert.equal((await summary()).avg_duration_minutes, 75);
    assert.equal((await write({ status: 'scheduled' }, path, 'PATCH')).status, 400);
    assert.equal((await write({ start_time: '17:00' }, path, 'PATCH')).status, 400);
    const fixed = await write({ ...times, focus_area: 'recovery' }, path, 'PATCH');
    assert.equal(fixed.json.training.duration_minutes, 75);
    assert.equal(fixed.json.training.attendance_summary.rated_count, 1);
    assert.equal((await metrics()).known_duration_count, 2);
  } finally { await ctx.close(); }
});
