import { isReportPercentage } from '../shared/analytics-format.ts';
import writeXlsxFile, { type CellObject, type Sheet } from 'write-excel-file/node';
import { findElement, getCellAddress, getOrderOfSiblings, insertElementMarkupAccordingToOrderOfSiblings } from 'write-excel-file/utility';
import type { GeneratedReport, ReportConfiguration } from '../shared/reports.ts';

const maxCells = 100_000;
const maxBytes = 4_000_000;
const sheetFile = 'xl/worksheets/sheet{id}.xml';
const sheetOrder = getOrderOfSiblings(sheetFile, 'worksheet')!;
const styleOrder = getOrderOfSiblings('xl/styles.xml', 'styleSheet')!;
const dateColumns = new Set(['Datum', 'Date', 'Od', 'From', 'Do', 'To', 'Rok', 'Due']);
const metricColumns = new Set(['Pokazatelj', 'Metric', 'Podatak', 'Field']);
type CellValue = string | number | Date | null | undefined;


export async function generatedReportXlsx(
  report: GeneratedReport, sectionId?: string,
  filters?: Pick<ReportConfiguration, 'source' | 'trainingStatus'>,
) {
  const l = (hr: string, en: string) => report.language === 'hr' ? hr : en;
  const sections = report.sections.filter((section) => !sectionId || section.id === sectionId);
  const tables = sections.filter((section) => section.showTable);
  const tooLarge = () => Object.assign(new Error(l(
    'Excel izvješće je preveliko. Odaberite kraće razdoblje, manje sekcija ili izvezite jednu tablicu.',
    'The Excel report is too large. Choose a shorter period, fewer sections or export one table.',
  )), { status: 413, code: 'REPORT_XLSX_TOO_LARGE' });
  if (tables.reduce((count, section) => count + (section.rows.length + 1) * section.columns.length, 0) > maxCells) throw tooLarge();

  const summaryName = l('Sažetak', 'Summary');
  const methodsName = l('Metodologija', 'Methodology');
  const conclusionName = l('Zaključak i preporuke', 'Conclusion and recommendations');
  const names = new Set([summaryName, methodsName, conclusionName, 'History'].map((name) => name.toLowerCase()));
  function sectionName(title: string) {
    const base = title.replace(/[\\/?*\[\]:]/g, ' ').trim().replace(/^'+|'+$/g, '') || l('Sekcija', 'Section');
    let name = base.slice(0, 31).replace(/'+$/g, '');
    for (let count = 2; names.has(name.toLowerCase()); count++) {
      const suffix = ` (${count})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    names.add(name.toLowerCase());
    return name;
  }

  const sheets: Sheet<Buffer>[] = [];
  const filterRanges = new Map<number, string>();
  function add(name: string, headings: string[], rows: CellValue[][], filter = false, widths?: number[]) {
    const columns = headings.map((heading, index) => {
      const sampled = rows.slice(0, 150).map((row) => typeof row[index] === 'string' ? String(row[index]).length : 0);
      return { width: widths?.[index] ?? Math.min(42, Math.max(13, heading.length + 2, ...sampled)) };
    });
    const data = rows.map((row, rowIndex) => headings.map((heading, columnIndex) => {
      const value = row[columnIndex];
      const percent = isReportPercentage(headings, row, columnIndex);
      const date = typeof value === 'string' && dateColumns.has(heading) ? calendarDate(value) : undefined;
      const style = { backgroundColor: rowIndex % 2 ? '#f1f5f9' : '#ffffff', wrap: true, alignVertical: 'top' } as const;
      if (value == null || value === '—' || value === '') return style;
      const dateValue = value instanceof Date ? value : date;
      if (dateValue) {
        const format = l('dd.mm.yyyy', 'yyyy-mm-dd');
        return { ...style, value: dateValue, type: Date, format: value === timestampCell ? format + ' hh:mm' : format };
      }
      if (typeof value === 'number') {
        const percentFormat = value < 100 && value >= 99.995 ? l('"99,99%"', '"99.99%"') : value === 100 ? '0%' : '0.00%';
        return { ...style, value: percent ? value / 100 : value, type: Number,
          align: 'right', format: percent ? percentFormat : Number.isInteger(value) ? '#,##0' : '#,##0.00' };
      }
      return { ...style, ...textCell(String(value)) };
    }) as CellObject[]);
    const headers: CellObject[] = headings.map((heading) => ({
      ...textCell(heading), fontWeight: 'bold', textColor: '#ffffff', backgroundColor: '#0f172a', wrap: true, height: 32, alignVertical: 'center',
    }));
    if (filter) filterRanges.set(sheets.length, `A1:${getCellAddress(rows.length, headings.length - 1)}`);
    sheets.push({ sheet: name, data: [headers, ...data], columns, showGridLines: false, stickyRowsCount: 1 });
  }
  const timestamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zagreb', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(report.generatedAt)).replace(' ', 'T');
  const timestampCell = new Date(`${timestamp}Z`);
  const summary: CellValue[][] = [
    [l('Škola', 'School'), report.school], [l('Naslov', 'Title'), report.title], [l('Vrsta izvješća', 'Report type'), report.templateLabel],
    [l('Predmet', 'Subject'), report.subject], [l('Sezona', 'Season'), report.season], [l('Autor', 'Author'), report.author],
    [l('Datum izrade', 'Generated on'), timestampCell], [l('Vremenska zona', 'Time zone'), 'Europe/Zagreb'],
  ];
  const periods: CellValue[][] = report.periods.flatMap((period, index) => {
    const label = String.fromCharCode(65 + index);
    return [[`${label} · ${l('Od', 'From')}`, calendarDate(period.from)], [`${label} · ${l('Do', 'To')}`, calendarDate(period.to)]];
  });
  const units = (label: string) => label.endsWith('%') ? '%' : label.includes('/10') ? '/10'
    : /\b(min|minutes)\b/i.test(label) ? 'min' : '';
  const measures = tables.flatMap((section) => metricColumns.has(section.columns[0])
    ? section.rows.flatMap(([label, value]) => typeof label === 'string' && typeof value === 'number'
      ? [[label, value, units(label)]] : [])
    : []);
  add(summaryName, [l('Pokazatelj', 'Metric'), l('Vrijednost', 'Value'), l('Jedinica', 'Unit')],
    [...summary, ...periods, ...measures, ...sections.map((section) => [section.title, section.recordCount, l('zapisi', 'records')])],
    false, [45, 54, 18]);
  for (const section of tables) add(sectionName(section.title), section.columns, section.rows, true);

  const sourceNames = {
    general: l('Opće', 'General'), baseline: l('Početne', 'Baseline'), training: l('Treninzi', 'Training'),
    match: l('Utakmice', 'Matches'), tournament: l('Turniri', 'Tournaments'),
    periodic: l('Periodične', 'Periodic'), final: l('Završne', 'Final'), extraordinary: l('Izvanredne', 'Extraordinary'),
  };
  const trainingStatuses = { scheduled: l('Planirani', 'Scheduled'), completed: l('Održani', 'Completed'), cancelled: l('Otkazani', 'Cancelled') };
  const methods: CellValue[][] = [
    [l('Predmet i opseg', 'Subject and scope'), report.subject],
    [l('Sezona', 'Season'), report.season],
    [l('Vremenska zona', 'Time zone'), 'Europe/Zagreb'],
    ...periods,
    [l('Izvor evaluacija', 'Assessment source'), filters?.source ? sourceNames[filters.source] : l('Potvrđeni izvori u odabranim sekcijama', 'Confirmed sources in selected sections')],
    ...(filters?.trainingStatus ? [[l('Status treninga', 'Training status'), trainingStatuses[filters.trainingStatus]]] : []),
    [l('Ljestvice', 'Scales'), l('Sposobnosti, sportska i konačna ocjena: 1–10. Disciplina i pokrivenost: %.', 'Abilities, sport and final score: 1–10. Discipline and coverage: %.')],
    [l('Prazne ćelije', 'Blank cells'), l('Vrijednost nije dostupna ili nije primjenjiva. Nula je evidentirana vrijednost.', 'The value is unavailable or not applicable. Zero is a recorded value.')],
    [l('Ograničenja', 'Limitations'), l('Radni listovi sadrže potvrđene tablice. Grafikoni su dostupni u pretpregledu i PDF-u.', 'Worksheets contain confirmed tables. Charts are available in the preview and PDF.')],
  ];
  for (const section of sections) {
    methods.push([`${section.title} · ${l('Zapisi', 'Records')}`, section.recordCount]);
    if (section.denominator !== undefined) methods.push([`${section.title} · ${l('Nazivnik', 'Denominator')}`, section.denominator]);
    if (section.coverage !== undefined) methods.push([`${section.title} · ${l('Pokrivenost %', 'Coverage %')}`, section.coverage]);
    if (section.methodology) methods.push([section.title, section.methodology]);
  }
  add(methodsName, [l('Pokazatelj', 'Metric'), l('Vrijednost', 'Value')], methods, false, [48, 88]);
  if (!sectionId && (report.conclusion || report.recommendations)) {
    add(conclusionName, [l('Vrsta', 'Type'), l('Tekst', 'Text')], [
      ...(report.conclusion ? [[l('Zaključak', 'Conclusion'), report.conclusion]] : []),
      ...(report.recommendations ? [[l('Preporuke', 'Recommendations'), report.recommendations]] : []),
    ], false, [24, 105]);
  }
  const options: Parameters<typeof writeXlsxFile>[1] = {
    features: [{ files: { transform: {
      [sheetFile]: {
        transform(xml, _options, { sheetIndex }) {
          const ref = filterRanges.get(sheetIndex);
          return ref ? insertElementMarkupAccordingToOrderOfSiblings(xml, `<autoFilter ref="${ref}"/>`, sheetOrder, 'worksheet') : xml;
        },
      },
      'xl/styles.xml': {
        // Declare the standard Normal style so spreadsheet readers need no fallback.
        transform(xml) {
          if (!findElement(xml, 'cellStyleXfs')) {
            xml = insertElementMarkupAccordingToOrderOfSiblings(xml,
              '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>', styleOrder, 'styleSheet');
          }
          if (!findElement(xml, 'cellStyles')) {
            xml = insertElementMarkupAccordingToOrderOfSiblings(xml,
              '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>', styleOrder, 'styleSheet');
          }
          return xml;
        },
      },
    } } }],
  };
  const result = await writeXlsxFile(sheets, options).toBuffer();
  if (result.byteLength > maxBytes) throw tooLarge();
  return result;
}

function calendarDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date : undefined;
}

function textCell(value: string): CellObject {
  // OOXML strings are always explicitly typed. Remove only characters invalid in XML 1.0.
  return { type: String, value: value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '') };
}
