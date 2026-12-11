import type { MatchResultSeries } from '../../shared/reports.ts';
import { formatMeasure } from '../../shared/analytics-format.ts';
import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { layoutTimeTicks, timePosition } from '../lib/analytics-chart-layout.ts';

const patterns = ['', '6 3', '2 3', '8 3 2 3'];
const colors = ['#15803d', '#2563eb', '#7c3aed', '#b45309', '#b91c1c', '#64748b'];

export function useAnalyticsChartWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const measured = Math.floor(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(measured);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

interface TrendProps {
  labels: string[];
  series: { label: string; values: (number | null)[]; counts: number[] }[];
  limit: number;
  unit: string;
  empty: string;
  samples: string;
  language: 'hr' | 'en';
  printFriendly?: boolean;
}

export function AnalyticsTrend(props: TrendProps) {
  if (!props.series.some(({ values }) => values.some((value) => value !== null))) {
    return <p className="text-sm text-slate-500">{props.empty}</p>;
  }
  return <TrendChart {...props} />;
}

function TrendChart({ labels, series, limit, unit, samples, language, printFriendly }: TrendProps) {
  const { ref, width } = useAnalyticsChartWidth();
  const id = useId();
  const [active, setActive] = useState<string>();
  const pointRefs = useRef(new Map<string, SVGGElement>());
  const locale = language === 'hr' ? 'hr-HR' : 'en-GB';
  const timeline = useMemo(() => labels.map((label) => Date.parse(label)), [labels]);
  const numbers = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const dates = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }), [locale]);
  const left = limit >= 100 ? 48 : 36;
  const right = width - 14;
  const height = width < 450 ? 210 : 250;
  const bottom = height - 33;
  const x = (index: number) => timePosition(timeline[index], timeline[0], timeline.at(-1)!, left, right);
  const observed = series.flatMap(({ values }) => values.filter((value): value is number => value !== null));
  const min = Math.min(limit === 10 && unit !== '%' ? 1 : 0, ...observed);
  const max = Math.max(limit, ...observed);
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - 14);
  const ticks = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d');
    if (context) context.font = '12px system-ui, sans-serif';
    return layoutTimeTicks(timeline, width, left, right, locale, (label) => context?.measureText(label).width ?? label.length * 8);
  }, [timeline, width, left, right, locale]);
  const points = series.flatMap((item, index) => item.values.flatMap((value, at) => value === null ? [] : [{
    key: `${index}:${labels[at]}`, item, index, at, value,
  }])).sort((a, b) => a.at - b.at || a.index - b.index);
  const selected = points.find((point) => point.key === active);
  const detail = (point: typeof points[number]) => {
    const suffix = unit === '%' ? ' %' : unit ? ` ${unit}` : ' / 10';
    return `${dates.format(timeline[point.at])} · ${point.item.label} · ${formatMeasure(point.value, language, unit === '%' ? '%' : '')}${unit === '%' ? '' : suffix} · ${samples} ${numbers.format(point.item.counts[point.at])}`;
  };

  return <div ref={ref} className="min-w-0 print:break-inside-avoid" data-analytics-trend>
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" fontFamily="system-ui, sans-serif" role="group"
      aria-label={language === 'hr' ? 'Vremenski grafikon' : 'Time series chart'}>
      {[min, (min + max) / 2, max].map((tick) => <g key={tick}>
        <line x1={left} y1={y(tick)} x2={right} y2={y(tick)} stroke="#e2e8f0" />
        <text data-axis="y" x={left - 7} y={y(tick) + 4} textAnchor="end" fontSize="12" fill="#475569">{formatMeasure(tick, language, unit)}</text>
      </g>)}
      {points.map(({ key, item, at, index, value }) => {
        const previous = at > 0 ? item.values[at - 1] : null;
        return previous == null ? null : <line key={key} x1={x(at - 1)} x2={x(at)} y1={y(previous)} y2={y(value)}
          stroke={colors[index % colors.length]} strokeDasharray={printFriendly ? patterns[index % patterns.length] : undefined} strokeWidth="1.7" />;
      })}
      {points.map((point, index) => <g key={point.key}
        ref={(element) => { if (element) pointRefs.current.set(point.key, element); else pointRefs.current.delete(point.key); }}
        data-trend-point={labels[point.at]} role="button" aria-label={detail(point)} aria-describedby={id}
        tabIndex={(selected?.key ?? points[0].key) === point.key ? 0 : -1}
        onFocus={() => setActive(point.key)} onPointerEnter={(event) => { if (event.pointerType === 'mouse') setActive(point.key); }}
        onClick={() => setActive(point.key)} className="cursor-pointer outline-none focus-visible:[&>circle:last-child]:stroke-slate-900"
        onKeyDown={(event) => {
          const indexByKey: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: points.length - 1 };
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActive(point.key); }
          if (event.key === 'Escape') setActive(undefined);
          if (!(event.key in indexByKey)) return;
          event.preventDefault();
          const next = points[Math.max(0, Math.min(indexByKey[event.key], points.length - 1))];
          pointRefs.current.get(next.key)?.focus();
        }}>
        <circle cx={x(point.at)} cy={y(point.value)} r="9" fill="transparent" />
        <circle cx={x(point.at)} cy={y(point.value)} r={point.key === active ? 5 : labels.length > 50 ? 2 : 3}
          fill={colors[point.index % colors.length]} stroke="white" strokeWidth="1" />
      </g>)}
      {ticks.map(({ label, x, tickX }) => <g key={label}>
        <line x1={tickX} y1={bottom} x2={x} y2={bottom + 7} stroke="#cbd5e1" />
        <text data-axis="x" x={x} y={height - 10} textAnchor="middle" fontSize="12" fill="#475569">{label}</text>
      </g>)}
    </svg>
    <div id={id} role="status" className="mt-1 min-h-9 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-700 [overflow-wrap:anywhere] print:hidden">
      {selected ? detail(selected) : language === 'hr' ? 'Odaberite točku za detalje. Strelice pomiču fokus.' : 'Select a point for details. Use arrow keys to navigate.'}
    </div>
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-700">
      {series.map((item, index) => <li key={item.label} className="max-w-full [overflow-wrap:anywhere]">
        {printFriendly ? <svg className="mr-1 inline-block h-3 w-7" viewBox="0 0 28 12" aria-hidden>
          <line x1="0" x2="28" y1="6" y2="6" stroke={colors[index % colors.length]} strokeWidth="2" strokeDasharray={patterns[index % patterns.length]} />
        </svg> : <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />}
        {item.label} · {samples} {numbers.format(item.counts.reduce((sum, count) => sum + count, 0))}
      </li>)}
    </ul>
  </div>;
}

export function AnalyticsBars({ values, empty, segmented = false, neutral = false, language = 'hr' }: {
  values: { label: string; count: number }[]; empty: string; segmented?: boolean; neutral?: boolean; language?: 'hr' | 'en';
}) {
  const color = (index: number) => neutral ? '#475569' : colors[index % colors.length];
  const total = values.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <p className="text-sm text-slate-500">{empty}</p>;
  const max = Math.max(...values.map((item) => item.count));
  return <>
    {segmented && <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="mb-3 h-3 w-full rounded" aria-hidden>
      {values.map(({ label, count }, index) => <rect key={label} x={values.slice(0, index).reduce((sum, item) => sum + item.count, 0) * 100 / total}
        width={count * 100 / total} height="8" fill={color(index)} />)}
    </svg>}
    <ul className="space-y-2 text-sm text-slate-700" data-analytics-bars>
      {values.map(({ label, count }, index) => <li key={label}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2"><span className="[overflow-wrap:anywhere]"><span className="mr-2 inline-block size-2 rounded-full" aria-hidden style={{ backgroundColor: color(index) }} />{label}</span><b className="tabular-nums">{formatMeasure(count, language)}</b></div>
        {!segmented && <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="mt-1 h-1.5 w-full rounded bg-slate-100" aria-hidden>
          <rect width={count * 100 / max} height="6" fill={color(index)} />
        </svg>}
      </li>)}
    </ul>
  </>;
}

export function MatchResultCharts({ series, language }: { series: MatchResultSeries[]; language: 'hr' | 'en' }) {
  const hr = language === 'hr';
  return <div className="grid gap-4 sm:grid-cols-2">
    {series.map(item => {
      const extent = Math.max(1, ...item.goals.map(goal => Math.abs(goal.count ?? 0)));
      return <div key={item.label} className="min-w-0">
        <h4 className="font-semibold">{item.label}</h4>
        <p className="mb-2 text-sm">{hr ? 'Poznati rezultati' : 'Known results'} · {formatMeasure(item.known, language)} / {formatMeasure(item.fixtures, language)}</p>
        <AnalyticsBars segmented language={language} empty={hr ? 'Nema poznatih rezultata.' : 'No known results.'}
          values={item.outcomes.flatMap(point => point.count === null ? [] : [{
            label: `${point.label} · ${formatMeasure(point.percentage, language, '%')}`, count: point.count,
          }])} />
        {item.known > 0 && <ul className="mt-3 space-y-2 text-sm">
          {item.goals.map(({ label, count }) => count !== null && <li key={label}>
            <div className="flex justify-between gap-2"><span>{label}</span><b>{formatMeasure(count, language)}</b></div>
            <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="h-1.5 w-full bg-slate-100" aria-hidden>
              <line x1="50" x2="50" y1="0" y2="6" stroke="#64748b" />
              <rect x={50 + Math.min(0, count) / extent * 50} width={Math.abs(count) / extent * 50} height="6"
                fill={count < 0 ? '#9a3412' : '#1d4ed8'} />
            </svg>
          </li>)}
        </ul>}
      </div>;
    })}
  </div>;
}
