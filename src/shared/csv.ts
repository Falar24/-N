export function sanitizeCsvCell(value: string | number | null, separator = ','): string {
  const raw = typeof value === 'number' && separator === ';' ? String(value).replace('.', ',') : String(value ?? '');
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return safe.includes(separator) || /["\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
