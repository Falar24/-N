import React, { useEffect, useMemo, useState } from 'react';
import { defaultReportLayout, parentReportSections, type GeneratedReport, type ReportConfiguration, type ReportPeriodInput } from '../../shared/reports.ts';
import { reportSectionLabels } from '../../shared/report-labels.ts';
import { resolveReportPeriod } from '../../shared/report-periods.ts';
import type { SeasonSemester } from '../../shared/semester.ts';
import type { Season } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';
import { currentReportPreview, requestReportPreview, type ActiveReportPreview } from '../lib/report-preview.ts';
import { PeriodField, Select } from './ReportsView.tsx';
import { ReportDocumentView } from './ReportDocumentView.tsx';
import { useReportOutput } from './useReportOutput.tsx';

interface ParentOptions {
  children: { id: string; name: string }[];
  selected?: string;
  seasons: Season[];
  semesters: SeasonSemester[];
}

const base = '/api/parent/reports';
const action = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium disabled:opacity-45';

export function ParentReportView({ selectedChild, onSelectChild }: {
  selectedChild: string;
  onSelectChild: (id: string) => void;
}) {
  const { token, language, clearSession } = useAuth();
  const l = (hr: string, en: string) => language === 'hr' ? hr : en;
  const [period, setPeriod] = useState<ReportPeriodInput>({ kind: 'all' });
  const [sections, setSections] = useState<ReportConfiguration['sections']>([...parentReportSections]);
  const [layout, setLayout] = useState(defaultReportLayout);
  const [options, setOptions] = useState<ParentOptions>();
  const [preview, setPreview] = useState<ActiveReportPreview<GeneratedReport> | null>(null);
  const [requested, setRequested] = useState<ActiveReportPreview<null> | null>(null);
  const [exportSection, setExportSection] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [retry, setRetry] = useState(0);
  const configuration = useMemo((): ReportConfiguration => ({
    template: 'parent', language, playerId: selectedChild, periods: [period], sections, layout,
    tables: true, charts: true, title: '', conclusion: '', recommendations: '',
  }), [language, selectedChild, period, sections, layout]);
  const query = JSON.stringify(configuration);
  const active = currentReportPreview(preview, query, token);
  const pending = currentReportPreview(requested, query, token);
  const { exporting, output, portal } = useReportOutput({
    active, token, base, exportSection, clearSession, setError, l,
    invalidate: () => { setPreview(null); setRequested(null); },
  });

  useEffect(() => {
    let live = true;
    setLoadingOptions(true);
    setOptions(undefined);
    setError('');
    const params = selectedChild ? `?playerId=${encodeURIComponent(selectedChild)}` : '';
    void apiRequest<ParentOptions>(`${base}/options${params}`, { token, onUnauthorized: clearSession })
      .catch((failure) => {
        if (failure instanceof ApiError && failure.status === 403 && selectedChild) {
          return apiRequest<ParentOptions>(`${base}/options`, { token, onUnauthorized: clearSession });
        }
        throw failure;
      }).then((result) => {
        if (!live) return;
        setOptions(result);
        if (!result.children.some((item) => item.id === selectedChild)) onSelectChild(result.selected ?? '');
      }, (failure: Error) => { if (live) setError(failure.message); })
      .finally(() => { if (live) setLoadingOptions(false); });
    return () => { live = false; };
  }, [selectedChild, token, clearSession, retry, onSelectChild]);

  useEffect(() => {
    if (!pending) { setLoading(false); return; }
    setLoading(true);
    setPreview(null);
    setError('');
    return requestReportPreview(async () =>
      (await apiRequest<{ document: GeneratedReport }>(`${base}/generate`, {
        method: 'POST', token, onUnauthorized: clearSession, body: { configuration },
      })).document,
    (document) => { setPreview({ query, session: token, document }); setLoading(false); },
    (failure) => { setError(failure instanceof Error ? failure.message : String(failure)); setLoading(false); });
  }, [pending, configuration, query, token, clearSession]);

  const valid = !loadingOptions && options?.selected === selectedChild &&
    sections.length > 0 && !!resolveReportPeriod(period, options.seasons, options.semesters);
  return <div data-parent-report className="min-w-0 space-y-4">
    <div className="space-y-4 print:hidden">
      <h3 className="text-lg font-semibold">{l('Izvješće o razvoju djeteta', 'Child development report')}</h3>
      {loadingOptions && <p role="status">{l('Učitavanje…', 'Loading…')}</p>}
      {options && !options.children.length && <p>{l('Nema aktivno povezane djece.', 'There are no actively linked children.')}</p>}
      {options && options.children.length > 0 && <>
        {options.children.length > 1 ? <Select label={l('Dijete', 'Child')} options={options.children} value={options.selected}
          blank={l('Odaberite dijete', 'Choose child')} onChange={(id) => {
            setPeriod({ kind: 'all' }); setPreview(null); setRequested(null); onSelectChild(id);
          }} /> : <p>{options.children[0].name}</p>}
        {options.selected && <>
          <PeriodField l={l} label={l('Razdoblje', 'Period')} value={period} change={setPeriod} seasons={options.seasons} semesters={options.semesters} />
          <fieldset className="rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-medium">{l('Sadržaj', 'Sections')}</legend>
            {parentReportSections.map((id) => <label key={id} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox"
              checked={sections.includes(id)} onChange={(event) => {
                const checked = event.target.checked;
                setSections((items) => parentReportSections.filter((item) => item === id ? checked : items.includes(item)));
              }} />{l(...reportSectionLabels[id])}</label>)}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label={l('Orijentacija A4', 'A4 orientation')} options={[{ id: 'portrait', name: l('Portretna', 'Portrait') },
              { id: 'landscape', name: l('Pejzažna', 'Landscape') }]} value={layout.orientation}
              onChange={(id) => setLayout({ ...layout, orientation: id as typeof layout.orientation })} />
            <Select label={l('Gustoća dokumenta', 'Document density')} options={[{ id: 'standard', name: l('Standardna', 'Standard') },
              { id: 'compact', name: l('Kompaktna', 'Compact') }]} value={layout.density}
              onChange={(id) => setLayout({ ...layout, density: id as typeof layout.density })} />
          </div>
          <button className={action} disabled={!valid || loading || exporting}
            onClick={() => setRequested({ query, session: token, document: null })}>{l('Prikaži pretpregled', 'Show preview')}</button>
        </>}
      </>}
      {loading && <p role="status">{l('Izrada pretpregleda…', 'Generating preview…')}</p>}
      {error && <div role="alert" className="rounded-md bg-red-50 p-3 text-red-800">{error}
        <button className="ml-2 min-h-11 underline" onClick={() => setRetry((value) => value + 1)}>{l('Osvježi odabir', 'Refresh selection')}</button>
      </div>}
      {active && <>
        {exporting && <p role="status">{l('Priprema izvoza…', 'Preparing export…')}</p>}
        <Select label={l('Opseg Excel i CSV izvoza', 'Excel and CSV export scope')}
          value={active.document.sections.some((section) => section.id === exportSection && section.showTable) ? exportSection : ''}
          blank={l('Cijelo izvješće', 'Entire report')}
          options={active.document.sections.filter((section) => section.showTable).map((section) => ({ id: section.id, name: section.title }))}
          onChange={setExportSection} />
        <div className="flex flex-wrap gap-2">
          <button className={action} disabled={exporting} onClick={() => output('xlsx')}>{l('Preuzmi Excel (.xlsx)', 'Download Excel (.xlsx)')}</button>
          <button className={action} disabled={exporting} onClick={() => output('csv')}>{l('Preuzmi CSV', 'Download CSV')}</button>
          <button className={action} disabled={exporting} onClick={() => output('print')}>{l('Spremi kao PDF', 'Save as PDF')}</button>
          <button className={action} disabled={exporting} onClick={() => output('print')}>{l('Ispiši izvješće', 'Print report')}</button>
          <p className="w-full text-sm text-slate-600">{l('Za PDF u dijalogu preglednika odaberite „Spremi kao PDF”.', 'Choose “Save as PDF” in the browser print dialog.')}</p>
        </div>
      </>}
    </div>
    {active && <div className="print:hidden"><ReportDocumentView report={active.document} /></div>}
    {portal}
  </div>;
}
