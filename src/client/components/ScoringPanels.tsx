import { useObligationSaved } from './ObligationProgress.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { defaultScoringRules, disciplineStatuses, excusedAbsenceReasons, type ExcusedAbsenceReason, type DisciplineStatus, type EventDiscipline, type ScoringEventType, type ScoringRuleVersion } from '../../shared/scoring.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { eventButton, eventInput } from './MatchEventForms.tsx';

const panel = 'space-y-3 rounded-xl border border-slate-200 bg-white p-4';

export function EventDisciplinePanel({ type, eventId, onClose }: {
  type: ScoringEventType; eventId: string; onClose: () => void;
}) {
  const savedRecord = useObligationSaved();
  const { t, token, clearSession, user, language } = useAuth();
  const labels = t.scoring;
  const [data, setData] = useState<{
    players: { id: string; name: string; expected: boolean; legacy_status: string | null }[];
    records: EventDiscipline[]; cancelled: boolean;
  } | null>(null);
  const [selected, setSelected] = useState('');
  const [expected, setExpected] = useState(false);
  const [status, setStatus] = useState<DisciplineStatus | ''>('');
  const [lateMinutes, setLateMinutes] = useState('');
  const [reason, setReason] = useState('');
  const [reasonCode, setReasonCode] = useState<ExcusedAbsenceReason | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const endpoint = `/api/scoring/events/${type}/${eventId}`;

  useEffect(() => {
    let active = true;
    apiRequest<NonNullable<typeof data>>(endpoint, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [endpoint, token, clearSession]);

  const record = data?.records.find((value) => value.player_id === selected);
  const player = data?.players.find((value) => value.id === selected);
  const assistant = user?.role === 'ASSISTANT_COACH';

  function selectPlayer(id: string) {
    const existing = data?.records.find((value) => value.player_id === id);
    const candidate = data?.players.find((value) => value.id === id);
    setSelected(id);
    setStatus(existing?.status ?? '');
    setExpected(existing?.expected ?? candidate?.expected ?? false);
    setLateMinutes(String(existing?.late_minutes ?? ''));
    setReason(existing?.reason ?? '');
    setReasonCode(existing?.reason_code ?? null);
    setSaved(false);
    setError('');
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const result = await apiRequest<{ record: EventDiscipline }>(endpoint, {
        method: 'POST', token, onUnauthorized: clearSession,
        body: { player_id: selected, expected, status: status || null, reason, reason_code: status === 'absent_excused' ? reasonCode : null,
          late_minutes: status.startsWith('late_') && lateMinutes !== '' ? Number(lateMinutes) : null },
      });
      setData((current) => current && ({ ...current, records: [
        ...current.records.filter((value) => value.player_id !== selected), result.record,
      ] }));
      setExpected(result.record.expected);
      setStatus(result.record.status ?? '');
      savedRecord();
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{labels.attendance}</h3>
      <button className={eventButton} type="button" onClick={onClose}>{t.common.cancel}</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {saved && <p role="status" className="text-sm text-green-700">{labels.saved}</p>}
    {!data && !error && <p>{t.common.loading}</p>}
    {data && <form className="space-y-3" onSubmit={save}>
      <label className="block text-sm">{t.development.player}
        <select className={eventInput} value={selected} onChange={(e) => selectPlayer(e.target.value)}>
          <option value="">—</option>
          {data.players.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </select>
      </label>
      {player && <>
        {player.legacy_status && <p className="text-sm">{labels.previousStatus} · {t.attendance.statuses[player.legacy_status as keyof typeof t.attendance.statuses]}</p>}
        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input type="checkbox" checked={expected} disabled={type !== 'match' || assistant}
            onChange={(e) => setExpected(e.target.checked)} />{labels.expected}
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">{t.development.status}
            <select className={eventInput} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="">{labels.unclassified}</option>
              {disciplineStatuses.map((value) => <option key={value} value={value}
                disabled={(value === 'absent_unexcused' && !expected) ||
                  (assistant && value.endsWith('_excused') && record?.status !== value)}>{labels.statuses[value]}</option>)}
            </select>
          </label>
          {status.startsWith('late_') && <label className="text-sm">{labels.minutes}
            <input className={eventInput} type="number" min={1} max={32767} value={lateMinutes} onChange={(e) => setLateMinutes(e.target.value)} />
          </label>}
        </div>
        <label className="block text-sm">{labels.reason}
          <textarea className={eventInput} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {!assistant && status.startsWith('absent_') &&
          <div className="flex flex-wrap gap-2">{excusedAbsenceReasons.map((value) =>
            <button type="button" className={eventButton} aria-pressed={reasonCode === value} key={value} onClick={() => {
              setStatus('absent_excused'); setReasonCode(value);
            }}>{labels.excusedReasons[value]}</button>)}</div>}
        <button className={eventButton} disabled={saving || data.cancelled}>{t.common.save}</button>
        {record && <details className="text-sm">
          <summary className="cursor-pointer">{labels.history}</summary>
          {[...record.history, record].reverse().map((entry, index) => <p key={`${entry.changed_at}:${index}`} className="break-all py-1">
            {new Date(entry.changed_at).toLocaleString(language)} · {entry.changed_by} · {entry.status ? labels.statuses[entry.status] : labels.unclassified}
            {entry.late_minutes ? ` · ${entry.late_minutes} min` : ''}{entry.reason_code && ` · ${labels.excusedReasons[entry.reason_code]}`}{entry.reason && ` · ${entry.reason}`}
          </p>)}
        </details>}
      </>}
    </form>}
  </section>;
}

type Scores = { sport: number | null; final: number | null; discipline: number | null };
interface ScoringResult {
  summary: Scores;
  events: { key: string; date: string; name: string; status: DisciplineStatus | null; scores: Scores;
    reason?: string; deduction?: number | null; absence_contribution?: number | null }[];
}

export function PlayerScoringPanel({ playerId, seasonId, categoryId, from, to, parent = false }: {
  playerId: string; seasonId?: string; categoryId?: string; from?: string; to?: string; parent?: boolean;
}) {
  const { t, token, clearSession, language } = useAuth();
  const [data, setData] = useState<ScoringResult | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState({ from: '', to: '' });
  const labels = t.scoring;
  const query = new URLSearchParams(Object.entries({ seasonId, categoryId, from: period.from || from, to: period.to || to })
    .filter((entry): entry is [string, string] => !!entry[1] && entry[1] !== 'ALL'));
  const endpoint = `/api/players/${encodeURIComponent(playerId)}/scoring?${query}`;

  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    apiRequest<ScoringResult>(endpoint, { token, onUnauthorized: () => { if (active) clearSession(); } })
      .then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [endpoint, token, clearSession]);

  const number = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const format = (value: number | null, suffix = '') => value === null ? '—' : number.format(value) + suffix;
  const points = data?.events.filter((event) => event.scores.final !== null) ?? [];

  function download() {
    if (!data) return;
    const escape = (value: string) => {
      const safe = /^[=+@\-\t\r\n]/.test(value.trimStart()) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = [[t.matches.date, t.development.status, labels.sport, labels.final, labels.discipline],
      ...data.events.map((event) => [event.date, event.status ? labels.statuses[event.status] : labels.unclassified,
        event.scores.sport?.toFixed(2) ?? '', event.scores.final?.toFixed(2) ?? '', event.scores.discipline?.toFixed(2) ?? ''])];
    const url = URL.createObjectURL(new Blob([rows.map((row) => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'scoring.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return <section className={panel}>
    <h3 className="font-bold">{labels.summary}</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-sm">{t.matchEvents.from}<input className={eventInput} type="date" value={period.from || from || ''} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></label>
      <label className="text-sm">{t.matchEvents.to}<input className={eventInput} type="date" value={period.to || to || ''} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></label>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!data && !error && <p>{t.common.loading}</p>}
    {data && <>
      <dl className="grid gap-2 sm:grid-cols-3">
        {(['sport', 'final', 'discipline'] as const).map((field) => <div key={field} className="rounded-lg bg-slate-50 p-3">
          <dt className="text-sm text-slate-600">{labels[field]}</dt>
          <dd className="font-bold tabular-nums">{format(data.summary[field], field === 'discipline' ? '%' : '/10')}</dd>
        </div>)}
      </dl>
      {points.length > 1 && <svg viewBox="0 0 510 130" role="img" aria-label={labels.final} className="w-full max-w-xl">
        {[0, 5, 10].map((tick) => <g key={tick}>
          <text x="4" y={114 - tick * 10} fontSize="12">{tick}</text>
          <line x1="30" x2="490" y1={110 - tick * 10} y2={110 - tick * 10} stroke="#cbd5e1" />
        </g>)}
        <polyline fill="none" stroke="#15803d" strokeWidth="2.5" points={points.map((point, index) =>
          `${30 + 460 * index / (points.length - 1)},${110 - (point.scores.final ?? 0) * 10}`).join(' ')} />
      </svg>}
      {!parent && <button className={eventButton} type="button" onClick={download}>CSV</button>}
      {data.events.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer">{labels.eventDetails}</summary>
        <ul className="mt-2 space-y-2">
          {data.events.map((event) => <li key={event.key} className="rounded-lg bg-slate-50 p-2">
            <p className="font-medium">{event.date} · {event.name} · {event.status ? labels.statuses[event.status] : labels.unclassified}</p>
            <p>{labels.sport} {format(event.scores.sport)} · {labels.final} {format(event.scores.final)} · {labels.discipline} {format(event.scores.discipline, '%')}</p>
            {!parent && <p>
              {event.deduction ? `${labels.deduction} −${format(event.deduction)} · ` : ''}
              {event.absence_contribution != null ? `${labels.absenceScore} ${format(event.absence_contribution)} · ` : ''}
              {event.reason}
            </p>}
          </li>)}
        </ul>
      </details>}
    </>}
  </section>;
}

export function ScoringRulesPanel() {
  const { t, token, clearSession } = useAuth();
  const labels = t.scoring;
  const [rules, setRules] = useState<ScoringRuleVersion[]>([]);
  const [form, setForm] = useState({ ...defaultScoringRules, effective_on: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    apiRequest<{ rules: ScoringRuleVersion[] }>('/api/scoring/rules', { token, onUnauthorized: clearSession })
      .then((result) => { if (active) setRules(result.rules); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token, clearSession]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { rule } = await apiRequest<{ rule: ScoringRuleVersion }>('/api/scoring/rules', {
        method: 'POST', body: form, token, onUnauthorized: clearSession,
      });
      setRules((current) => [...current, rule].sort((a, b) => a.effective_on.localeCompare(b.effective_on)));
      setForm({ ...form, effective_on: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return <form className={panel} onSubmit={save}>
    <h3 className="font-bold">{labels.rules}</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">{labels.effective}<input className={eventInput} required type="date" value={form.effective_on} onChange={(e) => setForm({ ...form, effective_on: e.target.value })} /></label>
      {([
        ['late_cap', labels.cap, 1, 10, 1],
        ['late_deduction', labels.deduction, 0, 3, 0.5],
        ['absence_score', labels.absenceScore, 0, 1, 0.5],
        ['late_discipline', labels.lateDiscipline, 0, 100, 1],
      ] as const).map(([field, label, min, max, step]) => <label key={field} className="text-sm">{label}
        <input className={eventInput} required type="number" min={min} max={max} step={step} value={form[field]}
          onChange={(e) => setForm({ ...form, [field]: e.target.valueAsNumber })} />
      </label>)}
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className={eventButton} disabled={saving}>{t.common.save}</button>
    {rules.length > 0 && <dl className="space-y-1 text-sm">
      {rules.map((rule) => <div key={rule.id}><dt className="font-semibold">{rule.effective_on}</dt>
        <dd>{labels.cap} {rule.late_cap} · {labels.deduction} {rule.late_deduction} · {labels.absenceScore} {rule.absence_score} · {labels.lateDiscipline} {rule.late_discipline}%</dd>
      </div>)}
    </dl>}
  </form>;
}
