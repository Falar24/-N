import { useObligationSaved } from './ObligationProgress.tsx';
import { defaultBaselineRatings } from '../../shared/periodic-evaluation.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { abilityFields, computeSportsScores } from '../../shared/scoring.ts';
import { pickAbilityRatings, type AbilityRatings, type SemesterBaseline, type TrainingEvaluationEditor as EditorData } from '../../shared/semester.ts';
import type { TrainingSessionWithDetails } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { eventButton, eventInput } from './MatchEventForms.tsx';
import { abilityNames, RatingControls, semesterPanel, validDraft } from './SemesterPanels.tsx';

interface EvaluationDraft {
  ratings: Partial<AbilityRatings>;
  notes: string;
}

type EditorPlayer = EditorData['players'][number];

function initialDraft(player: EditorPlayer, hasSemester: boolean): EvaluationDraft {
  const values = player.evaluation ?? player.baseline;
  return { ratings: values ? pickAbilityRatings(values) : hasSemester && player.present ? { ...defaultBaselineRatings } : {}, notes: player.evaluation?.notes ?? '' };
}

export function TrainingEvaluationEditor({ training, onClose }: {
  training: TrainingSessionWithDetails;
  onClose: () => void;
}) {
  const savedRecord = useObligationSaved();
  const { t, token, user, language, clearSession } = useAuth();
  const [data, setData] = useState<EditorData | null>(null);
  const [drafts, setDrafts] = useState<Record<string, EvaluationDraft>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [editingBaseline, setEditingBaseline] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const endpoint = `/api/trainings/${training.id}/evaluation-editor`;
  useEffect(() => {
    let active = true;
    apiRequest<EditorData>(endpoint, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((response) => { if (active) setData(response); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [endpoint, token, clearSession]);

  const formatScore = (score: number | null | undefined) => score == null ? '—' :
    new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(score);
  const draftFor = (player: EditorPlayer) => drafts[player.id] ?? initialDraft(player, Boolean(data?.semester));
  function canSave(player: EditorPlayer) {
    const draft = draftFor(player);
    const changed = !player.evaluation || draft.notes !== player.evaluation.notes ||
      abilityFields.some((field) => draft.ratings[field] !== player.evaluation?.[field]);
    return changed && player.present && (!player.evaluation || user?.role !== 'ASSISTANT_COACH' ||
      player.evaluation.evaluator_user_id === user.id) && validDraft(draft.ratings);
  }

  async function save(players: EditorPlayer[]) {
    if (!players.length || players.some((player) => !canSave(player))) return;
    setSaving(true);
    setError('');
    setMessage('');
    const saved: string[] = [];
    const errors: string[] = [];
    for (const player of players) {
      const draft = draftFor(player);
      try {
        await apiRequest(player.evaluation ? `/api/evaluations/${player.evaluation.id}` : '/api/evaluations', {
          method: player.evaluation ? 'PATCH' : 'POST',
          token, onUnauthorized: clearSession,
          body: {
            ...draft.ratings, notes: draft.notes,
            ...(!player.evaluation && {
              training_id: training.id, player_id: player.id, evaluation_date: training.session_date, period_label: training.title,
            }),
          },
        });
        saved.push(player.id);
      } catch (err) {
        errors.push(player.name + ' · ' + (language === 'hr' ? 'Evaluacija nije spremljena. Provjerite prisutnost i ocjene.'
          : 'Evaluation not saved. Check attendance and scores.'));
      }
    }
    try {
      const result = await apiRequest<EditorData>(endpoint, { token, onUnauthorized: clearSession });
      setData(result);
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !saved.includes(id))));
      setSelected((current) => current.filter((id) => !saved.includes(id) && result.players.some((player) => player.id === id && player.present)));
    } catch (err) {
      errors.push(err instanceof Error ? err.message : t.common.errorGeneric);
      // A completed write must not become a second submission after a read failure.
      setData(null);
      setSelected([]);
    } finally {
      if (saved.length) savedRecord();
      if (saved.length) setMessage(`${t.matchEvents.savedEvaluations} · ${saved.length}`);
      if (errors.length) setError(errors.join(' · '));
      setSaving(false);
    }
  }

  return <section className={semesterPanel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{t.matchEvents.evaluations} · {training.title}</h3>
      <button className={eventButton} type="button" onClick={onClose} disabled={saving}>{t.common.cancel}</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
    {!data && !error && <p>{t.common.loading}</p>}
    {data && <>
      <p className="text-sm text-slate-600">{data.semester
        ? `${t.semester.kinds[data.semester.kind]} · ${data.semester.start_date} – ${data.semester.end_date}`
        : t.semester.notConfigured}</p>
      {!data.players.some((player) => player.present) && <p className="text-sm">{t.semester.noPresent}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={eventButton} disabled={saving || !data.players.some(canSave)}
          onClick={() => setSelected(data.players.filter(canSave).map((player) => player.id))}>{t.semester.selectReady}</button>
        <button type="button" className={eventButton} disabled={saving || !selected.length}
          onClick={() => save(data.players.filter((player) => selected.includes(player.id)))}>{t.semester.confirmSelected} ({selected.length})</button>
      </div>
      {data.players.map((player) => {
        const { baseline, evaluation, scores } = player;
        const draft = draftFor(player);
        const locked = !player.present || (user?.role === 'ASSISTANT_COACH' && !!evaluation && evaluation.evaluator_user_id !== user.id);
        const preview = validDraft(draft.ratings) ? computeSportsScores(
          draft.ratings.technical_rating!, draft.ratings.tactical_rating!, draft.ratings.physical_rating!,
          draft.ratings.mental_rating!, evaluation?.remark_tags ?? [],
        ).overall_rating : null;
        const updating = editingBaseline === player.id;
        const scoredDraft = evaluation && abilityFields.every((field) => draft.ratings[field] === evaluation[field]);
        const penalty = scores.sport != null && scores.final != null ? scores.sport - scores.final : null;
        return <article key={player.id} className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">{player.name}</h4>
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.includes(player.id)} disabled={saving || !canSave(player)}
                onChange={(e) => setSelected((current) => e.target.checked ? [...current, player.id] : current.filter((id) => id !== player.id))} />
              {t.semester.select}
            </label>
          </div>
          {!player.present && <p className="text-sm text-slate-600">{t.semester.attendanceRequired}</p>}
          {player.present && data.semester && !baseline && !evaluation &&
            <p className="text-sm text-slate-600">{t.periodic.initialProposal}</p>}
          {baseline && <dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {abilityFields.map((field) => {
              const rating = draft.ratings[field];
              const delta = rating === undefined ? null : rating - baseline[field];
              return <div key={field} className="rounded-lg bg-slate-50 p-2">
                <dt>{t.performance[abilityNames[field]]}</dt>
                <dd className="tabular-nums">{t.semester.baseline} {baseline[field]} · {t.development.difference} {delta === null ? '—'
                  : `${delta > 0 ? '+' : ''}${formatScore(delta)}`}</dd>
              </div>;
            })}
          </dl>}
          {player.present || evaluation ? <>
            <RatingControls ratings={draft.ratings} disabled={saving || locked} onChange={(field, value) => {
              setDrafts((current) => ({ ...current, [player.id]: { ...draft, ratings: { ...draft.ratings, [field]: value } } }));
              if (value === undefined || !Number.isInteger(value) || value < 1 || value > 10) {
                setSelected((current) => current.filter((id) => id !== player.id));
              }
            }} />
            <label className="block text-xs">{t.matches.notes}
              <textarea className={eventInput} disabled={saving || locked} value={draft.notes}
                onChange={(e) => setDrafts((current) => ({ ...current, [player.id]: { ...draft, notes: e.target.value } }))} />
            </label>
          </> : null}
          <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt>{t.semester.baselineSport}</dt><dd className="font-semibold">{formatScore(baseline?.overall_rating)}</dd></div>
            <div><dt>{t.semester.trainingSport}</dt><dd className="font-semibold">{formatScore(player.present ? preview : scores.sport)}</dd></div>
            <div><dt>{t.scoring.discipline}</dt><dd className="font-semibold">{formatScore(scores.discipline)}{scores.discipline != null && ' %'}</dd></div>
            <div><dt>{t.scoring.deduction}</dt><dd className="font-semibold">{formatScore(scoredDraft ? penalty : null)}</dd></div>
            <div><dt>{t.scoring.final}</dt><dd className="font-semibold">{formatScore(scoredDraft || !player.present ? scores.final : null)}</dd></div>
          </dl>
          {player.present && !locked && !scoredDraft && <p className="text-xs text-slate-600">{t.semester.afterConfirmation}</p>}
          <div className="flex flex-wrap gap-2">
            {baseline && <button className={eventButton} type="button" disabled={saving || locked}
              onClick={() => setDrafts((current) => ({ ...current, [player.id]: { ...draft, ratings: pickAbilityRatings(baseline) } }))}>
              {t.semester.reset}
            </button>}
            {!locked && <button className={eventButton} type="button" disabled={saving || !canSave(player)} onClick={() => save([player])}>
              {t.common.save}
            </button>}
            {baseline && data.canCorrect && <button className={eventButton} type="button" disabled={saving}
              onClick={() => setEditingBaseline(updating ? '' : player.id)}>{t.semester.correct}</button>}
          </div>
          {baseline && updating && <BaselineCorrectionForm key={baseline.player_id} baseline={baseline}
            url={`${endpoint}/${encodeURIComponent(player.id)}/baseline`}
            onSaved={(corrected) => {
              setData((current) => current && ({ ...current, players: current.players.map((item) =>
                item.id === player.id ? { ...item, baseline: corrected } : item) }));
              setEditingBaseline('');
              setSelected((current) => current.filter((id) => id !== player.id));
            }} />}
          {baseline && data.canCorrect && baseline.history.length > 0 && <details className="text-sm">
            <summary className="cursor-pointer">{t.scoring.history}</summary>
            {baseline.history.map((entry, index) => <p key={`${entry.changed_at}:${index}`} className="break-all py-1">
              {new Date(entry.changed_at).toLocaleString(language)} · {entry.changed_by} · {entry.reason} ·
              {' '}{abilityFields.map((field) => entry.previous[field]).join(' / ')} → {abilityFields.map((field) => entry.ratings[field]).join(' / ')}
            </p>)}
          </details>}
        </article>;
      })}
    </>}
  </section>;
}

function BaselineCorrectionForm({ baseline, url, onSaved }: {
  baseline: SemesterBaseline;
  url: string;
  onSaved: (baseline: SemesterBaseline) => void;
}) {
  const { t, token, clearSession } = useAuth();
  const [ratings, setRatings] = useState<Partial<AbilityRatings>>(() => pickAbilityRatings(baseline));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await apiRequest<{ baseline: SemesterBaseline }>(url, {
        method: 'PATCH', token, onUnauthorized: clearSession, body: { ratings, reason },
      });
      onSaved(result.baseline);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <form className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={save}>
    <h5 className="font-semibold">{t.semester.correct}</h5>
    <RatingControls ratings={ratings} disabled={saving} onChange={(field, value) => setRatings((current) => ({ ...current, [field]: value }))} />
    <label className="block text-sm">{t.scoring.reason}
      <textarea className={eventInput} value={reason} required maxLength={1000} onChange={(e) => setReason(e.target.value)} />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className={eventButton} disabled={saving || !reason.trim() || !validDraft(ratings)}>{t.common.save}</button>
  </form>;
}
