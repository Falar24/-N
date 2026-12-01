import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import {
  AbsenceReason,
  AttendanceStatus,
  DominantFoot,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  TrainingFocus,
  TrainingStatus,
  UserRole,
} from '../src/shared/types.ts';

async function startTestServer() {
  const store = createSeededStore();
  const { app } = createApp(store);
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
        end_time: '20:15',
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
