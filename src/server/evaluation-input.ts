import { EvaluationRemarkCode } from '../shared/types.ts';

const VALID_REMARK_CODES = new Set<string>(Object.values(EvaluationRemarkCode));

export function parseRemarkTags(raw: unknown): EvaluationRemarkCode[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const unique: EvaluationRemarkCode[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !VALID_REMARK_CODES.has(item)) {
      return null;
    }
    const code = item as EvaluationRemarkCode;
    if (!unique.includes(code)) unique.push(code);
  }
  return unique;
}

export function isValidProgress(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}
