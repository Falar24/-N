import type { PeriodicAssessment } from '../../shared/periodic-evaluation.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { abilityFields, isSportsRating } from '../../shared/scoring.ts';
import { pickAbilityRatings, semesterKinds, type AbilityRatings, type SeasonSemester, type SemesterKind, type SemesterProgress } from '../../shared/semester.ts';
import type { Season } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { eventButton, eventInput } from './MatchEventForms.tsx';

export const abilityNames = {
  technical_rating: 'technical', tactical_rating: 'tactical', physical_rating: 'physical', mental_rating: 'mental',
} as const;

export const semesterPanel = 'min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4';

export function RatingControls({ ratings, disabled, onChange }: {
  ratings: Partial<AbilityRatings>;
  disabled?: boolean;
  onChange: (field: keyof AbilityRatings, value: number | undefined) => void;
}) {
  const { t } = useAuth();
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {abilityFields.map((field) => {
      const label = t.performance[abilityNames[field]];
      const rating = ratings[field];
      return <div key={field} className="min-w-0">
        <p className="mb-1 text-xs font-medium text-slate-700">{label}</p>
        <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] gap-1">
          <button type="button" className={eventButton} aria-label={`− ${label}`}
            disabled={disabled || rating === undefined || rating <= 1}
            onClick={() => rating !== undefined && onChange(field, Math.max(1, Math.ceil(rating) - 1))}>−</button>
          <input className={`${eventInput} px-1 text-center`} aria-label={label}
            type="number" inputMode="numeric" min={1} max={10} step={1} value={rating ?? ''} disabled={disabled}
            onChange={(e) => onChange(field, e.target.value === '' ? undefined : e.target.valueAsNumber)} />
          <button type="button" className={eventButton} aria-label={`+ ${label}`}
            disabled={disabled || rating === 10}
            onClick={() => onChange(field, Math.min(10, Math.floor(rating ?? 0) + 1))}>+</button>
        </div>
      </div>;
    })}
  </div>;
}

export function SemesterSettingsPanel() {
  const { t, token, clearSession } = useAuth();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    apiRequest<{ seasons: Season[] }>('/api/seasons', { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then(({ seasons }) => {
        if (!active) return;
        setSeasons(seasons);
        setSelected(seasons.find((season) => season.is_current)?.id ?? seasons[0]?.id ?? '');
      }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token, clearSession]);

  const season = seasons.find((value) => value.id === selected);
  return <section className={semesterPanel}>
    <h3 className="font-bold">{t.semester.title}</h3>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <select aria-label={t.semester.season} className={eventInput} value={selected} onChange={(e) => setSelected(e.target.value)}>
      {!seasons.length && <option value="">—</option>}
      {seasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {season && <SemesterDateForms key={season.id} season={season} />}
  </section>;
}

function SemesterDateForms({ season }: { season: Season }) {
  const { t, token, clearSession } = useAuth();
  const [drafts, setDrafts] = useState<Partial<Record<SemesterKind, Pick<SeasonSemester, 'start_date' | 'end_date'>>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const url = `/api/seasons/${season.id}/semesters`;
  useEffect(() => {
    let active = true;
    apiRequest<{ semesters: SeasonSemester[] }>(url, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then(({ semesters }) => {
        if (!active) return;
        setDrafts(Object.fromEntries(semesters.map((item) => [item.kind, item])));
        setLoading(false);
      }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [url, token, clearSession]);

  async function save(e: FormEvent, kind: SemesterKind) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const { semester } = await apiRequest<{ semester: SeasonSemester }>(`${url}/${kind}`, {
        method: 'PATCH', token, onUnauthorized: clearSession, body: drafts[kind],
      });
      setDrafts((current) => ({ ...current, [kind]: semester }));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {saved && <p role="status" className="text-sm text-green-700">{t.scoring.saved}</p>}
    {!error && loading && <p>{t.common.loading}</p>}
    {!loading && semesterKinds.map((kind) => {
      const draft = drafts[kind] ?? { start_date: '', end_date: '' };
      return <form key={kind} className="grid items-end gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-3"
        onSubmit={(e) => save(e, kind)}>
        <h4 className="font-semibold sm:col-span-3">{t.semester.kinds[kind]}</h4>
        {(['start_date', 'end_date'] as const).map((field) => <label key={field} className="min-w-0 text-sm">
          {field === 'start_date' ? t.matchEvents.from : t.matchEvents.to}
          <input className={eventInput} type="date" required min={field === 'end_date' ? draft.start_date || season.start_date : season.start_date}
            max={season.end_date} value={draft[field]}
            onChange={(e) => setDrafts({ ...drafts, [kind]: { ...draft, [field]: e.target.value } })} />
        </label>)}
        <button className={eventButton} disabled={saving}>{t.common.save}</button>
      </form>;
    })}
  </>;
}

export function SemesterProgressPanel({ playerId, seasonId }: { playerId: string; seasonId: string }) {
  const { t, token, clearSession, language } = useAuth();
  const [assessments, setAssessments] = useState<Omit<PeriodicAssessment, 'notes'>[]>([]);
  const [data, setData] = useState<SemesterProgress[] | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setAssessments([]);
    setError('');
    const query = seasonId === 'ALL' ? '' : `?seasonId=${encodeURIComponent(seasonId)}`;
    apiRequest<{ progress: SemesterProgress[]; assessments: Omit<PeriodicAssessment, 'notes'>[] }>(`/api/players/${encodeURIComponent(playerId)}/semester-progress${query}`, {
      token, onUnauthorized: () => { if (active) clearSession(); },
    }).then(({ progress, assessments }) => {
      if (!active) return;
      setData(progress);
      setAssessments(assessments);
      setSelected('');
    }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [playerId, seasonId, token, clearSession]);

  const current = data?.find((item) => item.baseline.evaluation_id === selected) ?? data?.[0];
  const format = (score?: number | null) => score == null ? '—' :
    new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(score);
  const visibleAssessments = assessments.filter((item) => !current ||
    (item.season_id === current.semester.season_id && item.semester_kind === current.semester.kind))
    .sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date) || b.created_at.localeCompare(a.created_at));
  return <section className={semesterPanel}>
    <h3 className="font-bold">{t.semester.progress}</h3>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!data && !error && <p>{t.common.loading}</p>}
    {data?.length === 0 && <p className="text-sm text-slate-600">{t.semester.noBaseline}</p>}
    {current && data && <>
      <select aria-label={t.semester.title} value={current.baseline.evaluation_id}
        className={eventInput} onChange={(e) => setSelected(e.target.value)}>
        {data.map(({ semester, baseline }) => <option key={baseline.evaluation_id} value={baseline.evaluation_id}>
          {t.semester.kinds[semester.kind]} · {semester.start_date} – {semester.end_date}
        </option>)}
      </select>
      <p className="text-sm text-slate-700">{t.semester.baseline} · {current.baseline.training_date} · {t.semester.trainingCount} {current.count}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm tabular-nums">
          <thead><tr className="text-slate-600">
            <th scope="col" className="p-2">{t.development.ability}</th>
            <th scope="col" className="p-2">{t.semester.baseline}</th>
            <th scope="col" className="p-2">{t.semester.average}</th>
            <th scope="col" className="p-2">{t.semester.latest}{current.latest && ` · ${current.latest.date}`}</th>
          </tr></thead>
          <tbody>
            {abilityFields.map((field) => <tr key={field} className="border-t border-slate-100">
              <th scope="row" className="p-2 font-medium">{t.performance[abilityNames[field]]}</th>
              <td className="p-2">{format(pickAbilityRatings(current.baseline)[field])}</td>
              <td className="p-2">{format(current.averageAbilities?.[field])}</td>
              <td className="p-2">{format(current.latest?.[field])}</td>
            </tr>)}
            <tr className="border-t border-slate-200 font-semibold">
              <th scope="row" className="p-2">{t.scoring.sport}</th>
              <td className="p-2">{format(current.baseline.overall_rating)}</td>
              <td className="p-2">{format(current.summary.sport)}</td>
              <td className="p-2">{format(current.latest?.overall_rating)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-sm">{t.scoring.final} · {format(current.summary.final)} /10 · {t.scoring.discipline} · {format(current.summary.discipline)} %</p>
    </>}
    {visibleAssessments.length > 0 && <div className="space-y-2 border-t border-slate-200 pt-3">
      <h4 className="font-semibold">{t.periodic.history}</h4>
      {visibleAssessments.map((assessment) => <details key={assessment.id} className="rounded-lg border border-slate-100 p-2 text-sm">
        <summary className="cursor-pointer font-medium">{t.periodic.kinds[assessment.kind]} · {t.semester.kinds[assessment.semester_kind]}
          {' · '}{assessment.evaluation_date} · {format(assessment.overall_rating)} /10</summary>
        <dl className="grid gap-1 pt-2 sm:grid-cols-2">
          {abilityFields.map((field) => <div key={field} className="flex flex-wrap gap-2">
            <dt>{t.performance[abilityNames[field]]}</dt>
            <dd>{assessment[field]} /10{current &&
              ` · ${t.development.difference} ${format(assessment[field] - current.baseline[field])}`}</dd>
          </div>)}
        </dl>
      </details>)}
    </div>}
  </section>;
}

export function validDraft(ratings: Partial<AbilityRatings>) {
  return abilityFields.every((field) => isSportsRating(ratings[field]));
}
