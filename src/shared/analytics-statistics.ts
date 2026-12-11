import { abilityMean } from './periodic-evaluation.ts';
import { abilityFields } from './scoring.ts';
import type { AbilityRatings, SemesterKind } from './semester.ts';
import type { AnalyticsOverview } from './types.ts';
import type { AnalyticsDateRange } from './analytics.ts';

export const statisticalAxes = ['attendance', 'discipline', 'minutes', 'overall', ...abilityFields] as const;
export type StatisticalAxis = typeof statisticalAxes[number];
export interface StatisticsSelection {
  semester: SemesterKind;
  source: 'periodic' | 'final';
}
export interface StatisticalPlayer {
  id: string;
  name: string;
  sortName?: string;
  baseline: AbilityRatings | null;
  followUp: AbilityRatings | null;
  baselineDate: string | null;
  followUpDate: string | null;
  attendance: number | null;
  knownTrainings: number;
  expectedTrainings: number | null;
  coverage: number | null;
  discipline: number | null;
  disciplineCount: number;
  minutes: number | null;
  minutesCount: number;
  appearances: number;
}
export interface AnalyticsStatistics extends StatisticsSelection {
  players: StatisticalPlayer[];
  period: AnalyticsDateRange;
}
export type Exclusion = 'noBaseline' | 'noFollowUp' | 'notComparable' | 'fewTrainings' | 'lowCoverage' | 'noDiscipline' | 'noMinutes';

export function metricValue(player: StatisticalPlayer, axis: StatisticalAxis): number | null {
  if (!player.baseline || !player.followUp || !player.baselineDate || !player.followUpDate || player.baselineDate >= player.followUpDate) return null;
  if (axis === 'attendance') return player.knownTrainings >= 8 && (player.coverage === null || player.coverage >= 80) ? player.attendance : null;
  if (axis === 'discipline' || axis === 'minutes') return player[axis];
  if (axis === 'overall') return abilityMean(player.followUp) - abilityMean(player.baseline);
  return player.followUp[axis] - player.baseline[axis];
}

function averageRanks(values: number[]) {
  const sorted = values.map((value, index) => ({ index, value })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end].value === sorted[start].value) end++;
    const rank = (start + 1 + end) / 2;
    for (let i = start; i < end; i++) ranks[sorted[i].index] = rank;
    start = end;
  }
  return ranks;
}

export type Pair = readonly [number, number];
export function spearman(pairs: readonly Pair[]): number | null {
  if (pairs.length < 2) return null;
  const x = averageRanks(pairs.map((pair) => pair[0]));
  const y = averageRanks(pairs.map((pair) => pair[1]));
  const center = (pairs.length + 1) / 2;
  let numerator = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - center;
    const dy = y[i] - center;
    numerator += dx * dy;
    xx += dx * dx;
    yy += dy * dy;
  }
  return xx && yy ? Math.max(-1, Math.min(1, numerator / Math.sqrt(xx * yy))) : null;
}

function quantile(sorted: number[], p: number) {
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

export function bootstrapSpearman(pairs: readonly Pair[], repetitions = 600): Pair | null {
  if (pairs.length < 30 || pairs.length > 2000 || repetitions < 200) return null;
  const count = Math.min(1000, Math.floor(repetitions));
  let seed = 0x7d34b9a1;
  const sampleIndex = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return Math.floor((seed >>> 0) * pairs.length / 2 ** 32);
  };
  const draws: number[] = [];
  for (let iteration = 0; iteration < count; iteration++) {
    const estimate = spearman(Array.from({ length: pairs.length }, () => pairs[sampleIndex()]));
    if (estimate !== null) draws.push(estimate);
  }
  if (draws.length < count * 0.95) return null;
  draws.sort((a, b) => a - b);
  const lower = quantile(draws, 0.025);
  const upper = quantile(draws, 0.975);
  return upper - lower > 1e-10 ? [lower, upper] : null;
}

export function correlation(players: StatisticalPlayer[], x: StatisticalAxis, y: StatisticalAxis, interval = false) {
  const points: { id: string; name: string; x: number; y: number; recordedOnly: boolean }[] = [];
  const exclusions: Partial<Record<Exclusion, number>> = {};
  const usesAttendance = x === 'attendance' || y === 'attendance';
  for (const player of players) {
    const a = metricValue(player, x);
    const b = metricValue(player, y);
    const reasons: Exclusion[] = [];
    if (!player.baseline) reasons.push('noBaseline');
    if (!player.followUp) reasons.push('noFollowUp');
    if (player.baseline && player.followUp && (!player.baselineDate || !player.followUpDate ||
      player.baselineDate >= player.followUpDate)) reasons.push('notComparable');
    if (!reasons.length && (a === null || b === null)) {
      if (usesAttendance && player.knownTrainings < 8) reasons.push('fewTrainings');
      if (usesAttendance && player.coverage !== null && player.coverage < 80) reasons.push('lowCoverage');
      if ((x === 'discipline' || y === 'discipline') && player.discipline === null) reasons.push('noDiscipline');
      if ((x === 'minutes' || y === 'minutes') && player.minutes === null) reasons.push('noMinutes');
    }
    for (const reason of reasons) exclusions[reason] = (exclusions[reason] ?? 0) + 1;
    if (a !== null && b !== null) points.push({ id: player.id, name: player.name, x: a, y: b, recordedOnly: usesAttendance && player.coverage === null });
  }
  const pairs = points.map(({ x: a, y: b }) => [a, b] as const);
  const coefficient = pairs.length >= 10 ? spearman(pairs) : null;
  const included = points.length;
  return { points, included, available: players.length, excluded: players.length - included, exclusions,
    coefficient, small: included >= 10 && included < 30,
    coverage: players.length ? 100 * included / players.length : null,
    recordedOnly: points.filter((point) => point.recordedOnly).length,
    confidence: interval && coefficient !== null && x !== y ? bootstrapSpearman(pairs) : null };
}

export function describe(values: (number | null)[]) {
  const sorted = values.filter((value): value is number => value !== null && Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  return { count: sorted.length, mean, median: quantile(sorted, 0.5), min: sorted[0], max: sorted.at(-1)!,
    sd: sorted.length < 2 ? null : Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (sorted.length - 1)),
    q1, q3, iqr: q3 - q1 };
}

export interface AnalyticsInsight {
  key: string;
  from?: string;
  to?: string;
  count: number;
  values: number[];
}

export function analyticsInsights(overview: AnalyticsOverview, statistics: AnalyticsStatistics | null, today: string): AnalyticsInsight[] {
  const { dashboard, development_goals } = overview.details;
  const trend = dashboard.trend;
  const window = { from: dashboard.period.dateFrom, to: dashboard.period.dateTo };
  const insights: AnalyticsInsight[] = [];
  for (const [key, countKey, limit, threshold] of [
    ['sport', 'sportCount', 5, 0.5], ['attendance', 'known', 8, 10], ['discipline', 'disciplineCount', 5, 10],
  ] as const) {
    const available = trend.filter((item) => item[key] !== null && item[countKey] > 0);
    const middle = Math.floor(available.length / 2);
    const halves = [available.slice(0, middle), available.slice(middle)];
    const counts = halves.map((half) => half.reduce((sum, item) => sum + item[countKey], 0));
    if (halves.some((half) => half.length < 2) || counts.some((n) => n < limit)) continue;
    const values = halves.map((half, index) => half.reduce((sum, item) => sum + item[key]! * item[countKey], 0) / counts[index]);
    if (Math.abs(values[1] - values[0]) >= threshold) insights.push({ key, from: available[0].date, to: available.at(-1)!.date,
      count: counts[0] + counts[1], values: [...values, ...counts] });
  }
  const discipline = Object.values(dashboard.disciplines);
  const pairs = discipline.reduce((sum, item) => sum + item.paired, 0);
  const deduction = discipline.reduce((sum, item) => sum + (item.deduction ?? 0) * item.paired, 0) / pairs;
  if (pairs >= 5 && deduction >= 0.5) insights.push({ key: 'deduction', ...window, count: pairs, values: [deduction] });
  const expected = overview.details.attendance_quality.explicitly_expected;
  const coverage = overview.details.attendance_quality.explicit_coverage;
  if (expected !== null && expected >= 8 && coverage !== null && coverage < 80)
    insights.push({ key: 'coverage', ...window, count: expected, values: [overview.details.attendance_quality.explicitly_expected_recorded, coverage] });
  const overdue = development_goals.filter((goal) => goal.status !== 'achieved' && goal.target_date && goal.target_date < today);
  if (overdue.length) insights.push({ key: 'overdue', from: overdue.map((item) => item.target_date).sort()[0],
    to: today, count: development_goals.length, values: [overdue.length] });
  if (statistics?.players.length) {
    const statsWindow = { from: statistics.period.dateFrom, to: statistics.period.dateTo };
    const missingBaseline = statistics.players.filter((player) => !player.baseline).length;
    const missingFollowUp = statistics.players.filter((player) => !player.followUp).length;
    if (missingBaseline) insights.push({ key: 'baseline', ...statsWindow, count: statistics.players.length, values: [missingBaseline] });
    if (missingFollowUp) insights.push({ key: 'followUp', ...statsWindow, count: statistics.players.length, values: [missingFollowUp] });
    const abilities = abilityFields.map((key) => ({ key, stats: describe(statistics.players.map((player) => metricValue(player, key))) }));
    const comparable = abilities.flatMap(({ key, stats }, index) => stats && stats.count >= 5 ? [{ key, index, stats }] : []);
    for (const item of comparable) if (Math.abs(item.stats.mean) >= 0.5)
      insights.push({ key: item.key, ...statsWindow, count: item.stats.count, values: [item.stats.mean] });
    const sorted = comparable.sort((a, b) => a.stats.mean - b.stats.mean);
    if (sorted.length > 1 && sorted.at(-1)!.stats.mean - sorted[0].stats.mean >= 0.5)
      insights.push({ key: 'range', ...statsWindow, count: sorted[0].stats.count,
        values: [sorted[0].index, sorted[0].stats.mean, sorted.at(-1)!.index, sorted.at(-1)!.stats.mean] });
  }
  return insights;
}

export function histogram(values: readonly number[]) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) return [];
  let minimum = valid[0];
  let maximum = valid[0];
  for (const value of valid) {
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  if (minimum === maximum) return [{ lower: minimum, upper: maximum, count: valid.length }];
  const count = Math.min(10, Math.ceil(Math.sqrt(valid.length)));
  const boundaries = [minimum, ...Array.from({ length: count - 1 }, (_, index) =>
    minimum + (maximum - minimum) * (index + 1) / count), maximum];
  const bins = boundaries.slice(1).map((upper, index) => ({ lower: boundaries[index], upper, count: 0 }));
  for (const value of valid) {
    const index = bins.findIndex(({ upper }) => value < upper);
    bins[index < 0 ? bins.length - 1 : index].count++;
  }
  return bins;
}
