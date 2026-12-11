import { formatMeasure, isReportPercentage } from '../../shared/analytics-format.ts';
import React from 'react';
import demoCrest from '../../assets/images/demo_academy_crest_1796160791442.jpg';
import type { GeneratedReport, ReportChart } from '../../shared/reports.ts';
import { abilityFields } from '../../shared/scoring.ts';
import { AnalyticsBars, AnalyticsTrend, MatchResultCharts } from './AnalyticsCharts.tsx';
import { Radar } from './AnalyticsAdvanced.tsx';
import { reportColumnGroups, reportNeedsRowNumbers } from '../lib/report-output.ts';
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
  'Ime', 'First Name', 'Prezime', 'Last Name', 'Protivnik', 'Opponent', 'Polusezona', 'Half-season', 'Izvor', 'Source']);
const seasonHeadings = new Set(['Sezona', 'Season']);
const printHeadings = new Map([
  ['Prisutan', 'Pris.'], ['Present', 'Pres.'], ['Evidencija', 'Evid.'], ['Records', 'Rec.'], ['Odsutan', 'Ods.'], ['Absent', 'Abs.'], ['Opravdano', 'Opravd.'], ['Excused', 'Exc.'],
  ['Neopravdano', 'Neopravd.'], ['Unexcused', 'Unexc.'], ['Nepoznato', 'Nepozn.'], ['Unknown', 'Unkn.'],
  ['Pros. ocjena treninga /10', 'Prosj. /10'], ['Avg Training Rating /10', 'Avg. /10'],
  ['Neklasificirano', 'Nekl.'], ['Unclassified', 'Uncl.'], ['Broj ocjena', 'Ocj.'], ['Ratings', 'Rated'],
  ['Očekivano', 'Oček.'], ['Expected', 'Exp.'], ['Pokrivenost %', 'Pokr. %'], ['Coverage %', 'Cov. %'],
  ['Prisutnost %', 'Pris. %'], ['Attendance %', 'Att. %'],
  ['Polusezona', 'Polusez.'], ['Half-season', 'Half-season'], ['Prosječna promjena', 'Prosj. promjena'], ['Average change', 'Avg. change'],
  ['Usporedivi igrači', 'Usp. igrači'], ['Comparable players', 'Comp. players'],
  ['Sportski prosjek /10', 'Sport /10'], ['Sports average /10', 'Sport /10'],
  ['Konačni prosjek /10', 'Konač. /10'], ['Final average /10', 'Final /10'],
  ['Nastupi', 'Nast.'], ['Appearances', 'Apps.'], ['Poznata minutaža', 'Pozn. min.'], ['Known minutes', 'Known min.'],
  ['Poznati golovi', 'Pozn. golovi'], ['Poznate asistencije', 'Pozn. asist.'], ['Known assists', 'Known ast.'],
  ['Redovni nastupi', 'Redovni nast.'], ['Turnirski nastupi', 'Turnirski nast.'],
  ['Regular appearances', 'Regular apps.'], ['Tournament appearances', 'Cup apps.'],
  ['Neopravdano kašnjenje', 'Neopravd. kašnj.'], ['Unexcused late', 'Unexc. late'],
  ['Neopravdani izostanci', 'Neopravd. izos.'], ['Unexcused absences', 'Unexc. abs.'],
  ['Usporedivi zapisi', 'Usp. zapisi'], ['Paired records', 'Paired rec.'],
]);

type Cell = string | number;
function Table({ columns, rows, display, rowNumberHeading, indices = columns.map((_, index) => index) }: {
  columns: string[]; rows: Cell[][]; display: (cell: Cell, percentage: boolean) => string;
  indices?: number[]; rowNumberHeading?: string;
}) {
  const weights = indices.map(index => {
    const column = columns[index];
    if (seasonHeadings.has(column)) return 1.5;
    if (identityHeadings.has(column)) return column === 'Igrač' || column === 'Player' ? 3.2 : 1.6;
    if (rows.some(row => typeof row[index] === 'string' && String(row[index]).length > 20)) return 2.8;
    const label = printHeadings.get(column) ?? column;
    const longestWord = Math.max(...label.split(/\s+/).map(word => word.length));
    return Math.max(1, longestWord / 7);
  });
  const total = weights.reduce((sum, weight) => sum + weight, rowNumberHeading ? 0.75 : 0);
  return <div className="report-table-scroll"><table className={indices.length > 9 ? 'report-wide-table' : undefined}>
    <colgroup>{rowNumberHeading && <col style={{ width: `${75 / total}%` }} />}{weights.map((weight, index) => <col key={index} style={{ width: `${100 * weight / total}%` }} />)}</colgroup>
    <thead><tr>{rowNumberHeading && <th scope="col">{rowNumberHeading}</th>}{indices.map(index => {
      const column = columns[index];
      const label = printHeadings.get(column) ?? column;
      return <th key={index} scope="col" title={label === column ? undefined : column}>{label}</th>;
    })}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{rowNumberHeading && <td className="report-number">{i + 1}</td>}{indices.map(index => {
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
      <div className="report-section-start" data-chart={section.showChart && section.chart ? section.chart.kind : undefined}>
        <div className="report-section-heading">
          {section.title !== report.title && <h3>{section.title}</h3>}
          <p>{(section.recordCount === section.rows.length && section.showTable
            ? l('Prikazani retci', 'Rows shown') : l('Obuhvaćeni zapisi', 'Source records'))} {number.format(section.recordCount)}
            {section.denominator !== undefined && ` · ${l('Nazivnik', 'Denominator')} ${section.denominator === null ? '—' : number.format(section.denominator)}`}
            {section.coverage !== undefined && ` · ${l('Pokrivenost', 'Coverage')} ${formatMeasure(section.coverage, language, '%')}`}</p>
          {section.methodology && <p>{section.methodology}</p>}
        </div>
        {section.showChart && section.chart && <figure className="report-chart"><Chart chart={section.chart} language={language} l={l} /></figure>}
      </div>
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
  const props = { columns, rows, display };
  if (orientation === 'landscape' || columns.length <= 9) return <Table {...props} />;
  const withRowNumbers = reportNeedsRowNumbers(sectionId, rows);
  const groups = reportColumnGroups(sectionId, columns.length, withRowNumbers);
  return <>
    <div className="report-screen-table"><Table {...props} /></div>
    <div className="report-portrait-tables">
      {groups.map((indices, index) => <div key={index} className="report-column-group">
        <h4>{section.title} · {l('Stupci', 'Columns')} {index + 1}/{groups.length}</h4>
        <Table {...props} indices={indices} rowNumberHeading={withRowNumbers ? l('Br.', 'No.') : undefined} />
      </div>)}
    </div>
  </>;
}
