import { displayPercentage, formatProgress, progressMethod } from '../../shared/analytics-format.ts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity, ArrowRight, CalendarDays, ClipboardCheck, RefreshCw, Users } from 'lucide-react';
import { dashboardPeriods, obligationStatuses, obligationTypes, type AdvancedDashboard, type AdvancedDashboardQuery,
  type CalendarWindow, type DashboardCalendarQuery, type DashboardEvent, type DashboardObligation,
  type DashboardObligationsQuery, type DashboardPage } from '../../shared/dashboard.ts';
import { isReportCalendarDate } from '../../shared/report-periods.ts';
import { getTodayInZagreb } from '../../shared/training-dates.ts';
import { UserRole } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, ApiError } from '../lib/api.ts';
import { dashboardActions, dashboardDestination, type DashboardFilters, type DashboardNavigate } from '../lib/dashboard-navigation.ts';

const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:p-5';
const button = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800';
const field = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-600 dark:bg-slate-900';
const heading = 'text-lg font-bold tracking-tight';
type Translation = (hr: string, en: string) => string;
const label = (l: Translation, pair: readonly [string, string]) => l(pair[0], pair[1]);

const periods = {
  day: ['Danas', 'Today'], week: ['Ovaj tjedan', 'This week'], month: ['Ovaj mjesec', 'This month'],
  semester: ['Sportska polusezona', 'Sporting half-season'], season: ['Sportska sezona', 'Sporting season'],
  custom: ['Proizvoljno razdoblje', 'Custom range'],
} as const;
const types = {
  TRAINING: ['Trening', 'Training'], MATCH: ['Utakmica', 'Match'], TOURNAMENT: ['Turnir', 'Tournament'],
  TOURNAMENT_MATCH: ['Turnirska utakmica', 'Tournament match'], ATTENDANCE: ['Prisutnost', 'Attendance'],
  TRAINING_STATUS: ['Status treninga', 'Training status'], TRAINING_RATING: ['Sportske ocjene', 'Sports ratings'],
  BASELINE: ['Početna evaluacija', 'Baseline assessment'], PERIODIC: ['Periodična evaluacija', 'Periodic assessment'],
  FINAL: ['Završna evaluacija', 'Final assessment'], MATCH_RESULT: ['Rezultat utakmice', 'Match result'],
  TOURNAMENT_EVALUATION: ['Evaluacija turnira', 'Tournament assessment'], DEVELOPMENT_GOAL: ['Razvojni cilj', 'Development goal'],
} as const;
const statuses = {
  OVERDUE: ['Dospjele', 'Overdue'], INCOMPLETE: ['Nepotpune evidencije', 'Incomplete records'], UPCOMING: ['Predstojeće', 'Upcoming'],
} as const;
const eventStatuses: Record<string, readonly [string, string]> = {
  scheduled: ['Planirano', 'Scheduled'], completed: ['Održano', 'Completed'], cancelled: ['Otkazano', 'Cancelled'],
  in_progress: ['U tijeku', 'In progress'], active: ['Aktivno', 'Active'], UPCOMING: ['Predstoji', 'Upcoming'],
};

function url(path: string, query: AdvancedDashboardQuery | DashboardCalendarQuery | DashboardObligationsQuery) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value) params.set(name, String(value));
  return '/api/dashboard/advanced' + path + (params.size ? '?' + params : '');
}

function useDashboardRequest<T>(path: string | null, revision: number) {
  const { token, user, clearSession } = useAuth();
  const identity = user ? [user.id, user.school_id, user.role].join(':') : '';
  const key = useMemo(() => ({ path, token, identity, revision }), [path, token, identity, revision]);
  const [record, setRecord] = useState<{ key: typeof key; data?: T; error?: number }>();
  useEffect(() => {
    if (!key.path || !key.token) return;
    const controller = new AbortController();
    apiRequest<T>(key.path, { token: key.token, signal: controller.signal, onUnauthorized: () => {
      if (!controller.signal.aborted) clearSession();
    } }).then((data) => {
      if (!controller.signal.aborted) setRecord({ key, data });
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setRecord({ key, error: failure instanceof ApiError ? failure.status : 0 });
    });
    return () => controller.abort();
  }, [key, clearSession]);
  return record?.key === key ? record : undefined;
}

function Select({ label, value, options, onChange }: { label: string; value: string;
  options: readonly (readonly [string, string])[]; onChange: (value: string) => void }) {
  return <label className="block min-w-0 text-sm font-medium">{label}
    <select className={field} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
    </select>
  </label>;
}

function Metric({ label, value, unit, detail, icon, n, l, formatted }: { label: string; value: number | null; unit?: string;
  detail?: string; icon?: ReactNode; n: Intl.NumberFormat; l: Translation; formatted?: string }) {
  return <div className="min-w-0 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
    <div className="flex items-start gap-2 text-sm font-medium text-slate-600 dark:text-slate-300">{icon}{label}</div>
    <div className="mt-1 break-words text-xl font-bold tabular-nums">{value === null ? l('Nedostupno', 'Unavailable') : formatted ?? n.format(unit === '%' ? displayPercentage(value) : value)}
      {value !== null && unit && <span className="ml-1 text-xs font-medium">{unit}</span>}</div>
    {detail && <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{detail}</div>}
  </div>;
}

function obligationDescription(item: DashboardObligation, l: Translation, n: Intl.NumberFormat) {
  if (item.type === 'TRAINING_STATUS') {
    return l('Potrebno ažurirati status treninga.', 'The training session status needs updating.');
  }
  if (item.type === 'ATTENDANCE' && item.expected === null) {
    return l('Potrebno potvrditi sastav treninga.', 'The training roster needs confirmation.');
  }
  if (item.type === 'MATCH_RESULT') return l('Potrebno unijeti rezultat utakmice.', 'The match result needs to be recorded.');
  if (item.type === 'TOURNAMENT_EVALUATION' && item.expected === null) {
    return l('Potrebno provjeriti evidenciju evaluacije turnira.', 'The tournament assessment records need verification.');
  }
  if (item.completed === null || item.expected === null || item.affectedPlayers === null) return null;
  const progress = n.format(item.completed) + '/' + n.format(item.expected);
  const missing = n.format(item.affectedPlayers);
  if (item.type === 'ATTENDANCE') return item.completed === 0
    ? l(`Prisutnost nije evidentirana (0/${n.format(item.expected)}).`, `Attendance has not been recorded (0/${n.format(item.expected)}).`)
    : l(`Nedostaje evidencija prisutnosti za ${missing} igrača (${progress} evidentirano).`,
      `Attendance records missing: ${missing} (${progress} recorded).`);
  if (item.type === 'TRAINING_RATING') return l(`Nedostaje sportskih ocjena: ${missing} (${progress} evidentirano).`,
    `Sports ratings missing: ${missing} (${progress} recorded).`);
  if (item.type === 'DEVELOPMENT_GOAL') return null;
  return l(`Potvrđene evaluacije: ${progress}.`, `Confirmed assessments: ${progress}.`);
}

function EventList({ events, categories, l, onNavigate }: { events: DashboardEvent[]; categories: Map<string, string>;
  l: Translation; onNavigate: DashboardNavigate }) {
  if (!events.length) return <p className="text-sm">{l('Nema aktivnosti u ovom razdoblju.', 'No activities in this period.')}</p>;
  const days = new Map<string, DashboardEvent[]>();
  for (const item of events) days.set(item.date, [...(days.get(item.date) ?? []), item]);
  const tournaments = new Map(events.filter((event) => event.type === 'TOURNAMENT')
    .map((event) => [event.context.tournamentId, event.title]));
  return <div className="space-y-3">{[...days].map(([date, items]) => <div key={date}>
    <h3 className="mb-1 text-sm font-semibold"><time dateTime={date}>{date}</time></h3>
    <ul className="divide-y divide-slate-200 dark:divide-slate-700">{items.map((item) => <li key={item.id}
      className={item.type === 'TOURNAMENT_MATCH' ? 'ml-3 border-l-2 border-emerald-500 pl-2' : undefined}>
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left"
        onClick={() => onNavigate(...dashboardDestination(item))}>
        <span className="min-w-0 break-words"><span className="block text-sm font-semibold">
          {item.title === item.type ? label(l, types[item.type]) : item.title}</span>
          <span className="block text-xs text-slate-600 dark:text-slate-300">
            {[label(l, types[item.type]), categories.get(item.context.categoryId), item.endDate && item.endDate !== item.date && item.endDate,
              item.startTime && [item.startTime, item.endTime].filter(Boolean).join(' – '), item.location,
              item.type === 'TOURNAMENT_MATCH' && tournaments.get(item.context.tournamentId),
              eventStatuses[item.status] && label(l, eventStatuses[item.status])].filter(Boolean).join(' · ')}
          </span>
        </span><ArrowRight size={15} className="shrink-0" aria-hidden="true" />
      </button>
    </li>)}</ul>
  </div>)}</div>;
}

export function DashboardView({ filters, onFilters, onNavigate, showObligations }: {
  showObligations?: boolean;
  filters: DashboardFilters; onFilters: (value: DashboardFilters) => void; onNavigate: DashboardNavigate;
}) {
  const { user, language, t } = useAuth();
  const l: Translation = (hr, en) => language === 'hr' ? hr : en;
  const n = new Intl.NumberFormat(language === 'hr' ? 'hr-HR' : 'en', { maximumFractionDigits: 2 });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const revalidate = () => {
      if (document.visibilityState === 'visible') setRevision((value) => value + 1);
    };
    document.addEventListener('visibilitychange', revalidate);
    return () => document.removeEventListener('visibilitychange', revalidate);
  }, []);
  const [calendarPage, setCalendarPage] = useState<number | null>(null);
  const [obligationPage, setObligationPage] = useState<number | null>(showObligations ? 1 : null);

  const [options, setOptions] = useState<Pick<AdvancedDashboard, 'categories' | 'seasons'>>();
  const { query } = filters;
  const global = user?.role === UserRole.SUPERADMIN;
  const coach = user?.role === UserRole.HEAD_COACH || user?.role === UserRole.ASSISTANT_COACH;
  const valid = query.period !== 'custom' || isReportCalendarDate(query.dateFrom) && isReportCalendarDate(query.dateTo) && query.dateFrom <= query.dateTo;
  const summary = useDashboardRequest<AdvancedDashboard>(valid ? url('', query) : null, revision);
  const data = summary?.data;
  useEffect(() => {
    if (data) setOptions({ categories: data.categories, seasons: data.seasons });
    if (summary?.error === 403) setOptions(undefined);
  }, [data, summary?.error]);
  const scope = { categoryId: query.categoryId, seasonId: query.seasonId };
  const enabled = !global && summary?.error !== 403;
  const calendar = useDashboardRequest<DashboardPage<DashboardEvent>>(enabled && calendarPage
    ? url('/calendar', { ...scope, window: filters.window, page: calendarPage, limit: 10 }) : null, revision);
  const obligations = useDashboardRequest<DashboardPage<DashboardObligation>>(enabled && obligationPage
    ? url('/obligations', { ...scope, type: filters.type || undefined, status: filters.status || undefined, page: obligationPage, limit: 10 })
    : null, revision);
  const returning = useRef(showObligations);
  useEffect(() => {
    if (returning.current && data?.operations && obligations?.data) {
      document.getElementById('dashboard-obligations')?.scrollIntoView({ block: 'start' });
      returning.current = false;
    }
  }, [data, obligations?.data]);
  const categories = new Map(data?.categories.map((category) => [category.id, category.name]));
  const updateQuery = (value: AdvancedDashboardQuery) => {
    if (value.categoryId !== query.categoryId || value.seasonId !== query.seasonId) {
      setCalendarPage((page) => page ? 1 : null);
      setObligationPage((page) => page ? 1 : null);
    }
    onFilters({ ...filters, query: value });
  };
  const retry = () => setRevision((value) => value + 1);
  const failure = (status: number) => <div role="alert" className="space-y-2 text-sm">
    <p>{status === 403 ? l('Odabrani opseg više nije dostupan.', 'This selection is no longer available.')
      : l('Podatke trenutačno nije moguće učitati.', 'Data could not be loaded.')}</p>
    <button className={button} onClick={status === 403 ? () => updateQuery({ period: 'month' }) : retry}>
      {status === 403 ? l('Vrati zadani opseg', 'Reset selection') : l('Pokušaj ponovno', 'Try again')}</button>
  </div>;
  const busy = <p role="status" className="text-sm">{t.common.loading}</p>;
  const today = data?.today ?? getTodayInZagreb();
  const pageControls = (page: DashboardPage<unknown>, set: (page: number) => void) => <div className="mt-3 flex flex-wrap items-center gap-2">
    <button className={button} disabled={page.page <= 1} onClick={() => set(page.page - 1)}>{l('Prethodna', 'Previous')}</button>
    <span className="text-sm">{page.page} / {Math.max(1, Math.ceil(page.total / page.limit))}</span>
    <button className={button} disabled={page.page * page.limit >= page.total} onClick={() => set(page.page + 1)}>{l('Sljedeća', 'Next')}</button>
  </div>;
  const metric = (label: string, value: number | null, unit?: string, detail?: string) =>
    <Metric key={label} {...{ label, value, unit, detail, n, l }} />;
  const headingRow = (title: string, icon: ReactNode) => <h2 className={heading + ' flex items-center gap-2'}>{icon}{title}</h2>;
  const actions = data && <section className={panel + ' space-y-3'}>
    <h2 className={heading}>{l('Brze akcije', 'Quick actions')}</h2>
    <div className="flex flex-wrap gap-2">{dashboardActions(data.role, Boolean(data.current?.categories), {
      categoryId: data.scope.categoryId ?? undefined, seasonId: data.scope.seasonId ?? undefined,
      range: data.period ?? undefined, semester: query.semester,
    }).map(([hr, en, section, context]) => <button key={en} className={button} onClick={() => onNavigate(section, context)}>{l(hr, en)}</button>)}</div>
  </section>;
  const current = data?.current && <section className={panel}>
    {headingRow(l('Trenutačno stanje', 'Current status'), <Users size={18} aria-hidden="true" />)}
    <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {metric(l('Aktivni igrači', 'Active players'), data.current.activePlayers)}
      {metric(l('Ozlijeđeni igrači', 'Injured players'), data.current.injuredPlayers)}
      {metric(l('Aktivni treneri', 'Active coaches'), data.current.activeCoaches)}
      {metric(l('Kategorije', 'Categories'), data.current.categories)}
    </div>
    {!data.categories.length && <p className="mt-3 text-sm">{l('Nema dostupnih kategorija.', 'No categories are available.')}</p>}
  </section>;
  const globalStats = data?.global && <section className={panel + ' space-y-4'}>
    {headingRow(l('Stanje platforme', 'Platform status'), <Users size={18} aria-hidden="true" />)}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {metric(l('Nogometne škole', 'Football academies'), data.global.schools.total, undefined,
        l('Aktivne', 'Active') + ' ' + n.format(data.global.schools.active) + ' · ' + l('Neaktivne', 'Inactive') + ' ' + n.format(data.global.schools.inactive))}
      {metric(l('Aktivni korisnici', 'Active users'), data.global.users.active)}
      {metric(l('Neaktivni korisnici', 'Inactive users'), data.global.users.inactive)}
      {metric(l('Aktivni igrači', 'Active players'), data.global.activePlayers)}
      {metric(l('Aktivni treneri', 'Active coaches'), data.global.activeCoaches)}
      {metric(l('Kategorije', 'Categories'), data.global.categories)}
    </div>
    <h3 className="font-semibold">{l('Korisnici prema ulozi', 'Users by role')}</h3>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Object.values(UserRole).map((role) => metric(t.roles[role], data.global!.users.byRole[role] ?? 0))}
    </div>
    <h3 className="font-semibold">{l('Odabrano razdoblje', 'Selected period')} · {data.period?.from} – {data.period?.to}</h3>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {metric(l('Nove škole', 'New academies'), data.global.schools.registered)}
      {metric(l('Novi korisnici', 'New users'), data.global.users.registered)}
      {metric(l('Održani treninzi', 'Completed training sessions'), data.global.completedTrainings)}
      {metric(l('Održane utakmice', 'Completed matches'), data.global.completedMatches)}
    </div>
  </section>;

  const history = data?.history;
  const historical = history && <section className={panel + ' space-y-3'}>
    {headingRow(l('Pokazatelji razdoblja', 'Period indicators'), <Activity size={18} aria-hidden="true" />)}
    <p className="text-sm">{data.period?.from} – {data.period?.to} · Europe/Zagreb</p>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {metric(l('Održani treninzi', 'Completed sessions'), history.training.completed)}
      {metric(l('Planirani treninzi', 'Scheduled sessions'), history.training.scheduled)}
      {metric(l('Otkazani treninzi', 'Cancelled sessions'), history.training.cancelled)}
      {metric(l('Trajanje treninga', 'Training duration'), history.training.total_minutes, 'min',
        n.format(history.training.known_duration_count) + ' ' + l('s poznatim trajanjem', 'with known duration'))}
      {metric(l('Prisutnost', 'Attendance'), history.attendance.rate, '%',
        n.format(history.attendance.known) + ' ' + l('poznatih ishoda održanih treninga', 'known completed-session outcomes'))}
      {metric(l('Pokrivenost prisutnosti', 'Attendance coverage'), history.attendance.explicit_coverage, '%',
        history.attendance.explicitly_expected === null ? l('Nazivnik nije dostupan', 'Denominator unavailable') :
          n.format(history.attendance.explicitly_expected_recorded) + ' / ' + n.format(history.attendance.explicitly_expected))}
      {metric(l('Sportska ocjena', 'Sports score'), history.scores.sport, '/ 10', n.format(history.scores.sportCount) + ' ' + l('zapisa', 'records'))}
      {metric(l('Disciplinska ocjena', 'Discipline score'), history.scores.discipline, '/ 100', n.format(history.scores.disciplineCount) + ' ' + l('zapisa', 'records'))}
      {metric(l('Konačna ocjena', 'Final score'), history.scores.final, '/ 10', n.format(history.scores.finalCount) + ' ' + l('zapisa', 'records'))}
      {metric(l('Redovne utakmice', 'Regular matches'), history.matches.regular.fixtures)}
      {metric(l('Turnirske utakmice', 'Tournament matches'), history.matches.tournament.fixtures)}
      {metric(l('Turniri', 'Tournaments'), history.tournaments)}
      {metric(l('Aktivni razvojni ciljevi', 'Active development goals'), history.activeGoals)}
      <Metric label={l('Napredak prema početnoj evaluaciji', 'Progress from baseline')} value={history.progress.average}
        formatted={formatProgress(history.progress.average, language)} n={n} l={l}
        detail={`${progressMethod(language)} ${l('Usporedivi igrači', 'Comparable players')} · ${n.format(history.progress.players)}`} />
    </div>
    {history.categories.length > 0 && <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="pb-2 text-left font-semibold">{l('Realizacija treninga po kategoriji', 'Training delivery by category')}</caption>
        <thead><tr>{[l('Kategorija', 'Category'), l('Održani', 'Completed'), l('Planirani', 'Scheduled'), l('Otkazani', 'Cancelled')]
          .map((label) => <th key={label} scope="col" className="p-1">{label}</th>)}</tr></thead>
        <tbody>{history.categories.map((row) => <tr key={row.id} className="border-t border-slate-200 dark:border-slate-700">
          <th scope="row" className="p-1 font-medium">{categories.get(row.id)}</th>
          <td className="p-1">{n.format(row.completed)}</td><td className="p-1">{n.format(row.scheduled)}</td>
          <td className="p-1">{n.format(row.cancelled)}</td></tr>)}</tbody>
      </table>
    </div>}
  </section>;
  const operations = data?.operations;

  return <div className="grid min-w-0 gap-4 text-slate-900 dark:rounded-2xl dark:bg-slate-950 dark:p-3 dark:text-slate-100 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-emerald-600 [&_select:focus-visible]:outline-2 [&_select:focus-visible]:outline-emerald-600">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold tracking-tight">{l('Nadzorna ploča', 'Dashboard')}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{today} · Europe/Zagreb</p></div>
      <button className={button} onClick={retry}><RefreshCw size={16} aria-hidden="true" />{l('Osvježi', 'Refresh')}</button>
    </header>
    <div className={panel + ' grid grid-cols-2 gap-3 lg:grid-cols-4'}>
      {!global && <>
        <Select label={l('Sezona', 'Season')} value={query.seasonId ?? ''} options={[
          ['', l('Aktualna sezona', 'Current season')], ...(options?.seasons ?? []).map(({ id, name }) => [id, name] as const),
        ]} onChange={(seasonId) => updateQuery({ ...query, seasonId: seasonId || undefined, categoryId: undefined })} />
        <Select label={l('Kategorija', 'Category')} value={query.categoryId ?? ''} options={[
          ['', l('Sve kategorije', 'All categories')], ...(options?.categories ?? [])
            .filter((entry) => !query.seasonId || entry.season_id === query.seasonId).map(({ id, name }) => [id, name] as const),
        ]} onChange={(categoryId) => updateQuery({ ...query, categoryId: categoryId || undefined })} />
      </>}
      <Select label={l('Povijesno razdoblje', 'Historical period')} value={query.period ?? 'month'}
        options={dashboardPeriods.filter((key) => !global || (key !== 'semester' && key !== 'season')).map((key) => [key, label(l, periods[key])])}
        onChange={(period) => updateQuery({ ...query, period: period as AdvancedDashboardQuery['period'],
          semester: period === 'semester' ? query.semester ?? 'autumn' : undefined,
          dateFrom: period === 'custom' ? query.dateFrom ?? today : undefined, dateTo: period === 'custom' ? query.dateTo ?? today : undefined })} />
      {query.period === 'semester' && <Select label={l('Polusezona', 'Half-season')} value={query.semester ?? 'autumn'}
        options={[[ 'autumn', l('Jesenska', 'Autumn')], ['spring', l('Proljetna', 'Spring')]]}
        onChange={(semester) => updateQuery({ ...query, semester: semester === 'spring' ? 'spring' : 'autumn' })} />}
      {query.period === 'custom' && (['dateFrom', 'dateTo'] as const).map((key) => <label key={key} className="min-w-0 text-sm">
        {key === 'dateFrom' ? l('Od', 'From') : l('Do', 'To')}
        <input type="date" className={field} value={query[key] ?? ''} onChange={(event) => updateQuery({ ...query, [key]: event.target.value })} />
      </label>)}
    </div>
    {!valid ? <p role="alert">{l('Odaberite valjane datumske granice.', 'Choose valid date bounds.')}</p>
      : !summary ? busy : summary.error !== undefined ? failure(summary.error) : null}
    {globalStats}
    {!coach && current}
    {operations && <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      <section className={panel + ' space-y-3'}>
        {headingRow(l('Današnje aktivnosti', 'Today’s activities'), <CalendarDays size={18} aria-hidden="true" />)}
        <EventList events={operations.today.items} {...{ categories, l, onNavigate }} />
        {operations.today.total > operations.today.items.length && <button className={button} onClick={() => {
          setCalendarPage(1); onFilters({ ...filters, window: 'today' });
          document.getElementById('dashboard-calendar')?.focus();
        }}>{l('Sve današnje aktivnosti', 'All activities today')} ({operations.today.total})</button>}
      </section>
      <section id="dashboard-obligations" className={panel + ' scroll-mt-20 space-y-3'}>
        {headingRow(l('Operativne obveze', 'Operational obligations'), <ClipboardCheck size={18} aria-hidden="true" />)}
        <div className="grid grid-cols-3 gap-2">
          {(['OVERDUE', 'INCOMPLETE', 'UPCOMING'] as const).map((status) => <button key={status} aria-pressed={filters.status === status}
            className={button + ' flex-col text-left leading-tight [overflow-wrap:anywhere]'}
            onClick={() => { onFilters({ ...filters, status }); setObligationPage(1); }}>
            <span className="text-lg tabular-nums">{n.format(operations.obligations[status])}</span>{label(l, statuses[status])}
          </button>)}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Select label={l('Status obveze', 'Obligation status')} value={filters.status} options={[['', l('Svi statusi', 'All statuses')],
            ...obligationStatuses.map((status) => [status, label(l, statuses[status])] as const)]}
            onChange={(status) => { onFilters({ ...filters, status: status as DashboardFilters['status'] }); setObligationPage(1); }} />
          <Select label={l('Vrsta obveze', 'Obligation type')} value={filters.type} options={[['', l('Sve vrste', 'All types')],
            ...obligationTypes.map((type) => [type, label(l, types[type])] as const)]}
            onChange={(type) => { onFilters({ ...filters, type: type as DashboardFilters['type'] }); setObligationPage(1); }} />
        </div>
        {!obligationPage ? <button className={button} onClick={() => setObligationPage(1)}>{l('Prikaži obveze', 'Show obligations')}</button>
          : !obligations ? busy : obligations.error !== undefined ? failure(obligations.error) : obligations.data && <>
            <p className="text-sm">{l('Broj obveza', 'Obligation count')} · {n.format(obligations.data.total)}</p>
            {!obligations.data.items.length && <p className="text-sm">{l('Nema obveza za odabrane filtre.', 'No obligations match the filters.')}</p>}
            {(['OVERDUE', 'INCOMPLETE', 'UPCOMING'] as const).map((status) => {
              const items = obligations.data!.items.filter((item) => item.status === status);
              return items.length > 0 && <div key={status} className="space-y-1">
                <h3 className="text-sm font-bold">{label(l, statuses[status])}</h3>
                <ul className="divide-y divide-slate-200 dark:divide-slate-700">{items.map((item) => <li key={item.id}>
                  <button className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left"
                    onClick={() => {
                      const [section, context] = dashboardDestination(item);
                      onNavigate(section, { ...context, obligation: item });
                    }}>
                    <span className="min-w-0 break-words"><span className="block text-sm font-semibold">{label(l, types[item.type])}
                      {item.title !== item.type && ' · ' + item.title}</span>
                      <span className="block text-xs text-slate-600 dark:text-slate-300">{[
                        categories.get(item.context.categoryId), item.dueDate && l('Rok', 'Due') + ' ' + item.dueDate,
                        obligationDescription(item, l, n),
                      ].filter(Boolean).join(' · ')}</span>
                    </span><ArrowRight size={15} className="shrink-0" aria-hidden="true" />
                  </button>
                </li>)}</ul>
              </div>;
            })}
            {pageControls(obligations.data, setObligationPage)}
          </>}
      </section>
    </div>}
    {actions}
    {operations && <section className={panel + ' space-y-3'} id="dashboard-calendar" tabIndex={-1}>
      {headingRow(l('Kalendar aktivnosti', 'Activity calendar'), <CalendarDays size={18} aria-hidden="true" />)}
      <div className="flex flex-wrap gap-2">{([['today', l('Danas', 'Today'), operations.today.total],
        ['7', l('7 dana', '7 days'), operations.next7Days], ['30', l('30 dana', '30 days'), operations.next30Days]] as const).map(([window, label, count]) =>
        <button key={window} className={button} aria-pressed={filters.window === window}
          onClick={() => { setCalendarPage(1); onFilters({ ...filters, window }); }}>
          {label} · {n.format(count)}</button>)}</div>
      {!calendarPage ? <p className="text-sm">{l('Odaberite prozor za prikaz aktivnosti.', 'Select a window to view activities.')}</p>
        : !calendar ? busy : calendar.error !== undefined ? failure(calendar.error) : calendar.data && <>
          <EventList events={calendar.data.items} {...{ categories, l, onNavigate }} />
          {pageControls(calendar.data, setCalendarPage)}
        </>}
    </section>}
    {coach && current}
    {historical}
  </div>;
}
