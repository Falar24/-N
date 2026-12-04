import { SemesterProgressPanel } from './SemesterPanels.tsx';
import { PlayerScoringPanel } from './ScoringPanels.tsx';
import { evaluationSource } from '../../shared/match-events.ts';
import { eventInput } from './MatchEventForms.tsx';
import { useEffect, useMemo, useState } from 'react';
import type { PlayerEvaluationWithDetails } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

const abilities = [
  { key: 'technical', color: '#15803d' },
  { key: 'tactical', color: '#1d4ed8' },
  { key: 'physical', color: '#b45309' },
  { key: 'mental', color: '#7e22ce' },
] as const;

const ratingTicks = [1, 2, 4, 6, 8, 10];
const radarAxes = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const firstColor = '#1d4ed8';
const lastColor = '#15803d';

function radarPoint(axis: number, rating: number) {
  const [x, y] = radarAxes[axis];
  return `${180 + x * rating * 8},${110 + y * rating * 8}`;
}

function dailyAverages(evaluations: PlayerEvaluationWithDetails[]) {
  const days = new Map<string, { count: number; totals: number[] }>();
  for (const evaluation of evaluations) {
    const date = evaluation.evaluation_date.slice(0, 10);
    const day = days.get(date) ?? { count: 0, totals: [0, 0, 0, 0] };
    day.count += 1;
    abilities.forEach(({ key }, index) => {
      day.totals[index] += evaluation[`${key}_rating`];
    });
    days.set(date, day);
  }

  return Array.from(days, ([date, day]) => ({
    date,
    ratings: day.totals.map((total) => total / day.count),
  })).sort((a, b) => a.date.localeCompare(b.date));
}

export function DevelopmentEvaluations({ playerId, seasonFilter, categoryFilter }: {
  playerId: string;
  seasonFilter: string;
  categoryFilter: string;
}) {
  const { token, clearSession, language, t } = useAuth();
  const labels = t.development;
  const [sourceFilter, setSourceFilter] = useState<ReturnType<typeof evaluationSource> | 'all'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<{
    playerId: string;
    token: typeof token;
    evaluations: PlayerEvaluationWithDetails[];
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setResult(null);
    const query = new URLSearchParams({ playerId });
    apiRequest<{ evaluations: PlayerEvaluationWithDetails[] }>(`/api/evaluations?${query}`, {
      token,
      onUnauthorized: () => { if (active) clearSession(); },
    }).then(
      ({ evaluations }) => {
        if (active) setResult({ playerId, token, evaluations, failed: false });
      },
      () => {
        if (active) setResult({ playerId, token, evaluations: [], failed: true });
      },
    );
    return () => { active = false; };
  }, [playerId, token, clearSession]);

  const current = result?.playerId === playerId && result.token === token ? result : null;
  const days = useMemo(() => dailyAverages((current?.evaluations ?? []).filter((evaluation) => {
    const date = evaluation.evaluation_date.slice(0, 10);
    return evaluation.player_id === playerId &&
      (sourceFilter === 'all' || evaluationSource(evaluation) === sourceFilter) &&
      (seasonFilter === 'ALL' || seasonFilter === evaluation.season_id) &&
      (categoryFilter === 'ALL' || categoryFilter === evaluation.category_id) &&
      (!from || date >= from) && (!to || date <= to);
  })), [current, playerId, seasonFilter, categoryFilter, from, to, sourceFilter]);

  const first = days[0];
  const last = days[days.length - 1];
  const hasTrend = days.length >= 2;
  const invalidRange = Boolean(from && to && from > to);
  const numberFormat = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dateInputClass = 'block w-full min-w-0 min-h-[44px] mt-1 px-3 py-2 border border-slate-300 rounded-lg bg-white';
  const dateX = (date: string) => 38 + 514 *
    (Date.parse(date) - Date.parse(first.date)) / (Date.parse(last.date) - Date.parse(first.date));
  const ratingY = (rating: number) => 156 - (rating - 1) * (136 / 9);

  return (
    <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <h3 className="font-bold text-slate-900">{labels.evaluationsTitle}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm text-slate-700">
          {labels.evaluationFrom}
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={dateInputClass} />
        </label>
        <label className="min-w-0 text-sm text-slate-700">
          {labels.evaluationTo}
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={dateInputClass} />
        </label>
        <label className="text-sm">{t.matchEvents.source}
          <select className={eventInput} value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}>
            {(Object.keys(t.matchEvents.sources) as (typeof sourceFilter)[]).map((source) =>
              <option key={source} value={source}>{t.matchEvents.sources[source]}</option>)}
          </select>
        </label>
      </div>

      {!current ? (
        <p role="status" className="text-sm text-slate-600">{t.common.loading}</p>
      ) : current.failed ? (
        <p role="alert" className="text-sm text-red-700">{labels.evaluationLoadError}</p>
      ) : invalidRange ? (
        <p role="alert" className="text-sm text-red-700">{labels.invalidEvaluationRange}</p>
      ) : !first ? (
        <p className="text-sm text-slate-600">{t.performance.emptyEvaluations}</p>
      ) : (
        <>
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <figure className="min-w-0">
              <figcaption className="font-semibold text-slate-900">{labels.radarTitle}</figcaption>
              <svg viewBox="0 0 360 224" className="mx-auto w-full max-w-sm" role="img" aria-label={labels.radarTitle}>
                {ratingTicks.map((tick) => (
                  <polygon key={tick} points={radarAxes.map((_, axis) => radarPoint(axis, tick)).join(' ')}
                    fill="none" stroke="#cbd5e1" />
                ))}
                {radarAxes.map((_, axis) => {
                  const [x, y] = radarPoint(axis, 10).split(',');
                  return <line key={axis} x1={180} y1={110} x2={x} y2={y} stroke="#cbd5e1" />;
                })}
                {ratingTicks.map((tick) => (
                  <text key={tick} x={185} y={113 - tick * 8} fontSize={10} fill="#475569">{tick}</text>
                ))}
                <polygon points={first.ratings.map((rating, axis) => radarPoint(axis, rating)).join(' ')}
                  fill={firstColor} fillOpacity={0.12} stroke={firstColor} strokeWidth={2.5} />
                {hasTrend && (
                  <polygon points={last.ratings.map((rating, axis) => radarPoint(axis, rating)).join(' ')}
                    fill={lastColor} fillOpacity={0.12} stroke={lastColor} strokeWidth={2.5} strokeDasharray="5 3" />
                )}
                <g fill="#334155" fontSize={13}>
                  <text x={180} y={17} textAnchor="middle">{t.performance.technical}</text>
                  <text x={268} y={114}>{t.performance.tactical}</text>
                  <text x={180} y={211} textAnchor="middle">{t.performance.physical}</text>
                  <text x={92} y={114} textAnchor="end">{t.performance.mental}</text>
                </g>
              </svg>
              <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs font-medium">
                <span style={{ color: firstColor }}>{hasTrend ? labels.firstEvaluation : t.performance.evaluationDate} · {first.date}</span>
                {hasTrend && <span style={{ color: lastColor }}>{labels.lastEvaluation} · {last.date}</span>}
              </div>
            </figure>

            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <caption className="mb-2 text-left text-base font-semibold text-slate-900">{labels.comparisonTitle}</caption>
                <thead className="text-slate-600">
                  <tr>
                    <th scope="col" className="py-2 pr-2">{labels.ability}</th>
                    <th scope="col" className="pr-2">{hasTrend ? labels.firstEvaluation : first.date}</th>
                    {hasTrend && <><th scope="col" className="pr-2">{labels.lastEvaluation}</th><th scope="col">{labels.difference}</th></>}
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {abilities.map(({ key }, index) => {
                    const difference = Number((last.ratings[index] - first.ratings[index]).toFixed(2));
                    const differenceClass = difference > 0 ? 'text-green-700' : difference < 0 ? 'text-red-700' : 'text-slate-600';
                    return (
                      <tr key={key} className="border-t border-slate-100">
                        <th scope="row" className="py-2 pr-2 font-medium">{t.performance[key]}</th>
                        <td>{numberFormat.format(first.ratings[index])}</td>
                        {hasTrend && <>
                          <td>{numberFormat.format(last.ratings[index])}</td>
                          <td className={differenceClass}>{difference > 0 ? '+' : ''}{numberFormat.format(difference || 0)}</td>
                        </>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <figure className="border-t border-slate-100 pt-4">
            <figcaption className="font-semibold text-slate-900">{labels.trendTitle}</figcaption>
            {hasTrend ? (
              <>
                <ul className="my-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
                  {abilities.map(({ key, color }) => (
                    <li key={key} className="inline-flex items-center gap-1.5">
                      <span className="h-1 w-4 rounded-full" style={{ backgroundColor: color }} />
                      {t.performance[key]}
                    </li>
                  ))}
                </ul>
                <svg viewBox="0 0 590 184" className="w-full max-w-3xl" role="img" aria-label={labels.trendTitle}>
                  {ratingTicks.map((tick) => (
                    <g key={tick}>
                      <text x={20} y={ratingY(tick) + 4} fontSize={13} fill="#475569">{tick}</text>
                      <line x1={38} y1={ratingY(tick)} x2={552} y2={ratingY(tick)} stroke="#e2e8f0" />
                    </g>
                  ))}
                  {abilities.map(({ key, color }, index) => (
                    <polyline key={key} fill="none" stroke={color} strokeWidth={6.5 - index * 1.5} strokeLinejoin="round"
                      points={days.map(({ date, ratings }) => `${dateX(date)},${ratingY(ratings[index])}`).join(' ')} />
                  ))}
                  <text x={38} y={177} fontSize={13} fill="#475569">{first.date}</text>
                  <text x={552} y={177} textAnchor="end" fontSize={13} fill="#475569">{last.date}</text>
                </svg>
                <details className="mt-2 text-xs text-slate-700 sm:text-sm">
                  <summary className="cursor-pointer font-medium">{t.performance.progressDetails}</summary>
                  <div className="overflow-x-auto">
                    <table className="mt-2 text-left tabular-nums">
                      <thead><tr>
                        <th scope="col" className="pr-3">{t.performance.evaluationDate}</th>
                        {abilities.map(({ key }) => <th key={key} scope="col" className="pr-3">{t.performance[key]}</th>)}
                      </tr></thead>
                      <tbody>
                        {days.map(({ date, ratings }) => (
                          <tr key={date} className="border-t border-slate-100">
                            <th scope="row" className="py-1 pr-3 font-medium whitespace-nowrap">{date}</th>
                            {abilities.map(({ key }, index) => (
                              <td key={key} className="pr-3">{numberFormat.format(ratings[index])}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            ) : <p className="mt-2 text-sm text-slate-600">{t.performance.progressInsufficient}</p>}
          </figure>
        </>
      )}
      <SemesterProgressPanel key={playerId} playerId={playerId} seasonId={seasonFilter} />
      <PlayerScoringPanel key={playerId} playerId={playerId} seasonId={seasonFilter} categoryId={categoryFilter} from={from} to={to} />
    </section>
  );
}
