import React, { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { GeneratedReport } from '../../shared/reports.ts';
import type { ActiveReportPreview } from '../lib/report-preview.ts';
import { reportOutputName, reportPageStyle } from '../lib/report-output.ts';
import { apiFetch } from '../lib/api.ts';
import { ReportDocumentView } from './ReportDocumentView.tsx';

export function useReportOutput({ active, token, base, exportSection, clearSession, invalidate, setError, l }: {
  active: ActiveReportPreview<GeneratedReport> | null; token: string | null; base: string; exportSection: string;
  clearSession: () => void; invalidate: () => void; setError: (message: string) => void; l: (hr: string, en: string) => string;
}) {
  const [exporting, setExporting] = useState(false);
  const exportPending = useRef(false);
  const [printDocument, setPrintDocument] = useState<GeneratedReport | null>(null);
  const printHost = useRef<HTMLDivElement>(null);
  const cleanupPrint = useRef<() => void>(() => undefined);
  const currentOutput = useRef(active);
  currentOutput.current = active;
  useEffect(() => () => { currentOutput.current = null; cleanupPrint.current(); }, []);

  async function output(kind: 'csv' | 'xlsx' | 'print') {
    if (!active || exportPending.current) return;
    exportPending.current = true;
    setExporting(true);
    setError('');
    const section = kind !== 'print' && active.document.sections.some((item) => item.id === exportSection && item.showTable) ? exportSection : undefined;
    try {
      if (kind === 'print') {
        flushSync(() => setPrintDocument(active.document));
        await document.fonts.ready;
        await Promise.race([
          Promise.all([...printHost.current?.querySelectorAll('img') ?? []].map((image) => image.decode().catch(() => undefined))),
          new Promise((resolve) => setTimeout(resolve, 750)),
        ]);
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }
      if (currentOutput.current !== active) return;
      const response = await apiFetch(`${base}/${kind === 'print' ? 'validate-print' : `generated-${kind}`}`, {
        method: 'POST', token, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configuration: JSON.parse(active.query), revision: active.document.revision, section }),
      });
      if (currentOutput.current !== active) return;
      if (response.status === 401) { invalidate(); clearSession(); return; }
      if (response.status === 409 || response.status === 403) {
        invalidate();
        setError(response.status === 409
          ? l('Podaci su se promijenili. Osvježite pretpregled prije izvoza.', 'Data changed. Refresh the preview before exporting.')
          : l('Pristup izvješću više nije odobren.', 'Access to this report is no longer authorized.'));
        return;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? l('Izvoz nije uspio.', 'Export failed.'));
      }
      if (kind === 'print') {
        const previousTitle = document.title;
        const clean = () => {
          document.body.classList.remove('report-print-authorized');
          document.title = previousTitle;
          window.removeEventListener('afterprint', clean);
          cleanupPrint.current = () => undefined;
          setPrintDocument(null);
        };
        cleanupPrint.current = clean;
        window.addEventListener('afterprint', clean, { once: true });
        document.title = reportOutputName(active.document);
        document.body.classList.add('report-print-authorized');
        try { window.print(); } catch (failure) { clean(); throw failure; }
      } else {
        const blob = await response.blob();
        if (currentOutput.current !== active) return;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${reportOutputName(active.document, section)}.${kind}`;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (failure) {
      if (currentOutput.current === active) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!document.body.classList.contains('report-print-authorized')) setPrintDocument(null);
      exportPending.current = false;
      setExporting(false);
    }
  }

  const portal = printDocument && createPortal(
        <div ref={printHost} className="report-print-host" data-orientation={printDocument.layout.orientation}>
          <style>{reportPageStyle(printDocument.layout)}</style>
          <ReportDocumentView report={printDocument} />
        </div>, document.body);
  return { exporting, output, portal };
}
