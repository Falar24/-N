import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, ClipboardCheck, Clock, Edit2, MapPin, Plus, X } from 'lucide-react';
import {
  TrainingFocus,
  TrainingStatus,
  UserRole,
  type CategoryWithDetails,
  type Season,
  type TrainingSessionWithDetails,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

interface TrainingsViewProps {
  onOpenAttendance: (trainingId: string) => void;
}

export function TrainingsView({ onOpenAttendance }: TrainingsViewProps) {
  const { token, user, clearSession, t } = useAuth();
  const canMutateTrainings =
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH ||
    user?.role === UserRole.SUPERADMIN;

  const [trainings, setTrainings] = useState<TrainingSessionWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seasonFilter, setSeasonFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTraining, setEditingTraining] = useState<TrainingSessionWithDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    category_id: '',
    title: '',
    session_date: new Date().toISOString().slice(0, 10),
    start_time: '18:00',
    end_time: '19:15',
    location: '',
    focus_area: TrainingFocus.TECHNICAL as TrainingFocus,
    status: TrainingStatus.SCHEDULED as TrainingStatus,
    notes: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [trainingsRes, categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ trainings: TrainingSessionWithDetails[] }>('/api/trainings', {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ seasons: Season[] }>('/api/seasons', {
          token,
          onUnauthorized: clearSession,
        }),
      ]);
      setTrainings(trainingsRes.trainings);
      setCategories(categoriesRes.categories);
      setSeasons(seasonsRes.seasons);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredTrainings = useMemo(() => {
    return trainings.filter((tr) => {
      if (seasonFilter !== 'ALL' && tr.season_id !== seasonFilter) return false;
      if (categoryFilter !== 'ALL' && tr.category_id !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && tr.status !== statusFilter) return false;
      return true;
    });
  }, [trainings, seasonFilter, categoryFilter, statusFilter]);

  const openCreateModal = () => {
    setEditingTraining(null);
    setFormError(null);
    const preferredCat =
      categories.find((c) => c.id === categoryFilter) ?? categories[0] ?? null;
    setForm({
      category_id: preferredCat?.id ?? '',
      title: '',
      session_date: new Date().toISOString().slice(0, 10),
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
      start_time: tr.start_time,
      end_time: tr.end_time,
      location: tr.location,
      focus_area: tr.focus_area,
      status: tr.status,
      notes: tr.notes,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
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
            start_time: form.start_time,
            end_time: form.end_time,
            location: form.location,
            focus_area: form.focus_area,
            status: form.status,
            notes: form.notes,
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/trainings', {
          method: 'POST',
          token,
          body: form,
          onUnauthorized: clearSession,
        });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.trainings.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.trainings.subtitle}</p>
        </div>
        {canMutateTrainings && (
          <button
            type="button"
            onClick={openCreateModal}
            disabled={categories.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.trainings.addTraining}</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <select
          value={seasonFilter}
          onChange={(e) => setSeasonFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.categories.allSeasons}</option>
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.players.allCategories}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.season_name})
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.trainings.allStatuses}</option>
          <option value={TrainingStatus.SCHEDULED}>{t.trainings.statuses.scheduled}</option>
          <option value={TrainingStatus.COMPLETED}>{t.trainings.statuses.completed}</option>
          <option value={TrainingStatus.CANCELLED}>{t.trainings.statuses.cancelled}</option>
        </select>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.common.loading}
        </div>
      ) : filteredTrainings.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.trainings.emptyTrainings}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTrainings.map((tr) => {
            const sum = tr.attendance_summary;
            return (
              <div
                key={tr.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                    <span className={getStatusClass(tr.status)}>{t.trainings.statuses[tr.status]}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-700">{tr.category_name}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-500">{tr.season_name}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">{t.trainings.focuses[tr.focus_area]}</span>
                  </div>

                  <h3 className="text-base font-bold text-slate-900">{tr.title}</h3>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {tr.session_date}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {tr.start_time} – {tr.end_time}
                    </span>
                    {tr.location && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        {tr.location}
                      </span>
                    )}
                    {tr.coach_name && (
                      <span className="text-slate-500">
                        {t.trainings.coach}: {tr.coach_name}
                      </span>
                    )}
                  </div>

                  {tr.notes && <p className="text-xs text-slate-500 pt-0.5">{tr.notes}</p>}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                  <div className="text-left sm:text-right pr-2">
                    <p className="text-xs font-medium text-slate-500">{t.trainings.recordedCount}</p>
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {sum.recorded}/{sum.total_players}
                    </p>
                    {sum.recorded > 0 && (
                      <p className="text-[11px] font-mono tabular-nums text-slate-500">
                        {t.attendance.statuses.present}: {sum.present + sum.late} · {t.attendance.statuses.excused}:{' '}
                        {sum.excused} · {t.attendance.statuses.absent}: {sum.absent}
                        {sum.avg_training_rating !== null && (
                          <span className="text-[#16A34A] font-semibold">
                            {' '}
                            · {sum.avg_training_rating.toFixed(1)}/5
                          </span>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {tr.status !== TrainingStatus.CANCELLED && (
                      <button
                        type="button"
                        onClick={() => onOpenAttendance(tr.id)}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ClipboardCheck className="w-4 h-4 text-emerald-400" />
                        <span>{t.trainings.openAttendance}</span>
                      </button>
                    )}
                    {canMutateTrainings && (
                      <button
                        type="button"
                        onClick={() => openEditModal(tr)}
                        className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>{t.common.edit}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Training Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingTraining ? t.trainings.editTraining : t.trainings.addTraining}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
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
                    {t.trainings.startTime} *
                  </label>
                  <input
                    type="time"
                    required
                    value={form.start_time}
                    onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.trainings.endTime} *
                  </label>
                  <input
                    type="time"
                    required
                    value={form.end_time}
                    onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.trainings.focusArea}
                  </label>
                  <select
                    value={form.focus_area}
                    onChange={(e) => setForm({ ...form, focus_area: e.target.value as TrainingFocus })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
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
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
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
      )}
    </div>
  );
}
