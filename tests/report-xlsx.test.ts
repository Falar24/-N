import assert from 'node:assert/strict';
import test from 'node:test';
import { generatedReportCsv } from '../src/server/report-generator.ts';
import { generatedReportXlsx } from '../src/server/report-xlsx.ts';
import { defaultReportLayout, type GeneratedReport } from '../src/shared/reports.ts';
import { readWorkbook } from './report-xlsx-archive.ts';

const formulas = ['=1+1', '+1+1', '-1+1', '@SUM(1)', '\t=1+1', '\u0001=1+1'];
const original = {
  id: 'attendance', title: 'Ponavljanje / ČćŽ [naziva radnog lista]', showTable: true, showChart: false,
  columns: ['Datum', 'Prisutnost %', 'Promjena', 'Napomena'],
  rows: formulas.map((formula, index) => ['2026-03-29', index ? 0 : 75, index ? '—' : -2, formula]),
  recordCount: formulas.length,
};
const report: GeneratedReport = {
  template: 'attendance', language: 'hr', title: 'Školsko izvješće', templateLabel: 'Prisutnost', school: 'Škola',
  subject: 'Čedomir Žagrić', season: '2026/27', author: 'Krešo', generatedAt: '2026-03-28T23:30:00Z',
  layout: defaultReportLayout, logo: 'https://example.test/crest.png', periods: [{ from: '2026-03-29', to: '2026-10-25' }],
  sections: [{ ...original, id: 'attendanceSummary' }, original, { ...original, id: 'training', title: 'Skriveno', showTable: false, rows: [] }],
  conclusion: 'Zaključak', recommendations: '+Preporuka', revision: '0'.repeat(64),
};

test('XLSX preserves text, native numbers and dates, selected sheets and filters without executable content', async () => {
  const book = readWorkbook(await generatedReportXlsx(report));
  const names = [...book.get('xl/workbook.xml')!.matchAll(/<sheet\b[^>]* name="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(names.length, 5);
  assert.equal(names[0], 'Sažetak');
  assert.match(names[1], /^Ponavljanje/);
  assert.match(names[2], /\(2\)$/);
  assert.ok(names.every((name) => name.length <= 31 && !/[\\/?*\[\]:]/.test(name)));
  assert.deepEqual(names.slice(-2), ['Metodologija', 'Zaključak i preporuke']);
  assert.ok([...book.keys()].every((name) => !/externalLink|vbaProject|macro|drawing/i.test(name)));
  const xml = [...book.values()].join('\n');
  assert.doesNotMatch(xml, /<f(?:>|\s)|TargetMode="External"|example\.test|state="hidden"/);
  assert.match(xml, /Čedomir Žagrić/);
  for (const formula of formulas.slice(0, -1)) assert.ok(xml.includes(formula));
  assert.doesNotMatch(xml, /\u0001/);
  const table = book.get('xl/worksheets/sheet2.xml')!;
  assert.match(table, /<autoFilter ref="A1:D7"/);
  assert.match(table, /state="frozen"/);
  assert.match(table, /r="A2" s="\d+"><v>46110<\/v>/); // 2026-03-29, Zagreb DST boundary
  assert.match(table, /r="B2" s="\d+"><v>0\.75<\/v>/);
  assert.match(table, /r="B3" s="\d+"><v>0<\/v>/);
  assert.match(table, /r="C2" s="\d+"><v>-2<\/v>/);
  assert.match(table, /r="C3" s="\d+"\/>/);
  assert.match(table, /r="D2" s="\d+" t="s"><v>/);
  const styles = book.get('xl/styles.xml')!;
  assert.match(styles, /dd\.mm\.yyyy/);
  assert.match(styles, /0\.00%/);
  assert.match(styles, /<cellStyle name="Normal"/);

  const only = readWorkbook(await generatedReportXlsx(report, 'attendance'));
  assert.equal([...only.keys()].filter((name) => /\/sheet\d+\.xml$/.test(name)).length, 3);
  assert.doesNotMatch(only.get('xl/workbook.xml')!, /Zaključak|Skriveno|\(2\)/);
});

test('XLSX writes all 5000 rows and rejects large workbooks before allocating worksheet cells', async () => {
  const rows = Array.from({ length: 5000 }, (_, index) => ['2026-03-29', 75, index, 'Čitljiv zapis']);
  const document = { ...report, sections: [{ ...original, rows, recordCount: rows.length }] };
  const book = readWorkbook(await generatedReportXlsx(document));
  assert.match(book.get('xl/worksheets/sheet2.xml')!, /r="C5001" s="\d+"><v>4999<\/v>/);
  await assert.rejects(() => generatedReportXlsx({ ...report, sections: [{ ...original, rows: Array(25001).fill(rows[0]) }] }),
    { status: 413, code: 'REPORT_XLSX_TOO_LARGE' });
});

test('incomplete coverage stays below 100 in CSV and retains full numeric precision in XLSX', async () => {
  const values = [1017 / 1020 * 100, 99.999, 100, '—'];
  const document = { ...report, sections: [{ ...original, rows: values.map(value => ['2026-03-29', value, 0, '']) }] };
  for (const language of ['hr', 'en'] as const) {
    const localized = { ...document, language };
    const separator = language === 'hr' ? ',' : '.';
    const csv = generatedReportCsv(localized, 'attendance');
    assert.ok(csv.includes(`2026-03-29;99${separator}71;0`));
    assert.ok(csv.includes(`2026-03-29;99${separator}99;0`));
    assert.match(csv, /2026-03-29;100;0/);
    const book = readWorkbook(await generatedReportXlsx(localized));
    const table = book.get('xl/worksheets/sheet2.xml')!;
    const numeric = [...table.matchAll(/r="B[234]" s="\d+"><v>([\d.]+)<\/v>/g)].map(([, value]) => Number(value));
    assert.deepEqual(numeric, values.slice(0, 3).map(value => Number(value) / 100));
    assert.match(table, /r="B5" s="\d+"\/>/);
    assert.ok(book.get('xl/styles.xml')!.includes(`99${separator}99%`));
  }
});
