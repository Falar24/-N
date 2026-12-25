import { useObligationSaved } from './ObligationProgress.tsx';
import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Edit2, Plus, X } from 'lucide-react';
import {
  DevelopmentFocus,
  DevelopmentPlanStatus,
  UserRole,
  type CategoryWithDetails,
  type DevelopmentPlanWithDetails,
  type PlayerWithDetails,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { DevelopmentEvaluations } from './DevelopmentEvaluations.tsx';

export function DevelopmentView({ context }: { context?: NavigationContext } = {}) {
  const savedRecord = useObligationSaved();
  const { token, user, clearSession, t } = useAuth();
  const canMutatePlans =
    user?.role === UserRole.SUPERADMIN ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH;

  const [plans, setPlans] = useState<DevelopmentPlanWithDetails[]>([]);
  const [players, setPlayers] = useState<PlayerWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seasonFilter, setSeasonFilter] = useState(context?.seasonId ?? 'ALL');
  const [categoryFilter, setCategoryFilter] = useState(context?.categoryId ?? 'ALL');
  const [playerFilter, setPlayerFilter] = useState(context?.playerId ?? '')
  const [linkedPlan, setLinkedPlan] = useState(context?.developmentPlanId ?? '');
  const selectedPlayerId = players.find((player) => player.id === playerFilter)?.id ?? '';
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<DevelopmentPlanWithDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    player_id: '',
    title: '',
    focus_area: DevelopmentFocus.TECHNICAL as DevelopmentFocus,
    target_date: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    status: DevelopmentPlanStatus.ACTIVE as DevelopmentPlanStatus,
    progress_percent: 25,
    goal_description: '',
    action_steps: '',
    coach_feedback: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [plansRes, playersRes, categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ plans: DevelopmentPlanWithDetails[] }>('/api/development-plans', {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ players: PlayerWithDetails[] }>('/api/players', {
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
      setPlans(plansRes.plans);
      setPlayers(playersRes.players);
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

  const assignedCategoryIds = new Set(categories.map((item) => item.id));
  const editablePlayers = new Set(players.filter((item) => assignedCategoryIds.has(item.category_id)).map((item) => item.id));
  const filteredPlans = useMemo(() => {
    return plans.filter((dp) => {
      if (linkedPlan && (linkedPlan !== dp.id || (context?.playerId && context.playerId !== dp.player_id))) return false;
      if (seasonFilter !== 'ALL' && dp.season_id !== seasonFilter) return false;
      if (categoryFilter !== 'ALL' && dp.category_id !== categoryFilter) return false;
      if (selectedPlayerId && dp.player_id !== selectedPlayerId) return false;
      if (statusFilter !== 'ALL' && dp.status !== statusFilter) return false;
      return true;
    });
  }, [plans, seasonFilter, categoryFilter, selectedPlayerId, statusFilter, linkedPlan, context?.playerId]);

  const openCreateModal = () => {
    setEditingPlan(null);
    setFormError(null);
    setForm({
      player_id: selectedPlayerId || players[0]?.id || '',
      title: '',
      focus_area: DevelopmentFocus.TECHNICAL,
      target_date: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      status: DevelopmentPlanStatus.ACTIVE,
      progress_percent: 20,
      goal_description: '',
      action_steps: '',
      coach_feedback: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (dp: DevelopmentPlanWithDetails) => {
    setEditingPlan(dp);
    setFormError(null);
    setForm({
      player_id: dp.player_id,
      title: dp.title,
      focus_area: dp.focus_area,
      target_date: dp.target_date,
      status: dp.status,
      progress_percent: dp.progress_percent,
      goal_description: dp.goal_description,
      action_steps: dp.action_steps,
      coach_feedback: dp.coach_feedback,
    });
    setModalOpen(true);
  };

  const openedPlan = React.useRef(false);
  useEffect(() => {
    const plan = filteredPlans[0];
    if (loading || openedPlan.current || !context?.obligation || !linkedPlan || !plan || !canMutatePlans) return;
    if (user?.role === UserRole.HEAD_COACH && (!assignedCategoryIds.has(plan.category_id) || !editablePlayers.has(plan.player_id))) return;
    openedPlan.current = true;
    openEditModal(plan);
  }, [loading, filteredPlans, context, linkedPlan, canMutatePlans, user, assignedCategoryIds, editablePlayers]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editingPlan) {
        await apiRequest(`/api/development-plans/${editingPlan.id}`, {
          method: 'PATCH',
          token,
          body: {
            title: form.title,
            focus_area: form.focus_area,
            target_date: form.target_date,
            status: form.status,
            progress_percent: form.progress_percent,
            goal_description: form.goal_description,
            action_steps: form.action_steps,
            coach_feedback: form.coach_feedback,
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/development-plans', {
          method: 'POST',
          token,
          body: form,
          onUnauthorized: clearSession,
        });
      }
      savedRecord();
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const getStatusClass = (status: DevelopmentPlanStatus) => {
    switch (status) {
      case DevelopmentPlanStatus.ACHIEVED:
        return 'text-[#16A34A]';
      case DevelopmentPlanStatus.ACTIVE:
        return 'text-[#0B1D39]';
      case DevelopmentPlanStatus.PAUSED:
        return 'text-slate-500';
    }
  };

  return (
    <div className="space-y-6">
      {!loading && linkedPlan && !filteredPlans.length && <DashboardContextNotice onClear={() => {
        setLinkedPlan(''); setCategoryFilter('ALL'); setSeasonFilter('ALL'); setPlayerFilter('');
      }} />}
      {!loading && linkedPlan && filteredPlans.length > 0 && <button type="button" className="min-h-11 rounded-lg border px-3 text-sm"
        onClick={() => setLinkedPlan('')}>{t.common.cancel} · {filteredPlans[0].title}</button>}
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.development.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.development.subtitle}</p>
        </div>
        {canMutatePlans && (
          <button
            type="button"
            onClick={openCreateModal}
            disabled={players.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.development.addPlan}</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
          aria-label={t.development.player}
          value={selectedPlayerId}
          onChange={(e) => setPlayerFilter(e.target.value)}
          className="min-w-0 min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">{t.performance.allPlayers}</option>
          {players.map((player) => (
            <option key={player.id} value={player.id}>
              {player.first_name} {player.last_name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.development.allStatuses}</option>
          <option value={DevelopmentPlanStatus.ACTIVE}>{t.development.statuses.active}</option>
          <option value={DevelopmentPlanStatus.ACHIEVED}>{t.development.statuses.achieved}</option>
          <option value={DevelopmentPlanStatus.PAUSED}>{t.development.statuses.paused}</option>
        </select>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && selectedPlayerId && (
        <DevelopmentEvaluations
          playerId={selectedPlayerId}
          seasonFilter={seasonFilter}
          categoryFilter={categoryFilter}
        />
      )}

      {selectedPlayerId && (
        <h3 className="text-base font-bold text-slate-900">{t.development.goalsTitle}</h3>
      )}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.common.loading}
        </div>
      ) : filteredPlans.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.development.emptyPlans}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredPlans.map((dp) => (
            <div
              key={dp.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
            >
              <div className="min-w-0 space-y-2 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                  <span className={getStatusClass(dp.status)}>{t.development.statuses[dp.status]}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-700">
                    {dp.player_first_name} {dp.player_last_name}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-600">{dp.category_name}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-500">{dp.season_name}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-600">{t.development.focuses[dp.focus_area]}</span>
                </div>

                <h3 className="text-base font-bold text-slate-900">{dp.title}</h3>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {t.development.targetDate}: {dp.target_date}
                  </span>
                  {dp.created_by_name && (
                    <span>
                      {t.development.createdBy}: {dp.created_by_name}
                    </span>
                  )}
                </div>

                {(dp.goal_description || dp.action_steps || dp.coach_feedback) && (
                  <div className="text-xs text-slate-600 space-y-1 pt-1">
                    {dp.goal_description && (
                      <p>
                        <span className="font-semibold text-slate-700">
                          {t.development.goalDescription}:
                        </span>{' '}
                        {dp.goal_description}
                      </p>
                    )}
                    {dp.action_steps && (
                      <p>
                        <span className="font-semibold text-slate-700">
                          {t.development.actionSteps}:
                        </span>{' '}
                        {dp.action_steps}
                      </p>
                    )}
                    {dp.coach_feedback && (
                      <p>
                        <span className="font-semibold text-slate-700">
                          {t.development.coachFeedback}:
                        </span>{' '}
                        {dp.coach_feedback}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end justify-between gap-3 shrink-0 lg:w-44 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                <div className="w-full">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-slate-500 font-medium">{t.development.progress}</span>
                    <span className="font-bold font-mono tabular-nums text-slate-900">
                      {dp.progress_percent}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${dp.title} – ${t.development.progress}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={dp.progress_percent}
                    className="w-full h-2 rounded-full bg-slate-100 overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full ${
                        dp.status === DevelopmentPlanStatus.ACHIEVED
                          ? 'bg-[#16A34A]'
                          : 'bg-[#0B1D39]'
                      }`}
                      style={{ width: `${dp.progress_percent}%` }}
                    />
                  </div>
                </div>

                {canMutatePlans && (user?.role !== UserRole.HEAD_COACH ||
                  (assignedCategoryIds.has(dp.category_id) && editablePlayers.has(dp.player_id))) && (
                  <button
                    type="button"
                    onClick={() => openEditModal(dp)}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>{t.common.edit}</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Development Plan Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingPlan ? t.development.editPlan : t.development.addPlan}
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
              {!editingPlan && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.development.player} *
                  </label>
                  <select
                    required
                    value={form.player_id}
                    onChange={(e) => setForm({ ...form, player_id: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.first_name} {p.last_name} — {p.category_name} ({p.season_name})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.development.planTitle} *
                </label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.development.focusArea}
                  </label>
                  <select
                    value={form.focus_area}
                    onChange={(e) =>
                      setForm({ ...form, focus_area: e.target.value as DevelopmentFocus })
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={DevelopmentFocus.TECHNICAL}>{t.development.focuses.technical}</option>
                    <option value={DevelopmentFocus.TACTICAL}>{t.development.focuses.tactical}</option>
                    <option value={DevelopmentFocus.PHYSICAL}>{t.development.focuses.physical}</option>
                    <option value={DevelopmentFocus.MENTAL}>{t.development.focuses.mental}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.development.targetDate} *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.target_date}
                    onChange={(e) => setForm({ ...form, target_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.development.status}
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as DevelopmentPlanStatus;
                      setForm({
                        ...form,
                        status: nextStatus,
                        progress_percent:
                          nextStatus === DevelopmentPlanStatus.ACHIEVED ? 100 : form.progress_percent,
                      });
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={DevelopmentPlanStatus.ACTIVE}>{t.development.statuses.active}</option>
                    <option value={DevelopmentPlanStatus.ACHIEVED}>{t.development.statuses.achieved}</option>
                    <option value={DevelopmentPlanStatus.PAUSED}>{t.development.statuses.paused}</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                  <span>{t.development.progress}</span>
                  <span className="font-mono tabular-nums font-bold">{form.progress_percent}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={form.progress_percent}
                  onChange={(e) =>
                    setForm({ ...form, progress_percent: Number(e.target.value) })
                  }
                  className="w-full accent-[#16A34A]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.development.goalDescription}
                </label>
                <textarea
                  rows={2}
                  value={form.goal_description}
                  onChange={(e) => setForm({ ...form, goal_description: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.development.actionSteps}
                </label>
                <textarea
                  rows={2}
                  value={form.action_steps}
                  onChange={(e) => setForm({ ...form, action_steps: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.development.coachFeedback}
                </label>
                <input
                  value={form.coach_feedback}
                  onChange={(e) => setForm({ ...form, coach_feedback: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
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
                  {saving ? t.school.saving : t.development.savePlan}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
