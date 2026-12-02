import React, { useState } from 'react';
import { AlertCircle, Globe, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError } from '../lib/api.ts';
import { isDemoLoginEnabled } from '../lib/supabase.ts';

interface DemoAccount {
  labelHr: string;
  labelEn: string;
  role: string;
  school: string;
  email: string;
  pass: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    labelHr: 'Administrator (Demo Nogometna škola)',
    labelEn: 'School Admin (Demo Nogometna škola)',
    role: 'SCHOOL_ADMIN',
    school: 'Demo Nogometna škola',
    email: 'admin@demo-skola.hr',
    pass: 'DemoPass2026!',
  },
  {
    labelHr: 'Glavni trener (U9, U11)',
    labelEn: 'Head Coach (U9, U11)',
    role: 'HEAD_COACH',
    school: 'Demo Nogometna škola',
    email: 'glavni.trener@demo-skola.hr',
    pass: 'DemoPass2026!',
  },
  {
    labelHr: 'Pomoćni trener (U11, U13)',
    labelEn: 'Assistant Coach (U11, U13)',
    role: 'ASSISTANT_COACH',
    school: 'Demo Nogometna škola',
    email: 'pomocni.trener@demo-skola.hr',
    pass: 'DemoPass2026!',
  },
  {
    labelHr: 'Roditelj (Marija Horvat · Matej U11)',
    labelEn: 'Parent (Marija Horvat · Matej U11)',
    role: 'PARENT',
    school: 'Demo Nogometna škola',
    email: 'roditelj@demo-skola.hr',
    pass: 'DemoPass2026!',
  },
  {
    labelHr: 'Superadmin platforme',
    labelEn: 'Platform Superadmin',
    role: 'SUPERADMIN',
    school: 'Sve škole / All schools',
    email: 'superadmin@academy-platform.hr',
    pass: 'SuperAdmin2026!',
  },
  {
    labelHr: 'Admin Škole B (Demo Akademija Jug)',
    labelEn: 'School B Admin (Demo Akademija Jug)',
    role: 'SCHOOL_ADMIN',
    school: 'Demo Akademija Jug',
    email: 'admin@demo-jug.hr',
    pass: 'DemoPass2026!',
  },
];

export function LoginView() {
  const { login, language, setLanguage, t } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError(
            language === 'hr'
              ? 'Neispravan e-mail ili lozinka. Provjerite podatke i pokušajte ponovno.'
              : 'Invalid email or password. Please check your credentials and try again.'
          );
        } else if (err.status === 403) {
          setError(
            language === 'hr'
              ? 'Ovaj korisnički račun ili škola su deaktivirani.'
              : 'This user account or football school is currently deactivated.'
          );
        } else {
          setError(err.message);
        }
      } else {
        setError(t.common.errorGeneric);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickDemo = async (account: DemoAccount) => {
    setEmail(account.email);
    setPassword(account.pass);
    setError(null);
    setSubmitting(true);
    try {
      await login(account.email, account.pass);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Brand / Architecture Panel */}
      <div className="bg-[#0B1D39] text-white lg:w-[44%] p-6 sm:p-10 lg:p-14 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            </div>
            <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">
              {t.appName}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setLanguage(language === 'hr' ? 'en' : 'hr')}
            className="min-h-[44px] px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Globe className="w-4 h-4 text-emerald-400" />
            <span>{language === 'hr' ? 'HR / EN' : 'EN / HR'}</span>
          </button>
        </div>

        <div className="my-8 lg:my-0 max-w-md">
          <p className="text-xs font-medium tracking-wide text-emerald-400 mb-3">
            {t.phaseBadge}
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight text-white [text-wrap:balance]">
            {language === 'hr'
              ? 'Centralizirano upravljanje nogometnom školom'
              : 'Multi-tenant football academy operations'}
          </h1>
          <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed">
            {language === 'hr'
              ? 'Sigurna izolacija podataka po školama, uloge za administratore i trenere, dinamičke kategorije po sezonama te trajna povijest razvoja igrača.'
              : 'Strict server-side tenant isolation, role-based access for admins and coaches, seasonal categories, and persistent player history.'}
          </p>

          {isDemoLoginEnabled && (
            <div className="mt-8 pt-6 border-t border-white/15 flex items-center gap-4">
              <img
                src="/src/assets/images/demo_academy_crest_1796160791442.jpg"
                alt="Demo Nogometna škola"
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-xl object-cover bg-white p-1 shrink-0"
              />
              <div>
                <p className="text-sm font-semibold text-white">Demo Nogometna škola</p>
                <p className="text-xs text-slate-300 mt-0.5">
                  {language === 'hr'
                    ? 'DEMO okruženje · U9, U11, U13 · Sezona 2026/27'
                    : 'DEMO workspace · U9, U11, U13 · Season 2026/27'}
                </p>
              </div>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-400 hidden lg:block">
          {isDemoLoginEnabled
            ? t.demoNotice
            : language === 'hr'
              ? 'Pristup je zaštićen provjerom uloga i izolacijom podataka po nogometnim školama.'
              : 'Access is protected with role-based permissions and strict academy tenant isolation.'}
        </p>
      </div>

      {/* Right Login & Quick Demo Form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md">
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
            <h2 className="text-2xl font-bold text-slate-900">{t.loginTitle}</h2>
            <p className="mt-1.5 text-sm text-slate-600">{t.loginSubtitle}</p>

            {error && (
              <div
                role="alert"
                className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  {t.emailLabel}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@demo-skola.hr"
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#16A34A]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                  {t.passwordLabel}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16A34A] focus:border-[#16A34A]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {submitting ? t.loggingIn : t.loginButton}
              </button>
            </form>

            {isDemoLoginEnabled && (
              <div className="mt-7 pt-6 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-900">{t.quickDemoTitle}</p>
                <p className="text-xs text-slate-500 mt-0.5 mb-3">{t.quickDemoHint}</p>
                <div className="space-y-2">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleQuickDemo(acc)}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 hover:border-[#16A34A] hover:bg-emerald-50/40 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {language === 'hr' ? acc.labelHr : acc.labelEn}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {acc.email} · {acc.role}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-[#16A34A] shrink-0 whitespace-nowrap">
                        {language === 'hr' ? 'Prijava' : 'Sign in'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
