import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DashboardObligation, DashboardPage } from '../../shared/dashboard.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

const Saved = createContext<() => void>(() => {});
export const useObligationSaved = () => useContext(Saved);

// A successful write may cover only some players, or a different record on the same event.
export function ObligationProgress({ obligation, back, children }: {
  obligation?: DashboardObligation; back: () => void; children: ReactNode;
}) {
  const { token, language } = useAuth();
  const hr = language === 'hr';
  const [revision, setRevision] = useState(0);
  const [current, setCurrent] = useState(obligation);
  const [state, setState] = useState<'initial' | 'checking' | 'saved' | 'failed'>('initial');
  useEffect(() => {
    if (!obligation || !revision) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ obligationId: obligation.id, categoryId: obligation.context.categoryId,
      seasonId: obligation.context.seasonId });
    apiRequest<DashboardPage<DashboardObligation>>('/api/dashboard/advanced/obligations?' + params, {
      token, signal: controller.signal,
    }).then(page => {
      if (controller.signal.aborted) return;
      setCurrent(page.items[0]);
      setState('saved');
    }).catch(() => { if (!controller.signal.aborted) setState('failed'); });
    return () => controller.abort();
  }, [revision, obligation, token]);

  if (!obligation) return children;
  const refresh = () => { setState('checking'); setRevision(value => value + 1); };
  return <Saved.Provider value={refresh}>
    <aside className="sticky top-14 lg:top-16 z-20 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500 bg-white p-3 text-sm text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100">
      <span role="status" aria-live="polite">
        {state !== 'initial' && (hr ? 'Spremljeno. ' : 'Saved. ')}
        {state === 'checking' ? (hr ? 'Provjera obveze…' : 'Checking task…') :
          state === 'failed' ? (hr ? 'Provjera obveze nije uspjela.' : 'Unable to verify task.') :
          !current ? (hr ? 'Obveza je dovršena.' : 'Task completed.') :
          current.affectedPlayers == null ? (hr ? 'Obveza je aktivna.' : 'Task still open.') :
          (hr ? 'Preostalo zapisa: ' : 'Records remaining: ') + current.affectedPlayers}
      </span>
      {state === 'failed' && <button type="button" onClick={refresh}>{hr ? 'Provjeri ponovno' : 'Retry'}</button>}
      <button type="button" className="min-h-11 rounded-lg bg-emerald-800 px-3 font-semibold text-white" onClick={back}>
        {hr ? 'Povratak na Dashboard' : 'Back to dashboard'}
      </button>
    </aside>
    {children}
  </Saved.Provider>;
}
