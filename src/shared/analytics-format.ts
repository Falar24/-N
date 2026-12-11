export function percentage(count: number, total: number | null): number | null {
  return total && total > 0 ? (count / total) * 100 : null;
}

// Keep incomplete results distinguishable from complete coverage after display rounding.
export function displayPercentage(value: number): number {
  return value < 100 && value >= 99.995 ? 99.99 : value;
}

export function formatMeasure(value: number | null, language: 'hr' | 'en', unit = ''): string {
  if (value === null) return '—';
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  return number.format(unit === '%' ? displayPercentage(value) : value)
    + (unit === '%' && language === 'hr' ? ' %' : unit);
}

export function formatExportNumber(value: number): number {
  return Number(value.toFixed(2));
}

const metricHeaders = new Set(['Pokazatelj', 'Metric', 'Podatak', 'Field']);
export function isReportPercentage(columns: string[], row: readonly unknown[], index: number): boolean {
  const heading = columns[index];
  return (heading?.endsWith('%') || heading?.endsWith('(%)')) || (index > 0 && metricHeaders.has(columns[0]) &&
    typeof row[0] === 'string' && row[0].endsWith('%') && (index === 1 || (index === 2 && ['B', 'Turnirske', 'Tournament'].includes(heading))));
}

export function formatProgress(value: number | null, language: 'hr' | 'en'): string {
  if (value === null) return '—';
  return new Intl.NumberFormat(language, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(value);
}

export function progressMethod(language: 'hr' | 'en'): string {
  return language === 'hr'
    ? 'Prosjek promjena od početne do posljednje usporedive evaluacije po igraču, među svim izvorima.'
    : 'Average change from baseline to the latest comparable assessment per player across all sources.';
}
