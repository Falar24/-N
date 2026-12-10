import { isSportsRating, ratingChoices } from '../../shared/scoring.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { tournamentStatuses, type Tournament } from '../../shared/match-events.ts';
import type { CategoryWithDetails, PlayerEvaluationWithDetails, PlayerWithDetails } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export const eventInput = 'min-h-[44px] w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
export const eventButton = 'min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50';
const panel = 'space-y-4 rounded-xl border border-slate-200 bg-white p-4';

export function TournamentForm({ tournament, categories, players, onSaved, onClose, preferredCategoryId }: {
  tournament?: Tournament;
  preferredCategoryId?: string;
  categories: CategoryWithDetails[];
  players: PlayerWithDetails[];
  onSaved: (tournament: Tournament) => void;
  onClose: () => void;
}) {
  const { t, token, clearSession } = useAuth();
  const labels = t.matchEvents;
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    name: tournament?.name ?? '', organizer: tournament?.organizer ?? '', location: tournament?.location ?? '',
    start_date: tournament?.start_date ?? today, end_date: tournament?.end_date ?? today,
    category_id: tournament?.category_id ?? categories.find((item) => item.id === preferredCategoryId)?.id ?? categories[0]?.id ?? '',
    participant_count: tournament?.participant_count ?? 1, duration_minutes: tournament?.duration_minutes ?? 20,
    placement: tournament?.placement ?? '', status: tournament?.status ?? 'scheduled',
    notes: tournament?.notes ?? '', player_ids: tournament?.player_ids ?? [],
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const candidates = players.filter((player) => player.category_id === form.category_id || form.player_ids.includes(player.id));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest<{ tournament: Tournament }>(tournament ? `/api/tournaments/${tournament.id}` : '/api/tournaments', {
        method: tournament ? 'PATCH' : 'POST', token, onUnauthorized: clearSession,
        body: { ...form, placement: form.placement === '' ? null : Number(form.placement) },
      });
      onSaved(result.tournament);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <form className={panel} onSubmit={save}>
    <h3 className="font-bold">{tournament ? tournament.name : labels.newTournament}</h3>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {([
        ['name', labels.tournamentName], ['organizer', labels.organizer], ['location', t.matches.location],
        ['start_date', labels.from, 'date'], ['end_date', labels.to, 'date'],
        ['participant_count', labels.participants, 'number'], ['duration_minutes', labels.duration, 'number'],
        ['placement', labels.placement, 'number'],
      ] as const).map(([field, label, type]) => <label key={field} className="text-sm">{label}
        <input className={eventInput} type={type ?? 'text'} value={form[field]} min={type === 'number' ? 1 : undefined}
          required={field !== 'placement' && field !== 'organizer' && field !== 'location'}
          onChange={(e) => setForm({ ...form, [field]: type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value })} />
      </label>)}
      <label className="text-sm">{t.matches.category}
        <select className={eventInput} value={form.category_id} disabled={!!tournament}
          onChange={(e) => setForm({ ...form, category_id: e.target.value, player_ids: [] })}>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name} ({category.season_name})</option>)}
        </select>
      </label>
      <label className="text-sm">{t.development.status}
        <select className={eventInput} value={form.status}
          onChange={(e) => setForm({ ...form, status: e.target.value as Tournament['status'] })}>
          {tournamentStatuses.map((status) => <option key={status} value={status}>{labels.statuses[status]}</option>)}
        </select>
      </label>
    </div>
    <label className="block text-sm">{t.matches.notes}
      <textarea className={eventInput} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
    </label>
    <fieldset className="space-y-2">
      <legend className="font-semibold">{labels.invited}</legend>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={eventButton} onClick={() => setForm({ ...form, player_ids: [...new Set([...form.player_ids, ...candidates.map((player) => player.id)])] })}>{labels.selectAll}</button>
        <button type="button" className={eventButton} onClick={() => setForm({ ...form, player_ids: [] })}>{labels.clearSelection}</button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2">
        {candidates.map((player) => <label key={player.id} className="flex min-h-[44px] items-center gap-2 text-sm">
          <input type="checkbox" checked={form.player_ids.includes(player.id)} onChange={(e) => setForm({
            ...form, player_ids: e.target.checked ? [...form.player_ids, player.id] : form.player_ids.filter((id) => id !== player.id),
          })} />{player.first_name} {player.last_name}
        </label>)}
      </div>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex gap-2">
      <button className={eventButton} disabled={saving}>{t.common.save}</button>
      <button className={eventButton} type="button" onClick={onClose}>{t.common.cancel}</button>
    </div>
  </form>;
}

const abilities = ['technical', 'tactical', 'physical', 'mental'] as const;
type EvaluationDraft = Record<typeof abilities[number], string> & { notes: string };
const emptyDraft: EvaluationDraft = { technical: '', tactical: '', physical: '', mental: '', notes: '' };

export function EventEvaluations({ event, players, onClose }: {
  event: { id: string; type: 'match' | 'tournament'; name: string; date: string; categoryId: string; seasonId: string; playerIds?: string[] };
  players: Pick<PlayerWithDetails, 'id' | 'first_name' | 'last_name' | 'category_id'>[];
  onClose: () => void;
}) {
  const { t, token, user, clearSession } = useAuth();
  const [existing, setExisting] = useState<Record<string, PlayerEvaluationWithDetails>>({});
  const [drafts, setDrafts] = useState<Record<string, EvaluationDraft>>({});
  const [dirty, setDirty] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const foreignKey = event.type === 'match' ? 'match_id' : 'tournament_id';

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ categoryId: event.categoryId, seasonId: event.seasonId });
    apiRequest<{ evaluations: PlayerEvaluationWithDetails[] }>(`/api/evaluations?${query}`, { token, onUnauthorized: clearSession })
      .then(({ evaluations }) => {
        if (!active) return;
        const found = evaluations.filter((evaluation) => evaluation[foreignKey] === event.id);
        setExisting(Object.fromEntries(found.map((evaluation) => [evaluation.player_id, evaluation])));
        setDrafts(Object.fromEntries(found.map((evaluation) => [evaluation.player_id, {
          technical: evaluation.rating_scale === 5 ? '' : String(evaluation.technical_rating), tactical: evaluation.rating_scale === 5 ? '' : String(evaluation.tactical_rating),
          physical: evaluation.rating_scale === 5 ? '' : String(evaluation.physical_rating), mental: evaluation.rating_scale === 5 ? '' : String(evaluation.mental_rating), notes: evaluation.notes,
        }])));
        setLoading(false);
      }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [event.id, event.categoryId, event.seasonId, foreignKey, token, clearSession]);

  async function save(ids: string[]) {
    const notesOnly = (id: string) => existing[id]?.rating_scale === 5 &&
      abilities.every((ability) => drafts[id][ability] === '');
    if (ids.some((id) => !notesOnly(id) && abilities.some((ability) => !isSportsRating(Number(drafts[id][ability]))))) {
      setError(t.matchEvents.evaluationHint);
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    let saved = 0;
    const errors: string[] = [];
    for (const id of ids) {
      const draft = drafts[id];
      const savedEvaluation = existing[id];
      const ratings = notesOnly(id) ? {} : Object.fromEntries(abilities.map((ability) => [`${ability}_rating`, Number(draft[ability])]));
      try {
        const { evaluation } = await apiRequest<{ evaluation: PlayerEvaluationWithDetails }>(savedEvaluation
          ? `/api/evaluations/${savedEvaluation.id}` : '/api/evaluations', {
          method: savedEvaluation ? 'PATCH' : 'POST', token, onUnauthorized: clearSession,
          body: { ...ratings, notes: draft.notes, evaluation_date: event.date,
            ...(savedEvaluation ? {} : { [foreignKey]: event.id, player_id: id, period_label: event.name }),
          },
        });
        setExisting((current) => ({ ...current, [id]: evaluation }));
        setDirty((current) => current.filter((value) => value !== id));
        saved++;
      } catch (err) {
        const player = players.find((value) => value.id === id);
        errors.push(`${player ? `${player.first_name} ${player.last_name}` : id}: ${err instanceof Error ? err.message : t.common.errorGeneric}`);
      }
    }
    if (errors.length) setError(errors.join(' · '));
    if (saved) setMessage(`${t.matchEvents.savedEvaluations} · ${saved}`);
    setSaving(false);
  }

  const candidates = players.filter((player) => existing[player.id] ||
    (event.playerIds ? event.playerIds.includes(player.id) : player.category_id === event.categoryId));
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{t.matchEvents.evaluations} · {event.name}</h3>
      <button type="button" className={eventButton} onClick={onClose}>{t.common.cancel}</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
    {loading ? (!error && <p>{t.common.loading}</p>) : <>
      <p className="text-sm text-slate-600">{t.matchEvents.evaluationHint}</p>
      {candidates.map((player) => {
        const draft = drafts[player.id] ?? emptyDraft;
        const stored = existing[player.id];
        const locked = Boolean(stored && user?.role === 'ASSISTANT_COACH' && stored.evaluator_user_id !== user.id);
        const change = (field: keyof EvaluationDraft, value: string) => {
          setDrafts((current) => ({ ...current, [player.id]: { ...draft, [field]: value } }));
          setDirty((current) => current.includes(player.id) ? current : [...current, player.id]);
        };
        return <fieldset key={player.id} disabled={saving || locked} className="space-y-2 rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold">{player.first_name} {player.last_name}
            {stored && ` · ${t.performance.overall} ${stored.overall_rating.toFixed(2)}/10`}
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {abilities.map((ability) => <label key={ability} className="text-xs">{t.performance[ability]}
              <select className={eventInput} value={draft[ability]} onChange={(e) => change(ability, e.target.value)}>
                <option value="">—</option>
                {ratingChoices.map((rating) => <option key={rating}>{rating}</option>)}
              </select>
            </label>)}
          </div>
          <label className="block text-xs">{t.matches.notes}
            <textarea className={eventInput} value={draft.notes} onChange={(e) => change('notes', e.target.value)} />
          </label>
          <button type="button" className={eventButton} disabled={!dirty.includes(player.id)} onClick={() => save([player.id])}>{t.common.save}</button>
        </fieldset>;
      })}
      <button type="button" className={eventButton} disabled={saving || !dirty.length} onClick={() => save(dirty)}>{t.matchEvents.saveEvaluations}</button>
    </>}
  </section>;
}

export function QuickScore({ match, onSaved, onClose }: {
  match: import('../../shared/types.ts').MatchSessionWithDetails;
  onSaved: (match: import('../../shared/types.ts').MatchSessionWithDetails) => void;
  onClose: () => void;
}) {
  const { t, token, clearSession } = useAuth();
  const labels = t.matchEvents;
  const [scores, setScores] = useState({
    goals_for: String(match.goals_for ?? ''), goals_against: String(match.goals_against ?? ''),
    penalties_for: String(match.penalties_for ?? ''), penalties_against: String(match.penalties_against ?? ''),
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest<{ match: typeof match }>(`/api/matches/${match.id}`, {
        method: 'PATCH', token, onUnauthorized: clearSession,
        body: { status: 'completed', ...Object.fromEntries(Object.entries(scores).map(([field, value]) => [field, value === '' ? null : Number(value)])) },
      });
      onSaved(result.match);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" role="dialog" aria-modal="true" aria-label={labels.quickScore}>
    <form className={`${panel} w-full max-w-md`} onSubmit={save}>
      <h3 className="font-bold">{labels.quickScore} · {match.opponent}</h3>
      <div className="grid grid-cols-2 gap-3">
        {([
          ['goals_for', t.matches.goalsFor, true], ['goals_against', t.matches.goalsAgainst, true],
          ['penalties_for', labels.penaltiesFor, false], ['penalties_against', labels.penaltiesAgainst, false],
        ] as const).map(([field, label, required]) => <label key={field} className="text-sm">{label}
          <input className={eventInput} required={required} min={0} max={32767} type="number" inputMode="numeric"
            value={scores[field]} onChange={(e) => setScores({ ...scores, [field]: e.target.value })} />
        </label>)}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className={eventButton} disabled={saving}>{t.common.save}</button>
        <button className={eventButton} type="button" onClick={onClose}>{t.common.cancel}</button>
      </div>
    </form>
  </div>;
}
