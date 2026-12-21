import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Edit2, History, Plus, Search, X } from 'lucide-react';
import {
  AbsenceReason,
  AttendanceStatus,
  DevelopmentPlanStatus,
  DominantFoot,
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkSentiment,
  MatchStatus,
  PlayerGender,
  PlayerPosition,
  PlayerStatus,
  UserRole,
  type CategoryWithDetails,
  type DevelopmentPlanWithDetails,
  type PlayerAttendanceHistoryItem,
  type PlayerEvaluationWithDetails,
  type PlayerMatchHistoryItem,
  type PlayerWithDetails,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function PlayersView({ context }: { context?: NavigationContext } = {}) {
  const { token, user, clearSession, t } = useAuth();
  const canMutatePlayers =
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH ||
    user?.role === UserRole.SUPERADMIN;

  const [players, setPlayers] = useState<PlayerWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(context?.categoryId ?? 'ALL');
  const [seasonFilter, setSeasonFilter] = useState(context?.seasonId ?? 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Add/Edit player modal
  const [playerModalOpen, setPlayerModalOpen] = useState(canMutatePlayers && context?.intent === 'create');
  const [editingPlayer, setEditingPlayer] = useState<PlayerWithDetails | null>(null);
  const [playerForm, setPlayerForm] = useState({
    first_name: '',
    last_name: '',
    date_of_birth: '2016-01-01',
    gender: PlayerGender.M as PlayerGender,
    category_id: context?.categoryId ?? '',
    position: PlayerPosition.MF as PlayerPosition,
    dominant_foot: DominantFoot.RIGHT as DominantFoot,
    joined_date: new Date().toISOString().slice(0, 10),
    status: PlayerStatus.ACTIVE as PlayerStatus,
    notes: '',
  });

  // Category transition & tabbed profile history modal
  const [historyPlayer, setHistoryPlayer] = useState<PlayerWithDetails | null>(null);
  const [historyTab, setHistoryTab] = useState<'overview' | 'attendance' | 'performance' | 'matches'>('overview');
  const [attendanceHistory, setAttendanceHistory] = useState<PlayerAttendanceHistoryItem[]>([]);
  const [attendanceSummary, setAttendanceSummary] = useState<{
    total: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
    avg_training_rating: number | null;
  } | null>(null);
  const [playerEvaluations, setPlayerEvaluations] = useState<PlayerEvaluationWithDetails[]>([]);
  const [playerPlans, setPlayerPlans] = useState<DevelopmentPlanWithDetails[]>([]);
  const [playerMatches, setPlayerMatches] = useState<PlayerMatchHistoryItem[]>([]);
  const [playerMatchSummary, setPlayerMatchSummary] = useState<{
    appearances: number;
    minutes_played: number;
    goals: number;
    assists: number;
  } | null>(null);
  const [loadingProfileExtras, setLoadingProfileExtras] = useState(false);
  const [transitionForm, setTransitionForm] = useState({
    new_category_id: '',
    effective_date: new Date().toISOString().slice(0, 10),
    notes: '',
  });

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [playersRes, categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ players: PlayerWithDetails[] }>('/api/players', { token, onUnauthorized: clearSession }),
        apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ seasons: Season[] }>('/api/seasons', { token, onUnauthorized: clearSession }),
      ]);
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

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category_id !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (seasonFilter !== 'ALL') {
        const hasSeason = p.season_id === seasonFilter || p.history.some((h) => h.season_id === seasonFilter);
        if (!hasSeason) return false;
      }
      if (!q) return true;
      return (
        p.first_name.toLowerCase().includes(q) ||
        p.last_name.toLowerCase().includes(q) ||
        p.category_name.toLowerCase().includes(q)
      );
    });
  }, [players, search, categoryFilter, statusFilter, seasonFilter]);

  const openCreatePlayer = () => {
    setEditingPlayer(null);
    setFormError(null);
    setPlayerForm({
      first_name: '',
      last_name: '',
      date_of_birth: '2016-01-01',
      gender: PlayerGender.M,
      category_id: categories[0]?.id ?? '',
      position: PlayerPosition.MF,
      dominant_foot: DominantFoot.RIGHT,
      joined_date: new Date().toISOString().slice(0, 10),
      status: PlayerStatus.ACTIVE,
      notes: '',
    });
    setPlayerModalOpen(true);
  };

  const openEditPlayer = (p: PlayerWithDetails) => {
    setEditingPlayer(p);
    setFormError(null);
    setPlayerForm({
      first_name: p.first_name,
      last_name: p.last_name,
      date_of_birth: p.date_of_birth,
      gender: p.gender,
      category_id: p.category_id,
      position: p.position,
      dominant_foot: p.dominant_foot,
      joined_date: p.joined_date,
      status: p.status,
      notes: p.notes,
    });
    setPlayerModalOpen(true);
  };

  const openHistoryModal = (p: PlayerWithDetails) => {
    setHistoryPlayer(p);
    setHistoryTab('overview');
    setFormError(null);
    setAttendanceHistory([]);
    setAttendanceSummary(null);
    setPlayerEvaluations([]);
    setPlayerPlans([]);
    setPlayerMatches([]);
    setPlayerMatchSummary(null);
    setLoadingProfileExtras(true);
    const otherCat = categories.find((c) => c.id !== p.category_id);
    setTransitionForm({
      new_category_id: otherCat?.id ?? '',
      effective_date: new Date().toISOString().slice(0, 10),
      notes: '',
    });

    Promise.all([
      apiRequest<{
        history: PlayerAttendanceHistoryItem[];
        summary: {
          total: number;
          present: number;
          late: number;
          absent: number;
          excused: number;
          rate: number | null;
          avg_training_rating: number | null;
        };
      }>(`/api/players/${p.id}/attendance`, { token, onUnauthorized: clearSession }).catch(() => ({
        history: [],
        summary: null,
      })),
      apiRequest<{ evaluations: PlayerEvaluationWithDetails[] }>(`/api/players/${p.id}/evaluations`, {
        token,
        onUnauthorized: clearSession,
      }).catch(() => ({ evaluations: [] })),
      apiRequest<{ plans: DevelopmentPlanWithDetails[] }>(`/api/players/${p.id}/development-plans`, {
        token,
        onUnauthorized: clearSession,
      }).catch(() => ({ plans: [] })),
      apiRequest<{
        history: PlayerMatchHistoryItem[];
        summary: { appearances: number; minutes_played: number; goals: number; assists: number };
      }>(`/api/players/${p.id}/matches`, { token, onUnauthorized: clearSession }).catch(() => ({
        history: [],
        summary: null,
      })),
    ])
      .then(([attRes, evalRes, planRes, matchRes]) => {
        setAttendanceHistory(attRes.history);
        setAttendanceSummary(attRes.summary);
        setPlayerEvaluations(evalRes.evaluations);
        setPlayerPlans(planRes.plans);
        setPlayerMatches(matchRes.history);
        setPlayerMatchSummary(matchRes.summary);
      })
      .finally(() => {
        setLoadingProfileExtras(false);
      });
  };

  const handleSavePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editingPlayer) {
        await apiRequest(`/api/players/${editingPlayer.id}`, {
          method: 'PATCH',
          token,
          body: {
            first_name: playerForm.first_name,
            last_name: playerForm.last_name,
            date_of_birth: playerForm.date_of_birth,
            gender: playerForm.gender,
            position: playerForm.position,
            dominant_foot: playerForm.dominant_foot,
            joined_date: playerForm.joined_date,
            status: playerForm.status,
            notes: playerForm.notes,
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/players', {
          method: 'POST',
          token,
          body: playerForm,
          onUnauthorized: clearSession,
        });
      }
      setPlayerModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const handleChangeCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!historyPlayer || !transitionForm.new_category_id) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await apiRequest<{ player: PlayerWithDetails }>(
        `/api/players/${historyPlayer.id}/change-category`,
        {
          method: 'POST',
          token,
          body: transitionForm,
          onUnauthorized: clearSession,
        }
      );
      setHistoryPlayer(res.player);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const getStatusClass = (status: PlayerStatus) => {
    switch (status) {
      case PlayerStatus.ACTIVE:
        return 'text-[#16A34A]';
      case PlayerStatus.INJURED:
        return 'text-amber-700';
      case PlayerStatus.INACTIVE:
      case PlayerStatus.ARCHIVED:
        return 'text-slate-500';
    }
  };

  const unavailableCategory = !loading && Boolean(context?.categoryId && categoryFilter === context.categoryId &&
    !categories.some((item) => item.id === context.categoryId && (!context.seasonId || item.season_id === context.seasonId)));
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.players.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.players.subtitle}</p>
        </div>
        {canMutatePlayers && (
          <button
            type="button"
            onClick={openCreatePlayer}
            disabled={categories.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.players.addPlayer}</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.players.searchPlaceholder}
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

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
          <option value="ALL">{t.players.allStatuses}</option>
          <option value={PlayerStatus.ACTIVE}>{t.players.statuses.active}</option>
          <option value={PlayerStatus.INJURED}>{t.players.statuses.injured}</option>
          <option value={PlayerStatus.INACTIVE}>{t.players.statuses.inactive}</option>
          <option value={PlayerStatus.ARCHIVED}>{t.players.statuses.archived}</option>
        </select>
      </div>

      {error && <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>
      ) : filteredPlayers.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.players.emptyPlayers}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4">{t.players.firstName} / {t.players.lastName}</th>
                  <th className="py-3.5 px-4">{t.players.dateOfBirth}</th>
                  <th className="py-3.5 px-4">{t.players.category}</th>
                  <th className="py-3.5 px-4">{t.players.position}</th>
                  <th className="py-3.5 px-4">{t.players.dominantFoot}</th>
                  <th className="py-3.5 px-4">{t.players.status}</th>
                  <th className="py-3.5 px-4 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredPlayers.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-900">
                        {p.first_name} {p.last_name}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        {t.players.joinedDate}: {p.joined_date}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-700">
                      {p.date_of_birth}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-slate-900">{p.category_name}</span>
                      <span className="text-xs text-slate-500 block">{p.season_name}</span>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700">{t.players.positions[p.position]}</td>
                    <td className="py-3.5 px-4 text-slate-700">{t.players.feet[p.dominant_foot]}</td>
                    <td className="py-3.5 px-4">
                      <span className={`text-xs font-semibold ${getStatusClass(p.status)}`}>
                        {t.players.statuses[p.status]}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openHistoryModal(p)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>{t.players.viewDetails}</span>
                        </button>
                        {canMutatePlayers && (
                          <button
                            type="button"
                            onClick={() => openEditPlayer(p)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                          >
                            {t.common.edit}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile / Tablet Touch List */}
          <div className="lg:hidden divide-y divide-slate-200">
            {filteredPlayers.map((p) => (
              <div key={p.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {p.first_name} {p.last_name}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {p.category_name} ({p.season_name}) · {t.players.positions[p.position]}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                      {p.date_of_birth} · {t.players.feet[p.dominant_foot]}
                    </p>
                  </div>
                  <span className={`text-xs font-semibold ${getStatusClass(p.status)}`}>
                    {t.players.statuses[p.status]}
                  </span>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openHistoryModal(p)}
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>{t.players.viewDetails}</span>
                  </button>
                  {canMutatePlayers && (
                    <button
                      type="button"
                      onClick={() => openEditPlayer(p)}
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{t.common.edit}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Player Modal */}
      {playerModalOpen && !loading && !unavailableCategory && canMutatePlayers && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingPlayer ? t.players.editPlayer : t.players.addPlayer}
              </h3>
              <button
                type="button"
                onClick={() => setPlayerModalOpen(false)}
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

            <form onSubmit={handleSavePlayer} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.firstName} *</label>
                  <input
                    required
                    value={playerForm.first_name}
                    onChange={(e) => setPlayerForm({ ...playerForm, first_name: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.lastName} *</label>
                  <input
                    required
                    value={playerForm.last_name}
                    onChange={(e) => setPlayerForm({ ...playerForm, last_name: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.dateOfBirth} *</label>
                  <input
                    type="date"
                    required
                    value={playerForm.date_of_birth}
                    onChange={(e) => setPlayerForm({ ...playerForm, date_of_birth: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.gender}</label>
                  <select
                    value={playerForm.gender}
                    onChange={(e) => setPlayerForm({ ...playerForm, gender: e.target.value as PlayerGender })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={PlayerGender.M}>{t.players.genders.M}</option>
                    <option value={PlayerGender.F}>{t.players.genders.F}</option>
                    <option value={PlayerGender.OTHER}>{t.players.genders.other}</option>
                  </select>
                </div>
              </div>

              {!editingPlayer && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.category} *</label>
                  <select
                    required
                    value={playerForm.category_id}
                    onChange={(e) => setPlayerForm({ ...playerForm, category_id: e.target.value })}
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.position} *</label>
                  <select
                    value={playerForm.position}
                    onChange={(e) => setPlayerForm({ ...playerForm, position: e.target.value as PlayerPosition })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={PlayerPosition.GK}>{t.players.positions.GK}</option>
                    <option value={PlayerPosition.DF}>{t.players.positions.DF}</option>
                    <option value={PlayerPosition.MF}>{t.players.positions.MF}</option>
                    <option value={PlayerPosition.FW}>{t.players.positions.FW}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.dominantFoot} *</label>
                  <select
                    value={playerForm.dominant_foot}
                    onChange={(e) => setPlayerForm({ ...playerForm, dominant_foot: e.target.value as DominantFoot })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={DominantFoot.RIGHT}>{t.players.feet.right}</option>
                    <option value={DominantFoot.LEFT}>{t.players.feet.left}</option>
                    <option value={DominantFoot.BOTH}>{t.players.feet.both}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.joinedDate} *</label>
                  <input
                    type="date"
                    required
                    value={playerForm.joined_date}
                    onChange={(e) => setPlayerForm({ ...playerForm, joined_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.status} *</label>
                  <select
                    value={playerForm.status}
                    onChange={(e) => setPlayerForm({ ...playerForm, status: e.target.value as PlayerStatus })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={PlayerStatus.ACTIVE}>{t.players.statuses.active}</option>
                    <option value={PlayerStatus.INACTIVE}>{t.players.statuses.inactive}</option>
                    <option value={PlayerStatus.INJURED}>{t.players.statuses.injured}</option>
                    <option value={PlayerStatus.ARCHIVED}>{t.players.statuses.archived}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t.players.notes}</label>
                <textarea
                  rows={2}
                  value={playerForm.notes}
                  onChange={(e) => setPlayerForm({ ...playerForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t.players.medicalNotice}</p>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setPlayerModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.school.saving : t.players.savePlayer}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Player History, Performance, Matches & Category Transition Modal */}
      {historyPlayer && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {historyPlayer.first_name} {historyPlayer.last_name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {historyPlayer.category_name} ({historyPlayer.season_name}) ·{' '}
                  {t.players.positions[historyPlayer.position]} · {t.players.statuses[historyPlayer.status]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryPlayer(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Profile History Tabs */}
            <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'overview', label: t.players.tabs.overview },
                  { id: 'attendance', label: t.players.tabs.attendance },
                  { id: 'performance', label: t.players.tabs.performance },
                  { id: 'matches', label: t.players.tabs.matches },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryTab(tab.id)}
                  className={`flex-1 min-w-[110px] min-h-[38px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    historyTab === tab.id
                      ? 'bg-[#0B1D39] text-white'
                      : 'text-slate-700 hover:bg-white/80'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab 1: Category & Season Overview + Category Transition */}
            {historyTab === 'overview' && (
              <div className="space-y-5">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-3">{t.players.historyTitle}</h4>
                  <div className="space-y-2.5">
                    {historyPlayer.history.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {entry.season_name} — {entry.category_name}
                          </p>
                          {entry.notes && <p className="text-xs text-slate-600 mt-0.5">{entry.notes}</p>}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                          {entry.valid_from} → {entry.valid_to ?? t.players.currentAssignment}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {canMutatePlayers && categories.filter((c) => c.id !== historyPlayer.category_id).length > 0 && (
                  <form onSubmit={handleChangeCategory} className="pt-5 border-t border-slate-200 space-y-3">
                    <div className="flex items-center gap-2">
                      <ArrowRightLeft className="w-4 h-4 text-[#16A34A]" />
                      <h4 className="text-sm font-bold text-slate-900">{t.players.changeCategory}</h4>
                    </div>
                    <p className="text-xs text-slate-500">{t.players.transitionPreserveNote}</p>

                    {formError && (
                      <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                        {formError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t.players.newCategory} *
                        </label>
                        <select
                          required
                          value={transitionForm.new_category_id}
                          onChange={(e) => setTransitionForm({ ...transitionForm, new_category_id: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          {categories
                            .filter((c) => c.id !== historyPlayer.category_id)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.season_name} — {c.name}
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t.players.effectiveDate} *
                        </label>
                        <input
                          type="date"
                          required
                          value={transitionForm.effective_date}
                          onChange={(e) => setTransitionForm({ ...transitionForm, effective_date: e.target.value })}
                          className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t.players.transitionNotes}
                      </label>
                      <input
                        value={transitionForm.notes}
                        onChange={(e) => setTransitionForm({ ...transitionForm, notes: e.target.value })}
                        placeholder="npr. Sezonski prijelaz u višu dobnu kategoriju"
                        className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="submit"
                        disabled={saving}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                      >
                        {saving ? t.school.saving : t.players.confirmTransition}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* Tab 2: Training Attendance History */}
            {historyTab === 'attendance' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h4 className="text-sm font-bold text-slate-900">{t.players.attendanceHistoryTitle}</h4>
                  {attendanceSummary && attendanceSummary.total > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      {attendanceSummary.rate !== null ? `${attendanceSummary.rate}%` : '—'} ·{' '}
                      {t.attendance.statuses.present}: {attendanceSummary.present + attendanceSummary.late}/
                      {attendanceSummary.total}
                      {attendanceSummary.avg_training_rating !== null && (
                        <span className="text-[#16A34A] font-semibold">
                          {' '}
                          · {t.attendance.avgTrainingRating}: {attendanceSummary.avg_training_rating.toFixed(2)}/10
                        </span>
                      )}
                    </span>
                  )}
                </div>

                {loadingProfileExtras ? (
                  <p className="text-xs text-slate-500">{t.common.loading}</p>
                ) : attendanceHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.players.attendanceEmpty}</p>
                ) : (
                  <div className="space-y-2">
                    {attendanceHistory.map((item) => {
                      const statusColor =
                        item.status === AttendanceStatus.PRESENT
                          ? 'text-[#16A34A]'
                          : item.status === AttendanceStatus.LATE
                            ? 'text-amber-700'
                            : item.status === AttendanceStatus.EXCUSED
                              ? 'text-[#0B1D39]'
                              : 'text-red-600';
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-lg border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">{item.training_title}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {item.season_name} · {item.category_name}
                              {item.absence_reason !== AbsenceReason.NONE
                                ? ` · ${t.attendance.reasons[item.absence_reason]}`
                                : ''}
                            </p>
                            {item.notes && (
                              <p className="text-[11px] text-slate-600 mt-0.5">
                                <span className="font-semibold text-slate-700">{t.attendance.commentLabel}:</span>{' '}
                                {item.notes}
                              </p>
                            )}
                          </div>
                          <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0">
                            <div className="flex items-center gap-2">
                              <span className={`text-xs font-semibold ${statusColor}`}>
                                {t.attendance.statuses[item.status]}
                              </span>
                              {item.training_rating !== null && (
                                <span className="text-xs font-mono tabular-nums font-bold text-[#0B1D39]">
                                  · {item.training_rating}/10
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-slate-500">
                              {item.session_date}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Performance Evaluations & Development Plans */}
            {historyTab === 'performance' && (
              <div className="space-y-5">
                {loadingProfileExtras ? (
                  <p className="text-xs text-slate-500">{t.common.loading}</p>
                ) : (
                  <>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 mb-3">{t.performance.title}</h4>
                      {playerEvaluations.length === 0 ? (
                        <p className="text-xs text-slate-500">{t.players.evaluationsEmpty}</p>
                      ) : (
                        <div className="space-y-2.5">
                          {playerEvaluations.map((ev) => (
                            <div key={ev.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-xs font-bold text-slate-900">{ev.period_label}</p>
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {ev.season_name} · {ev.category_name} · {ev.evaluator_name}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="text-sm font-bold font-mono tabular-nums text-[#16A34A]">
                                    {ev.overall_rating.toFixed(2)}/10
                                  </span>
                                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                                    {t.performance.baseScore}: {ev.base_rating.toFixed(2)}
                                    {ev.comment_adjustment !== 0 && (
                                      <span
                                        className={`ml-1 font-semibold ${
                                          ev.comment_adjustment > 0 ? 'text-[#16A34A]' : 'text-red-600'
                                        }`}
                                      >
                                        ({ev.comment_adjustment > 0 ? '+' : ''}
                                        {ev.comment_adjustment.toFixed(2)})
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                                    {ev.evaluation_date}
                                  </p>
                                </div>
                              </div>
                              {ev.technical_rating != null && <div className="grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums text-slate-700 pt-1 border-t border-slate-200/80">
                                <span>T: {ev.technical_rating}/10</span>
                                <span>Tk: {ev.tactical_rating}/10</span>
                                <span>F: {ev.physical_rating}/10</span>
                                <span>M: {ev.mental_rating}/10</span>
                              </div>}
                              {(ev.remark_tags ?? []).length > 0 && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                                  {(ev.remark_tags ?? []).map((code, idx) => {
                                    const meta = EVALUATION_REMARK_CATALOG[code];
                                    const isPositive =
                                      meta?.sentiment === EvaluationRemarkSentiment.POSITIVE;
                                    return (
                                      <React.Fragment key={code}>
                                        {idx > 0 && <span className="text-slate-300">·</span>}
                                        <span
                                          className={`font-medium ${
                                            isPositive ? 'text-[#16A34A]' : 'text-red-600'
                                          }`}
                                        >
                                          <span className="font-mono tabular-nums font-bold">
                                            {isPositive ? '+0.2' : '-0.2'}
                                          </span>{' '}
                                          {t.performance.remarks[code]}
                                        </span>
                                      </React.Fragment>
                                    );
                                  })}
                                </div>
                              )}
                              {ev.strengths && (
                                <p className="text-xs text-slate-700">
                                  <span className="font-semibold">{t.performance.strengths}:</span> {ev.strengths}
                                </p>
                              )}
                              {ev.improvement_areas && (
                                <p className="text-xs text-slate-600">
                                  <span className="font-semibold">{t.performance.improvementAreas}:</span>{' '}
                                  {ev.improvement_areas}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-4 border-t border-slate-200">
                      <h4 className="text-sm font-bold text-slate-900 mb-3">{t.development.title}</h4>
                      {playerPlans.length === 0 ? (
                        <p className="text-xs text-slate-500">{t.players.plansEmpty}</p>
                      ) : (
                        <div className="space-y-2.5">
                          {playerPlans.map((plan) => (
                            <div key={plan.id} className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-xs font-bold text-slate-900">{plan.title}</p>
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {plan.season_name} · {plan.category_name} · {t.development.focuses[plan.focus_area]}
                                  </p>
                                </div>
                                <span
                                  className={`text-xs font-semibold shrink-0 ${
                                    plan.status === DevelopmentPlanStatus.ACHIEVED
                                      ? 'text-[#16A34A]'
                                      : plan.status === DevelopmentPlanStatus.PAUSED
                                        ? 'text-amber-700'
                                        : 'text-[#0B1D39]'
                                  }`}
                                >
                                  {t.development.statuses[plan.status]}
                                </span>
                              </div>
                              <div>
                                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 mb-1">
                                  <span>{t.development.targetDate}: {plan.target_date}</span>
                                  <span>{plan.progress_percent}%</span>
                                </div>
                                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#16A34A] rounded-full"
                                    style={{ width: `${plan.progress_percent}%` }}
                                  />
                                </div>
                              </div>
                              {plan.goal_description && (
                                <p className="text-xs text-slate-600">{plan.goal_description}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab 4: Match Appearances & Stats */}
            {historyTab === 'matches' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">{t.matches.title}</h4>
                  {playerMatchSummary && (
                    <div className="text-xs font-mono tabular-nums text-slate-600">
                      {t.matches.appearancesCount}: {playerMatchSummary.appearances} · {t.matches.minutes}:{' '}
                      {playerMatchSummary.minutes_played}&apos; · {t.matches.goals}: {playerMatchSummary.goals} ·{' '}
                      {t.matches.assists}: {playerMatchSummary.assists}
                    </div>
                  )}
                </div>

                {loadingProfileExtras ? (
                  <p className="text-xs text-slate-500">{t.common.loading}</p>
                ) : playerMatches.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.players.matchesEmpty}</p>
                ) : (
                  <div className="space-y-2">
                    {playerMatches.map((m) => (
                      <div
                        key={m.id}
                        className="p-3 rounded-lg border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {m.opponent} ({m.is_home ? t.matches.home : t.matches.away})
                            {m.match_status === MatchStatus.COMPLETED &&
                            m.goals_for !== null &&
                            m.goals_against !== null
                              ? ` · ${m.goals_for}:${m.goals_against}`
                              : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {m.season_name} · {m.category_name} · {m.competition}
                          </p>
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0 font-mono tabular-nums">
                          <span className="text-xs font-semibold text-slate-900">
                            {m.minutes_played}&apos; · G:{m.goals} · A:{m.assists}
                            {m.yellow_cards > 0 ? ` · Ž:${m.yellow_cards}` : ''}
                            {m.red_cards > 0 ? ` · C:${m.red_cards}` : ''}
                          </span>
                          <span className="text-[11px] text-slate-500">{m.match_date}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
