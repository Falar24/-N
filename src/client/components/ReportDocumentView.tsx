import { formatMeasure, isReportPercentage } from '../../shared/analytics-format.ts';
import React from 'react';
import demoCrest from '../../assets/images/demo_academy_crest_1796160791442.jpg';
import type { GeneratedReport, ReportChart } from '../../shared/reports.ts';
import { abilityFields } from '../../shared/scoring.ts';
import { AnalyticsBars, AnalyticsTrend, MatchResultCharts } from './AnalyticsCharts.tsx';
import { Radar } from './AnalyticsAdvanced.tsx';
import './report-document.css';

type Translate = (hr: string, en: string) => string;

function Chart({ chart, language, l }: { chart: ReportChart; language: 'hr' | 'en'; l: Translate }) {
  const empty = l('Nema podataka za grafikon.', 'No chart data.');
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const fmt = (value: number | null | undefined) => value == null ? '—' : number.format(value);
  if (chart.kind === 'bars') return <AnalyticsBars values={chart.values} empty={empty} language={language} />;
  if (chart.kind === 'matchResults') return <MatchResultCharts series={chart.series} language={language} />;
  if (chart.kind === 'radar') return <>
    <Radar ratings={chart.ratings} labels={chart.labels} hr={language === 'hr'} printFriendly />
    <ul className="report-series-summary">
      {chart.ratings.map((item) => <li key={item.label}>
        <strong>{item.label}</strong>{' · '}{abilityFields.map((field, index) => `${chart.labels[index]} ${fmt(item.values?.[field])}`).join(' · ')} /10
      </li>)}
    </ul>
  </>;
  return <>
    <AnalyticsTrend {...chart} language={language} printFriendly samples={l('Zapisi', 'Records')} empty={empty} />
    <ul className="report-series-summary">
      {chart.series.map((series) => {
        const observed = series.values.filter((value): value is number => value !== null);
        return <li key={series.label}><strong>{series.label}</strong>{' · '}
          {l('Prva → posljednja poznata', 'First → last known')}{' '}
          {fmt(observed[0])} → {fmt(observed.at(-1))} {chart.unit || '/10'}
        </li>;
      })}
    </ul>
  </>;
}

const identityHeadings = new Set(['Igrač', 'Player', 'Kategorija', 'Category', 'Sezona', 'Season',
  'Ime', 'First Name', 'Prezime', 'Last Name', 'Protivnik', 'Opponent']);
const seasonHeadings = new Set(['Sezona', 'Season']);
const attendanceHeadings = new Map([
  ['Prisutan', 'Pris.'], ['Present', 'Pres.'], ['Evidencija', 'Evid.'], ['Records', 'Rec.'], ['Opravdano', 'Opravd.'], ['Excused', 'Exc.'],
  ['Neopravdano', 'Neopravd.'], ['Unexcused', 'Unexc.'], ['Nepoznato', 'Nepozn.'], ['Unknown', 'Unkn.'],
  ['Pros. ocjena treninga /10', 'Prosj. /10'], ['Avg Training Rating /10', 'Avg. /10'],
  ['Neklasificirano', 'Nekl.'], ['Unclassified', 'Uncl.'], ['Broj ocjena', 'Ocj.'], ['Ratings', 'Rated'],
  ['Očekivano', 'Oček.'], ['Expected', 'Exp.'], ['Pokrivenost %', 'Pokr. %'], ['Coverage %', 'Cov. %'],
  ['Prisutnost %', 'Pris. %'], ['Attendance %', 'Att. %'],
]);

type Cell = string | number;
function Table({ columns, rows, display, sectionId, indices = columns.map((_, index) => index) }: {
  columns: string[]; rows: Cell[][]; display: (cell: Cell, percentage: boolean) => string;
  sectionId: string; indices?: number[];
}) {
  const weights = indices.map(index => {
    const column = columns[index];
    if (seasonHeadings.has(column)) return 1.5;
    if (identityHeadings.has(column)) return column === 'Igrač' || column === 'Player' ? 3.2 : 1.6;
    return rows.some(row => typeof row[index] === 'string' && String(row[index]).length > 20) ? 2.8 : 1;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return <div className="report-table-scroll"><table className={indices.length > 9 ? 'report-wide-table' : undefined}>
    <colgroup>{weights.map((weight, index) => <col key={index} style={{ width: `${100 * weight / total}%` }} />)}</colgroup>
    <thead><tr>{indices.map(index => {
      const column = columns[index];
      const label = sectionId === 'attendance' ? attendanceHeadings.get(column) ?? column : column;
      return <th key={index} scope="col" title={label === column ? undefined : column}>{label}</th>;
    })}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{indices.map(index => {
      const cell = row[index];
      const className = typeof cell === 'number' ? 'report-number' :
        seasonHeadings.has(columns[index]) && /^\d{4}\/\d{2,4}$/.test(cell) ? 'report-season' : undefined;
      return <td key={index} className={className}>{display(cell, isReportPercentage(columns, row, index))}</td>;
    })}</tr>)}</tbody>
  </table></div>;
}

export function ReportHeading({ school, title, logo, metadata, subtitle }: {
  school: string; title: string; logo?: string | null; metadata: [string, string][]; subtitle?: string;
}) {
  return <>
    <header className="report-document-header">
      {logo && <img src={logo === '/src/assets/images/demo_academy_crest_1796160791442.jpg' ? demoCrest : logo} alt="" referrerPolicy="no-referrer" />}
      <div>
        <p className="report-school">{school}</p>
        <h2>{title}</h2>
        {subtitle && subtitle !== title && <p>{subtitle}</p>}
      </div>
    </header>
    <dl className="report-metadata">
      {metadata.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </>;
}

export function ReportDocumentView({ report }: { report: GeneratedReport }) {
  const { language, layout } = report;
  const l: Translate = (hr, en) => language === 'hr' ? hr : en;
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'Europe/Zagreb' });
  const generated = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Zagreb' }).format(new Date(report.generatedAt));
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const date = (value: string | null) => value ? dates.format(new Date(`${value}T12:00:00Z`)) : '—';
  const display = (cell: string | number, percent: boolean) => typeof cell === 'number' ?
    percent ? formatMeasure(cell, language, '%').replace(/\s*%$/, '') : number.format(cell) :
    /^\d{4}-\d{2}-\d{2}$/.test(cell) && Number.isFinite(Date.parse(cell)) ? date(cell) : cell;
  return <article lang={language} className="report-document" data-density={layout.density} data-orientation={layout.orientation}
    aria-label={l('Pretpregled dokumenta', 'Document preview')}>
    <ReportHeading school={report.school} title={report.title} subtitle={report.templateLabel}
      logo={layout.showLogo ? report.logo : undefined} metadata={[
        [l('Predmet', 'Subject'), report.subject], [l('Sportska sezona', 'Sporting season'), report.season],
        ...report.periods.map((period, index): [string, string] => [
          l('Razdoblje', 'Period') + (report.periods.length > 1 ? ` ${['A', 'B'][index]}` : ''),
          `${date(period.from)} → ${date(period.to)} · Europe/Zagreb`,
        ]),
        [l('Autor', 'Author'), report.author || '—'], [l('Datum izrade', 'Prepared on'), generated],
      ]} />
    {report.sections.map((section) => <section key={section.id} className="report-document-section">
      <div className="report-section-heading">
        {section.title !== report.title && <h3>{section.title}</h3>}
        <p>{(section.recordCount === section.rows.length && section.showTable
          ? l('Prikazani retci', 'Rows shown') : l('Obuhvaćeni zapisi', 'Source records'))} {number.format(section.recordCount)}
          {section.denominator !== undefined && ` · ${l('Nazivnik', 'Denominator')} ${section.denominator === null ? '—' : number.format(section.denominator)}`}
          {section.coverage !== undefined && ` · ${l('Pokrivenost', 'Coverage')} ${formatMeasure(section.coverage, language, '%')}`}</p>
        {section.methodology && <p>{section.methodology}</p>}
      </div>
      {section.showChart && section.chart && <figure className="report-chart"><Chart chart={section.chart} language={language} l={l} /></figure>}
      {section.showTable && (section.rows.length
        ? <ReportTable section={section} orientation={layout.orientation} display={display} l={l} />
        : <p>{l('Nema podataka za odabrane filtre.', 'No data for the selected filters.')}</p>)}
    </section>)}
    {([[l('Zaključak', 'Conclusion'), report.conclusion], [l('Preporuke trenera', 'Coach recommendations'), report.recommendations]]).map(([label, text]) =>
      text && <section key={label} className="report-document-section"><h3>{label}</h3><p className="report-editorial">{text}</p></section>)}
  </article>;
}

function ReportTable({ section, orientation, display, l }: {
  section: GeneratedReport['sections'][number]; orientation: GeneratedReport['layout']['orientation'];
  display: (cell: Cell, percent: boolean) => string; l: Translate;
}) {
  const { columns, rows, id: sectionId } = section;
  const props = { columns, rows, sectionId, display };
  if (orientation === 'landscape' || columns.length <= 9) return <Table {...props} />;
  const identity = columns.slice(0, 3).map((_, index) => index).filter(index => identityHeadings.has(columns[index]));
  const remaining = columns.map((_, index) => index).filter(index => !identity.includes(index));
  const size = 9 - identity.length;
  const parts = Math.ceil(remaining.length / size);
  return <>
    <div className="report-screen-table"><Table {...props} /></div>
    <div className="report-portrait-tables">
      {Array.from({ length: parts }, (_, index) => <div key={index} className="report-column-group">
        <h4>{section.title} · {l('Stupci', 'Columns')} {index + 1}/{parts}</h4>
        <Table {...props} indices={[...identity, ...remaining.slice(index * size, (index + 1) * size)]} />
      </div>)}
    </div>
  </>;
}
