import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { parentReportSections, type GeneratedReport, type ReportConfiguration } from '../src/shared/reports.ts';
import { readWorkbook } from './report-xlsx-archive.ts';

const school = 'school-demo-a';
const child = 'player-demo-3';
const linkedChild = 'player-demo-4';
const old = 'cat-demo-a-25-u9';
const current = 'cat-demo-a-26-u11';
const baseConfig: ReportConfiguration = { template: 'parent', language: 'hr', playerId: child, periods: [{ kind: 'all' }],
  sections: [...parentReportSections], tables: true, charts: true, title: '', conclusion: '', recommendations: '' };

test('parent and staff reports use a minimal child projection and recheck scope before export', async () => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const link = store.parentPlayerLinks.get('plink-demo-a-1')!;
  const pupil = store.players.get(child)!;
  pupil.notes = 'INTERNA-NAPOMENA';
  pupil.date_of_birth = '1902-02-02';
  const record = store.attendanceRecords.get('att-demo-4')!;
  record.notes = 'POVJERLJIV-RAZLOG';
  const existingPlan = [...store.developmentPlans.values()].find((item) => item.player_id === child)!;
  existingPlan.title = 'INTERNI-CILJ';
  const season = 'season-demo-a-26-27';
  await repo.saveSemester({ school_id: school, season_id: season, kind: 'autumn', start_date: '2026-08-01', end_date: '2027-01-31' });
  const ratings = { technical_rating: 6, tactical_rating: 6, physical_rating: 6, mental_rating: 6 };
  store.semesterBaselines.set('own-baseline', { ...ratings, school_id: school, category_id: current, season_id: season,
    kind: 'autumn', player_id: child, training_id: 'baseline-training', evaluation_id: 'parent-baseline',
    training_date: '2026-09-01', sport_adjustment: 0, overall_rating: 6, history: [] });
  for (const date of ['2026-10-01', '2026-11-01']) {
    await repo.createPeriodicAssessment({ ...ratings, technical_rating: 8, player_id: child, school_id: school, category_id: current,
      season_id: season, semester_kind: 'autumn', kind: 'periodic', evaluator_user_id: record.recorded_by_user_id,
      evaluation_date: date, period_start: date, period_end: date, created_at: record.created_at,
      overall_rating: 6.5, notes: 'INTERNA-PERIODIČNA', id: date });
  }
  const { app } = createApp(repo);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  async function login(email: string) {
    const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'DemoPass2026!' }) });
    assert.equal(response.status, 200);
    return (await response.json()).token as string;
  }
  const req = (token: string, path: string, body?: unknown) => fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const submit = (token: string, config = baseConfig, path = '/parent/reports/generate', revision?: string) =>
    req(token, path, { configuration: config, revision });
  const read = async (result: Response) => {
    assert.equal(result.status, 200, await result.clone().text());
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return (await result.json()).document as GeneratedReport;
  };
  const privateData = /INTERNA|POVJERLJIV|INTERNI|1902-02-02|Kovač|player-demo-|absence_reason|original_scores|administrator_history|coach_feedback/i;
  try {
    const [parent, admin, coach] = await Promise.all([
      login('roditelj@demo-skola.hr'), login('admin@demo-skola.hr'), login('glavni.trener@demo-skola.hr'),
    ]);
    const options = async () => {
      const result = await req(parent, '/parent/reports/options');
      assert.equal(result.headers.get('cache-control'), 'no-store');
      return result.json();
    };
    assert.equal((await options()).selected, child);
    store.parentPlayerLinks.set('second-report-link', { ...link, id: 'second-report-link', player_id: linkedChild });
    const multiple = await options();
    assert.equal(multiple.selected, undefined);
    assert.deepEqual(new Set(multiple.children.map((item: { id: string }) => item.id)), new Set([child, linkedChild]));
    const otherLinked = await read(await submit(parent, { ...baseConfig, playerId: linkedChild }));
    assert.equal(otherLinked.sections.find((item) => item.id === 'abilities')?.rows.length, 0);
    store.parentPlayerLinks.delete('second-report-link');

    assert.equal((await submit(parent, { ...baseConfig, playerId: linkedChild })).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, playerId: 'player-demo-b-1' })).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, schoolId: 'school-demo-b' })).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, playerId: 'random' })).status, 403);
    assert.equal((await submit(parent, baseConfig, '/reports/generate')).status, 403);
    assert.equal((await req(parent, '/analytics')).status, 403);
    assert.equal((await req(parent, '/reports/preview')).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, template: 'school' })).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, sections: ['categories'] })).status, 400);
    assert.equal((await submit(parent, { ...baseConfig, conclusion: 'Lažni zaključak' })).status, 403);
    assert.equal((await submit(parent, { ...baseConfig, categoryId: old })).status, 403);
    assert.equal((await submit(coach, { ...baseConfig, categoryId: old }, '/reports/generate')).status, 403);
    assert.equal((await submit(admin, baseConfig)).status, 403);

    const parentReport = await read(await submit(parent));
    const staffReport = await read(await submit(admin, baseConfig, '/reports/generate'));
    assert.equal(parentReport.template, 'parent');
    assert.deepEqual(parentReport.sections, staffReport.sections);
    assert.notEqual(parentReport.revision, staffReport.revision);
    assert.equal(parentReport.sections.find((item) => item.id === 'abilities')?.recordCount, 3);
    assert.ok(parentReport.sections.find((item) => item.id === 'progress')?.chart);
    assert.doesNotMatch(JSON.stringify(parentReport), privateData);
    assert.doesNotMatch(JSON.stringify(staffReport), privateData);
    const historical = await read(await submit(parent, { ...baseConfig, periods: [{ kind: 'season', seasonId: 'season-demo-a-25-26' }] }));
    assert.match(historical.subject, /U9/);
    assert.doesNotMatch(historical.subject, /U11/);
    assert.equal(historical.sections.find((item) => item.id === 'abilities')?.recordCount, 0);
    const overview = await repo.getAnalyticsOverview(school, { assignedCatIds: new Set([old, current]), playerId: child });
    assert.equal(parentReport.sections.find((item) => item.id === 'attendanceSummary')?.recordCount, overview.details.attendance_quality.known);
    const csv = await submit(parent, baseConfig, '/parent/reports/generated-csv', parentReport.revision);
    assert.equal(csv.status, 200);
    assert.equal(csv.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await csv.text(), privateData);
    const parentXlsx = await submit(parent, baseConfig, '/parent/reports/generated-xlsx', parentReport.revision);
    assert.equal(parentXlsx.status, 200);
    assert.equal(parentXlsx.headers.get('cache-control'), 'no-store');
    const book = readWorkbook(Buffer.from(await parentXlsx.arrayBuffer()));
    const xml = [...book.values()].join('\n');
    assert.doesNotMatch(xml, privateData);
    assert.doesNotMatch(xml, /state="hidden"|TargetMode="External"|<f(?:\s|>)/);
    assert.match(xml, /Periodična/);
    assert.equal([...book.keys()].filter((name) => /\/sheet\d+\.xml$/.test(name)).length, parentReport.sections.length + 2);
    const staffXlsx = await submit(admin, baseConfig, '/reports/generated-xlsx', staffReport.revision);
    assert.equal(staffXlsx.status, 200);
    assert.doesNotMatch([...readWorkbook(Buffer.from(await staffXlsx.arrayBuffer())).values()].join('\n'), privateData);
    assert.equal((await submit(parent, { ...baseConfig, playerId: linkedChild }, '/parent/reports/generated-xlsx', parentReport.revision)).status, 403);
    assert.equal((await submit(parent, baseConfig, '/parent/reports/generated-xlsx', '0'.repeat(64))).status, 409);
    const print = await submit(parent, baseConfig, '/parent/reports/validate-print', parentReport.revision);
    assert.equal(print.status, 204);
    assert.equal(await print.text(), '');
    assert.equal((await submit(parent, baseConfig, '/parent/reports/validate-print', '0'.repeat(64))).status, 409);

    const authoredConfig = { ...baseConfig, title: '=CMD("demo")', conclusion: '<script>demo</script>' };
    const authored = await read(await submit(admin, authoredConfig, '/reports/generate'));
    assert.equal(authored.conclusion, '<script>demo</script>');
    const authoredCsv = await submit(admin, authoredConfig, '/reports/generated-csv', authored.revision);
    assert.match(await authoredCsv.text(), /'=CMD/);
    assert.equal((await submit(parent, baseConfig, '/parent/reports/generated-csv', authored.revision)).status, 409);
    store.parentPlayerLinks.delete(link.id);
    assert.deepEqual((await options()).children, []);
    assert.equal((await submit(parent, baseConfig, '/parent/reports/generated-xlsx', parentReport.revision)).status, 403);
    assert.equal((await submit(parent)).status, 403);
    assert.equal((await submit(parent, baseConfig, '/parent/reports/generated-csv', parentReport.revision)).status, 403);
    assert.equal((await submit(parent, baseConfig, '/parent/reports/validate-print', parentReport.revision)).status, 403);
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});
