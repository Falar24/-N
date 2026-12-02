import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  Building2,
  Calendar,
  CalendarCheck,
  ClipboardCheck,
  FolderKanban,
  ShieldCheck,
  TrendingUp,
  Trophy,
  Users,
  UserSquare2,
} from 'lucide-react';
import { UserRole, type DashboardSummary } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import type { NavSection } from './AppShell.tsx';

export function DashboardView({ onNavigate }: { onNavigate: (section: NavSection) => void }) {
  const { token, user, clearSession, t, language } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<DashboardSummary>('/api/dashboard', {
      token,
      onUnauthorized: clearSession,
    })
      .then((data) => {
        if (active) {
          setSummary(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : t.common.errorGeneric);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, clearSession, t.common.errorGeneric]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !summary || !user) {
    return (
      <div className="p-6 bg-white border border-red-200 rounded-xl text-sm text-red-700">
        {error ?? t.common.errorGeneric}
      </div>
    );
  }

  const isSuperadmin = summary.role === UserRole.SUPERADMIN;
  const isSchoolAdmin = summary.role === UserRole.SCHOOL_ADMIN;
  const isCoach = summary.role === UserRole.HEAD_COACH || summary.role === UserRole.ASSISTANT_COACH;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {summary.school_logo ? (
            <img
              src={summary.school_logo}
              alt={summary.school_name ?? t.appName}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-xl object-cover border border-slate-200 bg-white p-1 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-xl bg-[#0B1D39] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">
              {t.roles[user.role]}
              {summary.active_season_name ? ` · ${t.categories.seasonLabel} ${summary.active_season_name}` : ''}
            </p>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 truncate mt-0.5">
              {isSuperadmin ? t.dashboard.welcome : summary.school_name ?? t.dashboard.welcome}
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {isSuperadmin
                ? t.dashboard.superadminSubtitle
                : isSchoolAdmin
                  ? t.dashboard.adminSubtitle
                  : t.dashboard.coachSubtitle}
            </p>
          </div>
        </div>
      </div>

      {/* Role-Specific Metric Grid */}
      {isSuperadmin && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.totalSchools}</span>
              <Building2 className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.total_schools ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.activeSchools}</span>
              <Building2 className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.active_schools ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.totalUsers}</span>
              <Users className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.total_users ?? 0}
            </p>
          </div>
        </div>
      )}

      {isSchoolAdmin && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.coachesCount}</span>
              <Users className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.coach_count ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.categoriesCount}</span>
              <FolderKanban className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.category_count ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.playersCount}</span>
              <UserSquare2 className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.player_count ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.trainingsCount}</span>
              <CalendarCheck className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.training_count ?? 0}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              {summary.completed_training_count ?? 0} {t.dashboard.completedTrainings}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.attendanceRate}</span>
              <ClipboardCheck className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.attendance_rate !== null && summary.attendance_rate !== undefined
                ? `${summary.attendance_rate}%`
                : '—'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.matchesCount}</span>
              <Trophy className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.match_count ?? 0}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              {summary.completed_match_count ?? 0} {t.dashboard.completedMatches}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.evaluationsCount}</span>
              <Award className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.evaluation_count ?? 0}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-500 text-sm">
              <span>{t.dashboard.activePlansCount}</span>
              <TrendingUp className="w-4 h-4 text-[#0B1D39]" />
            </div>
            <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {summary.active_development_plans_count ?? 0}
            </p>
          </div>
        </div>
      )}

      {isCoach && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.categoriesCount}</span>
                <FolderKanban className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.category_count ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.playersCount}</span>
                <UserSquare2 className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.player_count ?? 0}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.trainingsCount}</span>
                <CalendarCheck className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.training_count ?? 0}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summary.completed_training_count ?? 0} {t.dashboard.completedTrainings}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.attendanceRate}</span>
                <ClipboardCheck className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.attendance_rate !== null && summary.attendance_rate !== undefined
                  ? `${summary.attendance_rate}%`
                  : '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.matchesCount}</span>
                <Trophy className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.match_count ?? 0}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summary.completed_match_count ?? 0} {t.dashboard.completedMatches}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-500 text-sm">
                <span>{t.dashboard.evaluationsCount}</span>
                <Award className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="mt-3 text-3xl font-bold font-mono tabular-nums text-slate-900">
                {summary.evaluation_count ?? 0}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summary.active_development_plans_count ?? 0} {t.dashboard.activePlansCount}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-base font-bold text-slate-900 mb-4">{t.dashboard.assignedCategories}</h3>
            {!summary.assigned_categories || summary.assigned_categories.length === 0 ? (
              <p className="text-sm text-slate-500">{t.dashboard.noCategoriesAssigned}</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {summary.assigned_categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onNavigate('players')}
                    className="p-4 rounded-lg border border-slate-200 hover:border-[#16A34A] text-left transition-colors flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{cat.name}</p>
                      <p className="text-xs text-slate-500 mt-1">
                        {cat.age_group} · {cat.season_name}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-lg font-bold font-mono tabular-nums text-[#0B1D39]">
                        {cat.player_count}
                      </p>
                      <p className="text-xs text-slate-500">{t.categories.playersCount}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Quick Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">{t.dashboard.quickActions}</h3>
        <div className="flex flex-wrap gap-3">
          {isSuperadmin && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('school')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.manageSchools}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.manageUsers}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {isSchoolAdmin && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('trainings')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.manageTrainings}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('matches')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openMatches}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('performance')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openPerformance}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('development')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openDevelopment}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('players')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.managePlayers}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openAnalytics}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openReports}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {isCoach && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('attendance')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.recordAttendance}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('matches')}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openMatches}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('performance')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openPerformance}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('development')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openDevelopment}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openAnalytics}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <span>{t.dashboard.openReports}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        <p className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500 flex items-center gap-2">
          <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>
            {language === 'hr' ? t.dashboard.phaseScopeNote : t.dashboard.phaseScopeNote}
          </span>
        </p>
      </div>
    </div>
  );
}
