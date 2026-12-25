import { useObligationSaved } from './ObligationProgress.tsx';
import { useCallback, useEffect, useState } from 'react';
import type { TrainingRosterDetails } from '../../shared/training-roster.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';

const button = 'min-h-11 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-slate-600';
const input = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900';

export function TrainingRosterPanel({ trainingId, onSaved }: { trainingId: string; onSaved: () => void }) {
  const savedRecord = useObligationSaved();
  const { token, clearSession, language } = useAuth();
  const l = (hr: string, en: string) => language === 'hr' ? hr : en;
  const [data, setData] = useState<TrainingRosterDetails | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const endpoint = `/api/trainings/${encodeURIComponent(trainingId)}/roster`;
  const accept = (result: TrainingRosterDetails) => {
    setData(result);
    setSelected(new Set(result.confirmed?.playerIds ?? result.suggestedIds));
    setReason('');
  };
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<TrainingRosterDetails>(endpoint, { token, onUnauthorized: clearSession, signal });
      if (!signal?.aborted) accept(result);
    } catch (failure) {
      if (!signal?.aborted) {
        setData(null);
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [endpoint, token, clearSession]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (loading) return <p role="status">{l('Učitavanje sastava…', 'Loading roster…')}</p>;
  if (!data) return <div><p role="alert">{error}</p><button className={button} onClick={() => void load()}>{l('Osvježi', 'Refresh')}</button></div>;

  const byId = new Map(data.candidates.map((item) => [item.id, item]));
  const conflicts = data.candidates.filter((item) => item.hasEvidence && !selected.has(item.id));
  const recorded = [...selected].filter((id) => byId.get(id)?.recorded).length;
  const outside = data.candidates.filter((item) => item.recorded && !selected.has(item.id)).length;
  const normalizedSearch = search.trim().toLocaleLowerCase(language);
  const visible = data.candidates.filter((item) =>
    (showAll || normalizedSearch || item.historical || item.hasEvidence || selected.has(item.id)) &&
    (!normalizedSearch || `${item.name} ${item.category}`.toLocaleLowerCase(language).includes(normalizedSearch)));
  const currentVersion = data.confirmed?.version ?? 0;
  const changed = !data.confirmed || selected.size !== data.confirmed.playerIds.length ||
    data.confirmed.playerIds.some((id) => !selected.has(id));
  const label = (id: string) => byId.get(id)?.name || l('Igrač iz povijesnog zapisa', 'Player from a historical record');
  const updateSelection = (ids: string[], checked: boolean) => {
    setSaved(false);
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  async function save() {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const result = await apiRequest<TrainingRosterDetails>(endpoint, {
        method: 'POST', token, onUnauthorized: clearSession,
        body: { version: currentVersion, playerIds: [...selected], reason },
      });
      accept(result);
      setSaved(true);
      savedRecord();
      onSaved();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 403) {
        setData(null);
        setSelected(new Set());
        setError(l('Pristup sastavu više nije dopušten.', 'Roster access is no longer allowed.'));
      } else {
        setError(l('Sastav nije spremljen. Provjeri postojeće zapise i osvježi sastav prije ponovnog pokušaja.',
          'The roster was not saved. Check existing records and refresh the roster before retrying.'));
      }
    } finally { setSaving(false); }
  }

  return <div className="space-y-4 min-w-0" data-testid="training-roster">
    <p className="font-semibold">{currentVersion > 1 ? l('Izmijenjen potvrđeni sastav', 'Revised confirmed roster') :
      currentVersion ? l('Potvrđeni sastav', 'Confirmed roster') : l('Nepotvrđeni sastav · automatski prijedlog', 'Unconfirmed roster · automatic suggestion')}</p>
    {!data.canConfirm && <p className="text-sm">{l('Sastav potvrđuje školski administrator ili glavni trener dodijeljene kategorije.',
      'A school administrator or an assigned head coach confirms the roster.')}</p>}
    <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      {[[l('Očekivani', 'Expected'), selected.size], [l('Evidentirani unutar sastava', 'Recorded within roster'), recorded],
        [l('Bez evidencije', 'Without a record'), selected.size - recorded], [l('Evidentirani izvan sastava', 'Recorded outside roster'), outside]].map(([name, count]) =>
        <div key={name} className="rounded-lg border p-2 dark:border-slate-600"><dt>{name}</dt><dd className="font-semibold">{count}</dd></div>)}
    </dl>
    {conflicts.length > 0 && <p role="status" className="rounded-lg border border-amber-400 p-2 text-sm">
      {l('Postoje zapisi za igrače izvan odabira. Uključi ih ili razriješi nesklad u izvornoj evidenciji prije potvrde.',
        'Some players outside the selection have existing records. Include them or resolve the underlying records before confirming.')}
    </p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {saved && <p role="status">{l('Sastav je spremljen.', 'Roster saved.')}</p>}
    <label className="block text-sm">{l('Pretraži igrače', 'Search players')}
      <input className={input} value={search} onChange={(event) => setSearch(event.target.value)} />
    </label>
    {data.canConfirm && <div className="flex flex-wrap gap-2">
      <button className={button} onClick={() => setShowAll(!showAll)}>{showAll ? l('Prikaži povezane igrače', 'Show related players') : l('Prikaži dostupne igrače', 'Show available players')}</button>
      <button className={button} disabled={saving} onClick={() => updateSelection(visible.filter((item) => item.selectable).map((item) => item.id), true)}>
        {l('Odaberi prikazane', 'Select visible')}
      </button>
      <button className={button} disabled={saving} onClick={() => void load()}>{l('Osvježi sastav', 'Refresh roster')}</button>
    </div>}
    <div className="max-h-72 overflow-y-auto rounded-lg border dark:border-slate-600">
      {visible.map((candidate) => <label key={candidate.id} className="flex min-h-11 items-start gap-2 border-b p-2 text-sm last:border-b-0 dark:border-slate-700">
        <input type="checkbox" className="mt-1" checked={selected.has(candidate.id)}
          disabled={saving || !candidate.selectable || (candidate.hasEvidence && selected.has(candidate.id))}
          onChange={(event) => updateSelection([candidate.id], event.target.checked)} />
        <span className="min-w-0 break-words"><span className="font-medium">{label(candidate.id)}</span>{candidate.category && ` · ${candidate.category}`}
          <span className="block text-xs">
            {candidate.historical ? l('Povijesna pripadnost', 'Historical membership') : candidate.hasEvidence
              ? l('Evidencija bez odgovarajućeg intervala', 'Record without a matching membership interval') : l('Pripadnost nepotvrđena', 'Membership unverified')}
            {selected.has(candidate.id) && !candidate.recorded && ` · ${l('Bez ishoda prisutnosti', 'No attendance outcome')}`}
            {data.canConfirm && selected.has(candidate.id) && candidate.hasEvidence &&
              ` · ${l('Uklanjanje blokira postojeća evidencija', 'Existing records prevent removal')}`}
          </span>
        </span>
      </label>)}
      {!visible.length && <p className="p-3 text-sm">{l('Nema igrača za prikaz.', 'No players to display.')}</p>}
    </div>
    {data.canConfirm && <>
      {currentVersion > 0 && <label className="block text-sm">{l('Razlog izmjene', 'Reason for revision')}
        <textarea className={input} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>}
      <button className={button + ' bg-emerald-700 text-white'} type="button" disabled={saving || !changed || !!conflicts.length || (currentVersion > 0 && !reason.trim())}
        onClick={() => void save()}>{saving ? l('Spremanje…', 'Saving…') : currentVersion ? l('Spremi izmjenu sastava', 'Save roster revision') : l('Potvrdi očekivani sastav', 'Confirm expected roster')}</button>
    </>}
    {data.history.length > 0 && <details>
      <summary className="cursor-pointer font-medium">{l('Povijest izmjena', 'Revision history')}</summary>
      <ol className="divide-y dark:divide-slate-700">
        {data.history.map((entry, index) => {
          const previous = data.history[index + 1]?.playerIds ?? [];
          const added = entry.playerIds.filter((id) => !previous.includes(id));
          const removed = previous.filter((id) => !entry.playerIds.includes(id));
          return <li key={entry.version} className="py-2 text-sm break-words">
            <p>{l('Verzija', 'Version')} {entry.version} · {new Date(entry.confirmedAt).toLocaleString(language === 'hr' ? 'hr-HR' : 'en-GB', { timeZone: 'Europe/Zagreb' })}</p>
            <p>{l('Korisnik', 'User')}: {entry.confirmedBy} · {previous.length} → {entry.playerIds.length}</p>
            {entry.reason && <p>{entry.reason}</p>}
            {added.length > 0 && <p>{l('Dodani', 'Added')}: {added.map(label).join(', ')}</p>}
            {removed.length > 0 && <p>{l('Uklonjeni', 'Removed')}: {removed.map(label).join(', ')}</p>}
          </li>;
        })}
      </ol>
    </details>}
  </div>;
}
