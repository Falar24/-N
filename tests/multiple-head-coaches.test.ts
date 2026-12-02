import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import {
  DevelopmentFocus,
  DevelopmentPlanStatus,
  DominantFoot,
  EvaluationRemarkCode,
  PlayerPosition,
  PlayerStatus,
  TrainingFocus,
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
  return { status: res.status, json: json as Record<string, any> };
}

test('Multiple head coaches: category creation, dual head coach permissions, and multi-tenant isolation', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Login as School A Admin
    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.token;

    // 2. Create a second HEAD_COACH in School A
    const coach2Res = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        first_name: 'Luka',
        last_name: 'Trener Dva',
        email: 'luka.trener2@demo-skola.hr',
        password: 'Password123!',
        role: UserRole.HEAD_COACH,
        active: true,
      },
    });
    assert.equal(coach2Res.status, 201);
    const coach2Id = coach2Res.json.user.id;

    // Head Coach 1 is existing Ivan: user-demo-head-coach-a
    const coach1Id = 'user-demo-head-coach-a';
    // Assistant Coach is Petar: user-demo-assistant-coach-a
    const assistantId = 'user-demo-assistant-coach-a';

    // 3. Login as both Head Coaches
    const coach1Login = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(coach1Login.status, 200);
    const coach1Token = coach1Login.json.token;

    const coach2Login = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'luka.trener2@demo-skola.hr', password: 'Password123!' },
    });
    assert.equal(coach2Login.status, 200);
    const coach2Token = coach2Login.json.token;

    // 4. Validation: prevent assigning the same coach as both HEAD_COACH and ASSISTANT_COACH
    const invalidOverlap = await api(ctx.baseUrl, '/api/categories', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'U12 Dvojni Treneri',
        age_group: 'U12',
        season_id: 'season-demo-a-26-27',
        head_coach_ids: [coach1Id],
        assistant_coach_ids: [coach1Id], // duplicate coach!
      },
    });
    assert.equal(invalidOverlap.status, 400);
    assert.match(invalidOverlap.json.error, /cannot be assigned as both head coach and assistant coach/i);

    // 5. Create category with TWO head coaches (coach1 + coach2) and one assistant (assistantId)
    const createCatRes = await api(ctx.baseUrl, '/api/categories', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'U12 Dvojni Treneri',
        age_group: 'U12',
        season_id: 'season-demo-a-26-27',
        head_coach_ids: [coach1Id, coach2Id],
        assistant_coach_ids: [assistantId],
      },
    });
    assert.equal(createCatRes.status, 201);
    const newCat = createCatRes.json.category;
    assert.equal(newCat.head_coaches.length, 2);
    const headIds = newCat.head_coaches.map((c: any) => c.user_id);
    assert.ok(headIds.includes(coach1Id));
    assert.ok(headIds.includes(coach2Id));
    assert.equal(newCat.assistant_coaches.length, 1);
    assert.equal(newCat.assistant_coaches[0].user_id, assistantId);

    // 6. Permission check: Head Coach 1 creates training in U12
    const training1Res = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: coach1Token,
      body: {
        category_id: newCat.id,
        session_date: '2026-10-15',
        start_time: '17:00',
        end_time: '18:30',
        location: 'Teren 1',
        title: 'Trening U12 - Glavni Trener 1',
        focus_area: TrainingFocus.TECHNICAL,
      },
    });
    assert.equal(training1Res.status, 201);
    const training1Id = training1Res.json.training.id;

    // 7. Permission check: Head Coach 2 updates that same training created by Head Coach 1
    const trainingUpdateRes = await api(ctx.baseUrl, `/api/trainings/${training1Id}`, {
      method: 'PATCH',
      token: coach2Token,
      body: {
        title: 'Trening U12 - Ažurirao Glavni Trener 2',
        location: 'Teren 2',
      },
    });
    assert.equal(trainingUpdateRes.status, 200);
    assert.equal(trainingUpdateRes.json.training.title, 'Trening U12 - Ažurirao Glavni Trener 2');

    // 8. Permission check: Head Coach 2 creates another training in U12
    const training2Res = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: coach2Token,
      body: {
        category_id: newCat.id,
        session_date: '2026-10-17',
        start_time: '10:00',
        end_time: '11:30',
        location: 'Dvorana',
        title: 'Trening U12 - Glavni Trener 2',
        focus_area: TrainingFocus.TACTICAL,
      },
    });
    assert.equal(training2Res.status, 201);

    // 9. Permission check: Head Coach 1 updates category player development plan
    // Create player in category
    const playerRes = await api(ctx.baseUrl, '/api/players', {
      method: 'POST',
      token: coach1Token,
      body: {
        category_id: newCat.id,
        first_name: 'Marko',
        last_name: 'Igračić',
        date_of_birth: '2014-05-10',
        joined_date: '2026-08-01',
        position: PlayerPosition.MF,
        dominant_foot: DominantFoot.RIGHT,
        status: PlayerStatus.ACTIVE,
      },
    });
    assert.equal(playerRes.status, 201);
    const playerId = playerRes.json.player.id;

    // Head Coach 2 creates a development plan for the player
    const planRes = await api(ctx.baseUrl, '/api/development-plans', {
      method: 'POST',
      token: coach2Token,
      body: {
        player_id: playerId,
        title: 'Razvoj tehnike dodavanja',
        focus_area: DevelopmentFocus.TECHNICAL,
        target_date: '2026-12-31',
        goal_description: 'Poboljšati točnost dodavanja slabijom nogom',
      },
    });
    assert.equal(planRes.status, 201);
    const planId = planRes.json.plan.id;

    // Head Coach 1 completes the plan created by Head Coach 2
    const planUpdateRes = await api(ctx.baseUrl, `/api/development-plans/${planId}`, {
      method: 'PATCH',
      token: coach1Token,
      body: {
        status: DevelopmentPlanStatus.ACHIEVED,
        progress_percent: 100,
        coach_feedback: 'Izvrsno savladano!',
      },
    });
    assert.equal(planUpdateRes.status, 200);
    assert.equal(planUpdateRes.json.plan.status, DevelopmentPlanStatus.ACHIEVED);

    // 10. Permission check: Unassigned Head Coach is blocked
    const unassignedCoachRes = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        first_name: 'Stipe',
        last_name: 'Trener Bez Kategorije',
        email: 'stipe.unassigned@demo-skola.hr',
        password: 'Password123!',
        role: UserRole.HEAD_COACH,
        active: true,
      },
    });
    assert.equal(unassignedCoachRes.status, 201);
    const unassignedLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'stipe.unassigned@demo-skola.hr', password: 'Password123!' },
    });
    const unassignedToken = unassignedLogin.json.token;

    const blockedTraining = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: unassignedToken,
      body: {
        category_id: newCat.id,
        session_date: '2026-10-20',
        start_time: '18:00',
        end_time: '19:30',
        title: 'Nedozvoljeni trening',
      },
    });
    assert.equal(blockedTraining.status, 403);

    // 11. Multi-tenant isolation: Head Coach from School B cannot access School A category
    // Login as School B Admin and create a Head Coach in School B
    const adminBLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-jug.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminBLogin.status, 200);
    const adminBToken = adminBLogin.json.token;

    const coachBRes = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminBToken,
      body: {
        first_name: 'Mato',
        last_name: 'Trener Jug',
        email: 'mato.jug@demo-jug.hr',
        password: 'Password123!',
        role: UserRole.HEAD_COACH,
        active: true,
      },
    });
    assert.equal(coachBRes.status, 201);
    const coachBId = coachBRes.json.user.id;

    // School A Admin attempts to add School B coach as Head Coach in School A -> Forbidden
    const crossSchoolAssign = await api(ctx.baseUrl, `/api/categories/${newCat.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        head_coach_ids: [coach1Id, coachBId],
      },
    });
    assert.equal(crossSchoolAssign.status, 403);
    assert.match(crossSchoolAssign.json.error, /does not belong to this school/i);

    // Coach B attempts to access School A category
    const coachBLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'mato.jug@demo-jug.hr', password: 'Password123!' },
    });
    const coachBToken = coachBLogin.json.token;

    const crossSchoolTraining = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: coachBToken,
      body: {
        category_id: newCat.id,
        session_date: '2026-10-20',
        start_time: '18:00',
        end_time: '19:30',
        title: 'Napad iz druge škole',
      },
    });
    assert.equal(crossSchoolTraining.status, 403);

    // 12. Coach assigned to multiple categories: Head Coach 1 in U12 AND U9
    // Ivan (coach1) is already in U9 ('category-demo-2026-u9') and now in U12
    const ivanCategories = await api(ctx.baseUrl, '/api/categories', {
      token: coach1Token,
    });
    assert.equal(ivanCategories.status, 200);
    const ivanCatIds = ivanCategories.json.categories.map((c: any) => c.id);
    assert.ok(ivanCatIds.includes('cat-demo-a-26-u9'));
    assert.ok(ivanCatIds.includes(newCat.id));
  } finally {
    await ctx.close();
  }
});
