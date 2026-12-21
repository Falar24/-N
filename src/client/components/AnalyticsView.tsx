import { ReportHeading } from './ReportDocumentView.tsx';
import { reportPageStyle } from '../lib/report-output.ts';
import { defaultReportLayout } from '../../shared/reports.ts';
import { formatMeasure, formatProgress, progressMethod } from '../../shared/analytics-format.ts';
import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import { AnalyticsStatisticsView } from './AnalyticsStatisticsView.tsx';
import type { AnalyticsStatistics, StatisticsSelection } from '../../shared/analytics-statistics.ts';
import { printAllAnalyticsRows, subscribeAnalyticsPrint } from '../lib/analytics-print.ts';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BarChart3 } from 'lucide-react';
import type { AnalyticsDashboard } from '../../shared/analytics.ts';
import type { SeasonSemester, SemesterKind } from '../../shared/semester.ts';
import { formatIsoDate, getPeriodDateRange, getTodayInZagreb } from '../../shared/training-dates.ts';
import { EvaluationRemarkCode, type TrainingPeriodType, type AnalyticsOverview, type CategoryWithDetails, type Season } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { analyticsPlayerPage } from '../lib/analytics.ts';
import { apiRequest } from '../lib/api.ts';
import { AbilityAnalysis, AnalyticsComparisons, AnalyticsExportButtons, GoalAnalysis, PlayerAnalyticsProfile } from './AnalyticsAdvanced.tsx';
import { overviewExport, type AnalyticsCsvRow } from '../lib/analytics-export.ts';
import type { AnalyticsDateRange } from '../../shared/analytics.ts';
import { AnalyticsBars, AnalyticsTrend } from './AnalyticsCharts.tsx';

const views = ['overview', 'training', 'attendance', 'discipline', 'abilities', 'matches', 'development', 'comparisons', 'statistics'] as const;
type View = typeof views[number];
type Row = AnalyticsDashboard['rows'][number];
type Period = TrainingPeriodType | 'semester';
type Column = { key: keyof Row; label: string; unit?: string; coverage?: 'minutesCount' | 'goalsCount' | 'assistsCount' };
type Metric = { label: string; value: number | null; unit?: string; note?: string; target?: View; signed?: boolean };
const filterClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900';
const panelClass = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5';

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className={panelClass}><h3 className="mb-3 font-bold text-slate-900">{title}</h3>{children}</section>;
}

function Metrics({ items, go, language }: { items: Metric[]; language: 'hr' | 'en'; go?: (view: View) => void }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-4">
    {items.map(({ label, value, unit, note, target, signed }) => {
      const content = <><span className="block text-xs font-medium text-slate-600">{label}</span>
        <strong className="my-1 block text-xl tabular-nums text-slate-900 sm:text-2xl">{signed ? formatProgress(value, language) : formatMeasure(value, language, unit)}</strong>
        {note && <span className="block text-xs text-slate-500">{note}</span>}</>;
      return target && go
        ? <button className={`${panelClass} text-left hover:border-green-600 focus-visible:outline-green-700`} key={label} onClick={() => go(target)}>{content}</button>
        : <div className={panelClass} key={label}>{content}</div>;
    })}
  </div>;
}

function PlayerTable({ rows, columns, hr, openPlayer }: { rows: Row[]; columns: Column[]; hr: boolean; openPlayer: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: keyof Row; ascending: boolean }>({ key: 'name', ascending: true });
  const [page, setPage] = useState(0);
  const result = analyticsPlayerPage(rows, { query, ...sort, page, size: 10 });
  const allForPrint = useSyncExternalStore(subscribeAnalyticsPrint, printAllAnalyticsRows);
  const identity: Column[] = [{ label: hr ? 'Igrač' : 'Player', key: 'name' }, { label: hr ? 'Kategorija' : 'Category', key: 'category' }];
  return <>
    <label className="mb-3 block max-w-xs text-sm text-slate-700 print:hidden">{hr ? 'Pretraži igrače' : 'Search players'}
      <input type="search" className={filterClass} value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
    </label>
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-slate-700"><tr>
          {[...identity, ...columns].map(({ key, label }) => <th key={key} scope="col"
            aria-sort={sort.key !== key ? undefined : sort.ascending ? 'ascending' : 'descending'}>
            <button type="button" className="min-h-11 whitespace-nowrap px-3 text-left" onClick={() => {
              setSort({ key, ascending: sort.key === key ? !sort.ascending : true }); setPage(0);
            }}>{label} {sort.key === key ? sort.ascending ? '↑' : '↓' : ''}</button>
          </th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {(allForPrint ? result.allRows : result.rows).map((row) => <tr key={JSON.stringify([row.id, row.category_id])}>
            {[...identity, ...columns].map(({ key, unit, coverage }) => <td key={key} className="whitespace-nowrap px-3 py-2 tabular-nums">
              {key === 'name' ? <button className="min-h-11 text-left underline" onClick={() => openPlayer(row.id)}>{row.name}</button>
                : typeof row[key] === 'string' ? row[key] : formatMeasure(row[key] as number | null, hr ? 'hr' : 'en', unit)}
              {key === 'category' && <span className="block text-xs text-slate-500">{row.season}</span>}
              {coverage && row[key] !== null && <span className="block text-xs text-slate-500">{row[coverage]}/{(row.regular ?? 0) + (row.tournament ?? 0)}</span>}
            </td>)}
          </tr>)}
        </tbody>
      </table>
    </div>
    {!result.count && <p className="mt-3 text-sm text-slate-500">{hr ? 'Nema podataka za odabrane filtre.' : 'No data for the selected filters.'}</p>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600 print:hidden">
      <span>{hr ? 'Redaka' : 'Rows'} {result.count} · {result.page + 1}/{result.pages}</span>
      <div className="flex gap-2">
        <button type="button" className="min-h-11 rounded-lg border px-3 disabled:opacity-40" disabled={!result.page} onClick={() => setPage(result.page - 1)}>{hr ? 'Prethodna' : 'Previous'}</button>
        <button type="button" className="min-h-11 rounded-lg border px-3 disabled:opacity-40" disabled={result.page + 1 >= result.pages} onClick={() => setPage(result.page + 1)}>{hr ? 'Sljedeća' : 'Next'}</button>
      </div>
    </div>
  </>;
}

export function AnalyticsView({ context }: { context?: NavigationContext } = {}) {
  const { token, clearSession, language, t, school, user } = useAuth();
  const hr = language === 'hr';
  const l = (croatian: string, english: string) => hr ? croatian : english;
  const labels = {
    overview: l('Pregled', 'Overview'), training: l('Treninzi', 'Training'), attendance: l('Prisutnost', 'Attendance'),
    discipline: l('Disciplina', 'Discipline'), abilities: l('Sposobnosti', 'Abilities'), matches: l('Utakmice i turniri', 'Matches and tournaments'),
    development: l('Razvoj', 'Development'), comparisons: l('Usporedbe', 'Comparisons'), statistics: l('Napredna analitika', 'Advanced analytics'),
  };
  const empty = l('Nema podataka za odabrane filtre.', 'No data for the selected filters.');
  const samples = l('Zapisa', 'Records');
  const rate = l('Stopa prisutnosti', 'Attendance rate');
  const sport = l('Sportska ocjena', 'Sports rating');
  const final = l('Konačna ocjena', 'Final rating');
  const discipline = l('Disciplinska ocjena', 'Discipline rating');
  const totalDuration = l('Ukupno trajanje treninga', 'Total training duration');
  const avgDuration = l('Prosječno trajanje treninga', 'Average training duration');
  const heldLabel = l('Održani treninzi', 'Completed sessions');
  const regularLabel = l('Redovne utakmice', 'Regular matches');
  const fixturesLabel = l('Turnirske utakmice', 'Tournament matches');
  const tournamentsLabel = l('Turniri', 'Tournaments');
  const present = l('Prisutni', 'Present');
  const late = l('Kašnjenja', 'Late arrivals');
  const excused = l('Opravdani izostanci', 'Excused absences');
  const absent = l('Neopravdani izostanci', 'Unexcused absences');
  const unknown = l('Nepoznati statusi', 'Unknown statuses');
  const format = (value: number | null) => formatMeasure(value, language);
  const dateFormat = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'Europe/Zagreb' });
  const calendarDate = (value?: string | null) => value ? dateFormat.format(new Date(`${value}T12:00:00Z`)) : '—';
  const coverage = l('Pokrivenost evidencije', 'Record coverage');
  const goals = l('Golovi', 'Goals');
  const assists = l('Asistencije', 'Assists');
  const minutes = l('Minute', 'Minutes');
  const [meta, setMeta] = useState<{ seasons: Season[]; categories: CategoryWithDetails[] }>();
  const [semesters, setSemesters] = useState<{ season: string; values: SeasonSemester[] }>();
  const [result, setResult] = useState<AnalyticsOverview>();
  const [options, setOptions] = useState<AnalyticsDashboard['players']>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('overview');
  const [event, setEvent] = useState<'training' | 'match' | 'tournament'>('training');
  const [season, setSeason] = useState(context?.seasonId ?? '');
  const [category, setCategory] = useState(context?.categoryId ?? '');
  const [player, setPlayer] = useState('');
  const [profile, setProfile] = useState<{ previous: string } | null>(null);
  const openPlayer = (id: string) => {
    if (!profile) setProfile({ previous: player });
    setResult(undefined);
    if (player === id && result) setResult(result);
    setPlayer(id);
  };
  const closeProfile = () => {
    if (profile && player !== profile.previous) {
      setResult(undefined);
      setPlayer(profile.previous);
    }
    setProfile(null);
  };
  const loadAnalytics = useCallback(async (filters: AnalyticsDateRange & { seasonId?: string; categoryId?: string; playerId?: string }) => {
    const params = new URLSearchParams();
    for (const key of ['seasonId', 'categoryId', 'playerId', 'dateFrom', 'dateTo'] as const) {
      const value = filters[key];
      if (value) params.set(key, value);
    }
    const response = await apiRequest<{ analytics: AnalyticsOverview }>(`/api/analytics?${params}`, { token, onUnauthorized: clearSession });
    return response.analytics;
  }, [token, clearSession]);
  const loadSemesters = useCallback(async (id: string) =>
    (await apiRequest<{ semesters: SeasonSemester[] }>(`/api/seasons/${id}/semesters`, { token, onUnauthorized: clearSession })).semesters,
  [token, clearSession]);
  const [period, setPeriod] = useState<Period>(context?.range ? 'custom' : 'all');
  const [date, setDate] = useState(getTodayInZagreb);
  const [year, setYear] = useState(Number(getTodayInZagreb().slice(0, 4)));
  const [interval, setInterval] = useState(1);
  const [semesterKind, setSemesterKind] = useState<SemesterKind>('autumn');
  const [from, setFrom] = useState(context?.range?.from ?? '');
  const [to, setTo] = useState(context?.range?.to ?? '');
  const [initialDate] = useState(getTodayInZagreb);

  useEffect(() => {
    let live = true;
    Promise.all([
      apiRequest<{ seasons: Season[] }>('/api/seasons', { token, onUnauthorized: clearSession }),
      apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', { token, onUnauthorized: clearSession }),
    ]).then(([seasons, categories]) => {
      if (!live) return;
      setSeason((selected) => selected || seasons.seasons.find((item) => item.is_current)?.id || '');
      setMeta({ seasons: seasons.seasons, categories: categories.categories });
    }).catch((failure: Error) => { if (live) { setError(failure.message); setLoading(false); } });
    return () => { live = false; };
  }, [token, clearSession]);

  useEffect(() => {
    if (period !== 'semester' || !season) return;
    let live = true;
    apiRequest<{ semesters: SeasonSemester[] }>(`/api/seasons/${season}/semesters`, { token, onUnauthorized: clearSession })
      .then(({ semesters: values }) => { if (live) setSemesters({ season, values }); })
      .catch(() => { if (live) setSemesters({ season, values: [] }); });
    return () => { live = false; };
  }, [token, clearSession, season, period]);

  const selectedSemester = semesters?.season === season ? semesters.values.find((item) => item.kind === semesterKind) : undefined;
  const anchor = period === 'week' ? date : period === 'quarter' ? formatIsoDate(year, (interval - 1) * 3 + 1, 1)
    : period === 'half_year' ? formatIsoDate(year, interval === 1 ? 1 : 7, 1) : formatIsoDate(year, interval, 1);
  const range = useMemo(() => period === 'semester'
    ? { dateFrom: selectedSemester?.start_date, dateTo: selectedSemester?.end_date }
    : getPeriodDateRange(period, anchor, { seasons: meta?.seasons, selectedSeasonId: season, customFrom: from, customTo: to }),
  [period, anchor, meta, season, from, to, selectedSemester]);
  const unavailable = Boolean(meta && context && (
    (season && !meta.seasons.some((item) => item.id === season)) ||
    (category && !meta.categories.some((item) => item.id === category && (!season || item.season_id === season)))
  ));
  const invalid = unavailable || (period === 'custom' && (!from || !to || from > to)) ||
    (period === 'semester' && !selectedSemester) || (period === 'season' && !season) ||
    (period === 'week' && !date) || (['month', 'quarter', 'half_year', 'year'].includes(period) && (year < 1900 || year > 9999));

  useEffect(() => {
    if (!meta || invalid) return;
    let live = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (season) params.set('seasonId', season);
    if (category) params.set('categoryId', category);
    if (player) params.set('playerId', player);
    if (range.dateFrom) params.set('dateFrom', range.dateFrom);
    if (range.dateTo) params.set('dateTo', range.dateTo);
    apiRequest<{ analytics: AnalyticsOverview }>(`/api/analytics?${params}`, { token, onUnauthorized: clearSession })
      .then(({ analytics }) => { if (live) { setResult(analytics); setOptions(analytics.details.dashboard.players); } })
      .catch((failure: Error) => { if (live) { setError(failure.message); setResult(undefined); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [meta, token, clearSession, season, category, player, range.dateFrom, range.dateTo, invalid]);

  const periodOptions: [Period, string][] = [
    ['all', l('Svi dostupni podaci', 'All available data')], ['week', l('Tjedan', 'Week')], ['month', l('Mjesec', 'Month')],
    ['quarter', l('Kvartal', 'Quarter')], ['semester', l('Sportska polusezona', 'Sporting half-season')],
    ['half_year', l('Kalendarsko polugodište', 'Calendar half-year')], ['year', l('Kalendarska godina', 'Calendar year')],
    ['season', l('Cijela natjecateljska sezona', 'Full competition season')], ['custom', l('Datumski raspon', 'Custom range')],
  ];
  const datePeriod = !invalid && !loading && result ? result.details.dashboard.period : range;
  const tab = (next: View) => { if (profile) closeProfile(); setView(next); };
  const filterRows: AnalyticsCsvRow[] = [
    [l('Sezona', 'Season'), meta?.seasons.find((item) => item.id === season)?.name ?? l('Sve', 'All')],
    [l('Kategorija', 'Category'), meta?.categories.find((item) => item.id === category)?.name ?? l('Sve', 'All')],
    [l('Igrač', 'Player'), options.find((item) => item.id === player)?.name ?? l('Svi', 'All')],
    [l('Razdoblje', 'Period'), datePeriod.dateFrom ?? null, datePeriod.dateTo ?? null, 'Europe/Zagreb'],
  ];
  const filters = <div className={`${panelClass} grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 print:hidden`}>
    <label className="text-sm">{l('Sezona', 'Season')}<select className={filterClass} value={season} onChange={(e) => { setSeason(e.target.value); setCategory(''); setPlayer(''); setProfile(null); setOptions([]); }}>
      <option value="">{l('Sve sezone', 'All seasons')}</option>{meta?.seasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label className="text-sm">{l('Kategorija', 'Category')}<select className={filterClass} value={category} onChange={(e) => { setCategory(e.target.value); setPlayer(''); setProfile(null); setOptions([]); }}>
      <option value="">{l('Sve kategorije', 'All categories')}</option>{meta?.categories.filter((item) => !season || item.season_id === season).map((item) =>
        <option key={item.id} value={item.id}>{item.name}{!season && item.season_name ? ` · ${item.season_name}` : ''}</option>)}
    </select></label>
    <label className="text-sm">{l('Igrač', 'Player')}<select className={filterClass} value={player} onChange={(e) => { setPlayer(e.target.value); setProfile(null); }}>
      <option value="">{l('Svi igrači', 'All players')}</option>{options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label className="text-sm">{l('Razdoblje', 'Period')}<select className={filterClass} value={period} onChange={(e) => {
      const next = e.target.value as Period;
      setPeriod(next); setInterval(next === 'month' ? Number(initialDate.slice(5, 7)) : 1);
    }}>{periodOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    {period === 'week' && <label className="text-sm">{l('Datum u tjednu', 'Date in week')}<input type="date" className={filterClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>}
    {['month', 'quarter', 'half_year', 'year'].includes(period) && <label className="text-sm">{l('Godina', 'Year')}<input className={filterClass} type="number" min="1900" max="9999" value={year || ''} onChange={(e) => setYear(Number(e.target.value))} /></label>}
    {['month', 'quarter', 'half_year'].includes(period) && <label className="text-sm">{periodOptions.find(([key]) => key === period)?.[1]}
      <select className={filterClass} value={interval} onChange={(e) => setInterval(Number(e.target.value))}>
        {Array.from({ length: period === 'month' ? 12 : period === 'quarter' ? 4 : 2 }, (_, index) => <option key={index} value={index + 1}>
          {period === 'month' ? new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, index, 1))) : index + 1}
        </option>)}
      </select>
    </label>}
    {period === 'semester' && <label className="text-sm">{l('Polusezona', 'Sporting half-season')}<select className={filterClass} value={semesterKind} onChange={(e) => setSemesterKind(e.target.value as SemesterKind)}>
      <option value="autumn">{l('Jesenska', 'Autumn')}</option><option value="spring">{l('Proljetna', 'Spring')}</option>
    </select></label>}
    {period === 'custom' && <><label className="text-sm">{l('Od', 'From')}<input className={filterClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="text-sm">{l('Do', 'To')}<input className={filterClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></>}
    <p className="self-end text-sm text-slate-600 sm:col-span-2" aria-live="polite">
      {invalid ? period === 'semester' ? l('Odaberite sezonu s postavljenom sportskom polusezonom.', 'Select a season with a configured sporting half-season.')
        : period === 'season' ? l('Odaberite natjecateljsku sezonu.', 'Select a competition season.') : l('Odaberite valjano razdoblje.', 'Select a valid period.')
        : `${calendarDate(datePeriod.dateFrom)} → ${calendarDate(datePeriod.dateTo)} · Europe/Zagreb`}
    </p>
  </div>;

  const loadStatistics = useCallback(async (selection: StatisticsSelection) => {
    const params = new URLSearchParams({ statSemester: selection.semester, statSource: selection.source, seasonId: season });
    if (category) params.set('categoryId', category);
    if (player) params.set('playerId', player);
    if (range.dateFrom) params.set('dateFrom', range.dateFrom);
    if (range.dateTo) params.set('dateTo', range.dateTo);
    return (await apiRequest<{ statistics: AnalyticsStatistics }>(`/api/analytics?${params}`, { token, onUnauthorized: clearSession })).statistics;
  }, [season, category, player, range.dateFrom, range.dateTo, token, clearSession]);

  function content(analytics: AnalyticsOverview) {
    const { details, summary, attendance_breakdown: att } = analytics;
    const { dashboard: data, scoring, training, attendance_quality: quality } = details;
    const pair = (count: number, denominator: number) => `${samples} ${format(count)}/${format(denominator)}`;
    const scored = (key: 'sport' | 'final' | 'discipline') =>
      ({ value: data.scores[key], note: `${samples} ${format(data.scores[`${key}Count`])}` });
    const trends = data.trend.filter((item) => view !== 'training' || item.held > 0);
    const series = (label: string, key: 'sport' | 'final' | 'discipline' | 'attendance' | 'trainingSport' | 'trainingFinal', count: 'sportCount' | 'finalCount' | 'disciplineCount' | 'known' | 'trainingSportCount' | 'trainingFinalCount') =>
      ({ label, values: trends.map((item) => item[key]), counts: trends.map((item) => item[count]) });
    const trend = (title: string, items: ReturnType<typeof series>[], limit: number, unit: string) =>
      <Panel title={title}><AnalyticsTrend labels={trends.map((item) => item.date)} series={items} limit={limit} unit={unit} empty={empty} samples={samples} language={language} /></Panel>;
    const durations = [
      { label: totalDuration, value: training.total_minutes, unit: ' min', note: pair(training.known_duration_count, training.completed) },
      { label: avgDuration, value: training.average_minutes, unit: ' min', note: pair(training.known_duration_count, training.completed) },
    ];
    const rateMetric = { label: rate, value: summary.attendance_rate, unit: '%', note: pair(att.present + att.late, quality.known) };
    const coverageMetric = { label: coverage, value: quality.explicit_coverage, unit: '%',
      note: quality.explicitly_expected === null ? l('Nema potvrđenog nazivnika', 'No confirmed denominator')
        : pair(quality.explicitly_expected_recorded, quality.explicitly_expected) };
    const scoreTrend = view === 'training'
      ? trend(l('Ocjene treninga (1–10)', 'Training ratings (1–10)'), [series(sport, 'trainingSport', 'trainingSportCount'), series(final, 'trainingFinal', 'trainingFinalCount')], 10, '')
      : trend(l('Ocjene kroz vrijeme (1–10)', 'Ratings over time (1–10)'), [series(sport, 'sport', 'sportCount'), series(final, 'final', 'finalCount')], 10, '');
    const attendanceTrend = trend(l('Prisutnost kroz vrijeme (%)', 'Attendance over time (%)'), [series(rate, 'attendance', 'known')], 100, '%');
    const kpis: Metric[] = [
      { label: l('Aktivni igrači', 'Active players'), value: summary.active_players, note: pair(summary.active_players, summary.total_players), target: 'attendance' },
      { label: heldLabel, value: training.completed, note: pair(training.completed, summary.training_count), target: 'training' },
      ...durations.map((item) => ({ ...item, target: 'training' as const })),
      { ...rateMetric, target: 'attendance' }, { ...coverageMetric, target: 'attendance' },
      { label: sport, ...scored('sport'), unit: ' / 10', target: 'training' },
      { label: discipline, ...scored('discipline'), unit: '%', target: 'discipline' },
      { label: final, ...scored('final'), unit: ' / 10', target: 'discipline' },
      { label: regularLabel, value: details.matches.regular.fixtures, note: `${l('Poznati rezultati', 'Known results')} ${details.matches.regular.known_results}`, target: 'matches' },
      { label: tournamentsLabel, value: details.tournaments.length, target: 'matches' },
      { label: l('Napredak prema početnoj evaluaciji', 'Progress from baseline'), value: data.progression.average, signed: true,
        note: `${progressMethod(language)} ${l('Usporedivi igrači', 'Comparable players')} · ${format(data.progression.players)}`, target: 'abilities' },
    ];
    if (view === 'overview') return <><Metrics language={language} items={kpis} go={tab} /><div className="grid gap-3 lg:grid-cols-2">
      {scoreTrend}{trend(l('Disciplina kroz vrijeme (%)', 'Discipline over time (%)'), [series(discipline, 'discipline', 'disciplineCount')], 100, '%')}{attendanceTrend}
    </div></>;
    if (view === 'training') {
      const focus = Object.fromEntries([
        ['technical', l('Tehnika', 'Technical')], ['tactical', l('Taktika', 'Tactical')], ['conditioning', l('Kondicijska priprema', 'Conditioning')],
        ['mental', l('Mentalna priprema', 'Mental')], ['match_prep', l('Priprema za utakmicu', 'Match preparation')],
        ['recovery', l('Oporavak', 'Recovery')], ['unknown', l('Nepoznato', 'Unknown')], ['mixed', l('Kombinirano', 'Mixed')],
      ]);
      const months = new Map<string, number>();
      for (const point of data.trend) if (point.held) months.set(point.date.slice(0, 7), (months.get(point.date.slice(0, 7)) ?? 0) + point.held);
      return <><Metrics language={language} items={[
        { label: l('Planirani treninzi', 'Scheduled sessions'), value: training.scheduled }, { label: heldLabel, value: training.completed },
        { label: l('Otkazani treninzi', 'Cancelled sessions'), value: training.cancelled }, ...durations,
        { label: sport, value: scoring.training.sport, unit: ' / 10', note: `${samples} ${scoring.training.sport_count}` },
        { label: final, value: scoring.training.final, unit: ' / 10', note: `${samples} ${scoring.training.final_count}` },
        { label: l('Potvrđene sportske ocjene', 'Confirmed sporting ratings'), value: scoring.training.sport_count },
      ]} /><div className="grid gap-3 lg:grid-cols-2">
        <Panel title={l('Održani treninzi po mjesecima', 'Completed sessions by month')}><AnalyticsBars language={language} values={[...months].map(([label, count]) => ({ label, count }))} empty={empty} /></Panel>
        <Panel title={l('Vrsta treninga', 'Training focus')}><AnalyticsBars language={language} values={data.focus.map(({ key, count }) => ({ label: focus[key] ?? key, count }))} empty={empty} segmented />
          {data.topics.length > 0 && <details className="mt-4"><summary className="cursor-pointer py-2 text-sm font-medium">{l('Teme prema spremljenim naslovima', 'Topics by recorded training title')}</summary>
            <AnalyticsBars language={language} values={data.topics.map(({ key, count }) => ({ label: key, count }))} empty={empty} />
          </details>}
        </Panel>
      </div>{scoreTrend}</>;
    }
    if (view === 'attendance') {
      const distribution = [{ label: present, count: att.present }, { label: late, count: att.late }, { label: excused, count: att.excused },
        { label: absent, count: quality.unexcused_absences }, { label: l('Neklasificirani izostanci', 'Unclassified absences'), count: quality.unclassified_absences },
        { label: unknown, count: quality.unknown }];
      const reasons = { illness: l('Bolest', 'Illness'), injury: l('Ozljeda', 'Injury'), school_obligations: l('Škola', 'School'),
        family: l('Obitelj', 'Family'), approved: l('Odobreni izostanak', 'Approved absence'), other: l('Ostalo', 'Other') };
      return <><Metrics language={language} items={[rateMetric, coverageMetric, ...distribution.map(({ label, count }) => ({ label, value: count }))]} />
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title={l('Raspodjela prisutnosti', 'Attendance breakdown')}><AnalyticsBars language={language} values={distribution} empty={empty} segmented /></Panel>
          <Panel title={l('Evidentirani razlozi izostanka', 'Recorded absence reasons')}><AnalyticsBars language={language} values={Object.entries(data.absence_reasons).map(([key, count]) => ({ label: reasons[key as keyof typeof reasons] ?? key, count }))} empty={empty} /></Panel>
        </div>{attendanceTrend}
        <Panel title={l('Prisutnost igrača', 'Player attendance')}><PlayerTable hr={hr} rows={data.rows} openPlayer={openPlayer} columns={[
          { key: 'present', label: present }, { key: 'late', label: late }, { key: 'excused', label: excused }, { key: 'absent', label: absent },
          { key: 'unknown', label: unknown }, { key: 'attendance', label: rate, unit: '%' }, { key: 'coverage', label: coverage, unit: '%' },
        ]} /></Panel></>;
    }
    if (view === 'discipline') {
      const d = data.disciplines[event];
      const s = scoring[event];
      return <><label className="block max-w-xs px-1 text-sm">{l('Vrsta događaja', 'Event type')}
        <select className={filterClass} value={event} onChange={(e) => setEvent(e.target.value as typeof event)}>
          <option value="training">{labels.training}</option><option value="match">{regularLabel}</option><option value="tournament">{tournamentsLabel}</option>
        </select></label><Metrics language={language} items={[
          { label: l('Dolasci na vrijeme', 'On-time arrivals'), value: d.on_time },
          { label: l('Opravdana kašnjenja', 'Excused lateness'), value: d.late_excused },
          { label: l('Neopravdana kašnjenja', 'Unexcused lateness'), value: d.late_unexcused },
          { label: excused, value: d.absent_excused }, { label: absent, value: d.absent_unexcused },
          { label: l('Ukupno evidentirano kašnjenje', 'Total recorded lateness'), value: d.lateMinutes, unit: ' min', note: pair(d.durationCount, d.late_excused + d.late_unexcused) },
          { label: l('Prosječno evidentirano kašnjenje', 'Average recorded lateness'), value: d.averageLate, unit: ' min', note: pair(d.durationCount, d.late_excused + d.late_unexcused) },
          { label: discipline, value: s.discipline, unit: '%', note: `${samples} ${s.discipline_count}` },
          { label: final, value: s.final, unit: ' / 10', note: `${samples} ${s.final_count}` },
          { label: l('Prosječno umanjenje kod ocijenjenih događaja', 'Average deduction on rated events'), value: d.deduction, note: `${samples} ${d.paired}` },
        ]} /></>;
    }
    if (view === 'matches') {
      const matchPanel = (key: 'regular' | 'tournament', title: string) => {
        const item = details.matches[key];
        const stats = item.player_stats;
        const outcomes = [
          { label: l('Pobjede', 'Wins'), count: item.wins }, { label: l('Neriješeno', 'Draws'), count: item.draws },
          { label: l('Porazi', 'Losses'), count: item.losses },
        ];
        return <Panel title={title}><AnalyticsBars language={language} values={outcomes} empty={empty} segmented /><dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          {[
            [l('Utakmice s poznatim rezultatom', 'Matches with known results'), `${item.known_results}/${item.fixtures}`],
            [l('Postignuti golovi', 'Goals scored'), format(item.goals_for)], [l('Primljeni golovi', 'Goals conceded'), format(item.goals_against)],
            [l('Gol-razlika', 'Goal difference'), format(item.goals_for === null || item.goals_against === null ? null : item.goals_for - item.goals_against)],
            [l('Raspucavanja', 'Shootouts'), data.shootouts[key]], [l('Evidentirani nastupi', 'Recorded appearances'), item.appearances],
            ...([[minutes, stats.minutes_played], [goals, stats.goals], [assists, stats.assists]] as const).map(([label, stat]) =>
              [label, `${format(stat.total)} · ${pair(stat.count, item.appearances)}`]),
          ].map(([label, value]) => <div key={label}><dt className="text-slate-600">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl></Panel>;
      };
      return <><div className="grid gap-3 lg:grid-cols-2">{matchPanel('regular', regularLabel)}{details.matches.tournament.fixtures > 0 && matchPanel('tournament', fixturesLabel)}</div>
        <Metrics language={language} items={[
          { label: tournamentsLabel, value: details.tournaments.length },
          ...(['match', 'tournament'] as const).flatMap((key) => (['sport', 'final'] as const).map((metric) => ({
            label: `${metric === 'sport' ? sport : final} · ${key === 'match' ? regularLabel : tournamentsLabel}`,
            value: scoring[key][metric], unit: ' / 10', note: `${samples} ${scoring[key][`${metric}_count`]}`,
          }))),
        ]} />
        <Panel title={l('Plasmani na turnirima', 'Tournament placements')}>
          {!details.tournaments.length && <p className="text-sm text-slate-500">{empty}</p>}
          <ul className="divide-y divide-slate-100 text-sm">{details.tournaments.map((item) => <li className="flex justify-between gap-2 py-2" key={item.id}>
            <span>{item.name} · {calendarDate(item.start_date)}{item.start_date === item.end_date ? '' : ` → ${calendarDate(item.end_date)}`}</span><strong>{item.teams?.map(team => <div key={team.id}>{team.name} · {team.placement ?? '—'} · {l('Pozvani', 'Invited')} {team.invited} · {l('Nastupili', 'Played')} {team.played}</div>) ?? format(item.placement)}</strong>
          </li>)}</ul>
        </Panel>
        <Panel title={l('Učinak igrača', 'Player performance')}><PlayerTable hr={hr} rows={data.rows} openPlayer={openPlayer} columns={[
          { key: 'regular', label: regularLabel }, { key: 'tournament', label: fixturesLabel },
          { key: 'tournamentInvites', label: l('Pozivi na turnire', 'Tournament invitations') },
          { key: 'tournamentEventsPlayed', label: l('Nastupi na turnirima', 'Tournaments played') }, { key: 'minutes', label: minutes, coverage: 'minutesCount' },
          { key: 'goals', label: goals, coverage: 'goalsCount' }, { key: 'assists', label: assists, coverage: 'assistsCount' },
        ]} /></Panel></>;
    }
    if (view === 'abilities') {
      const sources = { general: l('Opća', 'General'), baseline: l('Početna', 'Baseline'), training: labels.training, match: regularLabel,
        tournament: tournamentsLabel, periodic: l('Periodična', 'Periodic'), final: l('Završna', 'Final'), extraordinary: l('Izvanredna', 'Extraordinary') };
      const abilities = [l('Tehničke', 'Technical'), l('Taktičke', 'Tactical'), l('Fizičke', 'Physical'), l('Mentalne', 'Mental')];
      const entries = Object.entries(details.evaluation_sources);
      return <><AbilityAnalysis result={analytics} hr={hr} openPlayer={openPlayer} filters={filterRows} /><Panel title={l('Potvrđene evaluacije prema izvoru (1–10)', 'Confirmed evaluations by source (1–10)')}>
        {!entries.length && <p className="text-sm text-slate-500">{empty}</p>}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
          {[l('Izvor', 'Source'), ...abilities, samples].map((label) => <th className="whitespace-nowrap px-2 py-2" key={label}>{label}</th>)}
        </tr></thead><tbody className="divide-y divide-slate-100">{entries.map(([key, item]) => <tr key={key}>
          <th className="whitespace-nowrap px-2 py-2 text-left">{sources[key as keyof typeof sources]}</th>
          {[item.abilities.technical_rating, item.abilities.tactical_rating, item.abilities.physical_rating, item.abilities.mental_rating, item.count]
            .map((value, index) => <td className="px-2 py-2" key={index}>{format(value)}</td>)}
        </tr>)}</tbody></table></div>
      </Panel><Panel title={t.analytics.remarksTitle}>
        <AnalyticsBars language={language} values={Object.values(EvaluationRemarkCode).map((code) => ({
          label: t.performance.remarks[code], count: analytics.remarks_summary.by_code[code],
        }))} empty={empty} />
        <p className="mt-3 text-sm text-slate-600">{t.analytics.netAdjustment} · {format(analytics.remarks_summary.net_adjustment_avg)}</p>
      </Panel></>;
    }
    if (view === 'development') return <><GoalAnalysis result={analytics} hr={hr} openPlayer={openPlayer} />
      <AbilityAnalysis result={analytics} hr={hr} openPlayer={openPlayer} filters={filterRows} /></>;
    if (view === 'statistics') return <AnalyticsStatisticsView overview={analytics} hr={hr} season={season}
      openPlayer={openPlayer} filters={filterRows} load={loadStatistics} />;
    return <AnalyticsComparisons result={analytics} categories={meta?.categories ?? []} seasons={meta?.seasons ?? []}
      season={season} category={category} player={player} range={{ dateFrom: range.dateFrom ?? undefined, dateTo: range.dateTo ?? undefined }} hr={hr} load={loadAnalytics}
      loadSemesters={loadSemesters} openPlayer={openPlayer} />;
  }

  return <div className="min-w-0 space-y-4 pb-8" data-analytics>
    <style>{`${reportPageStyle(defaultReportLayout, 'analytics')} @media print {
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
    }`}</style>
    <h2 className="print:hidden flex items-center gap-2 text-xl font-bold text-slate-900 sm:text-2xl"><BarChart3 className="text-green-700" size={23} />{l('Analitika', 'Analytics')}</h2>
    {filters}
    {unavailable && <DashboardContextNotice onClear={() => {
      setCategory(''); setSeason(meta?.seasons.find((item) => item.is_current)?.id ?? ''); setPeriod('all'); setResult(undefined);
    }} />}
    <nav aria-label={l('Cjeline analitike', 'Analytics sections')} className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1.5 print:hidden">
      {views.map((key) => <button key={key} type="button" aria-current={key === view ? 'page' : undefined} onClick={() => tab(key)}
        className={`min-h-11 rounded-lg px-3 text-sm font-medium ${key === view ? 'bg-green-700 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>{labels[key]}</button>)}
    </nav>
    <div className="space-y-4" aria-busy={loading && !invalid}>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {loading && !invalid && <p className="text-sm text-slate-500" role="status">{t.common.loading}</p>}
      {!invalid && !loading && result && <>
        <div className="report-document hidden print:block" data-analytics-print-heading>
          <ReportHeading school={school?.name ?? ''} title={l('Analitika', 'Analytics')}
            subtitle={view === 'statistics' ? undefined : labels[view]} logo={school?.logo} metadata={[
              ...filterRows.map(([label, ...values]): [string, string] => [String(label), values.map(value => {
                if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value ?? '—';
                return calendarDate(value);
              }).join(' · ')]),
              [l('Autor', 'Author'), user ? `${user.first_name} ${user.last_name}` : '—'],
              [l('Datum izrade', 'Prepared on'), new Intl.DateTimeFormat(language, {
                dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Zagreb',
              }).format(new Date())],
            ]} />
        </div>
        {profile ? <PlayerAnalyticsProfile result={result} hr={hr} close={closeProfile} openPlayer={openPlayer} filters={filterRows} />
          : <>{view !== 'comparisons' && view !== 'statistics' && <AnalyticsExportButtons hr={hr} rows={[...filterRows, ...overviewExport(result, view)]} />}
            {content(result)}</>}
      </>}
    </div>
  </div>;
}
