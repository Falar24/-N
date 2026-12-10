import { Component, useEffect, useState, type ReactNode } from 'react';
import type { Language } from '../i18n/translations.ts';

const surface = 'space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800';
const button = 'min-h-11 rounded-lg border border-slate-300 px-3 font-semibold focus-visible:outline-2 focus-visible:outline-emerald-600';

function Refresh({ language }: { language: Language }) {
  return <button type="button" className={button} onClick={() => window.location.reload()}>
    {language === 'hr' ? 'Osvježi aplikaciju' : 'Reload application'}
  </button>;
}

export function WorkspaceModuleLoading({ language }: { language: Language }) {
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDelayed(true), 8000);
    return () => window.clearTimeout(timeout);
  }, []);
  return <div className={surface}>
    <p role="status">{delayed
      ? language === 'hr' ? 'Učitavanje traje dulje nego obično.' : 'Loading is taking longer than usual.'
      : language === 'hr' ? 'Učitavanje modula…' : 'Loading module…'}</p>
    {delayed && <Refresh language={language} />}
  </div>;
}

export class WorkspaceModuleBoundary extends Component<{
  language: Language; children: ReactNode; onBack?: () => void;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { language, onBack } = this.props;
    return <div className={surface} role="alert">
      <p>{language === 'hr' ? 'Modul se nije mogao učitati.' : 'The module could not be loaded.'}</p>
      <div className="flex flex-wrap gap-2">
        {onBack && <button type="button" className={button} onClick={onBack}>
          {language === 'hr' ? 'Povratak na nadzornu ploču' : 'Back to dashboard'}
        </button>}
        <Refresh language={language} />
      </div>
    </div>;
  }
}
