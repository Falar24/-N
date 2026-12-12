import type { EventDiscipline } from '../shared/scoring.ts';

type Excuse = Pick<EventDiscipline, 'status' | 'reason' | 'reason_code' | 'late_minutes'>;

export function changesExcuse(previous: Excuse | undefined, next: Excuse) {
  const wasExcused = Boolean(previous?.status?.endsWith('_excused'));
  const isExcused = Boolean(next.status?.endsWith('_excused'));
  return (wasExcused || isExcused) && (
    previous?.status !== next.status || (previous?.reason ?? '') !== next.reason ||
    (previous?.reason_code ?? null) !== (next.reason_code ?? null) || (previous?.late_minutes ?? null) !== next.late_minutes
  );
}
