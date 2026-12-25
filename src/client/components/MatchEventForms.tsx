import { useObligationSaved } from './ObligationProgress.tsx';
import { isSportsRating, ratingChoices } from '../../shared/scoring.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { placements, tournamentStatuses, type TournamentTeam, type TournamentMember, type Tournament } from '../../shared/match-events.ts';
import type { CategoryWithDetails, PlayerEvaluationWithDetails, PlayerWithDetails } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export const eventInput = 'min-h-[44px] w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
export const eventButton = 'min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50';
const panel = 'space-y-4 rounded-xl border border-slate-200 bg-white p-4';

export function TournamentForm({ focusRatings, tournament, categories, players, onSaved, onClose, preferredCategoryId }: {
  focusRatings?: boolean;
  tournament?: Tournament;
  preferredCategoryId?: string;
  categories: CategoryWithDetails[];
  players: PlayerWithDetails[];
  onSaved: (tournament: Tournament) => void;
  onClose: () => void;
}) {
  const { t, language, token, clearSession } = useAuth();
  const labels = t.matchEvents;
  useEffect(() => {
    if (focusRatings) document.getElementById('tournament-ratings')?.scrollIntoView({ block: 'center' });
  }, [focusRatings]);
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    name: tournament?.name ?? '', organizer: tournament?.organizer ?? '', location: tournament?.location ?? '',
    start_date: tournament?.start_date ?? today, end_date: tournament?.end_date ?? today,
    category_id: tournament?.category_id ?? categories.find((item) => item.id === preferredCategoryId)?.id ?? categories[0]?.id ?? '',
    status: tournament?.status ?? 'scheduled',
    notes: tournament?.notes ?? '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const l = (hr: string, en: string) => language === 'hr' ? hr : en;
  const newTeam = (): TournamentTeam => ({ id: crypto.randomUUID(), name: '', placement: null });
  const [teams, setTeams] = useState(() => tournament?.teams ?? [newTeam()]);
  const [members, setMembers] = useState<TournamentMember[]>(tournament?.members ?? []);
  const roster = new Map(members.map(m => [m.player_id, m]));
  const updateTeam = (team: TournamentTeam, patch: Partial<TournamentTeam>) =>
    setTeams(teams.map(t => t === team ? { ...t, ...patch } : t));
  const update = (member: TournamentMember, patch: Partial<TournamentMember>) =>
    setMembers(members.map(m => m === member ? { ...m, ...patch } : m));
  const candidates = players.filter((player) => player.category_id === form.category_id || roster.has(player.id));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest<{ tournament: Tournament }>(tournament ? `/api/tournaments/${tournament.id}` : '/api/tournaments', {
        method: tournament ? 'PATCH' : 'POST', token, onUnauthorized: clearSession,
        body: { ...form, teams, members, revision: tournament?.revision },
      });
      onSaved(result.tournament);
    } catch (err) {
      setError(language === 'hr' ? 'Turnir nije spremljen. Provjerite sastav, nastupe i ocjene te osvježite podatke.'
        : 'Tournament not saved. Check the roster, appearances and ratings and refresh the data.');
    } finally {
      setSaving(false);
    }
  }

  return <form className={panel} onSubmit={save}>
    <h3 className="font-bold">{tournament ? tournament.name : labels.newTournament}</h3>
    <h4 className="font-semibold">1 · {l('Osnovni podaci', 'Event details')}</h4>
    <div className="grid gap-3 sm:grid-cols-2">
      {([['name', labels.tournamentName], ['location', t.matches.location],
        ['start_date', labels.from], ['end_date', labels.to]] as const).map(([field, label]) =>
        <label key={field} className="min-w-0 text-sm">{label}
          <input required className={eventInput} type={field.endsWith('_date') ? 'date' : 'text'}
            min={field === 'end_date' ? form.start_date : undefined} value={form[field]}
            onChange={({ target: { value } }) => setForm({ ...form, [field]: value,
              ...(field === 'start_date' && (form.start_date === form.end_date || value > form.end_date) && { end_date: value }) })} />
        </label>)}
      <label className="text-sm">{t.matches.category}
        <select className={eventInput} value={form.category_id} disabled={!!tournament || !!members.length}
          onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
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

    <h4 className="font-semibold">2 · {l('Momčadi i sastavi', 'Teams and squads')}</h4>
    {teams.map((team, i) => <div key={team.id} className="flex items-center gap-2">
      <input required className={eventInput} aria-label={l('Momčad ', 'Team ') + (i + 1)}
        placeholder={l('Naziv momčadi', 'Team name')} value={team.name}
        onChange={e => updateTeam(team, { name: e.target.value })} />
      <button type="button" className={eventButton} disabled={teams.length === 1 || !!team.placement ||
        members.some(m => m.team_id === team.id) || !!tournament?.teams?.find(t => t.id === team.id)?.placement}
        onClick={() => setTeams(teams.filter(t => t !== team))}>{l('Ukloni', 'Remove')}</button>
    </div>)}
    <button className={eventButton} type="button" onClick={() => setTeams([...teams, newTeam()])}>
      + {l('Dodaj momčad', 'Add team')}</button>
    <div className="grid gap-2 lg:grid-cols-2">
      {candidates.map(player => {
        const m = roster.get(player.id);
        return <label key={player.id} className="grid grid-cols-2 items-center gap-2 text-sm">
          {player.first_name} {player.last_name}
          <select className={eventInput} value={m?.team_id ?? ''} onChange={e => {
            const team_id = e.target.value;
            if (!team_id) setMembers(members.filter(item => item !== m));
            else if (m) update(m, { team_id });
            else setMembers([...members, { team_id, player_id: player.id, invited: false, played: false, rating: null }]);
          }}>
            <option value="" disabled={m?.invited || tournament?.player_ids.includes(player.id)}>—</option>
            {teams.map((team, i) => <option key={team.id} value={team.id}>{team.name || i + 1}</option>)}
          </select>
        </label>;
      })}
    </div>
    <h4 id="tournament-ratings" className="font-semibold">3 · {l('Nastupi, ocjene i plasmani', 'Appearances, ratings and placements')}</h4>
    {teams.map((team, i) => <fieldset key={team.id} className="min-w-0 space-y-2 rounded-xl border p-3">
      <legend className="font-semibold">{team.name || i + 1}</legend>
      <label className="text-sm">{labels.placement}
        <select className={eventInput} value={team.placement ?? ''}
          onChange={e => updateTeam(team, { placement: e.target.value || null })}>
          <option value="">—</option>{placements.map(p => <option key={p}>{p}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={eventButton} onClick={() => setMembers(members.map(m =>
          m.team_id === team.id ? { ...m, invited: true } : m))}>{l('Pozovi sve', 'Invite all')}</button>
        <button type="button" className={eventButton} onClick={() => setMembers(members.map(m =>
          m.team_id === team.id && m.invited ? { ...m, played: true } : m))}>{l('Nastupili svi pozvani', 'All invited played')}</button>
      </div>
      {members.filter(m => m.team_id === team.id).map(m => {
        const player = players.find(p => p.id === m.player_id);
        return <div key={m.player_id} className="flex flex-wrap items-center gap-3 border-t py-2 text-sm">
          <strong className="w-full sm:w-auto sm:mr-auto">{player ? player.first_name + ' ' + player.last_name : '—'}</strong>
          <label className="flex min-h-[44px] items-center gap-1"><input type="checkbox" checked={m.invited}
            disabled={m.played} onChange={() => update(m, { invited: !m.invited })} />{l('Pozvan', 'Invited')}</label>
          <label className="flex min-h-[44px] items-center gap-1"><input type="checkbox" checked={m.played}
            disabled={!m.invited || m.rating !== null} onChange={() => update(m, { played: !m.played })} />{l('Nastupio', 'Played')}</label>
          <label>{l('Ocjena', 'Rating')}<select className={eventInput} disabled={!m.played} value={m.rating ?? ''}
            onChange={e => update(m, { rating: Number(e.target.value) || null })}>
            <option value="">—</option>{ratingChoices.map(n => <option key={n}>{n}</option>)}
          </select></label>
        </div>;
      })}
    </fieldset>)}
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
  const savedRecord = useObligationSaved();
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
    if (saved) savedRecord();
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
