import { DashboardContextNotice } from './DashboardContextNotice.tsx';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import { EventDisciplinePanel } from './ScoringPanels.tsx';
import React, { useCallback, useEffect, useState } from 'react';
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
import { appearanceStats, competitionTypes, matchOutcome, summarizeAppearances, summarizeMatchResults, tournamentStages, type Tournament } from '../../shared/match-events.ts';
import type { PlayerMatchHistoryItem, PlayerWithDetails } from '../../shared/types.ts';
import { EventEvaluations, QuickScore, TournamentForm, eventButton, eventInput } from './MatchEventForms.tsx';

interface DraftAppearance {
  played: boolean;
  started: boolean;
  minutes_played: number | null;
  goals: number | null;
  assists: number | null;
  yellow_cards: number;
  red_cards: number;
  notes: string;
}

export function MatchesView({ context }: { context?: NavigationContext } = {}) {
  const { token, user, clearSession, t } = useAuth();
  const canMutateMatches =
    user?.role === UserRole.SUPERADMIN ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH;
  const canRecordAppearances =
    canMutateMatches || user?.role === UserRole.ASSISTANT_COACH;

  const labels = t.matchEvents;
  const [section, setSection] = useState<'regular' | 'tournaments'>(context?.tournamentId || context?.intent === 'createTournament' ? 'tournaments' : 'regular');
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [tournamentId, setTournamentId] = useState(context?.tournamentId ?? '');
  const [linkedMatchId, setLinkedMatchId] = useState(context?.matchId ?? '');
  const [pendingIntent, setPendingIntent] = useState(context?.intent);
  const tournament = tournaments.find((value) => value.id === tournamentId);
  const [tournamentForm, setTournamentForm] = useState<Tournament | 'new' | null>(canMutateMatches && context?.intent === 'createTournament' ? 'new' : null);
  const [disciplineEvent, setDisciplineEvent] = useState<{ type: 'match' | 'tournament'; id: string } | null>(null);
  const [evaluating, setEvaluating] = useState<React.ComponentProps<typeof EventEvaluations>['event'] | null>(null);
  const [players, setPlayers] = useState<PlayerWithDetails[]>([]);
  const [playerId, setPlayerId] = useState('');
  const [playerHistory, setPlayerHistory] = useState<{ id: string; history: PlayerMatchHistoryItem[] } | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [competitionType, setCompetitionType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [quickScoreId, setQuickScoreId] = useState('');
  const [matches, setMatches] = useState<MatchSessionWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seasonFilter, setSeasonFilter] = useState(context?.seasonId ?? 'ALL');
  const [categoryFilter, setCategoryFilter] = useState(context?.categoryId ?? 'ALL');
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
    competition_type: 'other',
    stage: 'group',
    duration_minutes: '',
    penalties_for: '',
    penalties_against: '',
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
      const [matchesRes, categoriesRes, seasonsRes, tournamentRes, playerRes] = await Promise.all([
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
        apiRequest<{ tournaments: Tournament[] }>('/api/tournaments', { token, onUnauthorized: clearSession }),
        apiRequest<{ players: PlayerWithDetails[] }>('/api/players', { token, onUnauthorized: clearSession }),
      ]);
      setMatches(matchesRes.matches);
      setTournaments(tournamentRes.tournaments);
      setPlayers(playerRes.players);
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

  useEffect(() => {
    if (!playerId) return;
    let active = true;
    setHistoryError('');
    apiRequest<{ history: PlayerMatchHistoryItem[] }>(`/api/players/${encodeURIComponent(playerId)}/matches`, { token, onUnauthorized: clearSession })
      .then(({ history }) => { if (active) setPlayerHistory({ id: playerId, history }); })
      .catch((err) => { if (active) setHistoryError(err.message); });
    return () => { active = false; };
  }, [playerId, token, clearSession, matches]);

  const playedHistory = playerHistory?.id === playerId ? playerHistory.history.filter((item) => item.played) : [];
  const playedMatchIds = new Set(playedHistory.map((item) => item.match_id));
  const matchesInScope = matches.filter((match) =>
    (seasonFilter === 'ALL' || match.season_id === seasonFilter) &&
    (categoryFilter === 'ALL' || match.category_id === categoryFilter) &&
    (statusFilter === 'ALL' || match.status === statusFilter) &&
    (!dateFrom || match.match_date >= dateFrom) && (!dateTo || match.match_date <= dateTo) &&
    (!playerId || playedMatchIds.has(match.id)));
  const filteredTournaments = tournaments.filter((event) =>
    (seasonFilter === 'ALL' || event.season_id === seasonFilter) &&
    (categoryFilter === 'ALL' || event.category_id === categoryFilter) &&
    (statusFilter === 'ALL' || event.status === statusFilter) &&
    (!dateFrom || event.end_date >= dateFrom) && (!dateTo || event.start_date <= dateTo) &&
    (!playerId || matches.some((match) => match.tournament_id === event.id && playedMatchIds.has(match.id))));
  const filteredMatches = matchesInScope.filter((match) => (!linkedMatchId || match.id === linkedMatchId) && (section === 'regular'
    ? !match.tournament_id && (!competitionType || (match.competition_type ?? 'other') === competitionType)
    : Boolean(match.tournament_id && (tournament ? match.tournament_id === tournament.id
      : filteredTournaments.some((event) => event.id === match.tournament_id)))));
  const filteredMatchIds = new Set(filteredMatches.map((match) => match.id));
  const playerStats = playedHistory.filter((item) => filteredMatchIds.has(item.match_id));
  const record = summarizeMatchResults(filteredMatches);
  const playerPerformance = summarizeAppearances(playerStats);
  const teamAppearances = filteredMatches.reduce((sum, match) => sum + match.stats_summary.players_played, 0);
  const stat = (field: typeof appearanceStats[number]) => {
    const data = playerId ? playerPerformance[field] : filteredMatches.reduce((summary, match) => {
      const current = match.stats_summary.recorded_performance?.[field];
      return { total: summary.total + (current?.total ?? 0), count: summary.count + (current?.count ?? 0) };
    }, { total: 0, count: 0 });
    if (!data.count) return '—';
    return data.count < (playerId ? playerStats.length : teamAppearances)
      ? `${data.total} · ${labels.incomplete}` : data.total;
  };

  const openCreateMatch = () => {
    setEditingMatch(null);
    setFormError(null);
    const preferredCat =
      categories.find((c) => c.id === categoryFilter) ?? categories[0] ?? null;
    setMatchForm({
      category_id: tournament?.category_id ?? preferredCat?.id ?? '',
      opponent: '',
      competition: '',
      competition_type: 'other',
      stage: 'group',
      duration_minutes: tournament ? String(tournament.duration_minutes) : '',
      penalties_for: '',
      penalties_against: '',
      match_date: tournament?.start_date ?? new Date().toISOString().slice(0, 10),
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
      competition_type: m.competition_type ?? 'other',
      stage: m.stage ?? 'group',
      duration_minutes: String(m.duration_minutes ?? ''),
      penalties_for: String(m.penalties_for ?? ''),
      penalties_against: String(m.penalties_against ?? ''),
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

    const isTournamentMatch = Boolean(editingMatch ? editingMatch.tournament_id : tournament);
    const numberOrNull = (value: string) => value === '' ? null : Number(value);
    const eventFields = {
      duration_minutes: numberOrNull(matchForm.duration_minutes),
      ...(isTournamentMatch ? {
        stage: matchForm.stage,
        penalties_for: numberOrNull(matchForm.penalties_for),
        penalties_against: numberOrNull(matchForm.penalties_against),
      } : { competition_type: matchForm.competition_type }),
    };

    try {
      if (editingMatch) {
        await apiRequest(`/api/matches/${editingMatch.id}`, {
          method: 'PATCH',
          token,
          body: {
            ...eventFields,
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
            tournament_id: tournament?.id,
            ...eventFields,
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
          minutes_played: item.appearance?.unknown_stats?.includes('minutes_played') ? null : item.appearance?.minutes_played ?? null,
          goals: item.appearance?.unknown_stats?.includes('goals') ? null : item.appearance?.goals ?? null,
          assists: item.appearance?.unknown_stats?.includes('assists') ? null : item.appearance?.assists ?? null,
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
        minutes_played: null,
        goals: null,
        assists: null,
        yellow_cards: 0,
        red_cards: 0,
        notes: '',
      };
      const next = { ...curr, ...patch };
      if (!next.played) {
        next.started = false;
        next.minutes_played = null;
        next.goals = null;
        next.assists = null;
        next.yellow_cards = 0;
        next.red_cards = 0;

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
          minutes_played: curr?.minutes_played ?? null,
          goals: curr?.goals ?? null,
          assists: curr?.assists ?? null,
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
        minutes_played: d?.minutes_played ?? null,
        goals: d?.goals ?? null,
        assists: d?.assists ?? null,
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

  const linkedMatch = matchesInScope.find((item) => item.id === linkedMatchId &&
    (!tournamentId || item.tournament_id === tournamentId));
  const linkedTournament = filteredTournaments.find((item) => item.id === tournamentId);
  const scopeUnavailable = !loading && Boolean((linkedMatchId && !linkedMatch) ||
    (tournamentId && !linkedTournament) || (categoryFilter !== 'ALL' && !categories.some((item) => item.id === categoryFilter)) ||
    (seasonFilter !== 'ALL' && !seasons.some((item) => item.id === seasonFilter)));
  useEffect(() => {
    if (loading || error || scopeUnavailable || !pendingIntent) return;
    if (pendingIntent === 'create' && canMutateMatches) openCreateMatch();
    if (pendingIntent === 'result' && canMutateMatches && linkedMatch) {
      if (linkedMatch.tournament_id) setQuickScoreId(linkedMatch.id);
      else openEditMatch(linkedMatch);
    }
    if (pendingIntent === 'tournamentEvaluation' && canRecordAppearances && linkedTournament) setEvaluating({
      id: linkedTournament.id, type: 'tournament', name: linkedTournament.name, date: linkedTournament.end_date,
      categoryId: linkedTournament.category_id, seasonId: linkedTournament.season_id, playerIds: linkedTournament.player_ids,
    });
    setPendingIntent(undefined);
  }, [loading, error, scopeUnavailable, pendingIntent, canMutateMatches, canRecordAppearances, linkedMatch, linkedTournament]);

  const clearContext = () => {
    setLinkedMatchId('');
    setTournamentId('');
    setPendingIntent(undefined);
    setTournamentForm(null);
    setCategoryFilter('ALL');
    setSeasonFilter('ALL');
  };

  return (
    <div className="space-y-6">
      {scopeUnavailable && <DashboardContextNotice onClear={clearContext} />}
      {!scopeUnavailable && linkedMatch && <button type="button" className={eventButton} onClick={clearContext}>
        {t.common.cancel} · {linkedMatch.opponent}
      </button>}
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.matches.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.matches.subtitle}</p>
        </div>
        {canMutateMatches && (section === 'regular' || tournament) && (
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

      <div className="flex flex-wrap gap-2">
        {(['regular', 'tournaments'] as const).map((value) => <button key={value} type="button"
          className={eventButton} aria-pressed={section === value}
          onClick={() => { setSection(value); setLinkedMatchId(''); setDisciplineEvent(null); setQuickScoreId(''); setTournamentId(''); setStatusFilter('ALL'); setEvaluating(null); setTournamentForm(null); }}>
          {labels[value]}
        </button>)}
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

        {section === 'regular' && <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.matches.allStatuses}</option>
          <option value={MatchStatus.SCHEDULED}>{t.matches.statuses.scheduled}</option>
          <option value={MatchStatus.COMPLETED}>{t.matches.statuses.completed}</option>
          <option value={MatchStatus.CANCELLED}>{t.matches.statuses.cancelled}</option>
        </select>}
        <label className="text-sm">{t.development.player}
          <select className={eventInput} value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            <option value="">{t.performance.allPlayers}</option>
            {players.map((player) => <option key={player.id} value={player.id}>{player.first_name} {player.last_name}</option>)}
          </select>
        </label>
        {section === 'regular' && <label className="text-sm">{labels.competitionType}
          <select className={eventInput} value={competitionType} onChange={(e) => setCompetitionType(e.target.value)}>
            <option value="">—</option>
            {competitionTypes.map((value) => <option key={value} value={value}>{labels.competitionTypes[value]}</option>)}
          </select>
        </label>}
        <label className="text-sm">{labels.from}<input className={eventInput} type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label>
        <label className="text-sm">{labels.to}<input className={eventInput} type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} /></label>

      </div>

      {section === 'tournaments' && !loading && <>
        {canMutateMatches && <button type="button" className={eventButton} onClick={() => setTournamentForm('new')}>{labels.newTournament}</button>}
        {tournamentForm && !scopeUnavailable && canMutateMatches && <TournamentForm key={tournamentForm === 'new' ? 'new' : tournamentForm.id}
          tournament={tournamentForm === 'new' ? undefined : tournamentForm} categories={categories} players={players} preferredCategoryId={categoryFilter}
          onClose={() => setTournamentForm(null)} onSaved={(saved) => {
            setTournaments((current) => [...current.filter((event) => event.id !== saved.id), saved]);
            setTournamentId(saved.id);
            setTournamentForm(null);
          }} />}
        <select aria-label={labels.tournaments} className={eventInput} value={tournamentId}
          onChange={(e) => { setTournamentId(e.target.value); setEvaluating(null); setTournamentForm(null); }}>
          <option value="">{labels.allTournaments}</option>
          {tournament && !filteredTournaments.some((event) => event.id === tournament.id) &&
            <option value={tournament.id}>{tournament.name}</option>}
          {filteredTournaments.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
        </select>
        {filteredTournaments.length === 0 && <p className="text-sm text-slate-600">{labels.emptyTournaments}</p>}
        {(tournament ? filteredTournaments.filter((event) => event.id === tournament.id) : filteredTournaments).map((event) => {
          const category = categories.find((value) => value.id === event.category_id);
          const fixtures = matchesInScope.filter((match) => match.tournament_id === event.id);
          const tournamentRecord = summarizeMatchResults(fixtures);
          return <section key={event.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="font-bold">{event.name}</h3>
            <p className="text-sm text-slate-700">{labels.statuses[event.status]} · {event.start_date} – {event.end_date} · {category?.name} · {category?.season_name}</p>
            <p className="text-sm text-slate-700">{[event.organizer, event.location].filter(Boolean).join(' · ')}</p>
            <p className="text-sm text-slate-700">{labels.placement} · {event.placement ?? '—'} / {event.participant_count} · {labels.invited} · {event.player_ids.length}</p>
            <p className="text-sm text-slate-700">{labels.matchesCount} · {fixtures.length} · {labels.record} · {tournamentRecord.win} / {tournamentRecord.draw} / {tournamentRecord.loss} · {labels.goalsRecord} · {tournamentRecord.scored} / {tournamentRecord.conceded}</p>
            <details className="text-sm"><summary className="cursor-pointer">{labels.invited}</summary>
              {event.player_ids.map((id) => {
                const player = players.find((value) => value.id === id);
                return player && <p key={id}>{player.first_name} {player.last_name}</p>;
              })}
            </details>
            {event.notes && <p className="text-sm">{event.notes}</p>}
            <div className="flex flex-wrap gap-2">
              {!tournament && <button type="button" className={eventButton} onClick={() => setTournamentId(event.id)}>{labels.regular}</button>}
              {canMutateMatches && <button type="button" className={eventButton} onClick={() => setTournamentForm(event)}>{t.common.edit}</button>}
              {canRecordAppearances && <button type="button" className={eventButton}
                onClick={() => setDisciplineEvent({ type: 'tournament', id: event.id })}>{t.scoring.attendance}</button>}
              {canRecordAppearances && <button type="button" className={eventButton} onClick={() => setEvaluating({
                id: event.id, type: 'tournament', name: event.name, date: event.end_date, categoryId: event.category_id,
                seasonId: event.season_id, playerIds: event.player_ids,
              })}>{labels.evaluations}</button>}
            </div>
          </section>;
        })}
      </>}
      {disciplineEvent && <EventDisciplinePanel key={disciplineEvent.id} eventId={disciplineEvent.id}
        type={disciplineEvent.type} onClose={() => setDisciplineEvent(null)} />}
      {evaluating && <EventEvaluations key={evaluating.id} event={evaluating} players={players} onClose={() => setEvaluating(null)} />}
      {!loading && !error && <section className="space-y-1 rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="font-bold">{labels.statistics}</h3>
        <p className="text-sm">{labels.matchesCount} · {filteredMatches.length}</p>
        <p className="text-sm">{labels.record} · {record.win} / {record.draw} / {record.loss}</p>
        <p className="text-sm">{labels.goalsRecord} · {record.scored} / {record.conceded}</p>
        {(playerId && historyError ? <p role="alert" className="text-sm text-red-700">{historyError}</p>
          : playerId && playerHistory?.id !== playerId ? <p className="text-sm">{t.common.loading}</p> : <p className="text-sm">
            {t.matches.appearancesCount} · {playerId ? playerStats.length : teamAppearances || '—'} · {t.matches.minutes} · {stat('minutes_played')} · {t.matches.goals} · {stat('goals')} · {t.matches.assists} · {stat('assists')}
          </p>)}
      </section>}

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
                  {m.stage && <span>{labels.stages[m.stage]}</span>}
                  {m.competition_type && <span>{labels.competitionTypes[m.competition_type]}</span>}
                  {m.duration_minutes != null && <span>{m.duration_minutes} min</span>}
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
                  {m.penalties_for != null && <p className="text-xs">{labels.penaltiesFor} / {labels.penaltiesAgainst} · {m.penalties_for} : {m.penalties_against}</p>}
                  {matchOutcome(m) && <p className="text-xs">{labels.outcomes[matchOutcome(m)!]}</p>}
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {t.matches.appearancesCount}: {m.stats_summary.appearances_recorded ? m.stats_summary.players_played : '—'}/
                    {m.stats_summary.total_players}
                  </p>
                  <p className="text-xs text-slate-600">
                    {appearanceStats.map((field) => {
                      const data = m.stats_summary.recorded_performance?.[field];
                      const label = field === 'minutes_played' ? t.matches.minutes : t.matches[field];
                      return `${label} · ${data?.count ? data.total : '—'}${data?.count && data.count < m.stats_summary.players_played ? ` (${labels.incomplete})` : ''}`;
                    }).join(' · ')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canMutateMatches && m.tournament_id && m.status !== MatchStatus.CANCELLED &&
                    <button className={eventButton} type="button" onClick={() => setQuickScoreId(m.id)}>{labels.quickScore}</button>}
                  {canRecordAppearances && !m.tournament_id && m.status !== MatchStatus.CANCELLED &&
                    <button className={eventButton} type="button"
                      onClick={() => setDisciplineEvent({ type: 'match', id: m.id })}>{t.scoring.attendance}</button>}
                  {canRecordAppearances && !m.tournament_id && m.status !== MatchStatus.CANCELLED &&
                    <button className={eventButton} type="button" onClick={() => setEvaluating({
                      id: m.id, type: 'match', name: m.opponent, date: m.match_date, categoryId: m.category_id, seasonId: m.season_id,
                    })}>{labels.evaluations}</button>}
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
      {quickScoreId && matches.some((match) => match.id === quickScoreId) &&
        <QuickScore key={quickScoreId} match={matches.find((match) => match.id === quickScoreId)!}
          onClose={() => setQuickScoreId('')} onSaved={(match) => {
            setQuickScoreId(''); setMatches((current) => current.map((item) => item.id === match.id ? match : item));
          }} />}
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
              {!editingMatch && !tournament && (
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

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">{labels.duration}
                  <input className={eventInput} type="number" min={1} value={matchForm.duration_minutes}
                    onChange={(e) => setMatchForm({ ...matchForm, duration_minutes: e.target.value })} />
                </label>
                {Boolean(editingMatch ? editingMatch.tournament_id : tournament) ? <>
                  <label className="text-sm">{labels.stage}
                    <select className={eventInput} value={matchForm.stage} onChange={(e) => setMatchForm({ ...matchForm, stage: e.target.value })}>
                      {tournamentStages.map((stage) => <option key={stage} value={stage}>{labels.stages[stage]}</option>)}
                    </select>
                  </label>
                  {(['penalties_for', 'penalties_against'] as const).map((field) => <label key={field} className="text-sm">
                    {field === 'penalties_for' ? labels.penaltiesFor : labels.penaltiesAgainst}
                    <input className={eventInput} type="number" min={0} value={matchForm[field]}
                      onChange={(e) => setMatchForm({ ...matchForm, [field]: e.target.value })} />
                  </label>)}
                </> : <label className="text-sm">{labels.competitionType}
                  <select className={eventInput} value={matchForm.competition_type} onChange={(e) => setMatchForm({ ...matchForm, competition_type: e.target.value })}>
                    {competitionTypes.map((type) => <option key={type} value={type}>{labels.competitionTypes[type]}</option>)}
                  </select>
                </label>}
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
                    minutes_played: null,
                    goals: null,
                    assists: null,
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
                              value={d.minutes_played ?? ''}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  minutes_played: e.target.value === '' ? null : Number(e.target.value),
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
                              value={d.goals ?? ''}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  goals: e.target.value === '' ? null : Number(e.target.value),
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
                              value={d.assists ?? ''}
                              onChange={(e) =>
                                updateAppearanceDraft(item.player_id, {
                                  assists: e.target.value === '' ? null : Number(e.target.value),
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
