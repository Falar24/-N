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
