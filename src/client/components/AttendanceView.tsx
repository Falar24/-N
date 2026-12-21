import { formatMeasure, percentage } from '../../shared/analytics-format.ts';
import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, MapPin, Search } from 'lucide-react';
import {
  TrainingStatus,
  UserRole,
  type School,
  type TrainingSessionWithDetails,
} from '../../shared/types.ts';
import {
  formatCroatianDate,
  formatDurationLabel,
  formatWeekdayName,
} from '../../shared/training-dates.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';
import { TrainingDetailPanel } from './TrainingDetailPanel.tsx';

interface AttendanceViewProps {
  context?: NavigationContext;
  selectedTrainingId: string | null;
  onSelectTraining: (trainingId: string | null) => void;
}

export function AttendanceView({ selectedTrainingId, onSelectTraining, context }: AttendanceViewProps) {
  const { token, user, clearSession, t, language } = useAuth();
  const isSuperadmin = user?.role === UserRole.SUPERADMIN;

  const [schools, setSchools] = useState<School[]>([]);
  const [schoolFilter, setSchoolFilter] = useState<string>(user?.school_id ?? '');
  const [trainings, setTrainings] = useState<TrainingSessionWithDetails[]>([]);
  const [scope, setScope] = useState({ categoryId: context?.categoryId, seasonId: context?.seasonId });
  const [scopeUnavailable, setScopeUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperadmin) {
      setSchoolFilter(user?.school_id ?? '');
      return;
    }
    let active = true;
    apiRequest<{ schools: School[] }>('/api/schools', {
      token,
      onUnauthorized: clearSession,
    })
      .then((res) => {
        if (!active) return;
        setSchools(res.schools);
        if (res.schools.length > 0) {
          setSchoolFilter((prev) =>
            prev && res.schools.some((s) => s.id === prev) ? prev : res.schools[0].id
          );
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : t.common.errorGeneric);
      });
    return () => {
      active = false;
    };
  }, [isSuperadmin, user?.school_id, token, clearSession, t.common.errorGeneric]);

  const loadTrainings = useCallback(async () => {
    if (isSuperadmin && !schoolFilter) return;
    setLoadingList(true);
    setError(null);
    setScopeUnavailable(false);
    try {
      const params = new URLSearchParams();
      if (isSuperadmin && schoolFilter) params.set('schoolId', schoolFilter);
      params.set('sortDir', 'desc');
      if (scope.categoryId) params.set('categoryId', scope.categoryId);
      if (scope.seasonId) params.set('seasonId', scope.seasonId);
      const res = await apiRequest<{ trainings: TrainingSessionWithDetails[] }>(
        `/api/trainings?${params.toString()}`,
        {
          token,
          onUnauthorized: clearSession,
        }
      );
      const selectable = res.trainings.filter((tr) => tr.status !== TrainingStatus.CANCELLED);
      setTrainings(selectable);
    } catch (err) {
      setTrainings([]);
      if ((scope.categoryId || scope.seasonId) && err instanceof ApiError && [403, 404].includes(err.status)) {
        setScopeUnavailable(true);
      } else setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoadingList(false);
    }
  }, [isSuperadmin, schoolFilter, token, clearSession, t.common.errorGeneric, scope.categoryId, scope.seasonId]);

  useEffect(() => {
    if (!selectedTrainingId) loadTrainings();
  }, [loadTrainings, selectedTrainingId]);

  const filteredTrainings = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return trainings;
    return trainings.filter((tr) => {
      const coachNames = [
        tr.coach_name,
        ...(tr.category_coaches ?? []).map((c) => `${c.first_name} ${c.last_name}`.trim()),
      ]
        .join(' ')
        .toLowerCase();
      return (
        tr.title.toLowerCase().includes(q) ||
        tr.category_name.toLowerCase().includes(q) ||
        tr.season_name.toLowerCase().includes(q) ||
        tr.location.toLowerCase().includes(q) ||
        formatCroatianDate(tr.session_date).toLowerCase().includes(q) ||
        tr.session_date.includes(q) ||
        coachNames.includes(q)
      );
    });
  }, [trainings, search]);

  const getStatusClass = (status: TrainingStatus) => {
    switch (status) {
      case TrainingStatus.COMPLETED:
        return 'text-[#16A34A]';
      case TrainingStatus.SCHEDULED:
        return 'text-[#0B1D39]';
      case TrainingStatus.CANCELLED:
        return 'text-slate-500';
    }
  };

  if (selectedTrainingId) {
    return (
      <div className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <h2 className="text-xl font-bold text-slate-900">{t.attendance.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.attendance.subtitle}</p>
        </div>

        <TrainingDetailPanel
          key={selectedTrainingId}
          trainingId={selectedTrainingId}
          linkedScope={context?.trainingId === selectedTrainingId ? context : undefined}
          backLabel={t.attendance.changeTraining}
          onBack={() => onSelectTraining(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {scopeUnavailable && <DashboardContextNotice onClear={() => setScope({ categoryId: undefined, seasonId: undefined })} />}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.attendance.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.attendance.subtitle}</p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-slate-100">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.attendance.searchTrainingsPlaceholder}
              className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>

          {isSuperadmin && schools.length > 0 && (
            <select
              aria-label={t.trainings.school}
              value={schoolFilter}
              onChange={(e) => {
                setSchoolFilter(e.target.value);
                onSelectTraining(null);
              }}
              className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white sm:w-64"
            >
              {schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {loadingList ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 animate-pulse">
          <div className="h-12 bg-slate-100 rounded-lg" />
          <div className="h-12 bg-slate-100 rounded-lg" />
          <div className="h-12 bg-slate-100 rounded-lg" />
        </div>
      ) : filteredTrainings.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.attendance.noTrainingsAvailable}
        </div>
      ) : (
        <>
          {/* Desktop Structured Training Picker Table */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.dateAndDay}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.timeAndDuration}</th>
                  <th className="py-3 px-4">{t.trainings.trainingTitle}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.category}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.status}</th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">{t.trainings.recordedCount}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredTrainings.map((tr) => {
                  const sum = tr.attendance_summary;
                  const present = sum.present + sum.late;
                  const pct = percentage(present, sum.recorded);
                  return (
                    <tr
                      key={tr.id}
                      onClick={() => onSelectTraining(tr.id)}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <p className="font-mono tabular-nums font-semibold text-xs text-slate-900">
                          {formatCroatianDate(tr.session_date)}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {formatWeekdayName(tr.session_date, language)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap font-mono tabular-nums text-xs">
                        <p className="font-medium text-slate-900">{tr.start_time ?? '—'}</p>
                        <p className="text-slate-500 mt-0.5">{formatDurationLabel(tr.duration_minutes)}</p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-bold text-slate-900">{tr.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {t.trainings.focuses[tr.focus_area]}
                          {tr.location ? ` · ${tr.location}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap text-xs">
                        <p className="font-semibold text-slate-800">{tr.category_name}</p>
                        <p className="text-slate-500 mt-0.5">{tr.season_name}</p>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className={`text-xs font-semibold ${getStatusClass(tr.status)}`}>
                          {t.trainings.statuses[tr.status]}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap text-right font-mono tabular-nums text-xs">
                        <p className="font-bold text-slate-900">
                          {sum.recorded}/{sum.total_players}
                        </p>
                        {pct !== null && (
                          <p className="text-[#16A34A] font-semibold mt-0.5">{formatMeasure(pct, language, '%')}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="md:hidden space-y-3">
            {filteredTrainings.map((tr) => {
              const sum = tr.attendance_summary;
              const present = sum.present + sum.late;
              const pct = percentage(present, sum.recorded);
              return (
                <button
                  key={tr.id}
                  type="button"
                  onClick={() => onSelectTraining(tr.id)}
                  className="w-full text-left bg-white border border-slate-200 rounded-xl p-4 space-y-2 hover:border-[#0B1D39] transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <div>
                      <span className={getStatusClass(tr.status)}>
                        {t.trainings.statuses[tr.status]}
                      </span>
                      <span className="text-slate-300"> · </span>
                      <span className="text-slate-800">{tr.category_name}</span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-700">
                      {sum.recorded}/{sum.total_players}
                      {pct !== null ? ` (${formatMeasure(pct, language, '%')})` : ''}
                    </span>
                  </div>

                  <p className="text-base font-bold text-slate-900">{tr.title}</p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {formatCroatianDate(tr.session_date)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {tr.start_time ? `${tr.start_time} · ${formatDurationLabel(tr.duration_minutes)}` : '—'}
                    </span>
                    {tr.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        {tr.location}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
