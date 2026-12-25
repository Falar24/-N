import { useObligationSaved } from './ObligationProgress.tsx';
import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { abilityMean, assessmentKinds, defaultBaselineRatings, evaluationFrequencies, type AssessmentKind, type AssessmentPeriod, type AssessmentRosterRow, type AssessmentWorkspace, type EvaluationFrequency } from '../../shared/periodic-evaluation.ts';
import { abilityFields } from '../../shared/scoring.ts';
import { pickAbilityRatings, semesterKinds, type AbilityRatings, type SemesterKind } from '../../shared/semester.ts';
import type { CategoryWithDetails } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { eventButton, eventInput } from './MatchEventForms.tsx';
import { abilityNames, RatingControls, semesterPanel, validDraft } from './SemesterPanels.tsx';

type Draft = { ratings: Partial<AbilityRatings>; notes: string };
const emptyPeriod = { period_start: '', period_end: '' };
const samePeriod = (a: AssessmentPeriod, b: AssessmentPeriod) => a.period_start === b.period_start && a.period_end === b.period_end;

function categoryLabel(category: CategoryWithDetails) {
  return `${category.name} · ${category.season_name}`;
}

export function PeriodicEvaluationPanel({ categories, onClose, context }: { categories: CategoryWithDetails[]; context?: NavigationContext; onClose: () => void }) {
  const { t } = useAuth();
  const [categoryId, setCategoryId] = useState(context?.categoryId ?? '');
  const selected = categories.find((item) => item.id === categoryId && (categoryId !== context?.categoryId ||
    !context?.seasonId || item.season_id === context.seasonId)) ?? (!categoryId
    ? categories.find((item) => item.season_id === context?.seasonId) ?? categories[0] : undefined);
  const selectedId = selected?.id ?? '';
  return <section className={semesterPanel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{t.periodic.title}</h3>
      <button type="button" className={eventButton} onClick={onClose}>{t.common.cancel}</button>
    </div>
    <label className="block text-sm">{t.matches.category}
      <select className={eventInput} value={selectedId} onChange={(e) => setCategoryId(e.target.value)}>
        {!selectedId && <option value="">—</option>}
        {categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category)}</option>)}
      </select>
    </label>
    {categoryId && !selected && categories.length > 0 && <DashboardContextNotice onClear={() => setCategoryId('')} />}
    {selectedId && <CategoryAssessment key={selectedId} categoryId={selectedId}
      context={selectedId === context?.categoryId ? context : context && { intent: context.intent, semester: context.semester }} />}
  </section>;
}

function CategoryAssessment({ categoryId, context }: { categoryId: string; context?: NavigationContext }) {
  const savedRecord = useObligationSaved();
  const { t, token, clearSession, language } = useAuth();
  const labels = t.periodic;
  const [data, setData] = useState<AssessmentWorkspace | null>(null);
  const [kind, setKind] = useState<AssessmentKind>(context?.intent === 'final' ? 'final' : 'periodic');
  const [semesterKind, setSemesterKind] = useState<SemesterKind | ''>(context?.semester ?? '');
  const [requested, setRequested] = useState<AssessmentPeriod | null>(context?.period ?? null);
  const [custom, setCustom] = useState<AssessmentPeriod | null>(null);
  const [date, setDate] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const endpoint = `/api/categories/${categoryId}/periodic-evaluations`;
  const query = new URLSearchParams({ kind, ...(semesterKind ? { semester_kind: semesterKind } : {}), ...requested });
  const url = `${endpoint}?${query}`;

  useEffect(() => {
    let active = true;
    setError('');
    apiRequest<AssessmentWorkspace>(url, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [url, token, clearSession]);

  function resetWorkspace() {
    setData(null);
    setDrafts({});
    setCustom(null);
    setSelected([]);
    setDate('');
    setMessage('');
  }

  function choosePeriod(period: AssessmentPeriod) {
    if (data?.selected && samePeriod(data.selected, period)) return;
    resetWorkspace();
    setRequested(period);
  }

  function proposedRatings(player: AssessmentRosterRow): AbilityRatings {
    return player.baseline ? pickAbilityRatings(player.baseline) : { ...defaultBaselineRatings };
  }

  function draftFor(player: AssessmentRosterRow): Draft {
    return drafts[player.id] ?? {
      ratings: player.saved && player.confirmed ? pickAbilityRatings(player.saved) : proposedRatings(player),
      notes: player.saved && player.confirmed ? player.saved.notes : '',
    };
  }
  const today = data?.today ?? '';
  const evaluationDate = date || today;
  const canConfirmPeriod = !!(data?.selected && data.semester &&
    data.selected.period_start >= data.semester.start_date && data.selected.period_end <= data.semester.end_date &&
    evaluationDate >= data.selected.period_start && evaluationDate <= today);
  const ready = (player: AssessmentRosterRow) => !player.confirmed && canConfirmPeriod && validDraft(draftFor(player).ratings);

  async function save(players: AssessmentRosterRow[]) {
    if (!data?.semester || !data.selected || !players.length || players.some((player) => !ready(player))) return;
    setSaving(true);
    setError('');
    setMessage('');
    const failures: string[] = [];
    const saved: string[] = [];
    for (const player of players) {
      try {
        await apiRequest(endpoint, {
          token, onUnauthorized: clearSession, method: 'POST',
          body: { ...data.selected, kind, semester_kind: data.semester.kind, player_id: player.id,
            evaluation_date: evaluationDate, ...draftFor(player) },
        });
        saved.push(player.id);
      } catch (err) {
        failures.push(`${player.name}: ${err instanceof Error ? err.message : t.common.errorGeneric}`);
      }
    }

    try {
      // Keep the selected window open when the last player is confirmed.
      const refreshQuery = new URLSearchParams({ kind, semester_kind: data.semester.kind, ...data.selected });
      const result = await apiRequest<AssessmentWorkspace>(`${endpoint}?${refreshQuery}`, { token, onUnauthorized: clearSession });
      setData(result);
      setSelected((current) => current.filter((id) => !saved.includes(id) &&
        result.roster.some((player) => player.id === id && !player.confirmed)));
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !saved.includes(id))));
    } catch (err) {
      setData(null);
      failures.push(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      if (saved.length) savedRecord();
      if (saved.length) setMessage(`${t.matchEvents.savedEvaluations} · ${saved.length}`);
      if (failures.length) setError(failures.join(' · '));
      setSaving(false);
    }
  }

  function format(score: number | null) {
    return score === null ? '—' : new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(score);
  }

  const next = data?.periods.find((period) => period.period_end > today);
  const customPeriod = custom ?? data?.selected ?? emptyPeriod;
  const checked = data?.roster.filter((player) => selected.includes(player.id) && ready(player)) ?? [];

  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">{t.semester.title}
        <select className={eventInput} value={semesterKind || data?.semester?.kind || ''} disabled={saving}
          onChange={(e) => { resetWorkspace(); setRequested(null); setSemesterKind(e.target.value as SemesterKind); }}>
          {!data?.semesters.length && <option value="">—</option>}
          {(data?.semesters.map((semester) => semester.kind) ?? semesterKinds).map((value) =>
            <option key={value} value={value}>{t.semester.kinds[value]}</option>)}
        </select>
      </label>
      <label className="text-sm">{labels.kind}
        <select className={eventInput} value={kind} disabled={saving}
          onChange={(e) => { resetWorkspace(); setRequested(null); setKind(e.target.value as AssessmentKind); }}>
          {assessmentKinds.map((value) => <option key={value} value={value}>{labels.kinds[value]}</option>)}
        </select>
      </label>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
    {!data && !error && <p>{t.common.loading}</p>}
    {data && !data.semester && <p className="text-sm">{labels.noSemester}</p>}
    {data?.semester && data.selected && <>
      {kind === 'periodic' && <>
        <p className="text-sm font-medium">{labels.frequency} · {labels.frequencies[data.frequency]}</p>
        <p className="text-sm">{labels.nextPeriod} · {next ? `${next.period_start} – ${next.period_end}` : '—'}</p>
        {data.periods.length > 0 && <details open className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-semibold">{labels.reminders}</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {data.periods.map((period) => <button key={`${period.period_start}:${period.period_end}`} type="button" disabled={saving}
              aria-pressed={samePeriod(period, data.selected!)}
              className={`${eventButton} text-left aria-pressed:border-emerald-500 aria-pressed:bg-emerald-50`}
              onClick={() => choosePeriod(period)}>
              {period.period_start} – {period.period_end}
              <span className="block text-xs text-slate-600">{period.pending === 0 && period.completed > 0 ? labels.completed :
                period.completed > 0 ? labels.inProgress :
                  period.period_end <= today && period.pending > 0 ? labels.due : labels.planned}
              {' · '}{labels.rated} {period.completed} · {labels.pending} {period.pending}</span>
            </button>)}
          </div>
        </details>}
      </>}
      {kind !== 'final' ? <form className="grid items-end gap-2 sm:grid-cols-3" onSubmit={(e) => {
        e.preventDefault();
        choosePeriod(customPeriod);
      }}>
        {(['period_start', 'period_end'] as const).map((field) => <label key={field} className="min-w-0 text-sm">
          {field === 'period_start' ? t.matchEvents.from : t.matchEvents.to}
          <input required className={eventInput} type="date" disabled={saving} value={customPeriod[field]}
            min={field === 'period_end' ? customPeriod.period_start : data.semester!.start_date} max={data.semester!.end_date}
            onChange={(e) => setCustom({ ...customPeriod, [field]: e.target.value })} />
        </label>)}
        <button className={eventButton} disabled={saving}>{labels.openPeriod}</button>
      </form> : <p className="text-sm">{data.selected.period_start} – {data.selected.period_end}</p>}

      <label className="block text-sm sm:max-w-xs">{t.performance.evaluationDate}
        <input required className={eventInput} type="date" value={evaluationDate} disabled={saving}
          min={data.selected.period_start} max={today} onChange={(e) => setDate(e.target.value)} />
      </label>
      <p className="text-sm">{labels.rated} {data.roster.filter((player) => player.confirmed).length} · {labels.pending} {data.roster.filter((player) => !player.confirmed).length}</p>
      <div className="flex flex-wrap gap-2">
        <button className={eventButton} type="button" disabled={saving || !data.roster.some(ready)}
          onClick={() => setSelected(data.roster.filter(ready).map((player) => player.id))}>{t.semester.selectReady}</button>
        <button className={eventButton} type="button" disabled={saving || !checked.length} onClick={() => save(checked)}>
          {t.semester.confirmSelected} ({checked.length})
        </button>
      </div>
      {data.roster.map((player) => {
        const draft = draftFor(player);
        const locked = saving || player.confirmed;
        const valid = validDraft(draft.ratings);
        const selectedPlayer = selected.includes(player.id);
        const overall = valid ? abilityMean(draft.ratings as AbilityRatings) : null;
        const prior = data.evaluations.filter((assessment) => assessment.kind === 'periodic' && assessment.player_id === player.id);
        const periodicAverage = prior.length ? prior.reduce((sum, item) => sum + item.overall_rating, 0) / prior.length : null;
        return <article key={player.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">{player.name}</h4>
            {player.confirmed ? <p className="text-sm text-green-700">{labels.completed}{player.saved && ` · ${player.saved.evaluation_date}`}</p> :
              <label className="flex min-h-[44px] items-center gap-2 text-sm">
                <input type="checkbox" checked={selectedPlayer} disabled={locked || !ready(player)}
                  onChange={(e) => setSelected((current) => e.target.checked ? [...current, player.id] : current.filter((id) => id !== player.id))} />
                {t.semester.select}
              </label>}
          </div>
          <p className="text-sm text-slate-700">{player.baseline ? `${t.semester.baseline} · ${format(player.baseline.overall_rating)} /10` : t.semester.noBaseline}</p>
          {!player.baseline && !player.confirmed && <p className="text-sm text-slate-600">{labels.temporaryRatings}</p>}
          {player.latest && <p className="text-sm text-slate-700">{labels.previousPeriodic} · {player.latest.evaluation_date} · {format(player.latest.overall_rating)} /10
            {' · '}{abilityFields.map((field) => `${t.performance[abilityNames[field]]} ${player.latest![field]}`).join(' · ')}</p>}
          {kind === 'final' && <p className="text-sm text-slate-700">{labels.developmentSoFar} · {format(periodicAverage)} /10</p>}
          {player.baseline && <p className="text-xs text-slate-600">
            {t.semester.baseline} · {abilityFields.map((field) => `${t.performance[abilityNames[field]]} ${player.baseline![field]}`).join(' · ')}
          </p>}
          {(!player.confirmed || player.saved) && <>
            <RatingControls ratings={draft.ratings} disabled={locked} onChange={(field, value) =>
              setDrafts((current) => ({ ...current, [player.id]: { ...draft, ratings: { ...draft.ratings, [field]: value } } }))} />
            <label className="block text-sm">{labels.notes}
              <textarea className={eventInput} maxLength={2000} disabled={locked} value={draft.notes}
                onChange={(e) => setDrafts((current) => ({ ...current, [player.id]: { ...draft, notes: e.target.value } }))} />
            </label>
            <p className="text-sm font-semibold">{t.scoring.sport} · {format(overall)} /10
              {kind === 'final' && overall !== null && player.baseline &&
                ` · ${t.development.difference} ${format(overall - player.baseline.overall_rating)}`}</p>
          </>}
          {!player.confirmed && <div className="flex flex-wrap gap-2">
            <button className={eventButton} type="button" disabled={saving}
              onClick={() => setDrafts((current) => ({ ...current, [player.id]: { ...draft, ratings: proposedRatings(player) } }))}>
              {player.baseline ? t.semester.reset : labels.resetTemporaryRatings}
            </button>
            <button type="button" className={eventButton} disabled={saving || !ready(player)} onClick={() => save([player])}>{t.common.save}</button>
          </div>}
        </article>;
      })}
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">{labels.history}</summary>
        <ul className="mt-2 space-y-2">
          {data.evaluations.map((item) => <li key={item.id} className="rounded-lg border border-slate-100 p-2">
            <p>{data.roster.find((player) => player.id === item.player_id)?.name ?? item.player_id} · {labels.kinds[item.kind]} · {item.evaluation_date} · {format(item.overall_rating)} /10</p>
            {item.notes && <p className="text-slate-600">{item.notes}</p>}
          </li>)}
        </ul>
      </details>
    </>}
  </div>;
}

export function EvaluationFrequencyPanel() {
  const { t, token, clearSession } = useAuth();
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [frequency, setFrequency] = useState<EvaluationFrequency>('monthly');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const url = `/api/categories/${categoryId}/evaluation-frequency`;

  useEffect(() => {
    let active = true;
    apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((result) => { if (active) setCategories(result.categories); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token, clearSession]);

  useEffect(() => {
    if (!categoryId) return;
    let active = true;
    setSaved(false);
    setReady(false);
    setError('');
    apiRequest<{ frequency: EvaluationFrequency }>(url, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((result) => { if (active) { setFrequency(result.frequency); setReady(true); } })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [categoryId, url, token, clearSession]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      await apiRequest(url, { method: 'PATCH', token, onUnauthorized: clearSession, body: { frequency } });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <form className={semesterPanel} onSubmit={save}>
    <h3 className="font-bold">{t.periodic.frequency}</h3>
    <div className="grid items-end gap-2 sm:grid-cols-3">
      <label className="text-sm">{t.matches.category}
        <select className={eventInput} disabled={saving} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">—</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category)}</option>)}
        </select>
      </label>
      <label className="text-sm">{t.periodic.frequency}
        <select className={eventInput} disabled={!ready || saving} value={frequency} onChange={(e) => setFrequency(e.target.value as EvaluationFrequency)}>
          {evaluationFrequencies.map((value) => <option key={value} value={value}>{t.periodic.frequencies[value]}</option>)}
        </select>
      </label>
      <button className={eventButton} disabled={!categoryId || !ready || saving}>{t.common.save}</button>
    </div>
    {saved && <p role="status" className="text-sm text-green-700">{t.scoring.saved}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>;
}
