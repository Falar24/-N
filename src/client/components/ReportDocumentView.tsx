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

function Table({ columns, rows, display }: { columns: string[]; rows: (string | number)[][]; display: (cell: string | number, percentage: boolean) => string }) {
  // Reserve more room for descriptive fields and let short numeric columns share the remaining width.
  const weights = columns.map((column, index) => rows.some((row) => typeof row[index] === 'string' && String(row[index]).length > 20)
    ? 2.8 : column.length > 14 ? 1.15 : 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return <div className="report-table-scroll"><table className={columns.length > 9 ? 'report-wide-table' : undefined}>
    <colgroup>{weights.map((weight, index) => <col key={index} style={{ width: `${100 * weight / total}%` }} />)}</colgroup>
    <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className={typeof cell === 'number' ? 'report-number' : undefined}>{display(cell, isReportPercentage(columns, row, j))}</td>)}</tr>)}</tbody>
  </table></div>;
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
  return <article className="report-document" data-density={layout.density} data-orientation={layout.orientation}
    aria-label={l('Pretpregled dokumenta', 'Document preview')}>
    <header className="report-document-header">
      {layout.showLogo && report.logo &&
        <img src={report.logo === '/src/assets/images/demo_academy_crest_1796160791442.jpg' ? demoCrest : report.logo} alt="" referrerPolicy="no-referrer" />}
      <div>
        <p className="report-school">{report.school}</p>
        <h2>{report.title}</h2>
        <p>{report.templateLabel}</p>
      </div>
    </header>
    <dl className="report-metadata">
      {([
        [l('Predmet', 'Subject'), report.subject], [l('Sportska sezona', 'Sporting season'), report.season],
        ...report.periods.map((period, index) => [
          l('Razdoblje', 'Period') + (report.periods.length > 1 ? ` ${['A', 'B'][index]}` : ''),
          `${date(period.from)} → ${date(period.to)} · Europe/Zagreb`,
        ]),
        [l('Autor', 'Author'), report.author || '—'], [l('Datum izrade', 'Prepared on'), generated],
      ]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {report.sections.map((section) => <section key={section.id} className="report-document-section">
      <div className="report-section-heading">
        <h3>{section.title}</h3>
        <p>{l('Zapisi', 'Records')} {section.recordCount}
          {section.denominator !== undefined && ` · ${l('Nazivnik', 'Denominator')} ${section.denominator ?? '—'}`}
          {section.coverage !== undefined && ` · ${l('Pokrivenost', 'Coverage')} ${formatMeasure(section.coverage, language, '%')}`}</p>
        {section.methodology && <p>{section.methodology}</p>}
      </div>
      {section.showChart && section.chart && <figure className="report-chart"><Chart chart={section.chart} language={language} l={l} /></figure>}
      {section.showTable && (section.rows.length
        ? <Table columns={section.columns} rows={section.rows} display={display} />
        : <p>{l('Nema podataka za odabrane filtre.', 'No data for the selected filters.')}</p>)}
    </section>)}
    {([[l('Zaključak', 'Conclusion'), report.conclusion], [l('Preporuke trenera', 'Coach recommendations'), report.recommendations]]).map(([label, text]) =>
      text && <section key={label} className="report-document-section"><h3>{label}</h3><p className="report-editorial">{text}</p></section>)}
    <footer>{report.school} · {report.templateLabel}</footer>
  </article>;
}
