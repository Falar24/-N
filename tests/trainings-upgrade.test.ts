import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import {
  computeTrainingDurationMinutes,
  computeTrainingsSummary,
  formatCroatianDate,
  getPeriodDateRange,
  shiftPeriodAnchor,
} from '../src/shared/training-dates.ts';
import {
  AbsenceReason,
  AttendanceStatus,
  TrainingFocus,
  TrainingPeriodType,
  TrainingStatus,
  UserRole,
  type Season,
  type TrainingSessionWithDetails,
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
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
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

test('Temporal boundaries: week Mon-Sun, month leap/clamp, quarter, half-year, year, season, custom & Croatian formatting', () => {
  // Croatian date format
  assert.equal(formatCroatianDate('2026-12-03'), '03.12.2026.');

  // Week starts Monday and ends Sunday across mid-week, Sunday, Monday, and year crossing
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.WEEK, '2026-12-03'), {
    dateFrom: '2026-11-30',
    dateTo: '2026-12-06',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.WEEK, '2026-12-06'), {
    dateFrom: '2026-11-30',
    dateTo: '2026-12-06',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.WEEK, '2026-12-31'), {
    dateFrom: '2026-12-28',
    dateTo: '2027-01-03',
    resolvedSeason: null,
  });

  // Month boundaries (leap year vs regular year + Jan 31 shifting)
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.MONTH, '2024-02-15'), {
    dateFrom: '2024-02-01',
    dateTo: '2024-02-29',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.MONTH, '2026-02-10'), {
    dateFrom: '2026-02-01',
    dateTo: '2026-02-28',
    resolvedSeason: null,
  });
  assert.equal(shiftPeriodAnchor(TrainingPeriodType.MONTH, '2026-01-31', 1), '2026-02-28');
  assert.equal(shiftPeriodAnchor(TrainingPeriodType.WEEK, '2026-12-03', -1), '2026-11-26');
  assert.equal(shiftPeriodAnchor(TrainingPeriodType.DAY, '2026-11-30', 1), '2026-12-01');

  // Quarter & Half-year & Calendar Year
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.QUARTER, '2026-10-15'), {
    dateFrom: '2026-10-01',
    dateTo: '2026-12-31',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.HALF_YEAR, '2026-05-01'), {
    dateFrom: '2026-01-01',
    dateTo: '2026-06-30',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.HALF_YEAR, '2026-09-01'), {
    dateFrom: '2026-07-01',
    dateTo: '2026-12-31',
    resolvedSeason: null,
  });
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.YEAR, '2026-08-20'), {
    dateFrom: '2026-01-01',
    dateTo: '2026-12-31',
    resolvedSeason: null,
  });

  // Season & Custom (reversed dates normalize automatically) & All
  const mockSeason: Season = {
    id: 's1',
    school_id: 'sch1',
    name: '2026/27',
    start_date: '2026-08-01',
    end_date: '2027-06-30',
    is_current: true,
    active: true,
    created_at: '',
    updated_at: '',
  };
  assert.deepEqual(
    getPeriodDateRange(TrainingPeriodType.SEASON, '2026-12-03', { seasons: [mockSeason] }),
    {
      dateFrom: '2026-08-01',
      dateTo: '2027-06-30',
      resolvedSeason: mockSeason,
    }
  );
  assert.deepEqual(
    getPeriodDateRange(TrainingPeriodType.CUSTOM, '2026-12-03', {
      customFrom: '2026-12-10',
      customTo: '2026-12-01',
    }),
    {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-10',
      resolvedSeason: null,
    }
  );
  assert.deepEqual(getPeriodDateRange(TrainingPeriodType.ALL, '2026-12-03'), {
    dateFrom: null,
    dateTo: null,
    resolvedSeason: null,
  });
});

test('Period summary calculation excludes scheduled trainings without attendance from attendance_rate', () => {
  assert.equal(computeTrainingDurationMinutes('18:00', '19:15'), 75);

  const mkSession = (
    overrides: Partial<TrainingSessionWithDetails>
  ): TrainingSessionWithDetails => ({
    id: 't1',
    school_id: 's1',
    category_id: 'c1',
    season_id: 'sea1',
    coach_id: 'u1',
    title: 'Test',
    session_date: '2026-12-03',
    start_time: '18:00',
    end_time: '19:30',
    location: 'A',
    focus_area: TrainingFocus.TECHNICAL,
    status: TrainingStatus.COMPLETED,
    notes: '',
    is_demo: false,
    created_at: '',
    updated_at: '',
    category_name: 'U11',
    age_group: 'U11',
    season_name: '2026/27',
    coach_name: 'Coach',
    duration_minutes: 90,
    category_coaches: [],
    attendance_summary: {
      total_players: 10,
      recorded: 0,
      present: 0,
      late: 0,
      absent: 0,
      excused: 0,
      rated_count: 0,
      avg_training_rating: null,
    },
    ...overrides,
  });

  const completed = mkSession({
    id: 't-completed',
    status: TrainingStatus.COMPLETED,
    duration_minutes: 90,
    attendance_summary: {
      total_players: 10,
      recorded: 10,
      present: 7,
      late: 1,
      absent: 1,
      excused: 1,
      rated_count: 8,
      avg_training_rating: 4.0,
    },
  });

  // Scheduled training with 0 recorded attendance MUST NOT reduce or affect attendance_rate
  const unrecordedScheduled = mkSession({
    id: 't-scheduled-empty',
    status: TrainingStatus.SCHEDULED,
    duration_minutes: 60,
    attendance_summary: {
      total_players: 10,
      recorded: 0,
      present: 0,
      late: 0,
      absent: 0,
      excused: 0,
      rated_count: 0,
      avg_training_rating: null,
    },
  });

  // Cancelled training excluded from active duration sums when non-cancelled exist
  const cancelled = mkSession({
    id: 't-cancelled',
    status: TrainingStatus.CANCELLED,
    duration_minutes: 60,
  });

  const summary = computeTrainingsSummary([completed, unrecordedScheduled, cancelled]);
  assert.equal(summary.total_trainings, 3);
  assert.equal(summary.completed_trainings, 1);
  assert.equal(summary.scheduled_trainings, 1);
  assert.equal(summary.cancelled_trainings, 1);
  assert.equal(summary.total_duration_minutes, 150);
  assert.equal(summary.avg_duration_minutes, 75);
  assert.equal(summary.total_present, 8);
  assert.equal(summary.total_absent, 2);
  assert.equal(summary.attendance_rate, 80); // 8 / 10 = 80%, not diluted by unrecorded scheduled

  // Only unrecorded scheduled trainings -> attendance_rate must be null
  const onlyScheduled = computeTrainingsSummary([unrecordedScheduled]);
  assert.equal(onlyScheduled.attendance_rate, null);
});

test('API trainings: server-side temporal & combined filters, sorting, pagination, detail/edit/attendance/delete, RBAC, and school isolation', async () => {
  const ctx = await startTestServer();
  try {
    // Logins
    const superLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'superadmin@academy-platform.hr', password: 'SuperAdmin2026!' },
    });
    assert.equal(superLogin.status, 200);
    const superToken = superLogin.json.token;

    const adminALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminALogin.status, 200);
    const adminAToken = adminALogin.json.token;

    const headCoachALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(headCoachALogin.status, 200);
    const headCoachAToken = headCoachALogin.json.token;

    const assistantALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'pomocni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(assistantALogin.status, 200);
    const assistantAToken = assistantALogin.json.token;

    const parentALogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'roditelj@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(parentALogin.status, 200);
    const parentAToken = parentALogin.json.token;

    const adminBLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-jug.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminBLogin.status, 200);
    const adminBToken = adminBLogin.json.token;

    // 1. Validation of bad query params -> 400
    const badSort = await api(ctx.baseUrl, '/api/trainings?sortDir=sideways', { token: adminAToken });
    assert.equal(badSort.status, 400);
    const badDate = await api(ctx.baseUrl, '/api/trainings?dateFrom=03.12.2026.', { token: adminAToken });
    assert.equal(badDate.status, 400);
    const badPage = await api(ctx.baseUrl, '/api/trainings?page=0', { token: adminAToken });
    assert.equal(badPage.status, 400);
    const badPageSize = await api(ctx.baseUrl, '/api/trainings?pageSize=250', { token: adminAToken });
    assert.equal(badPageSize.status, 400);

    // 2. Temporal filtering + sorting + pagination
    // School A has seeded trainings on 2026-11-26, 2026-11-28, 2026-11-29, 2026-12-03, and 2026-05-18
    const descPage1 = await api(
      ctx.baseUrl,
      '/api/trainings?dateFrom=2026-11-25&dateTo=2026-12-06&sortDir=desc&page=1&pageSize=2',
      { token: adminAToken }
    );
    assert.equal(descPage1.status, 200);
    assert.equal(descPage1.json.trainings.length, 2);
    assert.equal(descPage1.json.total, 4);
    assert.equal(descPage1.json.total_pages, 2);
    assert.equal(descPage1.json.page, 1);
    assert.equal(descPage1.json.trainings[0].session_date, '2026-12-03');
    // Summary must reflect ALL 4 matching trainings, not just page 1 (2 items)
    assert.equal(descPage1.json.summary.total_trainings, 4);
    assert.ok(Array.isArray(descPage1.json.available_coaches));
    assert.ok(descPage1.json.available_coaches.length > 0);

    const ascPage1 = await api(
      ctx.baseUrl,
      '/api/trainings?dateFrom=2026-11-25&dateTo=2026-12-06&sortDir=asc&page=1&pageSize=2',
      { token: adminAToken }
    );
    assert.equal(ascPage1.status, 200);
    assert.equal(ascPage1.json.trainings[0].session_date, '2026-11-26');

    // 3. Combined filters (season + category + coach + focusArea + status + search)
    const combinedRes = await api(
      ctx.baseUrl,
      `/api/trainings?seasonId=season-demo-a-26-27&categoryId=cat-demo-a-26-u11&coachId=user-demo-head-coach-a&focusArea=${TrainingFocus.TACTICAL}&status=${TrainingStatus.COMPLETED}&search=Pozicijska`,
      { token: adminAToken }
    );
    assert.equal(combinedRes.status, 200);
    assert.equal(combinedRes.json.total, 1);
    for (const tr of combinedRes.json.trainings) {
      assert.equal(tr.category_id, 'cat-demo-a-26-u11');
      assert.equal(tr.focus_area, TrainingFocus.TACTICAL);
      assert.equal(tr.status, TrainingStatus.COMPLETED);
    }

    // 4. Create, open details, edit, record attendance+rating, and delete training
    const createdRes = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: headCoachAToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        title: 'U11 Završni testni trening',
        session_date: '2026-12-04',
        start_time: '17:30',
        end_time: '19:00',
        location: 'Teren C',
        focus_area: TrainingFocus.TACTICAL,
        status: TrainingStatus.SCHEDULED,
        notes: 'Fokus na tranziciju',
      },
    });
    assert.equal(createdRes.status, 201);
    const createdId = createdRes.json.training.id;
    assert.equal(createdRes.json.training.duration_minutes, 90);

    const detailRes = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      token: headCoachAToken,
    });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.json.training.title, 'U11 Završni testni trening');

    const patchRes = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      method: 'PATCH',
      token: headCoachAToken,
      body: { title: 'U11 Ažurirani testni trening', location: 'Glavni teren' },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.training.title, 'U11 Ažurirani testni trening');
    assert.equal(patchRes.json.training.location, 'Glavni teren');

    // Open attendance roster and record attendance + rating + absence reason
    const rosterRes = await api(ctx.baseUrl, `/api/trainings/${createdId}/attendance`, {
      token: assistantAToken,
    });
    assert.equal(rosterRes.status, 200);
    assert.ok(rosterRes.json.roster.length >= 2);
    const p1 = rosterRes.json.roster[0].player_id;
    const p2 = rosterRes.json.roster[1].player_id;

    const saveAttRes = await api(ctx.baseUrl, `/api/trainings/${createdId}/attendance`, {
      method: 'POST',
      token: assistantAToken,
      body: {
        mark_completed: true,
        entries: [
          {
            player_id: p1,
            status: AttendanceStatus.PRESENT,
            absence_reason: AbsenceReason.NONE,
            training_rating: 5,
            notes: 'Odličan fokus',
          },
          {
            player_id: p2,
            status: AttendanceStatus.EXCUSED,
            absence_reason: AbsenceReason.SCHOOL_OBLIGATIONS,
            training_rating: null,
            notes: 'Ispit u školi',
          },
        ],
      },
    });
    assert.equal(saveAttRes.status, 200);
    assert.equal(saveAttRes.json.training.status, TrainingStatus.COMPLETED);
    assert.equal(saveAttRes.json.training.attendance_summary.present, 1);
    assert.equal(saveAttRes.json.training.attendance_summary.excused, 1);

    // 5. RBAC checks:
    // - ASSISTANT_COACH cannot delete or create trainings, nor filter unassigned categories
    const assistantUnassigned = await api(
      ctx.baseUrl,
      '/api/trainings?categoryId=cat-demo-a-26-u9',
      { token: assistantAToken }
    );
    assert.equal(assistantUnassigned.status, 403);

    const assistantCreate = await api(ctx.baseUrl, '/api/trainings', {
      method: 'POST',
      token: assistantAToken,
      body: {
        category_id: 'cat-demo-a-26-u11',
        title: 'Forbidden',
        session_date: '2026-12-04',
        start_time: '18:00',
        end_time: '19:00',
      },
    });
    assert.equal(assistantCreate.status, 403);

    const assistantDelete = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      method: 'DELETE',
      token: assistantAToken,
    });
    assert.equal(assistantDelete.status, 403);

    // - PARENT cannot list or delete trainings
    const parentList = await api(ctx.baseUrl, '/api/trainings', { token: parentAToken });
    assert.equal(parentList.status, 403);
    const parentDelete = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      method: 'DELETE',
      token: parentAToken,
    });
    assert.equal(parentDelete.status, 403);

    // 6. Multi-tenant isolation & SUPERADMIN school switching:
    const crossSchoolQuery = await api(
      ctx.baseUrl,
      '/api/trainings?schoolId=school-demo-b',
      { token: adminAToken }
    );
    assert.equal(crossSchoolQuery.status, 403);

    const crossCategoryQuery = await api(
      ctx.baseUrl,
      '/api/trainings?categoryId=cat-demo-b-26-u15',
      { token: adminAToken }
    );
    assert.equal(crossCategoryQuery.status, 403);

    const superSchoolB = await api(
      ctx.baseUrl,
      '/api/trainings?schoolId=school-demo-b',
      { token: superToken }
    );
    assert.equal(superSchoolB.status, 200);
    assert.ok(superSchoolB.json.trainings.length >= 1);
    const schoolBTrainingId = superSchoolB.json.trainings[0].id;
    for (const tr of superSchoolB.json.trainings) {
      assert.equal(tr.school_id, 'school-demo-b');
    }

    // School A admin cannot read or delete School B training
    const crossDelete = await api(ctx.baseUrl, `/api/trainings/${schoolBTrainingId}`, {
      method: 'DELETE',
      token: adminAToken,
    });
    assert.equal(crossDelete.status, 403);

    const crossAdminBDeleteA = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      method: 'DELETE',
      token: adminBToken,
    });
    assert.equal(crossAdminBDeleteA.status, 403);

    // Multiple head coaches: assign a second HEAD_COACH to U11 and verify equal edit/delete powers
    const hc2Create = await api(ctx.baseUrl, '/api/users', {
      method: 'POST',
      token: adminAToken,
      body: {
        first_name: 'Marko',
        last_name: 'Suvoditelj',
        email: 'marko.suvoditelj@demo-skola.hr',
        password: 'Password123!',
        role: UserRole.HEAD_COACH,
        active: true,
        category_assignments: [
          { category_id: 'cat-demo-a-26-u11', assignment_role: 'HEAD_COACH' },
        ],
      },
    });
    assert.equal(hc2Create.status, 201);

    const hc2Login = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'marko.suvoditelj@demo-skola.hr', password: 'Password123!' },
    });
    assert.equal(hc2Login.status, 200);
    const hc2Token = hc2Login.json.token;

    const path = `/api/trainings/${createdId}`;
    const preview = await api(ctx.baseUrl, path + '/deletion-preview', { method: 'POST', token: hc2Token });
    assert.equal(preview.status, 200);
    assert.ok(preview.json.counts.attendance > 0);
    assert.equal((await api(ctx.baseUrl, path, { method: 'DELETE', token: hc2Token,
      body: { revision: preview.json.revision, reason: ' ' } })).status, 409);
    // Second head coach can delete the created U11 training
    const hc2Delete = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      body: { revision: preview.json.revision, reason: 'Duplicate' },
      method: 'DELETE',
      token: hc2Token,
    });
    assert.equal(hc2Delete.status, 200);
    assert.equal(hc2Delete.json.success, true);

    const afterDeleteGet = await api(ctx.baseUrl, `/api/trainings/${createdId}`, {
      token: adminAToken,
    });
    assert.equal(afterDeleteGet.status, 404);
  } finally {
    await ctx.close();
  }
});
