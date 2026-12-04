import React from 'react';

const colors = ['#15803d', '#2563eb', '#7c3aed', '#b45309', '#b91c1c', '#64748b'];

export function AnalyticsTrend({ labels, series, limit, unit, empty, samples }: {
  labels: string[];
  series: { label: string; values: (number | null)[]; counts: number[] }[];
  limit: number;
  unit: string;
  empty: string;
  samples: string;
}) {
  if (!series.some(({ values }) => values.some((value) => value !== null))) return <p className="text-sm text-slate-500">{empty}</p>;
  const timeline = labels.map((label) => Date.parse(label));
  const span = timeline.at(-1)! - timeline[0];
  const x = (index: number) => span ? 35 + (timeline[index] - timeline[0]) * 295 / span : 180;
  const y = (value: number) => 112 - (value / limit) * 92;
  return <>
    <svg viewBox="0 0 360 142" role="img" aria-label={series.map((item) => item.label).join(', ')} className="w-full max-h-64">
      {[0, 0.5, 1].map((part) => <g key={part}>
        <line x1="35" y1={y(limit * part)} x2="330" y2={y(limit * part)} stroke="#e2e8f0" />
        <text x="30" y={y(limit * part) + 3} textAnchor="end" fontSize="8" fill="#475569">{limit * part}{unit}</text>
      </g>)}
      {series.map((item, index) => <g key={item.label} stroke={colors[index % colors.length]} fill={colors[index % colors.length]}>
        {item.values.map((value, at) => {
          if (value === null) return null;
          const previous = at > 0 ? item.values[at - 1] : null;
          return <g key={labels[at]}>
            {previous !== null && <line x1={x(at - 1)} x2={x(at)} y1={y(previous)} y2={y(value)} strokeWidth="1.7" />}
            <circle cx={x(at)} cy={y(value)} r={labels.length > 50 ? '1.2' : '2.7'}>
              <title>{labels[at]} · {item.label} {value.toFixed(2)}{unit} · {samples} {item.counts[at]}</title>
            </circle>
          </g>;
        })}
      </g>)}
      {labels.map((label, index) => (index === 0 || index === labels.length - 1 ||
        (labels.length > 3 && index === Math.floor(labels.length / 2))) &&
        <text key={label} x={x(index)} y="133" fontSize="8" textAnchor="middle" fill="#475569">{label}</text>)}
    </svg>
    <ul className="flex flex-wrap gap-3 text-xs text-slate-700">
      {series.map((item, index) => <li key={item.label}><span aria-hidden className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
        {item.label} · {samples} {item.counts.reduce((sum, count) => sum + count, 0)}</li>)}
    </ul>
  </>;
}

export function AnalyticsBars({ values, empty, segmented = false }: {
  values: { label: string; count: number }[]; empty: string; segmented?: boolean;
}) {
  const total = values.reduce((sum, item) => sum + item.count, 0);
  if (!total) return <p className="text-sm text-slate-500">{empty}</p>;
  const max = Math.max(...values.map((item) => item.count));
  return <>
    {segmented && <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="mb-3 h-3 w-full rounded" aria-hidden>
      {values.map(({ label, count }, index) => <rect key={label} x={values.slice(0, index).reduce((sum, item) => sum + item.count, 0) * 100 / total}
        width={count * 100 / total} height="8" fill={colors[index % colors.length]} />)}
    </svg>}
    <ul className="space-y-2 text-sm text-slate-700">
      {values.map(({ label, count }, index) => <li key={label}>
        <div className="flex justify-between gap-2"><span><span className="mr-2 inline-block size-2 rounded-full" aria-hidden style={{ backgroundColor: colors[index % colors.length] }} />{label}</span><b>{count}</b></div>
        {!segmented && <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="mt-1 h-1.5 w-full rounded bg-slate-100" aria-hidden>
          <rect width={count * 100 / max} height="6" fill={colors[index % colors.length]} />
        </svg>}
      </li>)}
    </ul>
  </>;
}
