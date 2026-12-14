/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useEffect, useState } from 'react';
import { WorkspaceModuleBoundary, WorkspaceModuleLoading } from './client/components/WorkspaceModuleBoundary.tsx';
import { AppShell, type NavSection } from './client/components/AppShell.tsx';
import { DashboardView } from './client/components/DashboardView.tsx';
import { LoginView } from './client/components/LoginView.tsx';
import { AuthProvider, useAuth } from './client/context/AuthContext.tsx';
import { WorkAuthProvider } from './client/context/WorkAuthProvider.tsx';
import { WorkAccountView } from './client/components/WorkAccountView.tsx';
import { expectedRuntime, workSessionsEnabled } from './client/lib/supabase.ts';
import { initialDashboardFilters, type DashboardNavigate, type NavigationContext } from './client/lib/dashboard-navigation.ts';
import { UserRole } from './shared/types.ts';

const AnalyticsView = lazy(() => import('./client/components/AnalyticsView.tsx').then((module) => ({ default: module.AnalyticsView })));
const AttendanceView = lazy(() => import('./client/components/AttendanceView.tsx').then((module) => ({ default: module.AttendanceView })));
const CategoriesView = lazy(() => import('./client/components/CategoriesView.tsx').then((module) => ({ default: module.CategoriesView })));
const DevelopmentView = lazy(() => import('./client/components/DevelopmentView.tsx').then((module) => ({ default: module.DevelopmentView })));
const MatchesView = lazy(() => import('./client/components/MatchesView.tsx').then((module) => ({ default: module.MatchesView })));
const ParentPortalView = lazy(() => import('./client/components/ParentPortalView.tsx').then((module) => ({ default: module.ParentPortalView })));
const PerformanceView = lazy(() => import('./client/components/PerformanceView.tsx').then((module) => ({ default: module.PerformanceView })));
const PlayersView = lazy(() => import('./client/components/PlayersView.tsx').then((module) => ({ default: module.PlayersView })));
const ReportsView = lazy(() => import('./client/components/ReportsView.tsx').then((module) => ({ default: module.ReportsView })));
const SchoolView = lazy(() => import('./client/components/SchoolView.tsx').then((module) => ({ default: module.SchoolView })));
const SettingsView = lazy(() => import('./client/components/SettingsView.tsx').then((module) => ({ default: module.SettingsView })));
const TrainingsView = lazy(() => import('./client/components/TrainingsView.tsx').then((module) => ({ default: module.TrainingsView })));
const UsersView = lazy(() => import('./client/components/UsersView.tsx').then((module) => ({ default: module.UsersView })));

const SchoolAdministration = lazy(() => import('./client/components/administration/SchoolAdministration.tsx').then((module) => ({ default: module.SchoolAdministration })));
const SystemAdministration = lazy(() => import('./client/components/administration/SystemAdministration.tsx').then((module) => ({ default: module.SystemAdministration })));

function AuthenticatedWorkspace() {
  const { initializing, token, user, language, work } = useAuth();
  if (initializing) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-6">
        <div role="status" className="text-sm font-medium text-slate-600 dark:text-slate-200">
          {language === 'hr' ? 'Provjera korisničke sesije...' : 'Verifying session...'}
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return <LoginView />;
  }

  const assignments = user.assigned_categories?.map((item) => item.category_id).sort().join(',') ?? '';
  return <Workspace key={[user.id, user.school_id, user.role, assignments, work ? token : null, work?.snapshot?.contextVersion].join(':')} role={user.role} />;
}

function Workspace({ role }: { role: UserRole }) {
  const { language, work } = useAuth();
  const contextKind = work?.snapshot?.context?.kind;
  const system = contextKind === 'system';
  const [navigation, setNavigation] = useState<{ section: NavSection; context?: NavigationContext; sequence: number }>({
    section: 'dashboard', sequence: 0,
  });
  const [filters, setFilters] = useState(initialDashboardFilters);
  const [selectedTrainingId, setSelectedTrainingId] = useState<string | null>(null);
  const navigate: DashboardNavigate = (section, context) => {
    setSelectedTrainingId(section === 'attendance' ? context?.trainingId ?? null : null);
    setNavigation((previous) => ({ section, context, sequence: previous.sequence + 1 }));
  };
  const { section: activeSection, context, sequence } = navigation;
  // Route-level role guard in client SPA (paired with strict server-side enforcement)
  const resolvedSection: NavSection =
    system
      ? (activeSection === 'school' || activeSection === 'users' ? activeSection : 'dashboard')
      : contextKind === 'school_administration'
        ? (activeSection === 'school' ? 'school' : 'dashboard')
        : role === UserRole.PARENT
      ? activeSection === 'settings'
        ? 'settings'
        : 'dashboard'
      : activeSection === 'users' &&
          role !== UserRole.SUPERADMIN &&
          role !== UserRole.SCHOOL_ADMIN
        ? 'dashboard'
        : (activeSection === 'categories' ||
              activeSection === 'players' ||
              activeSection === 'performance' ||
              activeSection === 'development' ||
              activeSection === 'matches' ||
              activeSection === 'analytics') &&
            role === UserRole.SUPERADMIN
          ? 'dashboard'
          : activeSection;

  return (
    <AppShell activeSection={resolvedSection} onSelectSection={navigate}>
      <WorkspaceModuleBoundary key={resolvedSection + ':' + sequence} language={language}
        onBack={resolvedSection !== 'dashboard' ? () => navigate('dashboard') : undefined}>
        <Suspense fallback={<WorkspaceModuleLoading language={language} />}>
          {resolvedSection === 'dashboard' &&
            (role === UserRole.PARENT ? (
              <ParentPortalView />
            ) : (
              <DashboardView filters={filters} onFilters={setFilters} onNavigate={navigate} />
            ))}
          {resolvedSection === 'school' && (system ? <SystemAdministration section="schools" /> : <SchoolView />)}
          {resolvedSection === 'users' && (system ? <SystemAdministration section="users" /> : work && role === UserRole.SCHOOL_ADMIN ? <SchoolAdministration /> : <UsersView />)}
          {resolvedSection === 'categories' && <CategoriesView />}
          {resolvedSection === 'players' && <PlayersView key={sequence} context={context} />}
          {resolvedSection === 'trainings' && <TrainingsView key={sequence} context={context} onOpenAttendance={(trainingId) => navigate('attendance', { trainingId })} />}
          {resolvedSection === 'attendance' && (
            <AttendanceView
              key={sequence}
              context={context}
              selectedTrainingId={selectedTrainingId}
              onSelectTraining={setSelectedTrainingId}
            />
          )}
          {resolvedSection === 'performance' && <PerformanceView key={sequence} context={context} />}
          {resolvedSection === 'development' && <DevelopmentView key={sequence} context={context} />}
          {resolvedSection === 'matches' && <MatchesView key={sequence} context={context} />}
          {resolvedSection === 'analytics' && <AnalyticsView key={sequence} context={context} />}
          {resolvedSection === 'reports' && <ReportsView key={sequence} context={context} />}
          {resolvedSection === 'settings' && <SettingsView />}
        </Suspense>
      </WorkspaceModuleBoundary>
    </AppShell>
  );
}

export default function App() {
  const checkRuntime = import.meta.env.PROD || expectedRuntime === 'production-work';
  const [runtime, setRuntime] = useState(!checkRuntime ? 'ready' : 'pending');
  useEffect(() => {
    if (!checkRuntime) return;
    const controller = new AbortController();
    void fetch('/api/runtime-mode', { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      if (response.status === 404 && expectedRuntime === 'legacy') return 'legacy';
      if (!response.ok) throw new Error('Runtime unavailable');
      return (await response.json()).mode;
    }).then((mode) => {
      if (!controller.signal.aborted) setRuntime(mode === expectedRuntime ? 'ready' : 'failed');
    }).catch(() => { if (!controller.signal.aborted) setRuntime('failed'); });
    return () => controller.abort();
  }, [checkRuntime]);
  if (runtime !== 'ready') return <main className="p-6 dark:text-slate-100" role="status">
    {runtime === 'pending' ? 'Provjera sustava… / Checking configuration…'
      : 'Konfiguracija aplikacije nije dostupna ili usklađena. / Application configuration is unavailable or mismatched.'}
  </main>;
  if (workSessionsEnabled) {
    return <WorkAuthProvider><WorkAccountView><AuthenticatedWorkspace /></WorkAccountView></WorkAuthProvider>;
  }
  return (
    <AuthProvider>
      <AuthenticatedWorkspace />
    </AuthProvider>
  );
}
