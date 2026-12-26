import { defaultReportLayout } from '../../shared/reports.ts';
import type { GeneratedReport, ReportLayout } from '../../shared/reports.ts';

export function reportOutputName(report: GeneratedReport, section?: string) {
  const dates = report.periods.map(({ from, to }) => [from, to].filter((date, index) =>
    date && /^\d{4}-\d{2}-\d{2}$/.test(date) && (index === 0 || date !== from)).join('_')).filter(Boolean);
  return ['SN', report.template, ...dates, section].filter(Boolean).join('-');
}

export function reportPageStyle(layout: ReportLayout, name?: 'analytics') {
  return `@page${name ? ` ${name}` : ''} {
    size: A4 ${layout.orientation};
    margin: 15mm 12mm 17mm;
    @top-left { content: "ŠN"; color: #14532d; font: 10px sans-serif; }
    @bottom-left { content: "ŠN"; color: #475569; font: 9px sans-serif; }
    @bottom-right { content: counter(page) " / " counter(pages); color: #475569; font: 9px sans-serif; }
  }`;
}

// These are the row keys of the corresponding report projections.
const reportRowKeys: Readonly<Record<string, readonly number[]>> = {
  progress: [0, 1, 2, 3], // category, season, half-season, evaluation source
  attendance: [0, 1, 2], // player, category, season
  scoring: [0, 4, 5], // player, category, season
  performance: [0, 1, 2, 15], // player, category, season, assessment source
  matches: [0, 1, 2],
  regular: [0, 1, 2],
  tournamentMatches: [0, 1, 2],
  discipline: [0], // event type
};

export function reportNeedsRowNumbers(sectionId: string, rows: readonly (readonly (string | number)[])[]) {
  const identity = reportRowKeys[sectionId] ?? [0];
  return new Set(rows.map(row => JSON.stringify(identity.map(index => row[index])))).size < rows.length;
}

export function reportColumnGroups(sectionId: string, count: number, withRowNumbers = false) {
  const columns = Array.from({ length: count }, (_, index) => index);
  if (count <= 9) return [columns];

  const identity = reportRowKeys[sectionId] ?? [0];
  const measures = columns.filter(index => !identity.includes(index));
  const size = (withRowNumbers ? 8 : 9) - identity.length;
  return Array.from({ length: Math.ceil(measures.length / size) }, (_, index) =>
    [...identity, ...measures.slice(index * size, (index + 1) * size)].sort((a, b) => a - b));
}

export const analyticsPrintStyle = `${reportPageStyle(defaultReportLayout, 'analytics')} @media print {
      [data-analytics] { page: analytics; color: #0b1d39; }
      [data-analytics] :is(header, h2, h3, thead) { break-after: avoid; }
      [data-analytics] :is(th, td) button { min-height: 0; }
      [data-analytics] section { padding-block: 0.6em; }
      [data-analytics] :is(section > h3 + *, [data-analytics-matrix-lead] + *, tbody > tr:first-child) { break-before: avoid; }
      [data-analytics] [data-analytics-matrix-lead] { break-inside: avoid; break-after: avoid; }
      [data-analytics] [data-analytics-development] td { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      [data-analytics] svg { max-width: 100%; }
      [data-analytics] thead { display: table-header-group; break-inside: avoid; }
      [data-analytics] tr, [data-analytics] figure { break-inside: avoid; }
      [data-analytics] table { width: 100%; }
      [data-analytics] th { white-space: normal; overflow-wrap: normal; word-break: normal; }
      [data-analytics] td { white-space: normal; overflow-wrap: anywhere; }
    }`;
