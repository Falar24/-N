/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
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
import { UserRole } from './shared/types.ts';

function AuthenticatedWorkspace() {
  const { initializing, token, user, language } = useAuth();
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedTrainingId, setSelectedTrainingId] = useState<string | null>(null);

  // Reset to dashboard when user logs in/switches accounts
  useEffect(() => {
    setActiveSection('dashboard');
    setSelectedTrainingId(null);
  }, [user?.id]);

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

  const handleOpenAttendance = (trainingId: string) => {
    setSelectedTrainingId(trainingId);
    setActiveSection('attendance');
  };

  // Route-level role guard in client SPA (paired with strict server-side enforcement)
  const resolvedSection: NavSection =
    user.role === UserRole.PARENT
      ? activeSection === 'settings'
        ? 'settings'
        : 'dashboard'
      : activeSection === 'users' &&
          user.role !== UserRole.SUPERADMIN &&
          user.role !== UserRole.SCHOOL_ADMIN
        ? 'dashboard'
        : (activeSection === 'categories' ||
              activeSection === 'players' ||
              activeSection === 'trainings' ||
              activeSection === 'attendance' ||
              activeSection === 'performance' ||
              activeSection === 'development' ||
              activeSection === 'matches' ||
              activeSection === 'analytics' ||
              activeSection === 'reports') &&
            user.role === UserRole.SUPERADMIN
          ? 'dashboard'
          : activeSection;

  return (
    <AppShell activeSection={resolvedSection} onSelectSection={setActiveSection}>
      {resolvedSection === 'dashboard' &&
        (user.role === UserRole.PARENT ? (
          <ParentPortalView />
        ) : (
          <DashboardView onNavigate={setActiveSection} />
        ))}
      {resolvedSection === 'school' && <SchoolView />}
      {resolvedSection === 'users' && <UsersView />}
      {resolvedSection === 'categories' && <CategoriesView />}
      {resolvedSection === 'players' && <PlayersView />}
      {resolvedSection === 'trainings' && <TrainingsView onOpenAttendance={handleOpenAttendance} />}
      {resolvedSection === 'attendance' && (
        <AttendanceView
          selectedTrainingId={selectedTrainingId}
          onSelectTraining={setSelectedTrainingId}
        />
      )}
      {resolvedSection === 'performance' && <PerformanceView />}
      {resolvedSection === 'development' && <DevelopmentView />}
      {resolvedSection === 'matches' && <MatchesView />}
      {resolvedSection === 'analytics' && <AnalyticsView />}
      {resolvedSection === 'reports' && <ReportsView />}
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
