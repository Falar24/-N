import { getPeriodDateRange } from './training-dates.ts';
import type { ReportPeriodInput, ReportPeriodKind } from './reports.ts';
import type { SeasonSemester } from './semester.ts';
import type { Season } from './types.ts';

export const reportPeriodKinds: ReportPeriodKind[] = ['all', 'day', 'week', 'month', 'quarter', 'semester', 'half_year', 'season', 'year', 'custom'];
export function isReportCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function resolveReportPeriod(input: ReportPeriodInput, seasons: Season[], semesters: SeasonSemester[]) {
  if (!input || !reportPeriodKinds.includes(input.kind)) return null;
  if (input.kind === 'all') return { from: null, to: null };
  if (input.kind === 'custom') {
    return isReportCalendarDate(input.from) && isReportCalendarDate(input.to) && input.from <= input.to
      ? { from: input.from, to: input.to } : null;
  }
  if (input.kind === 'season' || input.kind === 'semester') {
    const season = seasons.find((item) => item.id === input.seasonId);
    if (!season) return null;
    const period = input.kind === 'season' ? season : semesters.find((item) => item.season_id === season.id && item.kind === input.semester);
    return period ? { from: period.start_date, to: period.end_date } : null;
  }
  if (!isReportCalendarDate(input.anchor)) return null;
  const range = getPeriodDateRange(input.kind, input.anchor);
  return { from: range.dateFrom, to: range.dateTo };
}
