import { useAuth } from '../context/AuthContext.tsx';

export function DashboardContextNotice({ onClear }: { onClear: () => void }) {
  const { language } = useAuth();
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    {language === 'hr' ? 'Povezani zapis ili odabir više nije dostupan.' : 'The linked record or selection is no longer available.'}
    <button type="button" className="min-h-11 rounded-lg border border-amber-600 px-3 font-semibold" onClick={onClear}>
      {language === 'hr' ? 'Otvori redovni prikaz' : 'Open standard view'}
    </button>
  </div>;
}
