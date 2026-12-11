import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Download, FileSpreadsheet, Printer } from 'lucide-react';
import { defaultReportLayout, reportTemplates, type GeneratedReport, type ReportConfiguration, type ReportPeriodInput, type ReportSectionId, type ReportTemplate } from '../../shared/reports.ts';
import { reportSectionLabels, reportTemplateLabels } from '../../shared/report-labels.ts';
import { reportPeriodKinds, resolveReportPeriod } from '../../shared/report-periods.ts';
import type { SeasonSemester } from '../../shared/semester.ts';
import { getTodayInZagreb } from '../../shared/training-dates.ts';
import { UserRole, type Season } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';
import { currentReportPreview, requestReportPreview, type ActiveReportPreview } from '../lib/report-preview.ts';
import { ReportDocumentView } from './ReportDocumentView.tsx';
import { useReportOutput } from './useReportOutput.tsx';

type Translate = (hr: string, en: string) => string;
type Option = { id: string; name: string };
interface ReportMetadata {
  schools: Option[];
  school?: Option;
  seasons?: Season[];
  semesters?: SeasonSemester[];
  categories?: (Option & { season_id: string })[];
  players?: Option[];
  tournaments?: (Option & { season_id: string; category_id: string })[];
}
const surface = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-6';
const control = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-green-700';
const action = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium disabled:opacity-45';
const primary = 'inline-flex min-h-11 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-45';

function initial(language: ReportConfiguration['language']): ReportConfiguration {
  return {
    template: 'attendance', language, periods: [{ kind: 'all' }], sections: [...reportTemplates.attendance],
    tables: true, charts: true, layout: { ...defaultReportLayout }, title: '', conclusion: '', recommendations: '',
  };
}

export function Select({ label, value, options, onChange, blank, required = false }: {
  label: string; value?: string; options: Option[]; onChange: (value: string) => void; blank?: string; required?: boolean;
}) {
  return <label className="block min-w-0 text-sm font-medium text-slate-700">{label}{required && ' *'}
    <select className={control} value={value ?? ''} required={required} onChange={(event) => onChange(event.target.value)}>
      {blank !== undefined && <option value="">{blank}</option>}
      {options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>;
}

export function PeriodField({ l, label, value, change, seasons, semesters, seasonId }: {
  l: Translate; label: string; value: ReportPeriodInput; change: (period: ReportPeriodInput) => void;
  seasons: Season[]; semesters: SeasonSemester[]; seasonId?: string;
}) {
  const names = [l('Svi dostupni podaci', 'All available data'), l('Dan', 'Day'), l('Tjedan', 'Week'), l('Mjesec', 'Month'),
    l('Kvartal', 'Quarter'), l('Sportska polusezona', 'Sporting half-season'), l('Kalendarsko polugodište', 'Calendar half-year'),
    l('Sportska sezona', 'Sporting season'), l('Kalendarska godina', 'Calendar year'), l('Proizvoljno razdoblje', 'Custom range')];
  const range = resolveReportPeriod(value, seasons, semesters);
  const usesSeason = value.kind === 'season' || value.kind === 'semester';
  const dateInput = (text: string, key: 'anchor' | 'from' | 'to') => <label className="text-sm font-medium text-slate-700">{text} *
    <input required type="date" className={control} value={value[key] ?? ''} onChange={(event) => change({ ...value, [key]: event.target.value })} />
  </label>;
  return <fieldset className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3">
    <legend className="px-1 text-sm font-semibold">{label}</legend>
    <Select label={l('Vrsta razdoblja', 'Period type')} value={value.kind} options={reportPeriodKinds.map((id, i) => ({ id, name: names[i] }))}
      onChange={(kind) => change({ kind: kind as ReportPeriodInput['kind'], anchor: getTodayInZagreb(), seasonId: seasonId || value.seasonId, semester: 'autumn' })} />
    {usesSeason && <Select label={l('Sezona razdoblja', 'Period season')} value={value.seasonId} required blank={l('Odaberite sezonu', 'Choose season')}
      options={seasons.filter((item) => !seasonId || item.id === seasonId)} onChange={(id) => change({ ...value, seasonId: id || undefined })} />}
    {value.kind === 'semester' && <Select label={l('Polusezona', 'Half-season')} value={value.semester} options={[
      { id: 'autumn', name: l('Jesenska', 'Autumn') }, { id: 'spring', name: l('Proljetna', 'Spring') },
    ]} onChange={(semester) => change({ ...value, semester: semester as ReportPeriodInput['semester'] })} />}
    {value.kind === 'custom' ? <div className="grid gap-3 sm:grid-cols-2">{dateInput(l('Od', 'From'), 'from')}{dateInput(l('Do', 'To'), 'to')}</div>
      : !usesSeason && value.kind !== 'all' && dateInput(l('Datum unutar razdoblja', 'Date within the period'), 'anchor')}
    <p aria-live="polite" className="text-sm text-slate-600">{range
      ? range.from ? `${range.from} → ${range.to} · Europe/Zagreb` : l('Cijeli dostupni raspon · Europe/Zagreb', 'Full available range · Europe/Zagreb')
      : l('Odaberite valjano i dostupno razdoblje.', 'Select a valid available period.')}</p>
  </fieldset>;
}

export function ReportsView({ context }: { context?: NavigationContext } = {}) {
  const { token, user, language, clearSession } = useAuth();
  const l: Translate = (hr, en) => language === 'hr' ? hr : en;
  const superadmin = user?.role === UserRole.SUPERADMIN;
  const coach = user?.role === UserRole.HEAD_COACH || user?.role === UserRole.ASSISTANT_COACH;
  const [config, setConfig] = useState<ReportConfiguration>(() => ({
    ...initial(language), seasonId: context?.seasonId, categoryId: context?.categoryId,
    ...(context?.range && { periods: [{ kind: 'custom' as const, from: context.range.from, to: context.range.to }] }),
  }));
  const [step, setStep] = useState(0);
  const [metaResult, setMetaResult] = useState<{ query: string; session: string | null; data: ReportMetadata }>();
  const [preview, setPreview] = useState<ActiveReportPreview<GeneratedReport> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [exportSection, setExportSection] = useState('');
  const [retry, setRetry] = useState(0);
  const [contextUnavailable, setContextUnavailable] = useState(false);
  const metaQuery = useMemo(() => {
    const params = new URLSearchParams();
    for (const key of ['schoolId', 'seasonId', 'categoryId'] as const) if (config[key]) params.set(key, config[key]);
    return params.toString();
  }, [config.schoolId, config.seasonId, config.categoryId]);
  const metadata = metaResult?.query === metaQuery && metaResult.session === token ? metaResult.data : undefined;
  const meta = metaResult?.session === token ? metaResult.data : undefined;
  useEffect(() => {
    let current = true;
    setError('');
    setContextUnavailable(false);
    void apiRequest<ReportMetadata>(`/api/reports/metadata?${metaQuery}`, { token, onUnauthorized: clearSession })
      .then((data) => { if (current) setMetaResult({ query: metaQuery, session: token, data }); },
        (failure: Error) => {
          if (!current) return;
          if ((context?.categoryId || context?.seasonId) && failure instanceof ApiError && [403, 404].includes(failure.status)) {
            setContextUnavailable(true);
          } else setError(failure.message);
        });
    return () => { current = false; };
  }, [metaQuery, token, clearSession, retry, context?.categoryId, context?.seasonId]);

  const configuration = useMemo(() => ({ ...config, language }), [config, language]);
  const previewKey = JSON.stringify(configuration);
  const active = currentReportPreview(preview, previewKey, token);
  const { exporting, output, portal } = useReportOutput({
    active: step === 3 && !loading ? active : null, token, base: '/api/reports', exportSection, clearSession, l,
    invalidate: () => setPreview(null), setError,
  });
  const layout = config.layout ?? defaultReportLayout;
  useEffect(() => {
    if (step !== 3) return;
    setLoading(true);
    setPreview(null);
    setError('');
    return requestReportPreview(async () =>
      (await apiRequest<{ document: GeneratedReport }>('/api/reports/generate', {
        method: 'POST', token, onUnauthorized: clearSession, body: { configuration },
      })).document,
    (document) => { setPreview({ query: previewKey, session: token, document }); setLoading(false); },
    (failure) => { setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); });
  }, [step, configuration, previewKey, token, clearSession, retry]);

  const update = (patch: Partial<ReportConfiguration>) => setConfig((old) => ({ ...old, ...patch }));
  const chooseTemplate = (template: ReportTemplate) => update({
    template, sections: [...reportTemplates[template]], periods: Array.from({ length: template === 'comparison' ? 2 : 1 }, () => ({ kind: 'all' })),
    categoryId: template === 'school' ? undefined : config.categoryId, playerId: undefined, tournamentId: undefined, source: undefined, trainingStatus: undefined,
  });
  const switchSection = (id: ReportSectionId) => update({ sections: config.sections.includes(id) ? config.sections.filter((item) => item !== id) : [...config.sections, id] });
  const moveSection = (index: number, offset: number) => {
    const sections = [...config.sections];
    [sections[index], sections[index + offset]] = [sections[index + offset], sections[index]];
    update({ sections });
  };
  const rolesAllow = !(superadmin && !config.schoolId) && !!metadata?.school;
  const periodSeasonId = config.seasonId ?? metadata?.categories?.find((item) => item.id === config.categoryId)?.season_id;
  const needsPlayer = config.template === 'player' || config.template === 'development' || config.template === 'parent';
  const validData = rolesAllow && (!needsPlayer || !!config.playerId) && (config.template !== 'category' || !!config.categoryId) &&
    config.periods.every((period) => Boolean(resolveReportPeriod(period, metadata?.seasons ?? [], metadata?.semesters ?? [])) &&
      (!periodSeasonId || !['season', 'semester'].includes(period.kind) || period.seasonId === periodSeasonId));
  const steps = [l('Predložak', 'Template'), l('Podaci i razdoblje', 'Data and period'), l('Sadržaj', 'Content'), l('Pretpregled', 'Preview')];
  const sourceOptions = [
    { id: 'general', name: l('Opća', 'General') }, { id: 'baseline', name: l('Početna', 'Baseline') }, { id: 'training', name: l('Trening', 'Training') },
    { id: 'match', name: l('Utakmica', 'Match') }, { id: 'tournament', name: l('Turnir', 'Tournament') }, { id: 'periodic', name: l('Periodična', 'Periodic') },
    { id: 'final', name: l('Završna', 'Final') }, { id: 'extraordinary', name: l('Izvanredna', 'Extraordinary') },
  ];
  const sectionName = (id: ReportSectionId) => l(...reportSectionLabels[id]);
  const metadataPending = !metadata && !error;

  return <div data-report-wizard className="min-w-0 space-y-4 pb-8">
    <header className={`${surface} flex flex-wrap items-center justify-between gap-3 print:hidden`}>
      <h1 className="flex items-center gap-2 text-xl font-bold"><FileSpreadsheet className="text-green-700" size={22} />{l('Generator izvješća', 'Report generator')}</h1>
      <button className={action} onClick={() => { setConfig(initial(language)); setStep(0); setPreview(null); setExportSection(''); setError(''); }}>{l('Novo izvješće', 'New report')}</button>
      <ol className="grid w-full grid-cols-2 gap-2 text-sm sm:grid-cols-4" aria-label={l('Napredak izrade', 'Report progress')}>
        {steps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
          className={`rounded-lg px-2 py-2 ${index === step ? 'bg-green-100 font-bold text-green-900' : 'bg-slate-50 text-slate-600'}`}>
          {index + 1}. {label}
        </li>)}
      </ol>
    </header>
    {step === 0 && <section className={`${surface} print:hidden`}>
      <fieldset><legend className="mb-3 font-semibold">{l('Odaberite predložak', 'Choose a template')}</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(reportTemplates) as ReportTemplate[]).filter((id) => id !== 'school' || !coach).map((id) =>
            <label key={id} className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${config.template === id ? 'border-green-700 bg-green-50' : 'border-slate-200'}`}>
              <input type="radio" name="report-template" value={id} checked={config.template === id} onChange={() => chooseTemplate(id)} />{l(...reportTemplateLabels[id])}
            </label>)}
        </div>
      </fieldset>
    </section>}
    {step === 1 && <section className={`${surface} space-y-4 print:hidden`}>
      <div className="grid gap-3 sm:grid-cols-2">
        {superadmin ? <Select label={l('Nogometna škola', 'Football school')} required blank={l('Odaberite školu', 'Choose a school')}
          options={meta?.schools ?? []} value={config.schoolId} onChange={(schoolId) => update({ schoolId: schoolId || undefined, seasonId: undefined,
            categoryId: undefined, playerId: undefined, tournamentId: undefined, periods: config.periods.map(() => ({ kind: 'all' })) })} />
          : <p className="text-sm text-slate-600">{l('Nogometna škola', 'Football school')} · {metadata?.school?.name ?? '—'}</p>}
        {rolesAllow && <>
          <Select label={l('Sezona', 'Season')} blank={l('Sve ovlaštene sezone', 'All authorized seasons')} options={metadata?.seasons ?? []}
            value={config.seasonId} onChange={(id) => update({ seasonId: id || undefined, categoryId: undefined, playerId: undefined,
              tournamentId: undefined, periods: config.periods.map((period) => ({ ...period, seasonId: id || undefined })) })} />
          {config.template !== 'school' && <Select label={l('Kategorija', 'Category')} required={config.template === 'category'}
            blank={config.template === 'category' ? l('Odaberite kategoriju', 'Choose category') : l('Sve ovlaštene kategorije', 'All authorized categories')}
            options={(metadata?.categories ?? []).filter((item) => !config.seasonId || item.season_id === config.seasonId)
              .map((item) => ({ id: item.id, name: `${item.name} · ${metadata?.seasons?.find((season) => season.id === item.season_id)?.name ?? ''}` }))}
            value={config.categoryId} onChange={(id) => {
              const categorySeason = metadata?.categories?.find((item) => item.id === id)?.season_id;
              update({ categoryId: id || undefined, playerId: undefined, tournamentId: undefined,
                periods: config.periods.map((period) => ({ ...period, seasonId: categorySeason ?? config.seasonId ?? period.seasonId })) });
            }} />}
          {config.template !== 'school' && <Select label={l('Igrač', 'Player')} required={needsPlayer}
            blank={needsPlayer ? l('Odaberite igrača', 'Choose player') : l('Svi ovlašteni igrači', 'All authorized players')}
            options={metadata?.players ?? []} value={config.playerId} onChange={(id) => update({ playerId: id || undefined })} />}
          {config.template === 'training' && <Select label={l('Status treninga', 'Training status')} blank={l('Svi statusi', 'All statuses')}
            options={[{ id: 'scheduled', name: l('Planirani', 'Scheduled') }, { id: 'completed', name: l('Održani', 'Completed') },
              { id: 'cancelled', name: l('Otkazani', 'Cancelled') }]} value={config.trainingStatus}
            onChange={(id) => update({ trainingStatus: (id || undefined) as ReportConfiguration['trainingStatus'] })} />}
          {config.template === 'tournaments' && <Select label={l('Turnir', 'Tournament')} blank={l('Svi ovlašteni turniri', 'All authorized tournaments')}
            options={(metadata?.tournaments ?? []).filter((item) => (!config.seasonId || item.season_id === config.seasonId) &&
              (!config.categoryId || item.category_id === config.categoryId))}
            value={config.tournamentId} onChange={(id) => update({ tournamentId: id || undefined })} />}
          {['player', 'category', 'abilities', 'development', 'comparison'].includes(config.template) &&
            <Select label={l('Izvor evaluacije', 'Assessment source')} blank={config.template === 'comparison' ? l('Periodične (zadano)', 'Periodic (default)') : l('Svi potvrđeni izvori', 'All confirmed sources')}
              options={sourceOptions} value={config.source} onChange={(id) => update({ source: (id || undefined) as ReportConfiguration['source'] })} />}
        </>}
      </div>
      {metadataPending && <p role="status">{l('Učitavanje dostupnih podataka…', 'Loading available data…')}</p>}
      {rolesAllow && (config.template === 'roster' ? <p className="text-sm text-slate-600">{l('Popis prikazuje trenutačno stanje igrača.', 'The roster shows current player records.')}</p>
        : <div className="grid gap-3 md:grid-cols-2">{config.periods.map((period, index) =>
          <PeriodField key={index} l={l} label={l('Razdoblje', 'Period') + (config.periods.length === 2 ? ` ${['A', 'B'][index]}` : '')}
            value={period} seasons={metadata?.seasons ?? []} semesters={metadata?.semesters ?? []} seasonId={periodSeasonId}
            change={(value) => update({ periods: config.periods.map((item, i) => i === index ? value : item) })} />)}</div>)}
    </section>}
    {step === 2 && <section className={`${surface} space-y-4 print:hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{l('Odabir i redoslijed odjeljaka', 'Select and order sections')}</h2>
        <button className={action} onClick={() => update({ sections: [...reportTemplates[config.template]], charts: true, tables: true, title: '', conclusion: '', recommendations: '' })}>
          {l('Vrati zadane postavke', 'Restore defaults')}
        </button>
      </div>
      <ul className="divide-y divide-slate-100">
        {[...config.sections, ...reportTemplates[config.template].filter((id) => !config.sections.includes(id))].map((id, index) =>
          <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={config.sections.includes(id)} onChange={() => switchSection(id)} />{sectionName(id)}</label>
            {config.sections.includes(id) && <div className="flex gap-2">
              <button className={action} disabled={index === 0} aria-label={l('Pomakni gore', 'Move up') + ` · ${sectionName(id)}`} onClick={() => moveSection(index, -1)}><ArrowUp size={16} /></button>
              <button className={action} disabled={index === config.sections.length - 1} aria-label={l('Pomakni dolje', 'Move down') + ` · ${sectionName(id)}`} onClick={() => moveSection(index, 1)}><ArrowDown size={16} /></button>
            </div>}
          </li>)}
      </ul>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={config.tables} onChange={(event) => update({ tables: event.target.checked })} />{l('Prikaži tablice', 'Show tables')}</label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={config.charts} onChange={(event) => update({ charts: event.target.checked })} />{l('Prikaži grafikone gdje su dostupni', 'Show charts where available')}</label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={l('Orijentacija A4', 'A4 orientation')} value={layout.orientation} options={[
          { id: 'portrait', name: l('Portretna', 'Portrait') }, { id: 'landscape', name: l('Pejzažna', 'Landscape') },
        ]} onChange={(id) => update({ layout: { ...layout, orientation: id as typeof layout.orientation } })} />
        <Select label={l('Gustoća dokumenta', 'Document density')} value={layout.density} options={[
          { id: 'standard', name: l('Standardna', 'Standard') }, { id: 'compact', name: l('Kompaktna', 'Compact') },
        ]} onChange={(id) => update({ layout: { ...layout, density: id as typeof layout.density } })} />
      </div>
      {config.tables && layout.orientation === 'portrait' && config.sections.some(id =>
        ['attendance', 'regular', 'tournamentMatches', 'discipline', 'scoring'].includes(id)) &&
        <p className="text-sm">{l('Za široke tablice preporučuje se pejzažna orijentacija. U portretnom ispisu stupci se dijele u cjeline.',
          'Landscape is recommended for wide tables. Portrait printing splits columns into groups.')}</p>}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={layout.showLogo}
        onChange={(event) => update({ layout: { ...layout, showLogo: event.target.checked } })} />
        {l('Prikaži grb ako je dostupan', 'Show school crest if available')}</label>
      {config.template === 'parent' && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        {l('Zaključak i preporuke bit će vidljivi roditelju. Unesite samo podatke za dijeljenje.', 'Parents will see the conclusion and recommendations. Enter only information intended for sharing.')}
      </p>}
      <label className="block text-sm">{l('Vlastiti naslov', 'Custom title')}<input className={control} maxLength={160} value={config.title} onChange={(event) => update({ title: event.target.value })} /></label>
      <label className="block text-sm">{l('Zaključak', 'Conclusion')}<textarea className={control} rows={3} maxLength={2000} value={config.conclusion} onChange={(event) => update({ conclusion: event.target.value })} /></label>
      <label className="block text-sm">{l('Preporuke trenera', 'Coach recommendations')}<textarea className={control} rows={3} maxLength={2000} value={config.recommendations} onChange={(event) => update({ recommendations: event.target.value })} /></label>
    </section>}
    {step === 3 && <>
      <div className={`${surface} space-y-3 print:hidden`}>
        {exporting && <p role="status">{l('Priprema izvoza…', 'Preparing export…')}</p>}
        <Select label={l('Opseg Excel i CSV izvoza', 'Excel and CSV export scope')} value={exportSection}
          blank={l('Cijeli dokument', 'Whole document')} options={(active?.document.sections ?? []).filter((item) => item.showTable)
            .map((item) => ({ id: item.id, name: item.title }))} onChange={setExportSection} />
        <div className="flex flex-wrap gap-2">
          <button className={action} disabled={!active || loading || exporting} onClick={() => output('xlsx')}><Download size={16} />{l('Preuzmi Excel (.xlsx)', 'Download Excel (.xlsx)')}</button>
          <button className={action} disabled={!active || loading || exporting} onClick={() => output('csv')}><Download size={16} />{l('Preuzmi CSV', 'Download CSV')}</button>
          <button className={action} disabled={!active || loading || exporting} onClick={() => output('print')}><Printer size={16} />{l('Spremi kao PDF', 'Save as PDF')}</button>
          <button className={action} disabled={!active || loading || exporting} onClick={() => output('print')}><Printer size={16} />{l('Ispiši izvješće', 'Print report')}</button>
        </div>
        <p className="text-sm text-slate-600">{l('Za PDF u dijalogu preglednika odaberite „Spremi kao PDF”. Za široke tablice preporučuje se pejzažna orijentacija.',
          'Choose “Save as PDF” in the browser print dialog. Landscape is recommended for wide tables.')}</p>
      </div>
      {loading && <p role="status" className="text-sm">{l('Izrada pretpregleda…', 'Generating preview…')}</p>}
      {!loading && active && <div className="print:hidden"><ReportDocumentView report={active.document} /></div>}
      {portal}
    </>}
    {contextUnavailable && <DashboardContextNotice onClear={() => {
      setConfig(initial(language)); setStep(0); setPreview(null); setContextUnavailable(false);
    }} />}
    {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 print:hidden">{error}
      <button className="ml-3 min-h-11 font-semibold underline" onClick={() => setRetry((value) => value + 1)}>{l('Pokušaj ponovno', 'Try again')}</button>
    </div>}
    <footer className="flex flex-wrap items-center justify-between gap-2 print:hidden">
      <button className={action} disabled={step === 0} onClick={() => { setPreview(null); setError(''); setStep(step - 1); }}><ArrowLeft size={16} />{l('Natrag', 'Back')}</button>
      {step < 3 && <button className={primary} disabled={(step === 1 && !validData) || (step === 2 && !config.sections.length)}
        onClick={() => { setError(''); setStep(step + 1); }}>{step === 2 ? l('Prikaži pretpregled', 'Show preview') : l('Nastavi', 'Continue')}<ArrowRight size={16} /></button>}
    </footer>
  </div>;
}
