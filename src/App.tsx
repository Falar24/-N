/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AnalyticsView } from './client/components/AnalyticsView.tsx';
import { AppShell, type NavSection } from './client/components/AppShell.tsx';
import { AttendanceView } from './client/components/AttendanceView.tsx';
import { CategoriesView } from './client/components/CategoriesView.tsx';
import { DashboardView } from './client/components/DashboardView.tsx';
import { DevelopmentView } from './client/components/DevelopmentView.tsx';
import { LoginView } from './client/components/LoginView.tsx';
import { MatchesView } from './client/components/MatchesView.tsx';
import { ParentPortalView } from './client/components/ParentPortalView.tsx';
import { PerformanceView } from './client/components/PerformanceView.tsx';
import { PlayersView } from './client/components/PlayersView.tsx';
import { ReportsView } from './client/components/ReportsView.tsx';
import { SchoolView } from './client/components/SchoolView.tsx';
import { SettingsView } from './client/components/SettingsView.tsx';
import { TrainingsView } from './client/components/TrainingsView.tsx';
import { UsersView } from './client/components/UsersView.tsx';
import { AuthProvider, useAuth } from './client/context/AuthContext.tsx';
import { initialDashboardFilters, type DashboardNavigate, type NavigationContext } from './client/lib/dashboard-navigation.ts';
import { UserRole } from './shared/types.ts';

function AuthenticatedWorkspace() {
  const { initializing, token, user, language } = useAuth();
  if (initializing) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">
          {language === 'hr' ? 'Provjera korisničke sesije...' : 'Verifying session...'}
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return <LoginView />;
  }

  const assignments = user.assigned_categories?.map((item) => item.category_id).sort().join(',') ?? '';
  return <Workspace key={[user.id, user.school_id, user.role, assignments].join(':')} role={user.role} />;
}

function Workspace({ role }: { role: UserRole }) {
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
    role === UserRole.PARENT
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
      {resolvedSection === 'dashboard' &&
        (role === UserRole.PARENT ? (
          <ParentPortalView />
        ) : (
          <DashboardView filters={filters} onFilters={setFilters} onNavigate={navigate} />
        ))}
      {resolvedSection === 'school' && <SchoolView />}
      {resolvedSection === 'users' && <UsersView />}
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
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedWorkspace />
    </AuthProvider>
  );
}
