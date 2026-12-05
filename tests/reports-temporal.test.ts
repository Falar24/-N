import type { ReportDocument } from '../src/shared/reports.ts';
import { reportCsv } from '../src/server/reports.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { ReportType } from '../src/shared/types.ts';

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

test('Reports ATTENDANCE temporal filters: preview, CSV, held trainings exclusivity, date boundaries, and RBAC', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Logins
    const headLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'glavni.trener@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(headLogin.status, 200);
    const headToken = headLogin.json.token as string;

    const adminLogin = await api(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo-skola.hr', password: 'DemoPass2026!' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.token as string;

    // 2. Full preview for admin without date filters returns all records across seasons
    const adminFullRes = await api(ctx.baseUrl, `/api/reports/preview?type=${ReportType.ATTENDANCE}&lang=hr`, {
      token: adminToken,
    });
    assert.equal(adminFullRes.status, 200);
    const adminFullReport = adminFullRes.json.report;
    const matejAdminRow = adminFullReport.rows.find((r: Array<string | number>) => String(r[0]).includes('Horvat'));
    assert.ok(matejAdminRow);
    assert.equal(matejAdminRow[3], 2); // 2 records (historical 2025/26 + 2026/27)

    // For head coach assigned only to 26-U9 and 26-U11, historical 25-U9 record is strictly excluded
    const headFullRes = await api(ctx.baseUrl, `/api/reports/preview?type=${ReportType.ATTENDANCE}&lang=hr`, {
      token: headToken,
    });
    assert.equal(headFullRes.status, 200);
    const matejHeadRow = headFullRes.json.report.rows.find((r: Array<string | number>) => String(r[0]).includes('Horvat'));
    assert.ok(matejHeadRow);
    assert.equal(matejHeadRow[3], 1); // 1 record (26-U11 only)

    // 3. Filter by November 2026 month: 2026-11-01 to 2026-11-30
    const novRes = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&lang=hr&dateFrom=2026-11-01&dateTo=2026-11-30&periodLabel=Studeni%202026`,
      { token: headToken }
    );
    assert.equal(novRes.status, 200);
    const novReport = novRes.json.report;
    assert.equal(novReport.period_label, 'Studeni 2026');

    // In November 2026, Matej has only 1 record (on 2026-11-28), 2026-05-18 is excluded
    const matejNovRow = novReport.rows.find((r: Array<string | number>) => String(r[0]).includes('Horvat'));
    assert.ok(matejNovRow);
    assert.equal(matejNovRow[3], 1); // 1 record in November 2026
    assert.equal(matejNovRow[4], 1); // present
    assert.equal(matejNovRow[8], '100%'); // 100% attendance rate

    // 4. Filter by single day: 2026-11-26 (U9 training only: Marko Perić and Luka Babić)
    const dayRes = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&lang=hr&dateFrom=2026-11-26&dateTo=2026-11-26&periodLabel=26.11.2026.`,
      { token: headToken }
    );
    assert.equal(dayRes.status, 200);
    const dayReport = dayRes.json.report;
    assert.equal(dayReport.period_label, '26.11.2026.');

    const lukaRow = dayReport.rows.find((r: Array<string | number>) => String(r[0]).includes('Kovač'));
    assert.ok(lukaRow);
    assert.equal(lukaRow[3], 1); // 1 record on 26.11.2026
    assert.equal(lukaRow[4], 1); // present

    const matejDayRow = dayReport.rows.find((r: Array<string | number>) => String(r[0]).includes('Horvat'));
    assert.ok(matejDayRow);
    assert.equal(matejDayRow[3], 0); // 0 records on 26.11.2026
    assert.equal(matejDayRow[8], '—');

    // 5. Exclusivity of held trainings: future scheduled training on 2026-12-03 is scheduled, not completed
    const futureDayRes = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&lang=hr&dateFrom=2026-12-03&dateTo=2026-12-03`,
      { token: headToken }
    );
    assert.equal(futureDayRes.status, 200);
    for (const r of futureDayRes.json.report.rows) {
      assert.equal(r[3], 0); // zero held attendance records
      assert.equal(r[8], '—');
    }

    // 6. CSV export returns identical rows and headers
    const csvRes = await fetch(
      `${ctx.baseUrl}/api/reports/csv?type=${ReportType.ATTENDANCE}&lang=hr&dateFrom=2026-11-01&dateTo=2026-11-30&periodLabel=Studeni%202026`,
      { headers: { Authorization: `Bearer ${headToken}` } }
    );
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get('content-type')?.includes('text/csv'), true);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Igrač,Kategorija,Sezona,Evidencija'));
    assert.ok(csvText.includes('Horvat'));

    // 7. Input validation: invalid date formats return 400
    const badFrom = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&dateFrom=invalid-date`,
      { token: headToken }
    );
    assert.equal(badFrom.status, 400);

    const badTo = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&dateTo=2026/12/31`,
      { token: headToken }
    );
    assert.equal(badTo.status, 400);

    // 8. Cross-school protection returns 403
    const crossRes = await api(
      ctx.baseUrl,
      `/api/reports/preview?type=${ReportType.ATTENDANCE}&schoolId=school-demo-b`,
      { token: headToken }
    );
    assert.equal(crossRes.status, 403);
  } finally {
    await ctx.close();
  }
});

test('report documents and CSV enforce staff scope, historical categories and revision matching', async () => {
  const ctx = await startTestServer();
  try {
    async function login(email: string, password = 'DemoPass2026!') {
      const session = await api(ctx.baseUrl, '/api/auth/login', { method: 'POST', body: { email, password } });
      assert.equal(session.status, 200);
      return session.json.token as string;
    }
    const [head, assistant, admin, superadmin, parent] = await Promise.all([
      login('glavni.trener@demo-skola.hr'), login('pomocni.trener@demo-skola.hr'), login('admin@demo-skola.hr'),
      login('superadmin@academy-platform.hr', 'SuperAdmin2026!'), login('roditelj@demo-skola.hr'),
    ]);
    const current = 'cat-demo-a-26-u11';
    const old = 'cat-demo-a-25-u9';
    const preview = (query: string, token: string) => api(ctx.baseUrl, '/api/reports/preview?' + query, { token });
    assert.equal((await preview('type=roster', superadmin)).status, 400);
    assert.equal((await preview('type=roster&schoolId=school-demo-b', superadmin)).status, 200);
    assert.equal((await preview('type=roster&schoolId=school-demo-b', admin)).status, 403);
    assert.equal((await preview('type=roster', parent)).status, 403);
    assert.equal((await preview('type=performance&categoryId=' + old, head)).status, 403);
    assert.equal((await preview('type=matches&categoryId=' + old, assistant)).status, 403);

    for (const token of [head, assistant]) {
      const match = await preview('type=matches', token);
      assert.equal(match.status, 200);
      const rows = match.json.report.rows as (string | number)[][];
      const row = rows.find((item) => String(item[0]).includes('Horvat'));
      assert.ok(row);
      assert.equal(row[3], 1); // The historical appearance is from an unassigned category.
      assert.doesNotMatch(String(row[1]), /U9/);
    }
    const historic = await preview('type=matches&categoryId=' + old, admin);
    const historicRow = (historic.json.report.rows as (string | number)[][]).find((row) => String(row[0]).includes('Horvat'));
    assert.equal(historicRow?.[3], 1);
    const performance = await preview('type=performance&categoryId=' + current, head);
    const scopedEvaluations = (performance.json.report.rows as (string | number)[][]).filter((row) => String(row[0]).includes('Horvat'));
    assert.equal(scopedEvaluations.reduce((sum, row) => sum + Number(row[3]), 0), 1);

    for (const query of ['type=matches&dateFrom=2026-02-29', 'type=scoring&dateFrom=2026-12-01&dateTo=2026-11-30',
      'type=roster&dateFrom=2026-11-28', 'type=attendance&seasonId=season-demo-a-25-26&categoryId=' + current]) {
      assert.equal((await preview(query, admin)).status, 400);
    }
    const query = 'type=attendance&categoryId=' + current + '&dateFrom=2026-11-28&dateTo=2026-11-28';
    const headers = { Authorization: `Bearer ${head}` };
    const response = await fetch(ctx.baseUrl + '/api/reports/preview?' + query, { headers });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { report } = await response.json() as { report: ReportDocument };
    const csv = await fetch(ctx.baseUrl + '/api/reports/csv?' + query + '&revision=' + report.revision, { headers });
    assert.equal(csv.status, 200);
    assert.equal(csv.headers.get('cache-control'), 'no-store');
    assert.equal(await csv.text(), reportCsv(report, true).slice(1)); // Fetch strips UTF-8 BOM from text responses.
    assert.equal((await fetch(ctx.baseUrl + '/api/reports/csv?' + query + '&revision=' + '0'.repeat(64), { headers })).status, 409);
    const analytics = await api(ctx.baseUrl, '/api/analytics?categoryId=' + current + '&dateFrom=2026-11-28&dateTo=2026-11-28', { token: head });
    assert.equal(report.sections[0].recordCount, analytics.json.analytics.attendance_breakdown.total_records);
    assert.equal(report.sections[0].coverage, analytics.json.analytics.details.attendance_quality.explicit_coverage);
    assert.equal(report.sections[1].rows[1][1], analytics.json.analytics.details.training.completed);
    const original = ctx.store.attendanceRecords.get('att-demo-4')!;
    ctx.store.attendanceRecords.set(original.id, { ...original, status: 'excused' });
    assert.equal((await fetch(ctx.baseUrl + '/api/reports/csv?' + query + '&revision=' + report.revision, { headers })).status, 409);


    const empty = await preview('type=matches&categoryId=' + current + '&dateFrom=2020-01-01&dateTo=2020-01-01', head);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json.report.rows, []);
  } finally {
    await ctx.close();
  }
});
