import { percentage } from './analytics-format.ts';
import {
  TrainingFocus,
  TrainingPeriodType,
  TrainingStatus,
  type Season,
  type TrainingSessionWithDetails,
  type TrainingsPeriodSummary,
} from './types.ts';

export const ZAGREB_TIMEZONE = 'Europe/Zagreb';

export function getTodayInZagreb(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZAGREB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(isoDate: string): { year: number; month: number; day: number } {
  const [yStr, mStr, dStr] = isoDate.split('-');
  return {
    year: Number.parseInt(yStr, 10),
    month: Number.parseInt(mStr, 10),
    day: Number.parseInt(dStr, 10),
  };
}

export function formatIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addMonthsToIsoDate(isoDate: string, monthsDelta: number): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const totalMonths = year * 12 + (month - 1) + monthsDelta;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12 + 12) % 12 + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  const clampedDay = Math.min(day, maxDay);
  return formatIsoDate(targetYear, targetMonth, clampedDay);
}

/**
 * Returns ISO day of week where Monday = 1 ... Sunday = 7.
 */
export function getIsoDayOfWeek(isoDate: string): number {
  const { year, month, day } = parseIsoDate(isoDate);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

export function formatCroatianDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const { year, month, day } = parseIsoDate(isoDate);
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}.`;
}

export function formatCroatianShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const { month, day } = parseIsoDate(isoDate);
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.`;
}

export function formatWeekdayName(
  isoDate: string,
  language: 'hr' | 'en',
  style: 'long' | 'short' = 'long'
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const { year, month, day } = parseIsoDate(isoDate);
  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const label = new Intl.DateTimeFormat(language === 'hr' ? 'hr-HR' : 'en-GB', {
    timeZone: ZAGREB_TIMEZONE,
    weekday: style,
  }).format(utcNoon);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function getMonthName(year: number, month: number, language: 'hr' | 'en'): string {
  const utcNoon = new Date(Date.UTC(year, month - 1, 15, 12, 0, 0));
  const label = new Intl.DateTimeFormat(language === 'hr' ? 'hr-HR' : 'en-US', {
    timeZone: ZAGREB_TIMEZONE,
    month: 'long',
  }).format(utcNoon);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export interface PeriodRangeResult {
  dateFrom: string | null;
  dateTo: string | null;
  resolvedSeason: Season | null;
}

export function getSortedSeasonsChronological(seasons: Season[]): Season[] {
  return [...seasons].sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export function resolveSeasonForPeriod(
  seasons: Season[],
  selectedSeasonId: string,
  anchorDate: string
): Season | null {
  if (seasons.length === 0) return null;
  if (selectedSeasonId && selectedSeasonId !== 'ALL') {
    const explicit = seasons.find((s) => s.id === selectedSeasonId);
    if (explicit) return explicit;
  }
  const containing = seasons.find(
    (s) => s.start_date <= anchorDate && anchorDate <= s.end_date
  );
  if (containing) return containing;
  const current = seasons.find((s) => s.is_current);
  if (current) return current;
  return getSortedSeasonsChronological(seasons)[seasons.length - 1] ?? null;
}

export function getPeriodDateRange(
  period: TrainingPeriodType,
  anchorDate: string,
  options?: {
    seasons?: Season[];
    selectedSeasonId?: string;
    customFrom?: string;
    customTo?: string;
  }
): PeriodRangeResult {
  const { year, month } = parseIsoDate(anchorDate);

  switch (period) {
    case TrainingPeriodType.DAY:
      return { dateFrom: anchorDate, dateTo: anchorDate, resolvedSeason: null };

    case TrainingPeriodType.WEEK: {
      const isoDow = getIsoDayOfWeek(anchorDate); // 1 = Mon .. 7 = Sun
      const start = addDaysToIsoDate(anchorDate, -(isoDow - 1));
      const end = addDaysToIsoDate(start, 6);
      return { dateFrom: start, dateTo: end, resolvedSeason: null };
    }

    case TrainingPeriodType.MONTH: {
      const start = formatIsoDate(year, month, 1);
      const end = formatIsoDate(year, month, getDaysInMonth(year, month));
      return { dateFrom: start, dateTo: end, resolvedSeason: null };
    }

    case TrainingPeriodType.QUARTER: {
      const qIndex = Math.floor((month - 1) / 3); // 0..3
      const startMonth = qIndex * 3 + 1;
      const endMonth = startMonth + 2;
      const start = formatIsoDate(year, startMonth, 1);
      const end = formatIsoDate(year, endMonth, getDaysInMonth(year, endMonth));
      return { dateFrom: start, dateTo: end, resolvedSeason: null };
    }

    case TrainingPeriodType.HALF_YEAR: {
      const isFirstHalf = month <= 6;
      const start = formatIsoDate(year, isFirstHalf ? 1 : 7, 1);
      const end = formatIsoDate(year, isFirstHalf ? 6 : 12, isFirstHalf ? 30 : 31);
      return { dateFrom: start, dateTo: end, resolvedSeason: null };
    }

    case TrainingPeriodType.YEAR:
      return {
        dateFrom: formatIsoDate(year, 1, 1),
        dateTo: formatIsoDate(year, 12, 31),
        resolvedSeason: null,
      };

    case TrainingPeriodType.SEASON: {
      const resolved = resolveSeasonForPeriod(
        options?.seasons ?? [],
        options?.selectedSeasonId ?? 'ALL',
        anchorDate
      );
      if (!resolved) {
        return { dateFrom: null, dateTo: null, resolvedSeason: null };
      }
      return {
        dateFrom: resolved.start_date,
        dateTo: resolved.end_date,
        resolvedSeason: resolved,
      };
    }

    case TrainingPeriodType.CUSTOM: {
      const from = options?.customFrom && /^\d{4}-\d{2}-\d{2}$/.test(options.customFrom)
        ? options.customFrom
        : null;
      const to = options?.customTo && /^\d{4}-\d{2}-\d{2}$/.test(options.customTo)
        ? options.customTo
        : null;
      if (from && to && from > to) {
        return { dateFrom: to, dateTo: from, resolvedSeason: null };
      }
      return { dateFrom: from, dateTo: to, resolvedSeason: null };
    }

    case TrainingPeriodType.ALL:
    default:
      return { dateFrom: null, dateTo: null, resolvedSeason: null };
  }
}

export function shiftPeriodAnchor(
  period: TrainingPeriodType,
  anchorDate: string,
  direction: -1 | 1
): string {
  switch (period) {
    case TrainingPeriodType.DAY:
      return addDaysToIsoDate(anchorDate, direction);
    case TrainingPeriodType.WEEK:
      return addDaysToIsoDate(anchorDate, direction * 7);
    case TrainingPeriodType.MONTH:
      return addMonthsToIsoDate(anchorDate, direction);
    case TrainingPeriodType.QUARTER:
      return addMonthsToIsoDate(anchorDate, direction * 3);
    case TrainingPeriodType.HALF_YEAR:
      return addMonthsToIsoDate(anchorDate, direction * 6);
    case TrainingPeriodType.YEAR:
      return addMonthsToIsoDate(anchorDate, direction * 12);
    default:
      return anchorDate;
  }
}

export function formatPeriodDisplayLabel(
  period: TrainingPeriodType,
  anchorDate: string,
  language: 'hr' | 'en',
  range: PeriodRangeResult
): string {
  const { year, month } = parseIsoDate(anchorDate);
  switch (period) {
    case TrainingPeriodType.DAY:
      return `${formatWeekdayName(anchorDate, language)}, ${formatCroatianDate(anchorDate)}`;

    case TrainingPeriodType.WEEK: {
      if (!range.dateFrom || !range.dateTo) return '';
      const sameYear = range.dateFrom.slice(0, 4) === range.dateTo.slice(0, 4);
      const fromText = sameYear
        ? formatCroatianShortDate(range.dateFrom)
        : formatCroatianDate(range.dateFrom);
      return `${fromText} – ${formatCroatianDate(range.dateTo)}`;
    }

    case TrainingPeriodType.MONTH:
      return `${getMonthName(year, month, language)} ${year}`;

    case TrainingPeriodType.QUARTER: {
      const q = Math.floor((month - 1) / 3) + 1;
      const fromText = range.dateFrom ? formatCroatianShortDate(range.dateFrom) : '';
      const toText = range.dateTo ? formatCroatianDate(range.dateTo) : '';
      return `Q${q} ${year} (${fromText} – ${toText})`;
    }

    case TrainingPeriodType.HALF_YEAR: {
      const half = month <= 6 ? 1 : 2;
      const fromText = range.dateFrom ? formatCroatianShortDate(range.dateFrom) : '';
      const toText = range.dateTo ? formatCroatianDate(range.dateTo) : '';
      return language === 'hr'
        ? `${half}. polugodište ${year} (${fromText} – ${toText})`
        : `H${half} ${year} (${fromText} – ${toText})`;
    }

    case TrainingPeriodType.YEAR:
      return language === 'hr' ? `${year}. godina` : `Year ${year}`;

    case TrainingPeriodType.SEASON: {
      if (range.resolvedSeason) {
        return `${language === 'hr' ? 'Sezona' : 'Season'} ${range.resolvedSeason.name} (${formatCroatianDate(range.resolvedSeason.start_date)} – ${formatCroatianDate(range.resolvedSeason.end_date)})`;
      }
      return language === 'hr' ? 'Natjecateljska sezona' : 'Competitive season';
    }

    case TrainingPeriodType.CUSTOM: {
      if (range.dateFrom && range.dateTo) {
        return `${formatCroatianDate(range.dateFrom)} – ${formatCroatianDate(range.dateTo)}`;
      }
      if (range.dateFrom) {
        return `${language === 'hr' ? 'Od' : 'From'} ${formatCroatianDate(range.dateFrom)}`;
      }
      if (range.dateTo) {
        return `${language === 'hr' ? 'Do' : 'To'} ${formatCroatianDate(range.dateTo)}`;
      }
      return language === 'hr' ? 'Odaberite raspon datuma' : 'Select date range';
    }

    case TrainingPeriodType.ALL:
    default:
      return language === 'hr' ? 'Svi evidentirani treninzi' : 'All recorded trainings';
  }
}

export function allowsIncompleteTraining(status: string, date: string) {
  return status === TrainingStatus.COMPLETED && !!date && date <= getTodayInZagreb();
}

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validTrainingMetadata(event: {
  session_date: string; status: string; start_time: unknown; end_time: unknown; focus_area: unknown;
}) {
  const { start_time, end_time, focus_area } = event;
  const historical = allowsIncompleteTraining(event.status, event.session_date);
  if (!Object.values(TrainingFocus).some(value => value === focus_area) ||
      (!historical && focus_area === TrainingFocus.UNKNOWN)) return false;
  if (start_time === null && end_time === null) return historical;
  return typeof start_time === 'string' && typeof end_time === 'string' &&
    clock.test(start_time) && clock.test(end_time);
}

export function computeTrainingDurationMinutes(startTime: string | null, endTime: string | null): number | null {
  if (!startTime || !endTime || !clock.test(startTime) || !clock.test(endTime)) return null;
  const [sh, sm] = startTime.split(':').map((n) => Number.parseInt(n, 10));
  const [eh, em] = endTime.split(':').map((n) => Number.parseInt(n, 10));
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 0;
  const startTotal = sh * 60 + sm;
  const endTotal = eh * 60 + em;
  return Math.max(0, endTotal - startTotal);
}

export function formatDurationLabel(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes <= 0) return '0 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}min` : `${hours}h`;
}

/**
 * Computes dynamic period KPIs over a filtered set of trainings.
 * Scheduled trainings without recorded attendance are strictly excluded from attendance_rate.
 */
export function computeTrainingsSummary(
  trainings: TrainingSessionWithDetails[]
): TrainingsPeriodSummary {
  const total_trainings = trainings.length;
  let completed_trainings = 0;
  let scheduled_trainings = 0;
  let cancelled_trainings = 0;

  let activeDurationSum = 0;
  let activeDurationCount = 0;
  let allDurationSum = 0;
  let knownDurations = 0;

  let total_present = 0;
  let total_absent = 0;
  let total_recorded = 0;

  let attRatePresentSum = 0;
  let attRateRecordedSum = 0;

  for (const tr of trainings) {
    if (tr.status === TrainingStatus.COMPLETED) completed_trainings += 1;
    else if (tr.status === TrainingStatus.SCHEDULED) scheduled_trainings += 1;
    else if (tr.status === TrainingStatus.CANCELLED) cancelled_trainings += 1;

    const dur =
      typeof tr.duration_minutes === 'number'
        ? tr.duration_minutes
        : computeTrainingDurationMinutes(tr.start_time, tr.end_time);

    if (dur !== null) {
      knownDurations++;
      allDurationSum += dur;
      if (tr.status !== TrainingStatus.CANCELLED) {
        activeDurationSum += dur;
        activeDurationCount++;
      }
    }

    const sum = tr.attendance_summary;
    const presentForSession = sum.present + sum.late;
    const absentForSession = sum.absent + sum.excused;

    total_present += presentForSession;
    total_absent += absentForSession;
    total_recorded += sum.recorded;

    // Exclude scheduled trainings without recorded attendance (and any 0-recorded session)
    const isUnrecordedScheduled =
      tr.status === TrainingStatus.SCHEDULED && sum.recorded === 0;
    if (!isUnrecordedScheduled && sum.recorded > 0) {
      attRatePresentSum += presentForSession;
      attRateRecordedSum += sum.recorded;
    }
  }

  const useAllForDuration = cancelled_trainings === total_trainings;
  const avgDenom = useAllForDuration ? knownDurations : activeDurationCount;
  const total_duration_minutes = avgDenom ? (useAllForDuration ? allDurationSum : activeDurationSum) : null;
  const avg_duration_minutes =
    total_duration_minutes === null ? null : Math.round(total_duration_minutes / avgDenom);

  const attendance_rate =
    percentage(attRatePresentSum, attRateRecordedSum);

  return {
    total_trainings,
    completed_trainings,
    scheduled_trainings,
    cancelled_trainings,
    total_duration_minutes,
    avg_duration_minutes,
    total_present,
    total_absent,
    total_recorded,
    attendance_rate,
  };
}
