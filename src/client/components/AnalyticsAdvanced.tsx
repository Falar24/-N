import { formatMeasure, isReportPercentage } from '../../shared/analytics-format.ts';
import { printAnalytics } from '../lib/analytics-print.ts';
import React, { useEffect, useState } from 'react';
import { abilityFields } from '../../shared/scoring.ts';
import { averageAbilities, analyticsMetrics, compareValues, pairedAbilities, summarizePaired, type FollowUp } from '../../shared/analytics-comparison.ts';
import type { AnalyticsDateRange, AnalyticsEvaluationSource } from '../../shared/analytics.ts';
import type { AbilityRatings, SeasonSemester } from '../../shared/semester.ts';
import { getPeriodDateRange, getTodayInZagreb } from '../../shared/training-dates.ts';
import type { AnalyticsOverview, CategoryWithDetails, Season, TrainingPeriodType } from '../../shared/types.ts';
import { downloadAnalytics, overviewExport, type AnalyticsCsvRow } from '../lib/analytics-export.ts';
import { AnalyticsBars, AnalyticsTrend } from './AnalyticsCharts.tsx';

const box = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
const field = 'block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm';
const button = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 disabled:opacity-40';
const show = (value: string | number | null | undefined, hr: boolean, unit = '') =>
  typeof value === 'number' ? formatMeasure(value, hr ? 'hr' : 'en', unit) : value ?? '—';
const txt = (hr: boolean, a: string, b: string) => hr ? a : b;
type Load = (filters: AnalyticsDateRange & { seasonId?: string; categoryId?: string; playerId?: string }) => Promise<AnalyticsOverview>;
type Labels = Record<AnalyticsEvaluationSource, string>;
const sourceLabels = (hr: boolean): Labels => hr ? {
  baseline: 'Početna', periodic: 'Periodična', final: 'Završna', extraordinary: 'Izvanredna',
  training: 'Trening', match: 'Utakmica', tournament: 'Turnir', general: 'Opća',
} : { baseline: 'Baseline', periodic: 'Periodic', final: 'Final', extraordinary: 'Extraordinary',
  training: 'Training', match: 'Match', tournament: 'Tournament', general: 'General' };
const abilityNames = (hr: boolean) => hr ? ['Tehničke', 'Taktičke', 'Fizičke', 'Mentalne'] : ['Technical', 'Tactical', 'Physical', 'Mental'];

function DataTable({ headings, rows, empty, openPlayer, hr }: {
  hr: boolean;
  headings: string[]; rows: AnalyticsCsvRow[]; empty: string; openPlayer?: (row: number) => void;
}) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return <div className="overflow-x-auto print:overflow-visible"><table className="w-full text-left text-sm">
    <thead className="bg-slate-50"><tr>{headings.map((label, index) => <th key={index} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-slate-100">{rows.map((row, index) => <tr key={index}>
      {row.map((cell, column) => <td key={column} className="px-3 py-2 tabular-nums">
        {openPlayer && column === 0 ? <button className="min-h-11 text-left underline" onClick={() => openPlayer(index)}>{show(cell, hr)}</button> : show(cell, hr, isReportPercentage(headings, row, column) ? '%' : '')}
      </td>)}
    </tr>)}</tbody>
  </table></div>;
}

export function AnalyticsExportButtons({ hr, rows }: { hr: boolean; rows: AnalyticsCsvRow[] }) {
  return <div className="flex flex-wrap gap-2 print:hidden">
    <button className={button} disabled={!rows.length} onClick={() => downloadAnalytics(rows, hr ? 'hr' : 'en')}>{txt(hr, 'Izvezi CSV', 'Export CSV')}</button>
    <button className={button} onClick={() => printAnalytics(false)}>{txt(hr, 'Ispis stranice / PDF', 'Print page / PDF')}</button>
    <button className={button} onClick={() => printAnalytics(true)}>{txt(hr, 'Ispis svih rezultata / PDF', 'Print all results / PDF')}</button>
  </div>;
}

export function Radar({ ratings, labels, hr, printFriendly }: { printFriendly?: boolean; ratings: { label: string; values: AbilityRatings | null }[]; labels: string[]; hr: boolean }) {
  const angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
  const point = (index: number, radius: number) => [88 + radius * Math.cos(angles[index]), 88 + radius * Math.sin(angles[index])];
  const polygon = (values: number[]) => values.map((value, index) => point(index, 78 * value / 10).join(',')).join(' ');
  return <div data-analytics-radar className="min-w-0 print:break-inside-avoid">
    <div className="mx-auto grid max-w-md grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] items-center gap-x-1 gap-y-1 text-center text-xs text-slate-700 sm:text-sm">
      <span className="col-start-2 [overflow-wrap:anywhere]">{labels[0]}</span>
      <span className="col-start-1 row-start-2 text-right [overflow-wrap:anywhere]">{labels[3]}</span>
      <svg viewBox="0 0 176 176" className="col-start-2 row-start-2 block h-auto w-full" role="img"
        aria-label={txt(hr, 'Radar sposobnosti, ljestvica 1–10', 'Ability radar, scale 1–10')}>
        {[2, 4, 6, 8, 10].map((step) => <polygon key={step} points={polygon(Array(4).fill(step))} fill="none" stroke="#cbd5e1" />)}
        {angles.map((_, index) => {
          const [x, y] = point(index, 78);
          return <line key={index} x1="88" y1="88" x2={x} y2={y} stroke="#cbd5e1" />;
        })}
        {ratings.map(({ label, values }, index) => values && <polygon key={label} points={polygon(abilityFields.map((key) => values[key]))}
          fill={index ? '#2563eb' : '#15803d'} fillOpacity="0.15" strokeDasharray={printFriendly && index ? '6 3' : undefined} stroke={index ? '#2563eb' : '#15803d'} strokeWidth="2"><title>{label}</title></polygon>)}
      </svg>
      <span className="col-start-3 row-start-2 text-left [overflow-wrap:anywhere]">{labels[1]}</span>
      <span className="col-start-2 [overflow-wrap:anywhere]">{labels[2]}</span>
    </div>
    <ul className="flex flex-wrap justify-center gap-3 text-sm">{ratings.map(({ label, values }, index) => <li key={label} className="max-w-full [overflow-wrap:anywhere]">
      {printFriendly ? <svg className="mr-1 inline-block h-3 w-7" viewBox="0 0 28 12" aria-hidden>
        <line x1="0" x2="28" y1="6" y2="6" stroke={index ? '#2563eb' : '#15803d'} strokeWidth="2" strokeDasharray={index ? '6 3' : undefined} />
      </svg> : <span className={index ? 'text-blue-700' : 'text-green-700'}>●</span>} {label}{!values && ' · —'}
    </li>)}</ul>
  </div>;
}

export function AbilityAnalysis({ result, hr, openPlayer, filters }: {
  result: AnalyticsOverview; hr: boolean; openPlayer: (id: string) => void; filters: AnalyticsCsvRow[];
}) {
  const [mode, setMode] = useState<FollowUp>('latest');
  const [selected, setSelected] = useState('');
  const [source, setSource] = useState<AnalyticsEvaluationSource>('periodic');
  const l = (a: string, b: string) => txt(hr, a, b);
  const names = abilityNames(hr);
  const sourceNames = sourceLabels(hr);
  const { details } = result;
  const choices = details.evaluations.filter((item) => item.source === 'periodic');
  const chosen = choices.find((item) => item.id === selected)?.id ?? choices.at(-1)?.id;
  const pairs = pairedAbilities(details, mode, chosen);
  const paired = summarizePaired(pairs);
  const players = new Map(details.dashboard.players.map((item) => [item.id, item.name]));
  const total = new Set([...details.dashboard.rows.map((item) => item.id), ...pairs.keys()]).size;
  const records = details.evaluations.filter((item) => item.source === source);
  const days = [...new Set(records.map((item) => item.date))];
  const daily = days.map((date) => records.filter((item) => item.date === date));
  const means = daily.map((items) => averageAbilities(items.map((item) => item.ratings)));
  const base = l('Početna', 'Baseline');
  const next = l('Naknadna', 'Follow-up');
  const selectedMode = mode === 'selected' ? l('Odabrana periodična', 'Selected periodic') : mode === 'latest' ? l('Posljednja periodična', 'Latest periodic')
    : mode === 'average' ? l('Prosjek periodičnih', 'Periodic average') : l('Završna', 'Final');
  const differences: AnalyticsCsvRow[] = abilityFields.map((key, index) => [names[index],
    paired.baseline?.[key] ?? null, paired.followUp?.[key] ?? null,
    paired.baseline && paired.followUp ? paired.followUp[key] - paired.baseline[key] : null]);
  const headings = [l('Sposobnost', 'Ability'), base, next, l('Razlika', 'Difference')];
  const coverage: AnalyticsCsvRow[] = [[l('Napreduju', 'Improved'), paired.improved], [l('Bez promjene', 'Unchanged'), paired.unchanged],
    [l('Pad ocjena', 'Declined'), paired.declined], [l('Nedovoljno podataka', 'Insufficient data'), Math.max(0, total - paired.count)],
    [l('Usporedivi igrači', 'Matched players'), paired.count], [l('Ukupno igrača', 'Total players'), total], [l('Zapisi', 'Records'), paired.records]];
  const evaluationHead = [l('Igrač', 'Player'), l('Datum', 'Date'), l('Izvor', 'Source'), ...names, l('Ukupna ocjena', 'Overall rating')];
  const evaluationRows = records.map((item): AnalyticsCsvRow => [players.get(item.player_id) ?? '', item.date, sourceNames[item.source],
    ...abilityFields.map((key) => item.ratings[key]), item.overall]);
  const empty = l('Nema potvrđenih podataka u razdoblju.', 'No confirmed data in the period.');
  return <>
    <section className={box}>
      <h3 className="mb-3 font-bold">{l('Razvoj sposobnosti prema početnoj evaluaciji', 'Ability development from baseline')}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
        <label>{l('Naknadna evaluacija', 'Follow-up assessment')}<select className={field} value={mode} onChange={(e) => setMode(e.target.value as FollowUp)}>
          <option value="latest">{l('Posljednja periodična', 'Latest periodic')}</option><option value="selected">{l('Odabrana periodična', 'Selected periodic')}</option>
          <option value="average">{l('Prosjek periodičnih', 'Periodic average')}</option><option value="final">{l('Završna', 'Final')}</option>
        </select></label>
        {mode === 'selected' && <label>{l('Evaluacija', 'Assessment')}<select className={field} value={chosen ?? ''} onChange={(e) => setSelected(e.target.value)}>
          {!choices.length && <option value="">{empty}</option>}{choices.map((item) => <option key={item.id} value={item.id}>{item.date} · {players.get(item.player_id)}</option>)}
        </select></label>}
      </div>
      <p className="my-3 text-sm text-slate-600">{selectedMode} · {l('Pokrivenost', 'Coverage')} {paired.count}/{total} · {l('Zapisa', 'Records')} {paired.records}</p>
      {!paired.count && <p className="my-2 text-sm">{l('Napredak je nedostupan bez potvrđene početne i naknadne evaluacije iste polusezone.', 'Progress requires a confirmed baseline and follow-up in the same half-season.')}</p>}
      <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-2">
        {paired.count > 0 && <Radar labels={names} hr={hr} ratings={[{ label: base, values: paired.baseline }, { label: next, values: paired.followUp }]} />}
        <div><DataTable hr={hr} headings={headings} rows={differences} empty={empty} />
          <p className="mt-2 text-sm">{l('Prosječan napredak', 'Average progress')} · {show(paired.progress, hr)}</p></div>
      </div>
      {!!total && <div className="mt-3"><AnalyticsBars segmented language={hr ? 'hr' : 'en'} empty={empty} values={coverage.slice(0, 4).map(([label, count]) => ({ label: String(label), count: Number(count) }))} /></div>}
      <div className="mt-3"><AnalyticsExportButtons hr={hr} rows={[
        ...filters,
        [l('Vrsta usporedbe', 'Comparison type'), selectedMode], headings, ...differences, ...coverage, evaluationHead, ...evaluationRows,
      ]} /></div>
    </section>
    <section className={box}>
      <label className="mb-3 block max-w-xs">{l('Izvor evaluacije', 'Assessment source')}<select className={field} value={source} onChange={(e) => setSource(e.target.value as AnalyticsEvaluationSource)}>
        {Object.entries(sourceNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <AnalyticsTrend labels={days} limit={10} unit="" empty={empty} samples={l('Zapisa', 'Records')} language={hr ? 'hr' : 'en'}
        series={source === 'tournament' ? [{ label: l('Ukupna ocjena', 'Overall rating'),
          values: daily.map(items => items.reduce((sum, item) => sum + item.overall, 0) / items.length),
          counts: daily.map(items => items.length) }] : abilityFields.map((key, index) => ({ label: names[index], values: means.map((mean) => mean?.[key] ?? null), counts: daily.map((items) => items.length) }))} />
      <DataTable hr={hr} headings={evaluationHead} rows={evaluationRows} empty={empty} openPlayer={(index) => openPlayer(records[index].player_id)} />
    </section>
  </>;
}

type Metrics = ReturnType<typeof analyticsMetrics>;
function metricLabels(hr: boolean): Record<keyof Metrics, [string, '' | '%' | 'min' | '/10']> {
  const l = (a: string, b: string) => txt(hr, a, b);
  const abilities = abilityNames(hr);
  return {
    players: [l('Igrači', 'Players'), ''], trainings: [l('Održani treninzi', 'Completed training'), ''],
    duration: [l('Trajanje treninga', 'Training duration'), 'min'], attendance: [l('Prisutnost', 'Attendance'), '%'],
    coverage: [l('Pokrivenost prisutnosti', 'Attendance coverage'), '%'], sport: [l('Sport', 'Sport'), '/10'],
    discipline: [l('Disciplina', 'Discipline'), '%'], final: [l('Konačna ocjena', 'Final rating'), '/10'],
    technical: [abilities[0], '/10'], tactical: [abilities[1], '/10'], physical: [abilities[2], '/10'], mental: [abilities[3], '/10'],
    progress: [l('Napredak od početne evaluacije', 'Progress from baseline'), '/10'],
    matches: [l('Redovne utakmice', 'Regular matches'), ''], fixtures: [l('Turnirske utakmice', 'Tournament matches'), ''],
    tournaments: [l('Turniri', 'Tournaments'), ''], completedMatches: [l('Odigrane utakmice', 'Completed matches'), ''],
    completedTournaments: [l('Završeni turniri', 'Completed tournaments'), ''], appearances: [l('Nastupi', 'Appearances'), ''], minutes: [l('Minutaža', 'Minutes played'), 'min'],
    goals: [l('Golovi', 'Goals'), ''], assists: [l('Asistencije', 'Assists'), ''], plans: [l('Razvojni ciljevi', 'Development goals'), ''],
    achieved: [l('Ostvareni ciljevi', 'Achieved goals'), ''], days: [l('Trajanje razdoblja (dani)', 'Period duration (days)'), ''],
    weekly: [l('Treninzi tjedno', 'Training sessions per week'), ''], records: [l('Zapisi odabranog izvora', 'Records from selected source'), ''],
    abilityPlayers: [l('Igrači s ocjenom sposobnosti', 'Players with an ability rating'), ''], paired: [l('Igrači s usporedivim napretkom', 'Players with comparable progress'), ''],
    sportRecords: [l('Zapisi sportske ocjene', 'Sport rating records'), ''], disciplineRecords: [l('Zapisi discipline', 'Discipline records'), ''],
    finalRecords: [l('Zapisi konačne ocjene', 'Final rating records'), ''], attendanceRecords: [l('Zapisi prisutnosti', 'Attendance records'), ''],
  };
}

export function GoalAnalysis({ result, hr, openPlayer }: { result: AnalyticsOverview; hr: boolean; openPlayer: (id: string) => void }) {
  const today = getTodayInZagreb();
  const labels = hr ? { active: 'Aktivan', achieved: 'Ostvaren', paused: 'Pauziran' } : { active: 'Active', achieved: 'Achieved', paused: 'Paused' };
  const { development_goals: goals, dashboard } = result.details;
  const overdue = goals.filter((item) => item.status !== 'achieved' && item.target_date && item.target_date < today);
  return <section className={box}>
    <h3 className="font-bold">{txt(hr, 'Trenutačno stanje razvojnih ciljeva', 'Current development goals')}</h3>
    <dl className="my-3 flex flex-wrap gap-4 text-sm">
      {[[txt(hr, 'Aktivni', 'Active'), result.summary.active_plans_count], [txt(hr, 'Ostvareni', 'Achieved'), result.summary.achieved_plans_count],
        [txt(hr, 'Neostvareni', 'Unachieved'), goals.length - result.summary.achieved_plans_count], [txt(hr, 'Istekao rok', 'Overdue'), overdue.length]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd className="font-bold">{value}</dd></div>)}
    </dl>
    <DataTable hr={hr} headings={hr ? ['Igrač', 'Cilj', 'Status', 'Rok', 'Ostvarenje (%)', 'Rok istekao'] : ['Player', 'Goal', 'Status', 'Due date', 'Completion (%)', 'Overdue']}
      rows={goals.map((goal) => [dashboard.players.find((item) => item.id === goal.player_id)?.name ?? '', goal.title, labels[goal.status],
        goal.target_date, goal.progress_percent, overdue.includes(goal) ? txt(hr, 'Da', 'Yes') : '—'])}
      empty={txt(hr, 'Nema spremljenih ciljeva.', 'No recorded goals.')} openPlayer={(index) => openPlayer(goals[index].player_id)} />
  </section>;
}

export function PlayerAnalyticsProfile({ result, hr, openPlayer, close, filters }: {
  result: AnalyticsOverview; hr: boolean; openPlayer: (id: string) => void; close: () => void; filters: AnalyticsCsvRow[];
}) {
  const { details, attendance_breakdown: attendance } = result;
  const profile = details.player_profile;
  const l = (a: string, b: string) => txt(hr, a, b);
  const labels = metricLabels(hr);
  const metrics = analyticsMetrics(result, 'periodic');
  const excluded = new Set(['players', 'technical', 'tactical', 'physical', 'mental', 'abilityPlayers', 'records', 'days', 'weekly']);
  if (!profile) return <section className={box}><p>{l('Profil nije dostupan u odabranom opsegu.', 'Profile unavailable in the selected scope.')}</p>
    <button className={button} onClick={close}>{l('Povratak', 'Back')}</button></section>;
  return <>
    <section className={box}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="font-bold">{profile.name}</h3><div className="text-sm text-slate-600">{profile.position} · {profile.status}</div></div>
        <button className={`${button} print:hidden`} onClick={close}>{l('Povratak na tablicu', 'Back to table')}</button>
      </div>
      <AnalyticsExportButtons hr={hr} rows={[...filters, ...overviewExport(result, 'profile')]} />
      <h4 className="my-3 font-semibold">{l('Povijest kategorija u odabranom opsegu', 'Category history in selected scope')}</h4>
      <DataTable hr={hr} headings={hr ? ['Kategorija', 'Sezona', 'Od', 'Do'] : ['Category', 'Season', 'From', 'To']}
        rows={profile.history.map((item) => [item.category, item.season, item.from, item.to])} empty={l('Nema povijesti u razdoblju.', 'No history in the period.')} />
      <h4 className="my-3 font-semibold">{l('Potvrđene početne reference', 'Confirmed baseline references')}</h4>
      <DataTable hr={hr} headings={[l('Datum', 'Date'), l('Polusezona', 'Half-season'), ...abilityNames(hr)]}
        rows={details.baseline_references.map((item) => [item.date, item.semester === 'autumn' ? l('Jesen', 'Autumn') : l('Proljeće', 'Spring'),
          ...abilityFields.map((key) => item.ratings[key])])} empty={l('Nema potvrđene početne reference.', 'No confirmed baseline.')} />
      <DataTable hr={hr} headings={[l('Pokazatelj', 'Metric'), l('Vrijednost', 'Value')]} rows={[
        ...(Object.keys(metrics) as (keyof Metrics)[]).filter((key) => !excluded.has(key)).map((key): AnalyticsCsvRow =>
          [[labels[key][0], labels[key][1]].filter(Boolean).join(' · '), metrics[key]]),
        [l('Kašnjenja', 'Late arrivals'), attendance.late], [l('Opravdani izostanci', 'Excused absences'), attendance.excused],
        [l('Neopravdani izostanci', 'Unexcused absences'), details.attendance_quality.unexcused_absences],
        [l('Nepoznati statusi', 'Unknown statuses'), details.attendance_quality.unknown],
      ]} empty="—" />
    </section>
    <AbilityAnalysis result={result} hr={hr} openPlayer={openPlayer} filters={filters} />
    <GoalAnalysis result={result} hr={hr} openPlayer={openPlayer} />
  </>;
}

interface PeriodChoice extends AnalyticsDateRange { seasonId?: string; valid: boolean }
function ComparisonPeriod({ title, seasons, loadSemesters, hr, onChange, initialSeason }: {
  title: string; seasons: Season[]; loadSemesters: (id: string) => Promise<SeasonSemester[]>; hr: boolean;
  onChange: (choice: PeriodChoice) => void; initialSeason?: string;
}) {
  const l = (a: string, b: string) => txt(hr, a, b);
  const [period, setPeriod] = useState<TrainingPeriodType | 'semester'>('all');
  const [season, setSeason] = useState(initialSeason ?? '');
  const [anchor, setAnchor] = useState(getTodayInZagreb);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [semester, setSemester] = useState('autumn');
  const [ranges, setRanges] = useState<{ season: string; values: SeasonSemester[] }>();
  useEffect(() => {
    if (period !== 'semester' || !season) return;
    let live = true;
    loadSemesters(season).then((values) => { if (live) setRanges({ season, values }); }, () => { if (live) setRanges({ season, values: [] }); });
    return () => { live = false; };
  }, [period, season, loadSemesters]);
  useEffect(() => {
    if (period === 'semester') {
      const current = ranges?.season === season ? ranges.values.find((item) => item.kind === semester) : undefined;
      onChange({ seasonId: season || undefined, dateFrom: current?.start_date, dateTo: current?.end_date, valid: Boolean(current) });
      return;
    }
    const dates = getPeriodDateRange(period, anchor, { seasons, selectedSeasonId: season, customFrom: from, customTo: to });
    onChange({ seasonId: season || undefined, dateFrom: dates.dateFrom ?? undefined, dateTo: dates.dateTo ?? undefined,
      valid: period === 'all' || (period === 'custom' ? Boolean(from && to && from <= to) : period === 'season' ? Boolean(season) : Boolean(anchor)) });
  }, [period, season, anchor, ranges, semester, from, to, seasons, onChange]);
  const options = [['all', l('Svi podaci', 'All data')], ['week', l('Tjedan', 'Week')], ['month', l('Mjesec', 'Month')],
    ['quarter', l('Kvartal', 'Quarter')], ['half_year', l('Kalendarsko polugodište', 'Calendar half-year')], ['year', l('Godina', 'Year')],
    ['season', l('Sezona', 'Season')], ['semester', l('Sportska polusezona', 'Sporting half-season')], ['custom', l('Datumski raspon', 'Custom range')]];
  return <fieldset className="min-w-0 space-y-2 rounded-lg border p-3"><legend className="font-semibold">{title}</legend>
    <label>{l('Sezona', 'Season')}<select value={season} className={field} onChange={(e) => setSeason(e.target.value)}>
      <option value="">{l('Sve sezone', 'All seasons')}</option>{seasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>{l('Razdoblje', 'Period')}<select value={period} className={field} onChange={(e) => setPeriod(e.target.value as typeof period)}>
      {options.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>
    {period === 'semester' ? <label>{l('Polusezona', 'Half-season')}<select className={field} value={semester} onChange={(e) => setSemester(e.target.value)}>
      <option value="autumn">{l('Jesen', 'Autumn')}</option><option value="spring">{l('Proljeće', 'Spring')}</option>
    </select></label> : period === 'custom' ? <>
      <label>{l('Od', 'From')}<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>{l('Do', 'To')}<input type="date" className={field} value={to} onChange={(e) => setTo(e.target.value)} /></label>
    </> : !['all', 'season'].includes(period) && <label>{l('Datum u odabranom razdoblju', 'Date in selected period')}
      <input type="date" className={field} value={anchor} onChange={(e) => setAnchor(e.target.value)} />
    </label>}
  </fieldset>;
}

export function AnalyticsComparisons({ result, categories, seasons, season, category, player, range, hr, load, loadSemesters, openPlayer }: {
  result: AnalyticsOverview; categories: CategoryWithDetails[]; seasons: Season[]; season: string; category: string; player: string;
  range: AnalyticsDateRange; hr: boolean; load: Load; loadSemesters: (id: string) => Promise<SeasonSemester[]>; openPlayer: (id: string) => void;
}) {
  const [kind, setKind] = useState<'players' | 'categories' | 'periods'>('players');
  const [ids, setIds] = useState<string[]>([]);
  const [source, setSource] = useState<AnalyticsEvaluationSource>('periodic');
  const [periodA, setPeriodA] = useState<PeriodChoice>({ valid: false });
  const [periodB, setPeriodB] = useState<PeriodChoice>({ valid: false });
  const [output, setOutput] = useState<{ label: string; data: AnalyticsOverview; id?: string }[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const l = (a: string, b: string) => txt(hr, a, b);
  const choices = kind === 'players' ? result.details.dashboard.players : categories.filter((item) => !season || item.season_id === season)
    .map((item) => ({ id: item.id, name: `${item.name} · ${item.season_name}` }));
  const availableIds = ids.filter((id) => choices.some((item) => item.id === id));
  const periods = kind === 'periods';
  const labels = metricLabels(hr);
  const sourceNames = sourceLabels(hr);
  const filtersKey = JSON.stringify([kind, season, category, player, range.dateFrom, range.dateTo, availableIds, periodA, periodB]);
  const [resolvedKey, setResolvedKey] = useState('');
  async function compare() {
    setLoading(true);
    setError('');
    setOutput([]);
    try {
      const items = periods ? [periodA, periodB].map((period, index) => ({
        label: index === 0 ? 'A' : 'B', filters: { ...period, categoryId: category || undefined, playerId: player || undefined },
      })) : choices.filter((item) => availableIds.includes(item.id)).map((item) => ({
        label: item.name, id: item.id,
        filters: { ...range, seasonId: season || undefined, categoryId: kind === 'categories' ? item.id : category || undefined,
          playerId: kind === 'players' ? item.id : player || undefined },
      }));
      setOutput(await Promise.all(items.map(async (item) => ({ label: item.label, id: 'id' in item ? item.id : undefined, data: await load(item.filters) }))));
      setResolvedKey(filtersKey);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : l('Učitavanje nije uspjelo.', 'Unable to load.'));
    } finally { setLoading(false); }
  }
  const visible = resolvedKey === filtersKey ? output : [];
  const [a, b] = visible;
  const idsFor = (data: AnalyticsOverview) => new Set(data.details.evaluations.filter((point) => point.source === source).map((point) => point.player_id));
  const idsB = periods && b ? idsFor(b.data) : undefined;
  const shared = periods && a && idsB ? new Set([...idsFor(a.data)].filter((id) => idsB.has(id))) : undefined;
  const pairsB = periods && b ? pairedAbilities(b.data.details, source === 'final' ? 'final' : 'latest') : undefined;
  const pairsShared = periods && a && pairsB ? new Set([...pairedAbilities(a.data.details, source === 'final' ? 'final' : 'latest').keys()]
    .filter((id) => pairsB.has(id))) : undefined;
  const metrics = visible.map(({ data }) => {
    const values = analyticsMetrics(data, source, shared);
    if (!pairsShared) return values;
    const matched = summarizePaired(pairedAbilities(data.details, source === 'final' ? 'final' : 'latest'), pairsShared);
    return { ...values, progress: matched.progress, paired: matched.count };
  });
  const headings = [l('Pokazatelj', 'Metric'), ...visible.map((item) => item.label),
    ...(periods ? [l('B − A (% u postotnim bodovima)', 'B − A (% in percentage points)'), l('Relativna promjena (%)', 'Relative change (%)')] : [])];
  const dateRows: AnalyticsCsvRow[] = [
    [l('Sezona', 'Season'), ...visible.map(({ data }) => seasons.find((item) => item.id === data.scope_season_id)?.name ?? l('Sve', 'All')), ...(periods ? [null, null] : [])],
    ...[true, false].map((from) => [from ? l('Početak', 'Start') : l('Završetak', 'End'),
      ...visible.map(({ data }) => (from ? data.details.dashboard.period.dateFrom : data.details.dashboard.period.dateTo) ?? null), ...(periods ? [null, null] : [])]),
  ];
  const rows: AnalyticsCsvRow[] = (Object.keys(labels) as (keyof Metrics)[]).map((key) => {
    const [label, unit] = labels[key];
    const values = metrics.map((item) => item[key]);
    const change = periods ? compareValues(values[0] ?? null, values[1] ?? null, unit) : undefined;
    const difference = change?.difference ?? null;
    return [unit ? `${label} (${unit})` : label, ...values.map((value) => value === null ? null : +value.toFixed(2)),
      ...(change ? [difference === null ? null :  +difference.toFixed(2),
        change.relative === null ? null : +change.relative.toFixed(2)] : [])];
  });
  const empty = l('Nema podataka.', 'No data.');
  return <section className={box}>
    <h3 className="mb-3 font-bold">{l('Analitičke usporedbe', 'Analytics comparisons')}</h3>
    <div className="space-y-3 print:hidden">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>{l('Vrsta usporedbe', 'Comparison type')}<select className={field} value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setIds([]); }}>
          <option value="players">{l('Igrači', 'Players')}</option><option value="categories">{l('Kategorije', 'Categories')}</option>
          <option value="periods">{l('Razdoblja A i B', 'Periods A and B')}</option>
        </select></label>
        <label>{l('Izvor ocjena sposobnosti', 'Ability rating source')}<select className={field} value={source} onChange={(e) => setSource(e.target.value as AnalyticsEvaluationSource)}>
          {Object.entries(sourceNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      {periods ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{[['A', setPeriodA], ['B', setPeriodB]].map(([key, update]) => <ComparisonPeriod
        key={String(key)} title={String(key)} hr={hr} seasons={seasons} loadSemesters={loadSemesters} onChange={update as typeof setPeriodA} initialSeason={season} />)}</div>
        : <fieldset className="max-h-52 overflow-y-auto rounded-lg border p-3"><legend>{l('Odaberi 2–4 stavke', 'Select 2–4 entries')}</legend>
          {choices.map((item) => <label key={item.id} className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={availableIds.includes(item.id)} disabled={availableIds.length >= 4 && !availableIds.includes(item.id)}
              onChange={(e) => setIds(e.target.checked ? [...availableIds, item.id] : availableIds.filter((id) => id !== item.id))} />{item.name}
          </label>)}
          {!choices.length && <p className="text-sm">{empty}</p>}
        </fieldset>}
      <button className={button} disabled={loading || (periods ? !periodA.valid || !periodB.valid : availableIds.length < 2)} onClick={compare}>{l('Usporedi', 'Compare')}</button>
    </div>
    {loading && <p role="status">{l('Učitavanje…', 'Loading…')}</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {visible.length > 0 && <>
      <p className="my-3 text-sm text-slate-600">{sourceNames[source]} · {l('Provjerite broj zapisa i pokrivenost za svaku skupinu.', 'Check record counts and coverage for each group.')}
        {kind === 'categories' && ` ${l('Dobne kategorije imaju različit razvojni kontekst.', 'Age groups have different development contexts.')}`}
        {periods && ` ${l('Sposobnosti i napredak koriste presjek igrača s podacima u oba razdoblja.', 'Ability and progress metrics use players with data in both periods.')}`}
      </p>
      <AnalyticsExportButtons hr={hr} rows={[[l('Izvor', 'Source'), sourceNames[source]], [l('Sezona', 'Season'), season || null],
        [l('Kategorija', 'Category'), category || null], [l('Igrač', 'Player'), player || null], headings, ...dateRows, ...rows]} />
      {kind === 'players' && <div className="mt-3 flex flex-wrap gap-2 print:hidden">{visible.map((item) => <button key={item.label}
        className={button} onClick={() => item.id && openPlayer(item.id)}>{item.label}</button>)}</div>}
      <DataTable hr={hr} headings={headings} rows={[...dateRows, ...rows]} empty={empty} />
      {!periods && <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(['technical', 'tactical', 'physical', 'mental', 'sport', 'discipline', 'final', 'attendance', 'progress', 'trainings', 'appearances', 'minutes', 'goals', 'assists'] as const).map((key) =>
          <MetricChart hr={hr} key={key} title={labels[key][0]} unit={labels[key][1]} entries={visible.map((item, index) => ({ label: item.label, value: metrics[index][key] }))} />)}
      </div>}
    </>}
  </section>;
}

function MetricChart({ title, unit, entries, hr }: { hr: boolean; title: string; unit: string; entries: { label: string; value: number | null }[] }) {
  const max = unit === '%' ? 100 : unit === '/10' ? 10 : Math.max(1, ...entries.map((item) => Math.abs(item.value ?? 0)));
  const signed = entries.some((item) => (item.value ?? 0) < 0);
  return <figure data-analytics-metric className="min-w-0 rounded-lg border p-3 print:break-inside-avoid">
    <figcaption className="mb-2 text-sm font-semibold [overflow-wrap:anywhere]">{title}{unit && ` (${unit})`}</figcaption>
    <ul className="space-y-2 text-xs">{entries.map(({ label, value }) => <li key={label}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2"><span className="[overflow-wrap:anywhere]">{label}</span><b className="tabular-nums">{show(value, hr, unit === '%' ? '%' : '')}</b></div>
      {value !== null && <svg viewBox={signed ? '-100 0 200 6' : '0 0 100 6'} preserveAspectRatio="none" aria-hidden
        className="mt-1 h-1.5 w-full rounded bg-slate-100">
        <rect x={Math.min(0, value * 100 / max)} width={Math.abs(value) * 100 / max} height="6" fill={value < 0 ? '#b91c1c' : '#15803d'} />
      </svg>}
    </li>)}</ul>
  </figure>;
}
