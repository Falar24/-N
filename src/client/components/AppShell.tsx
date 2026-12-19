import React, { useState } from 'react';
import {
  Award,
  BarChart3,
  Building2,
  ClipboardCheck,
  Dumbbell,
  FileSpreadsheet,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Shield,
  TrendingUp,
  Trophy,
  Users,
  UserSquare2,
  X,
} from 'lucide-react';
import { InstallApp } from './InstallApp.tsx';
import { UserRole } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';

export type NavSection =
  | 'dashboard'
  | 'school'
  | 'users'
  | 'categories'
  | 'players'
  | 'trainings'
  | 'attendance'
  | 'performance'
  | 'development'
  | 'matches'
  | 'analytics'
  | 'reports'
  | 'settings';

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  children: React.ReactNode;
}

export function AppShell({ activeSection, onSelectSection, children }: AppShellProps) {
  const { user, school, language, setLanguage, logout, t, work } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!user) return null;

  const isSuperadmin = user.role === UserRole.SUPERADMIN;
  const isSchoolAdmin = user.role === UserRole.SCHOOL_ADMIN;
  const isParent = user.role === UserRole.PARENT;
  const canManageUsers = isSuperadmin || isSchoolAdmin;

  const primaryNav: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = isParent
    ? [
        { id: 'dashboard', label: t.nav.parentPortal, icon: UserSquare2 },
        { id: 'settings', label: t.nav.settings, icon: Settings },
      ]
    : [
        { id: 'dashboard', label: t.nav.dashboard, icon: LayoutDashboard },
        { id: 'school', label: isSuperadmin ? t.nav.schoolsPlatform : t.nav.school, icon: Building2 },
        ...(canManageUsers ? [{ id: 'users' as NavSection, label: t.nav.users, icon: Users }] : []),
        ...(isSuperadmin
          ? [
              { id: 'trainings' as NavSection, label: t.nav.trainings, icon: Dumbbell },
              { id: 'attendance' as NavSection, label: t.nav.attendance, icon: ClipboardCheck },
              { id: 'reports' as NavSection, label: t.nav.reports, icon: FileSpreadsheet },
            ]
          : [
              { id: 'categories' as NavSection, label: t.nav.categories, icon: FolderKanban },
              { id: 'players' as NavSection, label: t.nav.players, icon: UserSquare2 },
              { id: 'trainings' as NavSection, label: t.nav.trainings, icon: Dumbbell },
              { id: 'attendance' as NavSection, label: t.nav.attendance, icon: ClipboardCheck },
              { id: 'performance' as NavSection, label: t.nav.performance, icon: Award },
              { id: 'development' as NavSection, label: t.nav.development, icon: TrendingUp },
              { id: 'matches' as NavSection, label: t.nav.matches, icon: Trophy },
              { id: 'analytics' as NavSection, label: t.nav.analytics, icon: BarChart3 },
              { id: 'reports' as NavSection, label: t.nav.reports, icon: FileSpreadsheet },
            ]),
        { id: 'settings', label: t.nav.settings, icon: Settings },
      ];

  const contextKind = work?.snapshot?.context?.kind;
  if (contextKind === 'system') primaryNav.splice(3);
  if (contextKind === 'school_administration') {
    primaryNav.splice(2);
    primaryNav[1].label = t.nav.school;
  }
  const contextButton = (sidebar: boolean) => work && (
    <button type="button" className={sidebar
      ? 'w-full min-h-11 rounded-lg bg-white/10 px-3 text-sm text-white hover:bg-white/15'
      : 'min-h-11 rounded-lg border border-slate-300 px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'}
      onClick={work.open}
    >
      {language === 'hr' ? 'Radni kontekst i pozivnice' : 'Workspace and invitations'}
    </button>
  );
  const workTitle = work?.snapshot?.context?.kind === 'system'
    ? (language === 'hr' ? 'Sistemski kontekst' : 'System workspace')
    : work && school?.name;
  const activeTitle = primaryNav.find((item) => item.id === activeSection)?.label ?? t.nav.dashboard;

  const handleNavClick = (section: NavSection) => {
    onSelectSection(section);
    setMobileMenuOpen(false);
  };

  // Bottom bar prioritizes daily pitch actions on mobile for staff, or parent portal for parents
  const mobileBottomIds: NavSection[] = isParent
    ? ['dashboard', 'settings']
    : isSuperadmin
      ? ['dashboard', 'school', 'trainings', 'users']
      : ['dashboard', 'trainings', 'attendance', 'analytics'];
  const mobileBottomItems = mobileBottomIds
    .map((id) => primaryNav.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0B1D39] text-white">
      {/* Brand Header */}
      <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
        {school?.logo ? (
          <img
            src={school.logo}
            alt={school.name}
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-lg object-cover bg-white p-0.5 shrink-0"
          />
        ) : (
          <div className="w-10 h-10 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5 text-emerald-400" />
          </div>
        )}
        <div className="min-w-0">
          <p className="font-display font-bold text-sm text-white truncate">
            {workTitle ?? (isSuperadmin ? t.appName : school?.name ?? t.appName)}
          </p>
          <p className="text-xs text-slate-300 truncate">{t.roles[user.role]}</p>
        </div>
      </div>

      {/* Primary Phase 1 Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label={language === 'hr' ? 'Glavna navigacija' : 'Primary navigation'}>
        {primaryNav.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#16A34A] text-white'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 pb-2"><InstallApp hr={language === 'hr'} /></div>

      {/* User Footer */}
      <div className="p-4 border-t border-white/10 bg-[#071327]">
        <div className="mb-3 min-w-0">
          <p className="text-sm font-semibold text-white truncate">
            {user.first_name} {user.last_name}
          </p>
          <p className="text-xs text-slate-400 truncate">{user.email}</p>
        </div>
        {work && <div className="mb-2">{contextButton(true)}</div>}
        <button
          type="button"
          onClick={logout}
          className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-medium text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>{t.logout}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="academy-shell min-h-dvh bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh print:hidden">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-dvh z-10 shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label={t.common.close}
              className="absolute top-3 right-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/10 text-white"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Compact 3-zone contract) */}
        <header className="sticky top-0 z-30 min-h-14 lg:min-h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t.nav.menu}
              className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{activeTitle}</h1>
              {workTitle && <p className="truncate text-xs text-slate-600" title={workTitle + ' · ' + t.roles[user.role]}>
                {workTitle} · {t.roles[user.role]}
              </p>}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setLanguage(language === 'hr' ? 'en' : 'hr')}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs sm:text-sm font-medium text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-4 h-4 text-[#16A34A]" />
              <span>{language.toUpperCase()}</span>
            </button>

            {contextButton(false)}
            <button
              type="button"
              onClick={logout}
              className="hidden sm:inline-flex min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-xs sm:text-sm font-medium text-white items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t.logout}</span>
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="academy-content min-w-0 flex-1 p-3 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-7xl w-full mx-auto print:p-0 print:pb-0">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Touch Bar (Large touch targets >= 44px, under 15% sticky height) */}
      <nav
        className="academy-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-30 min-h-16 bg-[#0B1D39] border-t border-white/10 grid grid-cols-5 items-center px-1 print:hidden"
        aria-label="Mobile Navigation"
      >
        {mobileBottomItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-lg px-1 ${
                isActive ? 'text-emerald-400' : 'text-slate-300'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-lg px-1 text-slate-300"
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] font-medium truncate max-w-full">{t.nav.menu}</span>
        </button>
      </nav>
    </div>
  );
}
