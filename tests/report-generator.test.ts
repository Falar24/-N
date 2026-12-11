import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { reportTemplates, type GeneratedReport, type ReportConfiguration, type ReportTemplate } from '../src/shared/reports.ts';
import { reportPeriodKinds, resolveReportPeriod } from '../src/shared/report-periods.ts';

import { readWorkbook } from './report-xlsx-archive.ts';

const school = 'school-demo-a';
const seasonId = 'season-demo-a-26-27';
const categoryId = 'cat-demo-a-26-u11';
const playerId = 'player-demo-3';
const makeConfig = (template: ReportTemplate): ReportConfiguration => ({
  template, language: 'hr', ...(template === 'category' ? { categoryId } : {}),
  ...(template === 'player' || template === 'development' ? { playerId } : {}),
  periods: template === 'comparison' ? [{ kind: 'month', anchor: '2026-11-01' }, { kind: 'day', anchor: '2026-12-03' }] : [{ kind: 'all' }],
  sections: [...reportTemplates[template]], tables: true, charts: true, title: '', conclusion: '', recommendations: '',
});

test('all period modes resolve inclusive Zagreb calendar bounds', () => {
  const store = createSeededStore();
  const season = store.seasons.get(seasonId)!;
  const half = { school_id: school, season_id: seasonId, kind: 'autumn' as const, start_date: '2026-08-15', end_date: '2027-01-15' };
  const expected = [
    [null, null], ['2026-11-28', '2026-11-28'], ['2026-11-23', '2026-11-29'], ['2026-11-01', '2026-11-30'],
    ['2026-10-01', '2026-12-31'], [half.start_date, half.end_date], ['2026-07-01', '2026-12-31'], [season.start_date, season.end_date],
    ['2026-01-01', '2026-12-31'], ['2026-02-01', '2026-02-28'],
  ];
  for (const [index, kind] of reportPeriodKinds.entries()) {
    const found = resolveReportPeriod({ kind, anchor: '2026-11-28', seasonId, semester: 'autumn', from: '2026-02-01', to: '2026-02-28' }, [season], [half]);
    assert.deepEqual(found && [found.from, found.to], expected[index], kind);
  }
  assert.equal(resolveReportPeriod({ kind: 'custom', from: '2026-02-29', to: '2026-03-01' }, [], []), null);
  assert.equal(resolveReportPeriod({ kind: 'custom', from: '2026-11-29', to: '2026-11-28' }, [], []), null);
});

test('generator validates all templates, scoped metadata, authorization and exact export revision over HTTP', async () => {
  const store = createSeededStore();
  const repository = new InMemoryRepository(store);
  const { app } = createApp(repository);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  async function login(email: string, password = 'DemoPass2026!') {
    const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }) });
    assert.equal(response.status, 200);
    return (await response.json()).token as string;
  }
  const headers = (token: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
  const generate = (token: string, configuration: ReportConfiguration, revision?: string) =>
    fetch(base + (revision ? '/reports/generated-csv' : '/reports/generate'), { method: 'POST', headers: headers(token),
      body: JSON.stringify({ configuration, revision }) });
  const validatePrint = (token: string, configuration: ReportConfiguration, revision: string) =>
    fetch(base + '/reports/validate-print', { method: 'POST', headers: headers(token), body: JSON.stringify({ configuration, revision }) });
  const sectionCsv = (token: string, configuration: ReportConfiguration, revision: string, section: string) =>
    fetch(base + '/reports/generated-csv', { method: 'POST', headers: headers(token), body: JSON.stringify({ configuration, revision, section }) });
  const xlsx = (token: string, configuration: ReportConfiguration, revision: string, section?: string) =>
    fetch(base + '/reports/generated-xlsx', { method: 'POST', headers: headers(token), body: JSON.stringify({ configuration, revision, section }) });
  async function document(response: Response) {
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (await response.json()).document as GeneratedReport;
  }
  try {
    const [admin, head, assistant, parent, superadmin] = await Promise.all([
      login('admin@demo-skola.hr'), login('glavni.trener@demo-skola.hr'), login('pomocni.trener@demo-skola.hr'),
      login('roditelj@demo-skola.hr'), login('superadmin@academy-platform.hr', 'SuperAdmin2026!'),
    ]);
    for (const template of (Object.keys(reportTemplates) as ReportTemplate[]).filter((item) => item !== 'parent')) {
      const config = makeConfig(template);
      const report = await document(await generate(admin, config));
      assert.equal(report.template, template);
      assert.equal((await validatePrint(admin, config, report.revision)).status, 204, template);
      const csvResponse = await generate(admin, config, report.revision);
      assert.equal(csvResponse.status, 200, template);
      assert.deepEqual([...new Uint8Array(await csvResponse.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf]);
      const workbookResponse = await xlsx(admin, config, report.revision);
      assert.equal(workbookResponse.status, 200, template);
      assert.equal(workbookResponse.headers.get('cache-control'), 'no-store');
      assert.equal(workbookResponse.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      assert.match(workbookResponse.headers.get('content-disposition')!, new RegExp(`^attachment; filename="academy-${template}-[0-9-]+\\.xlsx"$`));
      const workbook = readWorkbook(Buffer.from(await workbookResponse.arrayBuffer()));
      assert.equal([...workbook.keys()].filter((name) => /\/sheet\d+\.xml$/.test(name)).length, report.sections.length + 2);
      assert.equal((await xlsx(parent, config, report.revision)).status, 403, template);
      assert.deepEqual(report.sections.map((item) => item.id), config.sections);
      assert.equal((await generate(parent, config)).status, 403, template);
      assert.equal((await generate(head, config)).status, template === 'school' ? 403 : 200, template);
      assert.equal((await generate(assistant, config)).status, template === 'school' ? 403 : 200, template);
      if (template === 'comparison') assert.deepEqual(report.periods, [{ from: '2026-11-01', to: '2026-11-30' }, { from: '2026-12-03', to: '2026-12-03' }]);
    }
    assert.equal((await generate(admin, { ...makeConfig('attendance'), schoolId: 'school-demo-b' })).status, 403);
    assert.equal((await generate(superadmin, makeConfig('school'))).status, 400);
    assert.equal((await generate(superadmin, { ...makeConfig('school'), schoolId: school })).status, 200);
    assert.equal((await generate(head, { ...makeConfig('category'), categoryId: 'cat-demo-a-25-u9' })).status, 403);
    const profile = await document(await generate(admin, { ...makeConfig('player'), categoryId: 'cat-demo-a-25-u9' }));
    assert.ok(profile.sections.find((item) => item.id === 'history')?.rows.some((row) => row.includes('2025/26')));
    const historicalConfig = { ...makeConfig('player'), categoryId: 'cat-demo-a-25-u9' };
    const historicalXlsx = await xlsx(admin, historicalConfig, profile.revision, 'history');
    assert.equal(historicalXlsx.status, 200);
    assert.match(readWorkbook(Buffer.from(await historicalXlsx.arrayBuffer())).get('xl/sharedStrings.xml')!, /2025\/26/);
    assert.equal((await xlsx(head, historicalConfig, profile.revision)).status, 403);
    assert.equal((await xlsx(admin, { ...historicalConfig, schoolId: 'school-demo-b' }, profile.revision)).status, 403);
    const metadata = await fetch(base + '/reports/metadata?categoryId=' + categoryId, { headers: headers(head) });
    assert.equal(metadata.status, 200);
    assert.ok((await metadata.json()).players.some((item: { id: string }) => item.id === playerId));
    const controlled: ReportConfiguration = { ...makeConfig('training'), categoryId, sections: ['trainingScores', 'sessions'],
      tables: false, charts: true, title: '=HYPERLINK("demo")', conclusion: '<script>demo</script>' };
    const custom = await document(await generate(head, controlled));
    assert.deepEqual(custom.sections.map((item) => [item.id, item.showTable, item.showChart]), [['trainingScores', false, true], ['sessions', false, false]]);
    assert.ok(custom.sections.every((item) => item.rows.length === 0));
    assert.equal(custom.conclusion, '<script>demo</script>');
    const csv = await generate(head, controlled, custom.revision);
    assert.equal(csv.status, 200);
    const text = await csv.text();
    assert.match(text, /'=HYPERLINK/);
    assert.match(text, /<script>demo<\/script>/);
    assert.equal((await generate(head, { ...controlled, title: 'Novo' }, custom.revision)).status, 409);
    assert.equal((await generate(head, { ...controlled, sections: ['roster'] })).status, 400);
    assert.equal((await generate(head, { ...controlled, periods: [{ kind: 'day', anchor: '2026-02-29' }] })).status, 400);

    const data = await document(await generate(head, { ...makeConfig('training'), categoryId }));
    const expected = await repository.getAnalyticsOverview(school, { categoryId, assignedCatIds: new Set([categoryId]) });
    assert.equal(data.sections.find((item) => item.id === 'training')?.rows[1][1], expected.details.training.completed);
    const analyticsXlsx = await xlsx(head, { ...makeConfig('training'), categoryId }, data.revision, 'training');
    assert.equal(analyticsXlsx.status, 200);
    assert.match(readWorkbook(Buffer.from(await analyticsXlsx.arrayBuffer())).get('xl/worksheets/sheet2.xml')!,
      new RegExp(`r="B3" s="[0-9]+"><v>${expected.details.training.completed}</v>`));
    const trainingOnly = await document(await generate(head, { ...makeConfig('training'), categoryId, trainingStatus: 'completed' }));
    assert.ok(trainingOnly.sections.find((item) => item.id === 'sessions')?.rows.every((row) => row.at(-1) === 'Održano'));

    const empty = await document(await generate(admin, { ...makeConfig('matches'), periods: [{ kind: 'day', anchor: '2020-01-01' }] }));
    assert.deepEqual(empty.sections.find((item) => item.id === 'fixtures')?.rows, []);
    const results = empty.sections.find(item => item.id === 'regularResults')?.chart;
    assert.equal(results?.kind, 'matchResults');
    if (results?.kind !== 'matchResults') assert.fail('Missing match chart');
    assert.equal(results.series[0].known, 0);
    assert.ok(results.series[0].outcomes.every(item => item.count === null && item.percentage === null));
    assert.ok(results.series[0].goals.every(item => item.count === null));
    for (const language of ['hr', 'en'] as const) {
      const matchConfig = { ...makeConfig('matches'), language, sections: ['regularResults'] as const };
      const config = { ...matchConfig, sections: [...matchConfig.sections] };
      const report = await document(await generate(admin, config));
      const chart = report.sections[0].chart;
      assert.equal(chart?.kind, 'matchResults');
      if (chart?.kind !== 'matchResults') assert.fail('Missing regular match chart');
      assert.equal(chart.series.length, 1);
      const group = chart.series[0];
      assert.ok(group.known > 0);
      assert.equal(group.outcomes.reduce((sum, item) => sum + (item.count ?? 0), 0), group.known);
      assert.ok(Math.abs(group.outcomes.reduce((sum, item) => sum + (item.percentage ?? 0), 0) - 100) < 1e-10);
      assert.equal(group.goals[2].count, group.goals[0].count! - group.goals[1].count!);
      const csv = await generate(admin, config, report.revision);
      assert.match(await csv.text(), language === 'hr' ? /Vrsta utakmice;Pokazatelj;Vrijednost;Udio %/ : /Match type;Indicator;Value;Share %/);
      const tablesOnly = await document(await generate(admin, { ...config, charts: false }));
      assert.equal(tablesOnly.sections[0].chart, undefined);
    }


    const styled: ReportConfiguration = { ...makeConfig('attendance'), categoryId, sections: ['attendanceSummary', 'attendance'],
      layout: { orientation: 'landscape', density: 'compact', showLogo: false },
      title: 'Čitljiv pregled', recommendations: 'Prvi redak\nDrugi redak; "nastavak"' };
    const styledReport = await document(await generate(head, styled));
    assert.deepEqual(styledReport.layout, styled.layout);
    assert.equal((await validatePrint(head, styled, styledReport.revision)).status, 204);
    assert.equal((await validatePrint(head, { ...styled, layout: { ...styled.layout!, showLogo: true } }, styledReport.revision)).status, 409);
    assert.equal((await validatePrint(admin, { ...styled, schoolId: 'school-demo-b' }, styledReport.revision)).status, 403);
    const csvSection = await sectionCsv(head, styled, styledReport.revision, 'attendance');
    assert.equal(csvSection.status, 200);
    const csvSectionText = await csvSection.text();
    assert.match(csvSectionText, /Odjeljak;attendance;/);
    assert.doesNotMatch(csvSectionText, /attendanceSummary|Podaci grafikona/);
    const allCsv = await generate(head, styled, styledReport.revision);
    const allText = await allCsv.text();
    assert.match(allText, /Čitljiv pregled/);
    assert.match(allText, /Odjeljak;attendanceSummary;[^]*Odjeljak;attendance;/);
    assert.match(allText, /"Prvi redak\nDrugi redak; ""nastavak"""/);
    assert.equal((await sectionCsv(head, controlled, custom.revision, 'sessions')).status, 400);
    assert.equal((await sectionCsv(head, styled, styledReport.revision, 'fixtures')).status, 400);
    const rowCount = styledReport.sections[1].rows.length;
    assert.ok(rowCount > 0);
    for (const [name] of styledReport.sections[1].rows) assert.ok(csvSectionText.includes(String(name)));
    const attendance = store.attendanceRecords.get('att-demo-4')!;
    store.attendanceRecords.set(attendance.id, { ...attendance, status: 'excused' });
    assert.equal((await validatePrint(head, styled, styledReport.revision)).status, 409);
    assert.equal((await xlsx(head, styled, styledReport.revision)).status, 409);
    const user = [...store.users.values()].find((item) => item.email === 'glavni.trener@demo-skola.hr')!;
    for (const [id, assignment] of store.coachAssignments) if (assignment.user_id === user.id) store.coachAssignments.delete(id);
    assert.equal((await generate(head, controlled, custom.revision)).status, 403);
    assert.equal((await xlsx(head, controlled, custom.revision)).status, 403);
    assert.equal((await validatePrint(head, controlled, custom.revision)).status, 403);
    assert.equal((await validatePrint(parent, controlled, custom.revision)).status, 403);
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});
