import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, ClipboardList, Clock, Edit2, MapPin, Plus, X } from 'lucide-react';
import {
  MatchStatus,
  UserRole,
  type CategoryWithDetails,
  type MatchRosterItem,
  type MatchSessionWithDetails,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

interface DraftAppearance {
  played: boolean;
  started: boolean;
  minutes_played: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  notes: string;
}

export function MatchesView() {
  const { token, user, clearSession, t } = useAuth();
  const canMutateMatches =
    user?.role === UserRole.SUPERADMIN ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH;
  const canRecordAppearances =
    canMutateMatches || user?.role === UserRole.ASSISTANT_COACH;

  const [matches, setMatches] = useState<MatchSessionWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seasonFilter, setSeasonFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Create / Edit match modal
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [editingMatch, setEditingMatch] = useState<MatchSessionWithDetails | null>(null);
  const [savingMatch, setSavingMatch] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [matchForm, setMatchForm] = useState({
    category_id: '',
    opponent: '',
    competition: '',
    match_date: new Date().toISOString().slice(0, 10),
    kickoff_time: '10:30',
    location: '',
    is_home: true,
    status: MatchStatus.SCHEDULED as MatchStatus,
    goals_for: '',
    goals_against: '',
    notes: '',
  });

  // Appearances / Lineup modal
  const [rosterMatch, setRosterMatch] = useState<MatchSessionWithDetails | null>(null);
  const [roster, setRoster] = useState<MatchRosterItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftAppearance>>({});
  const [scoreFor, setScoreFor] = useState('');
  const [scoreAgainst, setScoreAgainst] = useState('');
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [savingRoster, setSavingRoster] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterSavedMessage, setRosterSavedMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [matchesRes, categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ matches: MatchSessionWithDetails[] }>('/api/matches', {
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
      setMatches(matchesRes.matches);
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

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (seasonFilter !== 'ALL' && m.season_id !== seasonFilter) return false;
      if (categoryFilter !== 'ALL' && m.category_id !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      return true;
    });
  }, [matches, seasonFilter, categoryFilter, statusFilter]);

  const openCreateMatch = () => {
    setEditingMatch(null);
    setFormError(null);
    const preferredCat =
      categories.find((c) => c.id === categoryFilter) ?? categories[0] ?? null;
    setMatchForm({
      category_id: preferredCat?.id ?? '',
      opponent: '',
      competition: '',
      match_date: new Date().toISOString().slice(0, 10),
      kickoff_time: '10:30',
      location: '',
      is_home: true,
      status: MatchStatus.SCHEDULED,
      goals_for: '',
      goals_against: '',
      notes: '',
    });
    setMatchModalOpen(true);
  };

  const openEditMatch = (m: MatchSessionWithDetails) => {
    setEditingMatch(m);
    setFormError(null);
    setMatchForm({
      category_id: m.category_id,
      opponent: m.opponent,
      competition: m.competition,
      match_date: m.match_date,
      kickoff_time: m.kickoff_time,
      location: m.location,
      is_home: m.is_home,
      status: m.status,
      goals_for: m.goals_for !== null ? String(m.goals_for) : '',
      goals_against: m.goals_against !== null ? String(m.goals_against) : '',
      notes: m.notes,
    });
    setMatchModalOpen(true);
  };

  const handleSaveMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMatch(true);
    setFormError(null);
    const parsedFor = matchForm.goals_for === '' ? null : Math.max(0, Number(matchForm.goals_for));
    const parsedAgainst =
      matchForm.goals_against === '' ? null : Math.max(0, Number(matchForm.goals_against));

    try {
      if (editingMatch) {
        await apiRequest(`/api/matches/${editingMatch.id}`, {
          method: 'PATCH',
          token,
          body: {
            opponent: matchForm.opponent,
            competition: matchForm.competition,
            match_date: matchForm.match_date,
            kickoff_time: matchForm.kickoff_time,
            location: matchForm.location,
            is_home: matchForm.is_home,
            status: matchForm.status,
            goals_for: parsedFor,
            goals_against: parsedAgainst,
            notes: matchForm.notes,
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/matches', {
          method: 'POST',
          token,
          body: {
            category_id: matchForm.category_id,
            opponent: matchForm.opponent,
            competition: matchForm.competition,
            match_date: matchForm.match_date,
            kickoff_time: matchForm.kickoff_time,
            location: matchForm.location,
            is_home: matchForm.is_home,
            status: matchForm.status,
            goals_for: parsedFor,
            goals_against: parsedAgainst,
            notes: matchForm.notes,
          },
          onUnauthorized: clearSession,
        });
      }
      setMatchModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingMatch(false);
    }
  };

  const openRosterModal = async (m: MatchSessionWithDetails) => {
    setRosterMatch(m);
    setRoster([]);
    setDrafts({});
    setScoreFor(m.goals_for !== null ? String(m.goals_for) : '');
    setScoreAgainst(m.goals_against !== null ? String(m.goals_against) : '');
    setRosterError(null);
    setRosterSavedMessage(null);
    setLoadingRoster(true);

    try {
      const res = await apiRequest<{
        match: MatchSessionWithDetails;
        roster: MatchRosterItem[];
      }>(`/api/matches/${m.id}/appearances`, {
        token,
        onUnauthorized: clearSession,
      });
      setRosterMatch(res.match);
      setRoster(res.roster);
      setScoreFor(res.match.goals_for !== null ? String(res.match.goals_for) : '');
      setScoreAgainst(res.match.goals_against !== null ? String(res.match.goals_against) : '');

      const nextDrafts: Record<string, DraftAppearance> = {};
      for (const item of res.roster) {
        nextDrafts[item.player_id] = {
          played: item.appearance?.played ?? false,
          started: item.appearance?.started ?? false,
          minutes_played: item.appearance?.minutes_played ?? 0,
          goals: item.appearance?.goals ?? 0,
          assists: item.appearance?.assists ?? 0,
          yellow_cards: item.appearance?.yellow_cards ?? 0,
          red_cards: item.appearance?.red_cards ?? 0,
          notes: item.appearance?.notes ?? '',
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setRosterError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoadingRoster(false);
    }
  };

  const updateAppearanceDraft = (playerId: string, patch: Partial<DraftAppearance>) => {
    setRosterSavedMessage(null);
    setDrafts((prev) => {
      const curr = prev[playerId] ?? {
        played: false,
        started: false,
        minutes_played: 0,
        goals: 0,
        assists: 0,
        yellow_cards: 0,
        red_cards: 0,
        notes: '',
      };
      const next = { ...curr, ...patch };
      if (!next.played) {
        next.started = false;
        next.minutes_played = 0;
        next.goals = 0;
        next.assists = 0;
        next.yellow_cards = 0;
        next.red_cards = 0;
      } else if (patch.played === true && curr.minutes_played === 0) {
        next.minutes_played = 60;
      }
      return { ...prev, [playerId]: next };
    });
  };

  const handleMarkAllPlayed = () => {
    setRosterSavedMessage(null);
    setDrafts((prev) => {
      const next: Record<string, DraftAppearance> = { ...prev };
      for (const item of roster) {
        const curr = next[item.player_id];
        next[item.player_id] = {
          played: true,
          started: curr?.started ?? true,
          minutes_played: curr && curr.minutes_played > 0 ? curr.minutes_played : 60,
          goals: curr?.goals ?? 0,
          assists: curr?.assists ?? 0,
          yellow_cards: curr?.yellow_cards ?? 0,
          red_cards: curr?.red_cards ?? 0,
          notes: curr?.notes ?? '',
        };
      }
      return next;
    });
  };

  const handleSaveAppearances = async (markCompleted: boolean) => {
    if (!rosterMatch || roster.length === 0) return;
    setSavingRoster(true);
    setRosterError(null);
    setRosterSavedMessage(null);

    const entries = roster.map((item) => {
      const d = drafts[item.player_id];
      return {
        player_id: item.player_id,
        played: d?.played ?? false,
        started: d?.started ?? false,
        minutes_played: Math.max(0, Math.trunc(d?.minutes_played ?? 0)),
        goals: Math.max(0, Math.trunc(d?.goals ?? 0)),
        assists: Math.max(0, Math.trunc(d?.assists ?? 0)),
        yellow_cards: Math.max(0, Math.trunc(d?.yellow_cards ?? 0)),
        red_cards: Math.max(0, Math.trunc(d?.red_cards ?? 0)),
        notes: d?.notes ?? '',
      };
    });

    const parsedFor = scoreFor === '' ? undefined : Math.max(0, Math.trunc(Number(scoreFor)));
    const parsedAgainst =
      scoreAgainst === '' ? undefined : Math.max(0, Math.trunc(Number(scoreAgainst)));

    try {
      const res = await apiRequest<{
        match: MatchSessionWithDetails;
        roster: MatchRosterItem[];
      }>(`/api/matches/${rosterMatch.id}/appearances`, {
        method: 'POST',
        token,
        body: {
          entries,
          goals_for: parsedFor,
          goals_against: parsedAgainst,
          mark_completed: markCompleted,
        },
        onUnauthorized: clearSession,
      });

      setRosterMatch(res.match);
      setRoster(res.roster);
      setMatches((prev) => prev.map((m) => (m.id === res.match.id ? res.match : m)));
      setRosterSavedMessage(t.matches.savedSuccess);
    } catch (err) {
      setRosterError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingRoster(false);
    }
  };

  const getStatusClass = (status: MatchStatus) => {
    switch (status) {
      case MatchStatus.COMPLETED:
        return 'text-[#16A34A]';
      case MatchStatus.SCHEDULED:
        return 'text-[#0B1D39]';
      case MatchStatus.CANCELLED:
        return 'text-slate-500';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.matches.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.matches.subtitle}</p>
        </div>
        {canMutateMatches && (
          <button
            type="button"
            onClick={openCreateMatch}
            disabled={categories.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.matches.addMatch}</span>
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
          <option value="ALL">{t.matches.allStatuses}</option>
          <option value={MatchStatus.SCHEDULED}>{t.matches.statuses.scheduled}</option>
          <option value={MatchStatus.COMPLETED}>{t.matches.statuses.completed}</option>
          <option value={MatchStatus.CANCELLED}>{t.matches.statuses.cancelled}</option>
        </select>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.common.loading}
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.matches.emptyMatches}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredMatches.map((m) => (
            <div
              key={m.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                  <span className={getStatusClass(m.status)}>{t.matches.statuses[m.status]}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-700">{m.category_name}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-500">{m.season_name}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-600">{m.is_home ? t.matches.home : t.matches.away}</span>
                  {m.competition && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600">{m.competition}</span>
                    </>
                  )}
                </div>

                <h3 className="text-base font-bold text-slate-900">
                  vs {m.opponent}
                </h3>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {m.match_date}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {m.kickoff_time}
                  </span>
                  {m.location && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      {m.location}
                    </span>
                  )}
                </div>

                {m.notes && <p className="text-xs text-slate-500 pt-0.5">{m.notes}</p>}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                <div className="text-left sm:text-right pr-2">
                  <p className="text-xs font-medium text-slate-500">{t.matches.score}</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                    {m.goals_for !== null && m.goals_against !== null
                      ? `${m.goals_for} : ${m.goals_against}`
                      : '— : —'}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {t.matches.appearancesCount}: {m.stats_summary.players_played}/
                    {m.stats_summary.total_players}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {m.status !== MatchStatus.CANCELLED && (
                    <button
                      type="button"
                      onClick={() => openRosterModal(m)}
                      className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardList className="w-4 h-4 text-emerald-400" />
                      <span>{t.matches.manageRoster}</span>
                    </button>
                  )}
                  {canMutateMatches && (
                    <button
                      type="button"
                      onClick={() => openEditMatch(m)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{t.common.edit}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Match Modal */}
      {matchModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingMatch ? t.matches.editMatch : t.matches.addMatch}
              </h3>
              <button
                type="button"
                onClick={() => setMatchModalOpen(false)}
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

            <form onSubmit={handleSaveMatch} className="space-y-4">
              {!editingMatch && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.category} *
                  </label>
                  <select
                    required
                    value={matchForm.category_id}
                    onChange={(e) => setMatchForm({ ...matchForm, category_id: e.target.value })}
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.opponent} *
                  </label>
                  <input
                    required
                    value={matchForm.opponent}
                    onChange={(e) => setMatchForm({ ...matchForm, opponent: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.competition}
                  </label>
                  <input
                    value={matchForm.competition}
                    onChange={(e) => setMatchForm({ ...matchForm, competition: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.date} *
                  </label>
                  <input
                    type="date"
                    required
                    value={matchForm.match_date}
                    onChange={(e) => setMatchForm({ ...matchForm, match_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.kickoffTime} *
                  </label>
                  <input
                    type="time"
                    required
                    value={matchForm.kickoff_time}
                    onChange={(e) => setMatchForm({ ...matchForm, kickoff_time: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.venueType}
                  </label>
                  <select
                    value={matchForm.is_home ? 'home' : 'away'}
                    onChange={(e) =>
                      setMatchForm({ ...matchForm, is_home: e.target.value === 'home' })
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="home">{t.matches.home}</option>
                    <option value="away">{t.matches.away}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.status}
                  </label>
                  <select
                    value={matchForm.status}
                    onChange={(e) =>
                      setMatchForm({ ...matchForm, status: e.target.value as MatchStatus })
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={MatchStatus.SCHEDULED}>{t.matches.statuses.scheduled}</option>
                    <option value={MatchStatus.COMPLETED}>{t.matches.statuses.completed}</option>
                    <option value={MatchStatus.CANCELLED}>{t.matches.statuses.cancelled}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.goalsFor}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matchForm.goals_for}
                    onChange={(e) => setMatchForm({ ...matchForm, goals_for: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.matches.goalsAgainst}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matchForm.goals_against}
                    onChange={(e) => setMatchForm({ ...matchForm, goals_against: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.matches.location}
                </label>
                <input
                  value={matchForm.location}
                  onChange={(e) => setMatchForm({ ...matchForm, location: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.matches.notes}
                </label>
                <textarea
                  rows={2}
                  value={matchForm.notes}
                  onChange={(e) => setMatchForm({ ...matchForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setMatchModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingMatch}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {savingMatch ? t.school.saving : t.matches.saveMatch}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Match Roster & Appearances Modal */}
      {rosterMatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {rosterMatch.category_name} · {rosterMatch.season_name} · {rosterMatch.match_date}
                </p>
                <h3 className="text-lg font-bold text-slate-900 mt-0.5">
                  vs {rosterMatch.opponent}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRosterMatch(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {rosterError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {rosterError}
              </div>
            )}

            {rosterSavedMessage && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span>{rosterSavedMessage}</span>
              </div>
            )}

            {/* Score & Quick Bar */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div className="grid grid-cols-2 gap-3 sm:w-64">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {t.matches.goalsFor}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canRecordAppearances}
                    value={scoreFor}
                    onChange={(e) => setScoreFor(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {t.matches.goalsAgainst}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canRecordAppearances}
                    value={scoreAgainst}
                    onChange={(e) => setScoreAgainst(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                  />
                </div>
              </div>

              {canRecordAppearances && roster.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllPlayed}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  {t.matches.markAllPlayed}
                </button>
              )}
            </div>

            {loadingRoster ? (
              <p className="text-sm text-slate-500">{t.common.loading}</p>
            ) : roster.length === 0 ? (
              <p className="text-sm text-slate-500">{t.matches.noRosterPlayers}</p>
            ) : (
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                {roster.map((item) => {
                  const d = drafts[item.player_id] ?? {
                    played: false,
                    started: false,
                    minutes_played: 0,
                    goals: 0,
                    assists: 0,
                    yellow_cards: 0,
                    red_cards: 0,
                    notes: '',
                  };

                  return (
                    <div key={item.player_id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">
                            {item.first_name} {item.last_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {t.players.positions[item.position]} · {t.players.statuses[item.player_status]}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!canRecordAppearances}
                            onClick={() =>
                              updateAppearanceDraft(item.player_id, { played: !d.played })
                            }
                            className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                              d.played
                                ? 'bg-[#16A34A] text-white border border-[#16A34A]'
                                : 'bg-white text-slate-700 border border-slate-300'
                            }`}
                          >
                            {t.matches.played}
                          </button>
                          {d.played && (
                            <button
                              type="button"
                              disabled={!canRecordAppearances}
                              onClick={() =>
                                updateAppearanceDraft(item.player_id, { started: !d.started })
                              }
                              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                                d.started
                                  ? 'bg-[#0B1D39] text-white border border-[#0B1D39]'
                                  : 'bg-white text-slate-700 border border-slate-300'
                              }`}
                            >
                              {t.matches.started}
                            </button>
                          )}
                        </div>
                      </div>

                      {d.played && (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.matches.minutes}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={120}
                              disabled={!canRecordAppearances}
                              value={d.minutes_played}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  minutes_played: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.matches.goals}
                            </label>
                            <input
                              type="number"
                              min={0}
                              disabled={!canRecordAppearances}
                              value={d.goals}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  goals: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.matches.assists}
                            </label>
                            <input
                              type="number"
                              min={0}
                              disabled={!canRecordAppearances}
                              value={d.assists}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  assists: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.matches.yellowCards}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={2}
                              disabled={!canRecordAppearances}
                              value={d.yellow_cards}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  yellow_cards: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.matches.redCards}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              disabled={!canRecordAppearances}
                              value={d.red_cards}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  red_cards: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {canRecordAppearances && roster.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingRoster}
                  onClick={() => handleSaveAppearances(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-sm font-semibold text-slate-800 cursor-pointer"
                >
                  {savingRoster ? t.school.saving : t.matches.saveAppearances}
                </button>
                <button
                  type="button"
                  disabled={savingRoster}
                  onClick={() => handleSaveAppearances(true)}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {savingRoster ? t.school.saving : t.matches.saveAndComplete}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
