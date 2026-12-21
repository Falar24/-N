import { formatMeasure, percentage } from '../../shared/analytics-format.ts';
import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  TrainingFocus,
  TrainingPeriodType,
  TrainingStatus,
  UserRole,
  type CategoryWithDetails,
  type School,
  type Season,
  type TrainingCoachOption,
  type TrainingListResponse,
  type TrainingSessionWithDetails,
  type TrainingsPeriodSummary,
} from '../../shared/types.ts';
import {
  formatCroatianDate,
  formatDurationLabel,
  formatPeriodDisplayLabel,
  formatWeekdayName,
  getPeriodDateRange,
  getSortedSeasonsChronological,
  allowsIncompleteTraining,
  getTodayInZagreb,
  shiftPeriodAnchor,
} from '../../shared/training-dates.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { TrainingDetailPanel } from './TrainingDetailPanel.tsx';

interface TrainingsViewProps {
  context?: NavigationContext;
  onOpenAttendance?: (trainingId: string) => void;
}

const EMPTY_SUMMARY: TrainingsPeriodSummary = {
  total_trainings: 0,
  completed_trainings: 0,
  scheduled_trainings: 0,
  cancelled_trainings: 0,
  total_duration_minutes: null,
  avg_duration_minutes: null,
  total_present: 0,
  total_absent: 0,
  total_recorded: 0,
  attendance_rate: null,
};

const PERIOD_ORDER: TrainingPeriodType[] = [
  TrainingPeriodType.DAY,
  TrainingPeriodType.WEEK,
  TrainingPeriodType.MONTH,
  TrainingPeriodType.QUARTER,
  TrainingPeriodType.HALF_YEAR,
  TrainingPeriodType.YEAR,
  TrainingPeriodType.SEASON,
  TrainingPeriodType.CUSTOM,
  TrainingPeriodType.ALL,
];

function formatCoachNames(tr: TrainingSessionWithDetails): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const c of tr.category_coaches ?? []) {
    if (!seen.has(c.user_id)) {
      seen.add(c.user_id);
      names.push(`${c.first_name} ${c.last_name}`.trim());
    }
  }
  if (tr.coach_id && tr.coach_name && !seen.has(tr.coach_id)) {
    names.push(tr.coach_name);
  }
  return names.join(', ');
}

export function TrainingsView(_props: TrainingsViewProps) {
  const { token, user, school, clearSession, t, language } = useAuth();
  const isSuperadmin = user?.role === UserRole.SUPERADMIN;
  const canMutateTrainings =
    isSuperadmin ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH;

  // Selected training for detail panel (preserves all list filters on return)
  const { context } = _props;
  const [createdRosterFor, setCreatedRosterFor] = useState<string | null>(null);
  const [selectedTrainingId, setSelectedTrainingId] = useState<string | null>(context?.trainingId ?? null);
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);

  // Reference data
  const [schools, setSchools] = useState<School[]>([]);
  const [schoolFilter, setSchoolFilter] = useState<string>(user?.school_id ?? '');
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [availableCoaches, setAvailableCoaches] = useState<TrainingCoachOption[]>([]);

  // Temporal filter state (default: current week in Europe/Zagreb)
  const evaluationIntent = context?.intent === 'baseline' || context?.intent === 'ratings';
  const [periodType, setPeriodType] = useState<TrainingPeriodType>(evaluationIntent ? TrainingPeriodType.ALL : TrainingPeriodType.WEEK);
  const [anchorDate, setAnchorDate] = useState<string>(() => getTodayInZagreb());
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');

  // Attribute filters, search, sort & pagination
  const [seasonFilter, setSeasonFilter] = useState(context?.seasonId ?? 'ALL');
  const [categoryFilter, setCategoryFilter] = useState(context?.categoryId ?? 'ALL');
  const [coachFilter, setCoachFilter] = useState('ALL');
  const [focusFilter, setFocusFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState(evaluationIntent ? TrainingStatus.COMPLETED : 'ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // List & summary state
  const [trainings, setTrainings] = useState<TrainingSessionWithDetails[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [summary, setSummary] = useState<TrainingsPeriodSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(canMutateTrainings && context?.intent === 'create');
  const [editingTraining, setEditingTraining] = useState<TrainingSessionWithDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    category_id: context?.categoryId ?? '',
    title: '',
    session_date: getTodayInZagreb(),
    start_time: '18:00',
    end_time: '19:15',
    location: '',
    focus_area: TrainingFocus.TECHNICAL as TrainingFocus,
    status: TrainingStatus.SCHEDULED as TrainingStatus,
    notes: '',
  });

  // Delete confirmation modal state (list row / card)
  const [deleteTarget, setDeleteTarget] = useState<TrainingSessionWithDetails | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load schools list for SUPERADMIN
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

  // Load categories and seasons for scoped school
  const loadMeta = useCallback(async () => {
    if (isSuperadmin && !schoolFilter) return;
    setMetaLoaded(false);
    try {
      const qs = isSuperadmin && schoolFilter ? `?schoolId=${encodeURIComponent(schoolFilter)}` : '';
      const [categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ categories: CategoryWithDetails[] }>(`/api/categories${qs}`, {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ seasons: Season[] }>(`/api/seasons${qs}`, {
          token,
          onUnauthorized: clearSession,
        }),
      ]);
      setCategories(categoriesRes.categories);
      setSeasons(seasonsRes.seasons);
      setMetaLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
      setMetaLoaded(true);
    }
  }, [isSuperadmin, schoolFilter, token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const sortedSeasons = useMemo(() => getSortedSeasonsChronological(seasons), [seasons]);

  const periodRange = useMemo(
    () =>
      getPeriodDateRange(periodType, anchorDate, {
        seasons,
        selectedSeasonId: seasonFilter,
        customFrom,
        customTo,
      }),
    [periodType, anchorDate, seasons, seasonFilter, customFrom, customTo]
  );

  const periodDisplayLabel = useMemo(
    () => formatPeriodDisplayLabel(periodType, anchorDate, language, periodRange),
    [periodType, anchorDate, language, periodRange]
  );

  // Load trainings from server with temporal, attribute, search, sort & pagination params
  const loadTrainings = useCallback(async () => {
    if (isSuperadmin && !schoolFilter) return;
    if (!metaLoaded && periodType === TrainingPeriodType.SEASON) return;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (isSuperadmin && schoolFilter) params.set('schoolId', schoolFilter);
      if (seasonFilter !== 'ALL') params.set('seasonId', seasonFilter);
      if (categoryFilter !== 'ALL') params.set('categoryId', categoryFilter);
      if (coachFilter !== 'ALL') params.set('coachId', coachFilter);
      if (focusFilter !== 'ALL') params.set('focusArea', focusFilter);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (periodRange.dateFrom) params.set('dateFrom', periodRange.dateFrom);
      if (periodRange.dateTo) params.set('dateTo', periodRange.dateTo);
      if (debouncedSearch) params.set('search', debouncedSearch);
      params.set('sortDir', sortDir);
      params.set('page', String(page));
      params.set('pageSize', String(pageSize));

      const res = await apiRequest<TrainingListResponse>(`/api/trainings?${params.toString()}`, {
        token,
        onUnauthorized: clearSession,
      });

      setTrainings(res.trainings);
      setTotal(res.total);
      setTotalPages(res.total_pages);
      setSummary(res.summary);
      setAvailableCoaches(res.available_coaches ?? []);

      // If current page became out-of-range after deleting/filtering, step back to valid last page
      if (res.total_pages > 0 && page > res.total_pages) {
        setPage(res.total_pages);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [
    isSuperadmin,
    schoolFilter,
    metaLoaded,
    periodType,
    seasonFilter,
    categoryFilter,
    coachFilter,
    focusFilter,
    statusFilter,
    periodRange.dateFrom,
    periodRange.dateTo,
    debouncedSearch,
    sortDir,
    page,
    pageSize,
    token,
    clearSession,
    t.common.errorGeneric,
  ]);

  useEffect(() => {
    loadTrainings();
  }, [loadTrainings]);

  // Categories filtered by selected season for dropdown clarity
  const filteredCategoryOptions = useMemo(() => {
    if (seasonFilter === 'ALL') return categories;
    return categories.filter((c) => c.season_id === seasonFilter);
  }, [categories, seasonFilter]);

  // Season prev/next bounds when in SEASON mode
  const activeSeasonIdx = useMemo(() => {
    if (!periodRange.resolvedSeason) return -1;
    return sortedSeasons.findIndex((s) => s.id === periodRange.resolvedSeason?.id);
  }, [sortedSeasons, periodRange.resolvedSeason]);

  const canShiftPrev =
    periodType === TrainingPeriodType.SEASON
      ? activeSeasonIdx > 0
      : periodType !== TrainingPeriodType.CUSTOM && periodType !== TrainingPeriodType.ALL;

  const canShiftNext =
    periodType === TrainingPeriodType.SEASON
      ? activeSeasonIdx >= 0 && activeSeasonIdx < sortedSeasons.length - 1
      : periodType !== TrainingPeriodType.CUSTOM && periodType !== TrainingPeriodType.ALL;

  const handleShiftPeriod = (direction: -1 | 1) => {
    setPage(1);
    if (periodType === TrainingPeriodType.SEASON) {
      if (activeSeasonIdx < 0) return;
      const target = sortedSeasons[activeSeasonIdx + direction];
      if (target) {
        setSeasonFilter(target.id);
        setCategoryFilter('ALL');
      }
      return;
    }
    setAnchorDate((prev) => shiftPeriodAnchor(periodType, prev, direction));
  };

  const handleJumpToCurrentPeriod = () => {
    const today = getTodayInZagreb();
    setAnchorDate(today);
    setPage(1);
    if (periodType === TrainingPeriodType.SEASON) {
      const current =
        seasons.find((s) => s.start_date <= today && today <= s.end_date) ??
        seasons.find((s) => s.is_current) ??
        null;
      if (current) {
        setSeasonFilter(current.id);
        setCategoryFilter('ALL');
      }
    }
  };

  const handleSelectPeriodType = (nextPeriod: TrainingPeriodType) => {
    setPeriodType(nextPeriod);
    setPage(1);
    if (nextPeriod === TrainingPeriodType.CUSTOM && !customFrom && !customTo) {
      const today = getTodayInZagreb();
      const weekRange = getPeriodDateRange(TrainingPeriodType.WEEK, today);
      setCustomFrom(weekRange.dateFrom ?? today);
      setCustomTo(weekRange.dateTo ?? today);
    }
  };

  const handleResetFilters = () => {
    setPeriodType(TrainingPeriodType.WEEK);
    setAnchorDate(getTodayInZagreb());
    setCustomFrom('');
    setCustomTo('');
    setSeasonFilter('ALL');
    setCategoryFilter('ALL');
    setCoachFilter('ALL');
    setFocusFilter('ALL');
    setStatusFilter('ALL');
    setSearchInput('');
    setDebouncedSearch('');
    setSortDir('desc');
    setPage(1);
  };

  const hasNonDefaultFilters =
    periodType !== TrainingPeriodType.WEEK ||
    anchorDate !== getTodayInZagreb() ||
    seasonFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    coachFilter !== 'ALL' ||
    focusFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    searchInput.trim() !== '' ||
    sortDir !== 'desc';

  const openCreateModal = () => {
    setEditingTraining(null);
    setFormError(null);
    const preferredCat =
      categories.find((c) => c.id === categoryFilter) ?? filteredCategoryOptions[0] ?? categories[0] ?? null;
    setForm({
      category_id: preferredCat?.id ?? '',
      title: '',
      session_date: getTodayInZagreb(),
      start_time: '18:00',
      end_time: '19:15',
      location: '',
      focus_area: TrainingFocus.TECHNICAL,
      status: TrainingStatus.SCHEDULED,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (tr: TrainingSessionWithDetails) => {
    setEditingTraining(tr);
    setFormError(null);
    setForm({
      category_id: tr.category_id,
      title: tr.title,
      session_date: tr.session_date,
      start_time: tr.start_time ?? '',
      end_time: tr.end_time ?? '',
      location: tr.location,
      focus_area: tr.focus_area,
      status: tr.status,
      notes: tr.notes,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!historical && form.focus_area === TrainingFocus.UNKNOWN) {
      setFormError(language === 'hr' ? 'Odaberite vrstu treninga.' : 'Select a training focus.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editingTraining) {
        await apiRequest(`/api/trainings/${editingTraining.id}`, {
          method: 'PATCH',
          token,
          body: {
            title: form.title,
            session_date: form.session_date,
            start_time: form.start_time || null,
            end_time: form.end_time || null,
            location: form.location,
            focus_area: form.focus_area,
            status: form.status,
            notes: form.notes,
          },
          onUnauthorized: clearSession,
        });
      } else {
        const result = await apiRequest<{ training: TrainingSessionWithDetails }>('/api/trainings', {
          method: 'POST',
          token,
          body: {
            ...form,
            start_time: form.start_time || null,
            end_time: form.end_time || null,
            ...(isSuperadmin && schoolFilter ? { school_id: schoolFilter } : {}),
          },
          onUnauthorized: clearSession,
        });
        if (!isSuperadmin && result.training.status !== 'cancelled') {
          setCreatedRosterFor(result.training.id);
          setSelectedTrainingId(result.training.id);
        }
      }
      setModalOpen(false);
      await loadTrainings();
      if (selectedTrainingId && editingTraining?.id === selectedTrainingId) {
        setDetailRefreshKey((k) => k + 1);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteFromList = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await apiRequest(`/api/trainings/${deleteTarget.id}`, {
        method: 'DELETE',
        token,
        onUnauthorized: clearSession,
      });
      setDeleteTarget(null);
      await loadTrainings();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setDeleting(false);
    }
  };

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

  const showingFrom = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const showingTo = Math.min(total, page * pageSize);

  const unavailableCategory = metaLoaded && Boolean(context?.categoryId && categoryFilter === context.categoryId &&
    !categories.some((item) => item.id === context.categoryId && (!context.seasonId || item.season_id === context.seasonId)));
  const historical = allowsIncompleteTraining(form.status, form.session_date);
  const requireTimes = !historical || !!form.start_time || !!form.end_time;
  const trainingModal = modalOpen && metaLoaded && !unavailableCategory && canMutateTrainings ? (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-slate-900">
            {editingTraining ? t.trainings.editTraining : t.trainings.addTraining}
          </h3>
          <button
            type="button"
            onClick={() => setModalOpen(false)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {formError}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          {!editingTraining && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.category} *
              </label>
              <select
                required
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.season_name})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t.trainings.trainingTitle} *
            </label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="npr. Kontrola lopte i igra u trokutu"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.date} *
              </label>
              <input
                type="date"
                required
                value={form.session_date}
                onChange={(e) => setForm({ ...form, session_date: e.target.value })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.startTime}{requireTimes && ' *'}
              </label>
              <input
                type="time"
                required={requireTimes}
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.endTime}{requireTimes && ' *'}
              </label>
              <input
                type="time"
                required={requireTimes}
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          {historical && <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {language === 'hr' ? 'Ako satnica nije poznata, ostavite oba vremena prazna.' : 'If times are unknown, leave both fields blank.'}
            <button type="button" className="min-h-11 rounded-lg border px-3 font-medium"
              onClick={() => setForm({ ...form, start_time: '', end_time: '' })}>
              {language === 'hr' ? 'Nepoznata satnica' : 'Unknown times'}
            </button>
          </div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.focusArea} *
              </label>
              <select
                required
                value={form.focus_area}
                onChange={(e) => setForm({ ...form, focus_area: e.target.value as TrainingFocus })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(historical || form.focus_area === TrainingFocus.UNKNOWN) &&
                  <option disabled={!historical} value={TrainingFocus.UNKNOWN}>{t.trainings.focuses.unknown}</option>}
                <option value={TrainingFocus.TECHNICAL}>{t.trainings.focuses.technical}</option>
                <option value={TrainingFocus.TACTICAL}>{t.trainings.focuses.tactical}</option>
                <option value={TrainingFocus.CONDITIONING}>{t.trainings.focuses.conditioning}</option>
                <option value={TrainingFocus.MATCH_PREP}>{t.trainings.focuses.match_prep}</option>
                <option value={TrainingFocus.RECOVERY}>{t.trainings.focuses.recovery}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.trainings.status}
              </label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as TrainingStatus })}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value={TrainingStatus.SCHEDULED}>{t.trainings.statuses.scheduled}</option>
                <option value={TrainingStatus.COMPLETED}>{t.trainings.statuses.completed}</option>
                <option value={TrainingStatus.CANCELLED}>{t.trainings.statuses.cancelled}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t.trainings.location}
            </label>
            <input
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              placeholder="npr. Glavni teren / Teren A"
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t.trainings.notes}
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 cursor-pointer"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
            >
              {saving ? t.school.saving : t.trainings.saveTraining}
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  // Detail View (all list filter states remain mounted in TrainingsView and are restored cleanly on Back)
  if (selectedTrainingId) {
    return (
      <div className="space-y-6">
        <TrainingDetailPanel
          key={selectedTrainingId}
          trainingId={selectedTrainingId}
          initialRosterOpen={createdRosterFor === selectedTrainingId}
          linkedScope={context?.trainingId === selectedTrainingId ? context : undefined}
          initialScoringTab={context?.intent === 'ratings' || context?.intent === 'baseline' ? 'evaluations' : undefined}
          backLabel={t.trainings.backToList}
          onBack={() => {
            setCreatedRosterFor(null);
            setSelectedTrainingId(null);
            loadTrainings();
          }}
          onEditTraining={canMutateTrainings ? openEditModal : undefined}
          onTrainingUpdated={() => {
            loadTrainings();
          }}
          onDeleted={() => {
            setSelectedTrainingId(null);
            loadTrainings();
          }}
          refreshKey={detailRefreshKey}
        />
        {trainingModal}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {unavailableCategory && <DashboardContextNotice onClear={() => {
        setCategoryFilter('ALL'); setSeasonFilter('ALL'); setModalOpen(false);
      }} />}
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.trainings.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.trainings.subtitle}</p>
        </div>
        {canMutateTrainings && (
          <button
            type="button"
            onClick={openCreateModal}
            disabled={categories.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.trainings.addTraining}</span>
          </button>
        )}
      </div>

      {/* Temporal Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t.trainings.title}>
          {PERIOD_ORDER.map((period) => {
            const isActive = periodType === period;
            return (
              <button
                key={period}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectPeriodType(period)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#0B1D39] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.trainings.periods[period]}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-2 border-t border-slate-100">
          {periodType === TrainingPeriodType.CUSTOM ? (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  {t.trainings.dateFrom}:
                </label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value);
                    setPage(1);
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  {t.trainings.dateTo}:
                </label>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value);
                    setPage(1);
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                />
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {periodDisplayLabel}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {periodType !== TrainingPeriodType.ALL && (
                <>
                  <button
                    type="button"
                    disabled={!canShiftPrev}
                    onClick={() => handleShiftPeriod(-1)}
                    aria-label={t.trainings.prevPeriod}
                    title={t.trainings.prevPeriod}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!canShiftNext}
                    onClick={() => handleShiftPeriod(1)}
                    aria-label={t.trainings.nextPeriod}
                    title={t.trainings.nextPeriod}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}

              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums px-1">
                {periodDisplayLabel}
              </span>

              {periodType !== TrainingPeriodType.ALL && (
                <button
                  type="button"
                  onClick={handleJumpToCurrentPeriod}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-[#0B1D39] cursor-pointer whitespace-nowrap"
                >
                  {t.trainings.currentPeriod}
                </button>
              )}
            </div>
          )}

          {/* Sort & Reset */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                setPage(1);
              }}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {sortDir === 'desc' ? (
                <ArrowDown className="w-3.5 h-3.5 text-[#0B1D39]" />
              ) : (
                <ArrowUp className="w-3.5 h-3.5 text-[#0B1D39]" />
              )}
              <span>{sortDir === 'desc' ? t.trainings.sortNewest : t.trainings.sortOldest}</span>
            </button>

            {hasNonDefaultFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t.trainings.resetFilters}</span>
              </button>
            )}
          </div>
        </div>

        {/* Multi-Filters & Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 pt-1">
          {/* Search Input */}
          <div className="relative sm:col-span-2 lg:col-span-3 xl:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t.trainings.searchPlaceholder}
              className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>

          {/* Football School (interactive for SUPERADMIN, locked read-only for school users) */}
          {isSuperadmin ? (
            <select
              aria-label={t.trainings.school}
              value={schoolFilter}
              onChange={(e) => {
                setSchoolFilter(e.target.value);
                setSeasonFilter('ALL');
                setCategoryFilter('ALL');
                setCoachFilter('ALL');
                setPage(1);
              }}
              className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : (
            <div
              aria-label={t.trainings.school}
              className="min-h-[44px] px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-700 flex items-center truncate"
              title={school?.name ?? ''}
            >
              <span className="truncate font-medium">{school?.name ?? '—'}</span>
            </div>
          )}

          {/* Season */}
          <select
            aria-label={t.trainings.season}
            value={seasonFilter}
            onChange={(e) => {
              const nextSeasonId = e.target.value;
              setSeasonFilter(nextSeasonId);
              if (
                nextSeasonId !== 'ALL' &&
                categoryFilter !== 'ALL' &&
                categories.find((c) => c.id === categoryFilter)?.season_id !== nextSeasonId
              ) {
                setCategoryFilter('ALL');
              }
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.categories.allSeasons}</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {/* Age Category */}
          <select
            aria-label={t.trainings.category}
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.players.allCategories}</option>
            {filteredCategoryOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.season_name})
              </option>
            ))}
          </select>

          {/* Coach */}
          <select
            aria-label={t.trainings.coach}
            value={coachFilter}
            onChange={(e) => {
              setCoachFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.trainings.allCoaches}</option>
            {availableCoaches.map((c) => (
              <option key={c.user_id} value={c.user_id}>
                {c.name}
              </option>
            ))}
          </select>

          {/* Training Type (Focus Area) */}
          <select
            aria-label={t.trainings.focusArea}
            value={focusFilter}
            onChange={(e) => {
              setFocusFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.trainings.allFocuses}</option>
            <option value={TrainingFocus.UNKNOWN}>{t.trainings.focuses.unknown}</option>
            <option value={TrainingFocus.TECHNICAL}>{t.trainings.focuses.technical}</option>
            <option value={TrainingFocus.TACTICAL}>{t.trainings.focuses.tactical}</option>
            <option value={TrainingFocus.CONDITIONING}>{t.trainings.focuses.conditioning}</option>
            <option value={TrainingFocus.MATCH_PREP}>{t.trainings.focuses.match_prep}</option>
            <option value={TrainingFocus.RECOVERY}>{t.trainings.focuses.recovery}</option>
          </select>

          {/* Status */}
          <select
            aria-label={t.trainings.status}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.trainings.allStatuses}</option>
            <option value={TrainingStatus.SCHEDULED}>{t.trainings.statuses.scheduled}</option>
            <option value={TrainingStatus.COMPLETED}>{t.trainings.statuses.completed}</option>
            <option value={TrainingStatus.CANCELLED}>{t.trainings.statuses.cancelled}</option>
          </select>
        </div>
      </div>

      {/* Dynamic Period Summary (8 KPIs computed across full filtered period) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.totalTrainings}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {summary.total_trainings}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.completedTrainings}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A34A]">
            {summary.completed_trainings}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.scheduledTrainings}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B1D39]">
            {summary.scheduled_trainings}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.totalDuration}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatDurationLabel(summary.total_duration_minutes)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.avgDuration}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatDurationLabel(summary.avg_duration_minutes)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.recordedPresent}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A34A]">
            {summary.total_present}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.recordedAbsent}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {summary.total_absent}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">{t.trainings.summary.attendanceRate}</p>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A34A]">
            {summary.attendance_rate !== null ? `${formatMeasure(summary.attendance_rate, language, '%')}` : '—'}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 truncate">
            {t.trainings.summary.attendanceRateHint}
          </p>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 animate-pulse">
          <div className="h-10 bg-slate-100 rounded-lg" />
          <div className="h-14 bg-slate-100 rounded-lg" />
          <div className="h-14 bg-slate-100 rounded-lg" />
          <div className="h-14 bg-slate-100 rounded-lg" />
        </div>
      ) : trainings.length === 0 ? (
        /* Empty State */
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center space-y-3">
          <p className="text-sm text-slate-600">{t.trainings.emptyTrainings}</p>
          {hasNonDefaultFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t.trainings.resetFilters}</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Structured Table */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                        setPage(1);
                      }}
                      className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    >
                      <span>{t.trainings.dateAndDay}</span>
                      {sortDir === 'desc' ? (
                        <ArrowDown className="w-3 h-3" />
                      ) : (
                        <ArrowUp className="w-3 h-3" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.timeAndDuration}</th>
                  <th className="py-3 px-4">{t.trainings.trainingTitle}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.category}</th>
                  <th className="py-3 px-4">{t.trainings.coaches}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.trainings.status}</th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">
                    {t.trainings.presentCount} / {t.trainings.absentCount}
                  </th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">
                    {t.trainings.attendancePct}
                  </th>
                  {canMutateTrainings && (
                    <th className="py-3 px-4 whitespace-nowrap text-right">{t.common.actions}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {trainings.map((tr) => {
                  const sum = tr.attendance_summary;
                  const present = sum.present + sum.late;
                  const absent = sum.absent + sum.excused;
                  const pct = percentage(present, sum.recorded);
                  const coachesText = formatCoachNames(tr);

                  return (
                    <tr
                      key={tr.id}
                      onClick={() => setSelectedTrainingId(tr.id)}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <p className="font-mono tabular-nums font-semibold text-slate-900 text-xs">
                          {formatCroatianDate(tr.session_date)}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {formatWeekdayName(tr.session_date, language)}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <p className="font-mono tabular-nums text-xs font-medium text-slate-900">
                          {tr.start_time ?? '—'}
                        </p>
                        <p className="font-mono tabular-nums text-xs text-slate-500 mt-0.5">
                          {formatDurationLabel(tr.duration_minutes)}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top min-w-[200px]">
                        <p className="font-bold text-slate-900 leading-snug">{tr.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          <span>{t.trainings.focuses[tr.focus_area]}</span>
                          {tr.location && (
                            <>
                              <span className="text-slate-300"> · </span>
                              <span>{tr.location}</span>
                            </>
                          )}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <p className="text-xs font-semibold text-slate-800">{tr.category_name}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{tr.season_name}</p>
                      </td>

                      <td className="py-3.5 px-4 align-top text-xs text-slate-600 max-w-[180px]">
                        <span className="line-clamp-2">{coachesText || '—'}</span>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className={`text-xs font-semibold ${getStatusClass(tr.status)}`}>
                          {t.trainings.statuses[tr.status]}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap text-right font-mono tabular-nums text-xs">
                        {sum.recorded > 0 ? (
                          <span>
                            <span className="font-semibold text-[#16A34A]">{present}</span>
                            <span className="text-slate-300"> / </span>
                            <span className="font-semibold text-slate-700">{absent}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 font-sans">{t.trainings.notRecorded}</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap text-right font-mono tabular-nums text-xs font-bold text-slate-900">
                        {pct !== null ? `${formatMeasure(pct, language, '%')}` : '—'}
                      </td>

                      {canMutateTrainings && (
                        <td
                          className="py-3 px-4 align-top whitespace-nowrap text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(tr)}
                              aria-label={t.common.edit}
                              title={t.common.edit}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(tr)}
                              aria-label={t.trainings.deleteTraining}
                              title={t.trainings.deleteTraining}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-red-200 hover:bg-red-50 text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="md:hidden space-y-3">
            {trainings.map((tr) => {
              const sum = tr.attendance_summary;
              const present = sum.present + sum.late;
              const absent = sum.absent + sum.excused;
              const pct = percentage(present, sum.recorded);
              const coachesText = formatCoachNames(tr);

              return (
                <div
                  key={tr.id}
                  onClick={() => setSelectedTrainingId(tr.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedTrainingId(tr.id);
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 cursor-pointer hover:border-[#0B1D39] transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold">
                      <span className={getStatusClass(tr.status)}>
                        {t.trainings.statuses[tr.status]}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-800">{tr.category_name}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">{t.trainings.focuses[tr.focus_area]}</span>
                    </div>

                    {pct !== null && (
                      <span className="font-mono tabular-nums text-xs font-bold text-[#16A34A] shrink-0">
                        {formatMeasure(pct, language, '%')}
                      </span>
                    )}
                  </div>

                  <h3 className="text-base font-bold text-slate-900">{tr.title}</h3>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {formatCroatianDate(tr.session_date)} ({formatWeekdayName(tr.session_date, language)})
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

                  {coachesText && (
                    <p className="text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{t.trainings.coaches}: </span>
                      {coachesText}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="text-xs font-mono tabular-nums text-slate-600">
                      {sum.recorded > 0 ? (
                        <span>
                          {t.trainings.presentCount}:{' '}
                          <strong className="text-[#16A34A]">{present}</strong> ·{' '}
                          {t.trainings.absentCount}:{' '}
                          <strong className="text-slate-900">{absent}</strong>
                        </span>
                      ) : (
                        <span className="text-slate-400 font-sans">{t.trainings.notRecorded}</span>
                      )}
                    </div>

                    {canMutateTrainings && (
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openEditModal(tr)}
                          aria-label={t.common.edit}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(tr)}
                          aria-label={t.trainings.deleteTraining}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-red-200 hover:bg-red-50 text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Controls */}
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-mono tabular-nums">
              <span>
                {t.trainings.pagination.showingRange} {showingFrom}–{showingTo}{' '}
                {t.trainings.pagination.of} {total}
              </span>
              <div className="flex items-center gap-1.5 font-sans">
                <label className="text-xs text-slate-500">{t.trainings.pagination.perPage}:</label>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number.parseInt(e.target.value, 10));
                    setPage(1);
                  }}
                  className="min-h-[36px] px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t.trainings.pagination.previous}
                </button>
                <span className="text-xs font-mono tabular-nums font-semibold text-slate-700 px-2">
                  {t.trainings.pagination.page} {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t.trainings.pagination.next}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {trainingModal}

      {/* Inline Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600" />
              </div>
              <div className="min-w-0">
                <h4 className="text-base font-bold text-slate-900">
                  {t.trainings.confirmDeleteTitle}
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 mt-1">
                  {t.trainings.confirmDeleteMessage}
                </p>
                <p className="text-xs font-semibold text-slate-900 mt-2">
                  {deleteTarget.title} · {formatCroatianDate(deleteTarget.session_date)}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeleteFromList}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
              >
                {deleting ? t.trainings.deleting : t.trainings.confirmDeleteButton}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
