import { InstallApp } from './InstallApp.tsx';
import { EvaluationFrequencyPanel } from './PeriodicEvaluationPanel.tsx';
import { SemesterSettingsPanel } from './SemesterPanels.tsx';
import { ScoringRulesPanel } from './ScoringPanels.tsx';
import React from 'react';
import { Globe, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export function SettingsView() {
  const { user, school, language, setLanguage, t, work } = useAuth();

  if (!user) return null;
  const context = work?.snapshot?.context?.kind;
  const installation = <InstallApp hr={language === 'hr'} />;
  if (context === 'system' || context === 'school_administration') {
    return <div className="space-y-6"><h2 className="text-xl font-bold">{t.settings.title}</h2>{installation}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-900">{t.settings.title}</h2>
        <p className="text-sm text-slate-600 mt-1">{t.settings.subtitle}</p>
      </div>

      {installation}
      {user.role === 'SCHOOL_ADMIN' && <><ScoringRulesPanel /><SemesterSettingsPanel /><EvaluationFrequencyPanel /></>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Account Details */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <User className="w-5 h-5 text-[#0B1D39]" />
            <h3 className="text-base font-bold text-slate-900">{t.settings.accountSection}</h3>
          </div>

          <dl className="divide-y divide-slate-100 text-sm">
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-slate-500">{t.users.firstName} / {t.users.lastName}</dt>
              <dd className="font-semibold text-slate-900">
                {user.first_name} {user.last_name}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-slate-500">{t.users.email}</dt>
              <dd className="font-mono text-xs text-slate-800">{user.email}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-slate-500">{t.settings.roleLabel}</dt>
              <dd className="font-semibold text-[#16A34A]">{t.roles[user.role]}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-slate-500">{t.users.school}</dt>
              <dd className="font-semibold text-slate-900">{school?.name ?? '—'}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-slate-500">{t.settings.schoolIdLabel}</dt>
              <dd className="font-mono text-xs text-slate-600">{user.school_id}</dd>
            </div>
          </dl>
        </div>

        {/* Language & Security Overview */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center gap-2.5">
              <Globe className="w-5 h-5 text-[#16A34A]" />
              <h3 className="text-base font-bold text-slate-900">{t.settings.interfaceLanguage}</h3>
            </div>
            <p className="text-xs text-slate-500 mt-1 mb-4">{t.settings.languageHint}</p>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setLanguage('hr')}
                className={`min-h-[44px] px-4 py-2.5 rounded-lg border text-sm font-semibold cursor-pointer ${
                  language === 'hr'
                    ? 'bg-[#0B1D39] text-white border-[#0B1D39]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t.settings.croatian}
              </button>
              <button
                type="button"
                onClick={() => setLanguage('en')}
                className={`min-h-[44px] px-4 py-2.5 rounded-lg border text-sm font-semibold cursor-pointer ${
                  language === 'en'
                    ? 'bg-[#0B1D39] text-white border-[#0B1D39]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t.settings.english}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#0B1D39]" />
              <h3 className="text-base font-bold text-slate-900">{t.settings.isolationTitle}</h3>
            </div>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              {t.settings.isolationDescription}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
