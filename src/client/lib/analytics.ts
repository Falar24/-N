import type { AnalyticsDashboard } from '../../shared/analytics.ts';

type PlayerRow = AnalyticsDashboard['rows'][number];

export function analyticsPlayerPage(rows: PlayerRow[], options: {
  query: string; key: keyof PlayerRow; ascending: boolean; page: number; size: number;
}) {
  const query = options.query.trim().toLocaleLowerCase();
  const matches = rows.filter((row) => [row.name, row.category, row.season].some((value) => value.toLocaleLowerCase().includes(query)));
  const sorted = matches.sort((a, b) => {
    const left = options.key === 'name' ? a.sortName ?? a.name : a[options.key];
    const right = options.key === 'name' ? b.sortName ?? b.name : b[options.key];
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    const comparison = typeof left === 'number' && typeof right === 'number'
      ? left - right : String(left).localeCompare(String(right), 'hr');
    return (options.ascending ? comparison : -comparison) || (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name, 'hr');
  });
  const pages = Math.max(1, Math.ceil(sorted.length / options.size));
  const page = Math.max(0, Math.min(options.page, pages - 1));
  return { allRows: sorted, rows: sorted.slice(page * options.size, (page + 1) * options.size), count: sorted.length, page, pages };
}
