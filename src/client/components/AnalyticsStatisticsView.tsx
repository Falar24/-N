import { displayPercentage, formatExportNumber, formatMeasure } from '../../shared/analytics-format.ts';
import React, { useEffect, useMemo, useState } from 'react';
import { abilityFields } from '../../shared/scoring.ts';
import { analyticsInsights, correlation, describe, histogram, metricValue, statisticalAxes,
  type AnalyticsInsight, type AnalyticsStatistics, type Exclusion, type StatisticalAxis, type StatisticalPlayer,
  type StatisticsSelection } from '../../shared/analytics-statistics.ts';
import { getTodayInZagreb } from '../../shared/training-dates.ts';
import type { AnalyticsOverview } from '../../shared/types.ts';
import type { AnalyticsCsvRow } from '../lib/analytics-export.ts';
import { AnalyticsExportButtons } from './AnalyticsAdvanced.tsx';
import { AnalyticsBars, useAnalyticsChartWidth } from './AnalyticsCharts.tsx';

const box = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm';
const emptyPlayers: StatisticalPlayer[] = [];
const formatter = (hr: boolean) => (value: number | null, digits = 2) =>
  value === null ? '—' : new Intl.NumberFormat(hr ? 'hr' : 'en', { maximumFractionDigits: digits }).format(value);
const numeric = (value: number | null) => value === null ? null : Number(value.toFixed(5));
const percentCell = (value: number | null) => value === null ? null : formatExportNumber(displayPercentage(value));

function Scatter({ points, x, y, xAxis, yAxis, hr, open, focus, active }: {
  points: ReturnType<typeof correlation>['points']; x: string; y: string; xAxis: StatisticalAxis; yAxis: StatisticalAxis; hr: boolean;
  open: (id: string) => void; focus: (id: string) => void; active?: string;
}) {
  const short = formatter(hr);
  const scale = (values: number[], axis: StatisticalAxis) => {
    if (axis === 'attendance' || axis === 'discipline') return { min: 0, max: 100 };
    const min = Math.min(...values);
    const max = Math.max(...values);
    const margin = (max - min) * 0.06 || 1;
    return { min: min - margin, max: max + margin };
  };
  const horizontal = scale(points.map((point) => point.x), xAxis);
  const vertical = scale(points.map((point) => point.y), yAxis);
  const { ref, width } = useAnalyticsChartWidth();
  const left = 64;
  const right = width - 28;
  const height = width < 450 ? 220 : 280;
  const top = 14;
  const bottom = height - 31;
  const xp = (value: number) => left + (value - horizontal.min) / (horizontal.max - horizontal.min) * (right - left);
  const yp = (value: number) => bottom - (value - vertical.min) / (vertical.max - vertical.min) * (bottom - top);
  return <figure ref={ref} data-analytics-scatter className="my-2 min-w-0 print:break-inside-avoid">
    <div className="text-xs text-slate-700 [overflow-wrap:anywhere]">Y · {y}</div>
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="group" aria-label={`${x} × ${y}`}>
      <desc>{`${x} × ${y} · n = ${points.length}`}</desc>
      {[0, 0.5, 1].map((share) => {
        const vx = horizontal.min + (horizontal.max - horizontal.min) * share;
        const vy = vertical.min + (vertical.max - vertical.min) * share;
        return <g key={share} className="fill-slate-600" fontSize="12">
          <line x1={xp(vx)} y1={top} x2={xp(vx)} y2={bottom} stroke="#e2e8f0" />
          <line x1={left} y1={yp(vy)} x2={right} y2={yp(vy)} stroke="#e2e8f0" />
          <text data-axis="x" x={xp(vx)} y={height - 8} textAnchor="middle">{short(vx)}</text>
          <text data-axis="y" x={left - 7} y={yp(vy) + 4} textAnchor="end">{short(vy)}</text>
        </g>;
      })}
    {points.map((point) => <g key={point.id} role="button" tabIndex={0} aria-label={`${point.name} · ${x} ${short(point.x)} · ${y} ${short(point.y)}`}
      className="cursor-pointer outline-none focus-visible:stroke-blue-800"
      onFocus={() => focus(point.id)} onMouseEnter={() => focus(point.id)}
      onClick={() => open(point.id)} onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(point.id); }
      }}>
      <circle cx={xp(point.x)} cy={yp(point.y)} r={active === point.id ? 6 : 4} fill={active === point.id ? '#1d4ed8' : '#15803d'}
        stroke="white" strokeWidth="1.25" opacity="0.88" />
      <title>{point.name} · {x} {short(point.x)} · {y} {short(point.y)}</title>
    </g>)}
    </svg>
    <figcaption className="text-center text-xs text-slate-700 [overflow-wrap:anywhere]">X · {x}</figcaption>
  </figure>;
}

const sources = ['periodic', 'final'] as const;
type Mode = 'baseline' | 'followUp' | 'difference';

export function AnalyticsStatisticsView({ overview, hr, season, load, openPlayer, filters }: {
  overview: AnalyticsOverview; hr: boolean; season: string;
  load: (selection: StatisticsSelection) => Promise<AnalyticsStatistics>;
  openPlayer: (id: string) => void; filters: AnalyticsCsvRow[];
}) {
  const l = (a: string, b: string) => hr ? a : b;
  const short = formatter(hr);
  const [semester, setSemester] = useState<StatisticsSelection['semester']>('autumn');
  const [source, setSource] = useState<StatisticsSelection['source']>('periodic');
  const [data, setData] = useState<AnalyticsStatistics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(Boolean(season));
  const [x, setX] = useState<StatisticalAxis>('attendance');
  const [y, setY] = useState<StatisticalAxis>('overall');
  const [mode, setMode] = useState<Mode>('difference');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: 'name' | typeof abilityFields[number]; ascending: boolean }>({ key: 'name', ascending: true });
  const [description, setDescription] = useState<StatisticalAxis>('overall');
  const [distributionMode, setDistributionMode] = useState<Mode>('difference');
  const [focus, setFocus] = useState<string>();
  const axes: Record<StatisticalAxis, string> = {
    attendance: l('Prisutnost (%)', 'Attendance (%)'), discipline: l('Disciplina (%)', 'Discipline (%)'), minutes: l('Minutaža (min)', 'Minutes played (min)'),
    overall: l('Ukupni napredak', 'Overall progress'), technical_rating: l('Tehnički napredak', 'Technical progress'),
    tactical_rating: l('Taktički napredak', 'Tactical progress'), physical_rating: l('Fizički napredak', 'Physical progress'),
    mental_rating: l('Mentalni napredak', 'Mental progress'),
  };
  const attributes = [l('Tehničke', 'Technical'), l('Taktičke', 'Tactical'), l('Fizičke', 'Physical'), l('Mentalne', 'Mental')];
  const exclusions: Record<Exclusion, string> = {
    noBaseline: l('Nedostaje početna evaluacija', 'Missing baseline'), noFollowUp: l('Nedostaje naknadna evaluacija', 'Missing follow-up'),
    notComparable: l('Naknadna evaluacija mora biti nakon početne', 'Follow-up must be after the baseline'),
    fewTrainings: l('Manje od osam poznatih ishoda treninga', 'Fewer than eight known training outcomes'),
    lowCoverage: l('Pokrivenost prisutnosti ispod 80 %', 'Attendance coverage below 80%'),
    noDiscipline: l('Nedostaje disciplinski pokazatelj', 'Missing discipline record'), noMinutes: l('Nedostaje potpuna minutaža nastupa', 'Missing complete appearance minutes'),
  };
  const sourceNames = { periodic: l('Posljednja potvrđena periodična', 'Latest confirmed periodic'), final: l('Posljednja potvrđena završna', 'Latest confirmed final') };

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    if (!season) return;
    setLoading(true);
    load({ semester, source }).then((result) => { if (live) setData(result); })
      .catch((failure: Error) => { if (live) setError(failure.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [season, semester, source, load]);
  const players = data?.players ?? emptyPlayers;
  const matrix = useMemo(() => statisticalAxes.map((row, i) => statisticalAxes.map((column, j) =>
    j > i ? null : correlation(players, row, column))), [players]);
  const scatter = useMemo(() => correlation(players, x, y, true), [players, x, y]);
  const representative = scatter.points.find((point) => point.id === focus);
  const cell = (row: number, column: number) => matrix[Math.max(row, column)][Math.min(row, column)]!;
  const today = getTodayInZagreb();
  const observations = useMemo(() => analyticsInsights(overview, data, today), [overview, data, today]);
  const getScore = (player: StatisticalPlayer, key: typeof abilityFields[number], currentMode: Mode) =>
    currentMode === 'baseline' ? player.baseline?.[key] ?? null : currentMode === 'followUp' ? player.followUp?.[key] ?? null : metricValue(player, key);
  const heat = players.filter((player) => player.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => {
      if (sort.key === 'name') return (sort.ascending ? 1 : -1) * (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name, 'hr');
      const av = getScore(a, sort.key, mode);
      const bv = getScore(b, sort.key, mode);
      return (av === null ? bv === null ? 0 : 1 : bv === null ? -1 : (sort.ascending ? 1 : -1) * (av - bv)) || (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name, 'hr');
    });
  const descriptiveAbility = abilityFields.find((item) => item === description);
  const canShowGrades = abilityFields.some((item) => item === description);
  const values = players.map((player) => {
    const key = descriptiveAbility;
    return key ? getScore(player, key, distributionMode) : metricValue(player, description);
  });
  const descriptive = describe(values);
  const distribution = histogram(values.filter((value): value is number => value !== null));
  const bins = distribution.map(({ lower, upper, count }, index) => ({ count,
    label: lower === upper ? short(lower, 4)
      : `[${short(lower, 4)} · ${short(upper, 4)}${index === distribution.length - 1 ? ']' : ')'}`,
  }));
  const descriptionLabels = [l('Valjani zapisi', 'Valid records'), l('Sredina', 'Mean'), l('Medijan', 'Median'), l('Minimum', 'Minimum'),
    l('Maksimum', 'Maximum'), l('Standardna devijacija uzorka', 'Sample standard deviation'), l('Prvi kvartil', 'First quartile'),
    l('Treći kvartil', 'Third quartile'), l('Interkvartilni raspon', 'Interquartile range')];
  const statsValues = descriptive ? [descriptive.count, descriptive.mean, descriptive.median, descriptive.min, descriptive.max,
    descriptive.sd, descriptive.q1, descriptive.q3, descriptive.iqr] : [0, null, null, null, null, null, null, null, null];
  const modeNames = { baseline: l('Početne ocjene', 'Baseline ratings'), followUp: l('Naknadne ocjene', 'Follow-up ratings'),
    difference: l('Razlika', 'Difference') };
  const titles = {
    scatter: l('Raspršeni grafikon', 'Scatter plot'), matrix: l('Korelacijska matrica', 'Correlation matrix'),
    descriptive: l('Raspodjela i deskriptivna statistika', 'Distribution and descriptive statistics'),
    development: l('Matrica razvoja igrača', 'Player development matrix'), insights: l('Analitička zapažanja', 'Analytical observations'),
  };
  const formatInsight = ({ key, values: v }: AnalyticsInsight) => {
    const f = short;
    if (key === 'sport' || key === 'attendance' || key === 'discipline') {
      const label = key === 'sport' ? l('Sportska ocjena', 'Sport rating') : axes[key];
      const unit = key === 'sport' ? '' : '%';
      const difference = key === 'sport' ? '' : l(' p. b.', ' pp');
      return `${label}: ${f(v[0])}${unit} → ${f(v[1])}${unit} (${f(v[1] - v[0])}${difference}). ${l('Zapisima ponderirani prosjeci prve i druge polovice dana s podacima', 'Record-weighted means of the first and second halves of observed days')} (${v[2]} / ${v[3]}).`;
    }
    if (key === 'deduction') return l(`Konačna ocjena u prosjeku je ${f(v[0])} bodova niža za događaje s obje ocjene.`,
      `Final ratings averaged ${f(v[0])} points lower for events with both ratings.`);
    if (key === 'coverage') return l(`Poznat je ishod ${v[0]} očekivanih dolazaka (${f(v[1])} %). Procjena prisutnosti počiva na nepotpunoj evidenciji.`,
      `The outcome is known for ${v[0]} expected attendances (${f(v[1])}%). The attendance estimate relies on incomplete records.`);
    if (key === 'overdue') return l(`${v[0]} spremljenih ciljeva prošlo je rok bez statusa ostvarenja.`, `${v[0]} saved goals are past their due date without achieved status.`);
    if (key === 'baseline' || key === 'followUp') return l(`${v[0]} igrača nema ${key === 'baseline' ? 'potvrđenu početnu' : 'odabranu naknadnu'} evaluaciju. Njihov napredak nije procjenjiv.`,
      `${v[0]} players lack ${key === 'baseline' ? 'a confirmed baseline' : 'the selected follow-up'}. Their progress cannot be estimated.`);
    if (key === 'range') return l(`Najmanja prosječna promjena: ${attributes[v[0]]} (${f(v[1])}). Najveća: ${attributes[v[2]]} (${f(v[3])}). Uspoređeni su isti igrači.`,
      `Lowest mean change: ${attributes[v[0]]} (${f(v[1])}). Highest: ${attributes[v[2]]} (${f(v[3])}). Both values use the same players.`);
    return `${axes[key as StatisticalAxis]}: ${f(v[0])} · ${l('prosječna razlika između potvrđene početne i naknadne ocjene', 'mean difference between confirmed baseline and follow-up')}`;
  };
  const dates = new Intl.DateTimeFormat(hr ? 'hr' : 'en', { dateStyle: 'medium', timeZone: 'Europe/Zagreb' });
  const calendarDate = (date?: string) => date ? dates.format(new Date(`${date}T12:00:00Z`)) : '—';
  const period = (window: { from?: string; to?: string }) => `${calendarDate(window.from)} → ${calendarDate(window.to)}`;
  const smallNote = l('Mali uzorak', 'Small sample');
  const unavailable = l('Nedostupno', 'Unavailable');
  const noData = l('Nema dovoljnih usporedivih podataka.', 'Insufficient comparable data.');
  const report: AnalyticsCsvRow[] = [
    ...filters, [l('Polusezona', 'Half-season'), semester], [l('Izvor evaluacije', 'Assessment source'), sourceNames[source]],
    [l('Raspon naknadnih evaluacija', 'Follow-up window'), data?.period.dateFrom ?? null, data?.period.dateTo ?? null],
    [titles.scatter, axes[x], axes[y]], ['Spearman ρ', numeric(scatter.coefficient)],
    ['95 % CI', numeric(scatter.confidence?.[0] ?? null), numeric(scatter.confidence?.[1] ?? null)],
    [l('Dostupni / uključeni / isključeni', 'Available / included / excluded'), scatter.available, scatter.included, scatter.excluded],
    [l('Pokrivenost uzorka (%)', 'Sample coverage (%)'), percentCell(scatter.coverage)],
    [l('Samo zapisana prisutnost', 'Recorded attendance only'), scatter.recordedOnly],
    ...Object.entries(scatter.exclusions).map(([key, count]): AnalyticsCsvRow => [exclusions[key as Exclusion], count]),
    ...(scatter.included >= 5 ? scatter.points.map((point): AnalyticsCsvRow => [point.name, x === 'attendance' || x === 'discipline' ? percentCell(point.x) : numeric(point.x),
      y === 'attendance' || y === 'discipline' ? percentCell(point.y) : numeric(point.y)]) : []),
    [titles.matrix, 'X', 'Y', 'ρ', 'n', l('Napomena', 'Note')],
    ...statisticalAxes.flatMap((column, j) => statisticalAxes.map((row, i): AnalyticsCsvRow =>
      [titles.matrix, axes[row], axes[column], numeric(cell(i, j).coefficient), cell(i, j).included, cell(i, j).small ? smallNote : null])),
    [titles.descriptive, axes[description]],
    ...descriptionLabels.map((label, index): AnalyticsCsvRow => [label, numeric(statsValues[index])]),
    ...bins.map((bin): AnalyticsCsvRow => [bin.label, bin.count]),
    [titles.development, modeNames[mode], ...attributes, l('Poznati treninzi', 'Known trainings'),
      l('Očekivani treninzi', 'Expected trainings'), l('Pokrivenost prisutnosti (%)', 'Attendance coverage (%)'),
      l('Disciplinski zapisi', 'Discipline records'), l('Poznata minutaža', 'Known minutes records'), l('Nastupi', 'Appearances')],
    ...heat.map((player): AnalyticsCsvRow => [player.name, period({ from: player.baselineDate ?? undefined, to: player.followUpDate ?? undefined }),
      ...abilityFields.map((key) => numeric(getScore(player, key, mode))), player.knownTrainings, player.expectedTrainings,
      percentCell(player.coverage), player.disciplineCount, player.minutesCount, player.appearances]),
    [titles.insights],
    ...observations.map((item): AnalyticsCsvRow => [formatInsight(item), item.from ?? null, item.to ?? null, item.count]),
  ];

  return <>
    <section className={box}>
      <h3 className="mb-3 font-bold">{l('Napredna analitika', 'Advanced analytics')}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
        <label>{l('Sportska polusezona', 'Sporting half-season')}<select className={field} value={semester} onChange={(event) => setSemester(event.target.value as typeof semester)}>
          <option value="autumn">{l('Jesenska', 'Autumn')}</option><option value="spring">{l('Proljetna', 'Spring')}</option>
        </select></label>
        <label>{l('Naknadna evaluacija', 'Follow-up assessment')}<select className={field} value={source} onChange={(event) => setSource(event.target.value as typeof source)}>
          {sources.map((key) => <option key={key} value={key}>{sourceNames[key]}</option>)}
        </select></label>
      </div>
      {!season && <p className="mt-3 text-sm text-slate-600">{l('Odaberite jednu sezonu za statističku analizu.', 'Select one season for statistical analysis.')}</p>}
      {season && loading && <p role="status" className="mt-3 text-sm">{l('Učitavanje…', 'Loading…')}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {data && <p className="my-3 text-sm text-slate-600">{sourceNames[source]} · {period({ from: data.period.dateFrom, to: data.period.dateTo })}</p>}
      <AnalyticsExportButtons hr={hr} rows={report} />
    </section>
    {data && <>
      <section className={box}>
        <h3 className="mb-3 font-bold">{titles.scatter}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
          <label>{l('Os X', 'X axis')}<select className={field} value={x} onChange={(event) => setX(event.target.value as StatisticalAxis)}>
            {statisticalAxes.filter((axis) => axis !== y).map((axis) => <option key={axis} value={axis}>{axes[axis]}</option>)}
          </select></label>
          <label>{l('Os Y', 'Y axis')}<select className={field} value={y} onChange={(event) => setY(event.target.value as StatisticalAxis)}>
            {statisticalAxes.filter((axis) => axis !== x).map((axis) => <option key={axis} value={axis}>{axes[axis]}</option>)}
          </select></label>
        </div>
        <p className="my-2 text-sm">{axes[x]} × {axes[y]} · {l('Dostupni / uključeni / isključeni', 'Available / included / excluded')} {scatter.available} / {scatter.included} / {scatter.excluded}
          {' · '}{l('Pokrivenost uzorka', 'Sample coverage')} {formatMeasure(scatter.coverage, hr ? 'hr' : 'en', '%')}</p>
        <p className="mb-2 text-sm">Spearman ρ = {short(scatter.coefficient, 3)} · 95 % CI {scatter.confidence ? `[${short(scatter.confidence[0], 3)}, ${short(scatter.confidence[1], 3)}]` : unavailable} {scatter.small && ` · ${smallNote}`}</p>
        {scatter.recordedOnly > 0 && <p className="text-sm">{l('Samo zabilježena prisutnost, bez pouzdanog očekivanog sastava', 'Recorded attendance only, without a reliable expected roster')} · {scatter.recordedOnly}</p>}
        {!!Object.keys(scatter.exclusions).length && <ul className="my-2 list-inside list-disc text-sm text-slate-600">
          {Object.entries(scatter.exclusions).map(([key, count]) => <li key={key}>{exclusions[key as Exclusion]} · {count}</li>)}
        </ul>}
        {scatter.included >= 5 ? <>
          <Scatter points={scatter.points} x={axes[x]} y={axes[y]} xAxis={x} yAxis={y} hr={hr} focus={setFocus} active={focus} open={openPlayer} />
          <label className="block max-w-sm text-sm print:hidden">{l('Odaberi točku ili igrača', 'Select a point or player')}
            <select className={field} value={representative?.id ?? ''} onChange={(event) => setFocus(event.target.value)}>
              <option value="">{l('Odaberi igrača', 'Select player')}</option>{scatter.points.map((point) => <option key={point.id} value={point.id}>{point.name}</option>)}
            </select>
          </label>
          {representative && <button className="min-h-11 text-left text-sm underline print:hidden" onClick={() => openPlayer(representative.id)}>
            {representative.name} · {axes[x]} {short(representative.x)} · {axes[y]} {short(representative.y)}
          </button>}
        </> : <p className="text-sm text-slate-600">{noData}</p>}
        {scatter.included >= 10 && scatter.coefficient === null && <p className="text-sm">{l('Koeficijent je nedefiniran kad pokazatelj nema varijabilnosti.', 'The coefficient is undefined for a constant indicator.')}</p>}
      </section>
      <section className={box}>
        <div data-analytics-matrix-lead><h3 className="font-bold">{titles.matrix}</h3>
        <p className="my-2 text-sm text-slate-600">{l('Svaka ćelija koristi svoje potpune parove. Zeleno označava pozitivnu, crveno negativnu povezanost. Nula je bijela, a crtica na sivoj podlozi označava nedostupnu vrijednost.', 'Each cell uses its own complete pairs. Green denotes positive and red negative association. Zero has a white background; a dash on gray indicates unavailable data.')}</p></div>
        <div className="overflow-x-auto print:overflow-visible"><table data-analytics-correlation className="w-full text-center text-xs print:table-fixed">
          <thead><tr><th scope="col">ρ / n</th>{statisticalAxes.map((axis) => <th scope="col" className="min-w-20 p-2 [overflow-wrap:anywhere] print:min-w-0 print:p-1" key={axis}>{axes[axis]}</th>)}</tr></thead>
          <tbody>{statisticalAxes.map((row, i) => <tr key={row}>
            <th scope="row" className="p-2 text-left [overflow-wrap:anywhere] print:p-1">{axes[row]}</th>
            {statisticalAxes.map((column, j) => {
              const result = cell(i, j);
              const color = result.coefficient === null ? '#e2e8f0' : result.coefficient === 0 ? '#ffffff'
                : result.coefficient > 0 ? '#bbf7d0' : '#fecaca';
              return <td key={column} className="border border-slate-300 p-1.5 tabular-nums print:p-1 print:[print-color-adjust:exact]" style={{ backgroundColor: color, color: '#0f172a' }}>
                {row !== column ? <button className="block min-h-10 w-full" aria-label={`${axes[row]} × ${axes[column]} · ρ ${short(result.coefficient, 3)} · n ${result.included}`}
                  onClick={() => { setX(column); setY(row); }}><b>{short(result.coefficient, 3)}</b><br />n = {result.included}{result.small && <small className="block">{smallNote}</small>}</button>
                  : <><b>{short(result.coefficient, 3)}</b><br />n = {result.included}{result.small && <small className="block">{smallNote}</small>}</>}
              </td>;
            })}
          </tr>)}</tbody>
        </table></div>
      </section>
      <section className={box}>
        <h3 className="mb-3 font-bold">{titles.descriptive}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
          <label>{l('Pokazatelj', 'Indicator')}<select className={field} value={description} onChange={(event) => setDescription(event.target.value as StatisticalAxis)}>
            {statisticalAxes.map((axis) => <option key={axis} value={axis}>{axes[axis]}</option>)}
          </select></label>
          {canShowGrades && <label>{l('Prikaz ocjene', 'Rating view')}<select className={field} value={distributionMode} onChange={(event) => setDistributionMode(event.target.value as Mode)}>
            {Object.entries(modeNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>}
        </div>
        <p className="my-3 text-sm">{axes[description]} {canShowGrades && `· ${modeNames[distributionMode]}`}</p>
        <dl className="my-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {descriptionLabels.map((label, index) => <div key={label}><dt>{label}</dt><dd className="font-bold">{short(statsValues[index])}</dd></div>)}
        </dl>
        <p className="mb-2 text-sm">{l('Broj igrača po intervalu. Desna granica uključena je samo u posljednjem intervalu.',
          'Players per interval. Only the last interval includes its upper bound.')}</p>
        <AnalyticsBars neutral language={hr ? 'hr' : 'en'} values={bins} empty={noData} />
      </section>
      <section className={box}>
        <h3 className="mb-3 font-bold print:hidden">{titles.development}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
          <label>{l('Pretraži igrače', 'Search players')}<input className={field} type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <label>{l('Prikaz matrice', 'Matrix view')}<select className={field} value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
            {Object.entries(modeNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
        </div>
        <div data-analytics-matrix-lead>
        <h3 className="hidden font-bold print:block">{titles.development}</h3>
        <p className="my-3 text-sm text-slate-600">{modeNames[mode]} · {mode === 'difference' ? l('Zeleno +, crveno −, neutralno 0, siva crtica —.', 'Green +, red −, neutral 0, gray dash —.') : l('Ljestvica 1–10. Crtica označava nedostupnu ocjenu.', 'Scale 1–10. A dash indicates a missing rating.')}</p></div>
        {heat.length ? <div className="overflow-x-auto print:overflow-visible"><table data-analytics-development className="w-full text-left text-sm print:table-fixed">
          <thead><tr>{(['name', ...abilityFields] as const).map((key, index) => <th key={key} scope="col"
            aria-sort={sort.key !== key ? undefined : sort.ascending ? 'ascending' : 'descending'}>
            <button className="min-h-11 px-2 text-left [overflow-wrap:anywhere]" onClick={() => setSort({ key, ascending: sort.key !== key || !sort.ascending })}>
              {index === 0 ? l('Igrač', 'Player') : attributes[index - 1]} {sort.key === key ? sort.ascending ? '↑' : '↓' : ''}
            </button></th>)}</tr></thead>
          <tbody>{heat.map((player) => <tr key={player.id} className="border-t border-slate-100">
            <th scope="row"><button onClick={() => openPlayer(player.id)} className="min-h-11 px-2 text-left underline [overflow-wrap:anywhere]">{player.name}</button></th>
            {abilityFields.map((key) => {
              const value = getScore(player, key, mode);
              const palette = value === null ? ['#e2e8f0', '#334155'] : mode !== 'difference' ? ['#dbeafe', '#1e3a8a']
                : value > 0 ? ['#bbf7d0', '#14532d'] : value < 0 ? ['#fecaca', '#7f1d1d'] : ['#f8fafc', '#0f172a'];
              return <td key={key} className="border border-slate-300 px-2 py-2 font-semibold tabular-nums print:py-1"
                style={{ backgroundColor: palette[0], color: palette[1] }}>
                {value !== null && value > 0 && mode === 'difference' ? '+' : ''}{short(value)}
              </td>;
            })}
          </tr>)}</tbody>
        </table></div> : <p className="text-sm text-slate-600">{noData}</p>}
      </section>
    </>}
    <section className={box}>
      <h3 className="mb-3 font-bold">{titles.insights}</h3>
      {observations.length ? <ul className="divide-y divide-slate-100 text-sm">
        {observations.map((item) => <li key={item.key} className="py-2">
          <span>{formatInsight(item)}</span>
          <span className="mt-1 block text-xs text-slate-600">{period(item)} · {l('Relevantnih zapisa ili igrača', 'Relevant records or players')} {item.count}</span>
        </li>)}
      </ul> : <p className="text-sm text-slate-600">{l('Nema dovoljno podataka ili promjene nisu dosegnule operativne pragove.', 'Data are insufficient or changes are below the operational thresholds.')}</p>}
    </section>
    <details className={box} open>
      <summary className="cursor-pointer font-bold">{l('Metodologija i ograničenja', 'Methods and limitations')}</summary>
      <div className="mt-2 space-y-2 text-sm text-slate-700">
        <p>{l('Po igraču se koristi jedna potvrđena početna i posljednja odabrana naknadna evaluacija iste polusezone. Mjere događaja računaju se nakon početne do uključivo datuma naknadne evaluacije. Nepoznata minutaža bilo kojeg evidentiranog nastupa isključuje par s minutažom.',
          'Each player contributes one confirmed baseline and the latest selected follow-up from the same half-season. Event metrics cover dates after the baseline through the follow-up date. Unknown minutes for any recorded appearance exclude minutes pairs.')}</p>
        <p>{l('Prisutnost traži osam poznatih ishoda i najmanje 80 % pokrivenosti kad je očekivani sastav poznat za sve relevantne treninge. Potvrđeni sastavi imaju prednost pred povijesno rekonstruiranima. Uz nepoznati sastav prikazuje se stopa poznatih ishoda bez postotka pokrivenosti. Postoci pokrivenosti parova koriste broj dostupnih igrača kao nazivnik.',
          'Attendance requires eight known outcomes and at least 80% coverage when the expected roster is known for all relevant sessions. Confirmed rosters take precedence over reconstructed rosters. If a roster is unknown, the known-outcome attendance rate has no coverage percentage. Pair coverage uses the available players as the denominator.')}</p>
        <p>{l('Spearman koristi prosječne rangove kod izjednačenja. Za 0–4 para nema analize, za 5–9 postoji samo grafikon, a za 10–29 koeficijent nosi upozorenje. Za 30–2.000 parova koristi se 600 ponovljivih bootstrap uzoraka parova igrača i percentili 2,5 i 97,5 %, ako je barem 95 % procjena valjano i interval nije degeneriran. Interval pretpostavlja neovisnost igrača.',
          'Spearman uses average ranks for ties. There is no analysis for 0–4 pairs, a plot only for 5–9, and a small-sample warning for 10–29. For 30–2,000 pairs, the interval uses the 2.5th and 97.5th percentiles of 600 reproducible player-pair bootstrap samples when at least 95% of estimates are valid and the interval is non-degenerate. The interval assumes independent players.')}</p>
        <p>{l('Kvartili koriste linearnu interpolaciju na položaju (n − 1)p. Standardna devijacija uzorka koristi nazivnik n − 1. Razlike i povezanosti opisuju promatrane podatke. Korelacija ne dokazuje uzročnost.',
          'Quartiles use linear interpolation at position (n − 1)p. Sample standard deviation uses n − 1. Differences and associations describe the observed data. Correlation does not establish causation.')}</p>
        <p>{l('Operativni pragovi zapažanja: najmanje dva datuma u svakoj polovici, po pet ocjena ili osam ishoda prisutnosti, te promjena od 0,5 boda ili 10 postotnih bodova. Za sposobnosti i odbitke treba po pet usporedivih zapisa, a za nepotpunu evidenciju osam očekivanih dolazaka. Rokovi i manjkave evaluacije temelje se na evidentiranom stanju. Pragovi služe pregledu podataka i nemaju znanstvenu validaciju.',
          'Operational thresholds: at least two dates per half, five ratings or eight attendance outcomes per half, and a change of 0.5 points or 10 percentage points. Ability and deduction observations require five comparable records, and partial attendance requires eight expected attendances. Due dates and missing assessments reflect recorded status. These thresholds guide data review and have no scientific validation.')}</p>
      </div>
    </details>
  </>;
}
