import { PlayerScoringPanel } from './ScoringPanels.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, BarChart3, ClipboardCheck, TrendingUp, Trophy, Users } from 'lucide-react';
import {
  AbsenceReason,
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkCode,
  EvaluationRemarkSentiment,
  type AnalyticsOverview,
  type CategoryWithDetails,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function AnalyticsView() {
  const { token, clearSession, t } = useAuth();

  const [seasons, setSeasons] = useState<Season[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seasonFilter, setSeasonFilter] = useState<string>('ALL');
  const [scoringPlayerId, setScoringPlayerId] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const loadMeta = useCallback(async () => {
    try {
      const [seasonsRes, categoriesRes] = await Promise.all([
        apiRequest<{ seasons: Season[] }>('/api/seasons', { token, onUnauthorized: clearSession }),
        apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', {
          token,
          onUnauthorized: clearSession,
        }),
      ]);
      setSeasons(seasonsRes.seasons);
      setCategories(categoriesRes.categories);
      const currentSeason = seasonsRes.seasons.find((s) => s.is_current);
      if (currentSeason) {
        setSeasonFilter(currentSeason.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  }, [token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (seasonFilter !== 'ALL') params.set('seasonId', seasonFilter);
      if (categoryFilter !== 'ALL') params.set('categoryId', categoryFilter);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiRequest<{ analytics: AnalyticsOverview }>(`/api/analytics${query}`, {
        token,
        onUnauthorized: clearSession,
      });
      setAnalytics(res.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [token, clearSession, seasonFilter, categoryFilter, t.common.errorGeneric]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const filteredCategoryOptions = useMemo(() => {
    if (seasonFilter === 'ALL') return categories;
    return categories.filter((c) => c.season_id === seasonFilter);
  }, [categories, seasonFilter]);

  const handleSeasonChange = (nextSeason: string) => {
    setSeasonFilter(nextSeason);
    if (nextSeason !== 'ALL' && categoryFilter !== 'ALL') {
      const cat = categories.find((c) => c.id === categoryFilter);
      if (cat && cat.season_id !== nextSeason) {
        setCategoryFilter('ALL');
      }
    }
  };

  const absenceReasonsList: Array<{ key: AbsenceReason; label: string }> = [
    { key: AbsenceReason.ILLNESS, label: t.attendance.reasons.illness },
    { key: AbsenceReason.INJURY, label: t.attendance.reasons.injury },
    { key: AbsenceReason.SCHOOL_OBLIGATIONS, label: t.attendance.reasons.school_obligations },
    { key: AbsenceReason.FAMILY, label: t.attendance.reasons.family },
    { key: AbsenceReason.OTHER, label: t.attendance.reasons.other },
  ];

  const evalPillars = analytics
    ? [
        { label: t.performance.technical, value: analytics.evaluation_averages.technical },
        { label: t.performance.tactical, value: analytics.evaluation_averages.tactical },
        { label: t.performance.physical, value: analytics.evaluation_averages.physical },
        { label: t.performance.mental, value: analytics.evaluation_averages.mental },
        { label: t.performance.overall, value: analytics.evaluation_averages.overall, highlight: true },
      ]
    : [];

  const totalAtt = analytics?.attendance_breakdown.total_records ?? 0;
  const allRemarkCodes = Object.values(EvaluationRemarkCode) as EvaluationRemarkCode[];
  const netAdj = analytics?.remarks_summary.net_adjustment_avg ?? null;

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.analytics.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.analytics.subtitle}</p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <select
            value={seasonFilter}
            onChange={(e) => handleSeasonChange(e.target.value)}
            aria-label={t.categories.seasonLabel}
            className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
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
            aria-label={t.players.category}
            className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.players.allCategories}</option>
            {filteredCategoryOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.season_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}

      {loading || !analytics ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>
      ) : (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.analytics.activePlayers}</p>
                <Users className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {analytics.summary.active_players}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {t.analytics.trainingsCol}: {analytics.summary.completed_training_count}/{analytics.summary.training_count}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.analytics.attendanceRate}</p>
                <ClipboardCheck className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {analytics.summary.attendance_rate !== null ? `${analytics.summary.attendance_rate}%` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {analytics.attendance_breakdown.present + analytics.attendance_breakdown.late}/{totalAtt}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.analytics.matchRecord}</p>
                <Trophy className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {analytics.summary.wins}-{analytics.summary.draws}-{analytics.summary.losses}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {t.analytics.goalDifference}: {analytics.summary.goals_for}:{analytics.summary.goals_against}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.analytics.avgEvaluation}</p>
                <Award className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {analytics.summary.avg_overall_rating !== null ? `${analytics.summary.avg_overall_rating.toFixed(2)}/10` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {t.analytics.planCompletion}:{' '}
                {analytics.summary.plan_completion_rate !== null ? `${analytics.summary.plan_completion_rate}%` : '—'}
              </p>
            </div>
          </div>

          {/* Two-Column Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Evaluation Pillars */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#16A34A]" />
                  <span>{t.analytics.evaluationAveragesTitle}</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  n={analytics.summary.evaluation_count}
                </span>
              </div>

              {analytics.summary.evaluation_count === 0 ? (
                <p className="text-sm text-slate-500">{t.analytics.noEvaluationsYet}</p>
              ) : (
                <div className="space-y-3">
                  {evalPillars.map((pillar) => {
                    const val = pillar.value ?? 0;
                    const pct = Math.min(100, Math.max(0, (val / 10) * 100));
                    return (
                      <div key={pillar.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className={pillar.highlight ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}>
                            {pillar.label}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {pillar.value !== null ? `${pillar.value.toFixed(2)}/10` : '—'}
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-md bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-md ${pillar.highlight ? 'bg-[#0B1D39]' : 'bg-[#16A34A]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Attendance & Absence Reasons */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#0B1D39]" />
                  <span>{t.analytics.attendanceBreakdownTitle}</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  n={totalAtt}
                  {analytics.attendance_breakdown.avg_training_rating !== null && (
                    <span className="ml-2 font-semibold text-[#16A34A]">
                      · {t.attendance.avgTrainingRating}:{' '}
                      {analytics.attendance_breakdown.avg_training_rating.toFixed(2)}/10
                    </span>
                  )}
                </span>
              </div>

              {totalAtt > 0 && (
                <div className="h-3 w-full rounded-md bg-slate-100 overflow-hidden flex">
                  <div
                    className="bg-[#16A34A] h-full"
                    style={{ width: `${(analytics.attendance_breakdown.present / totalAtt) * 100}%` }}
                    title={t.attendance.statuses.present}
                  />
                  <div
                    className="bg-amber-400 h-full"
                    style={{ width: `${(analytics.attendance_breakdown.late / totalAtt) * 100}%` }}
                    title={t.attendance.statuses.late}
                  />
                  <div
                    className="bg-slate-400 h-full"
                    style={{ width: `${(analytics.attendance_breakdown.excused / totalAtt) * 100}%` }}
                    title={t.attendance.statuses.excused}
                  />
                  <div
                    className="bg-red-500 h-full"
                    style={{ width: `${(analytics.attendance_breakdown.absent / totalAtt) * 100}%` }}
                    title={t.attendance.statuses.absent}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">{t.attendance.statuses.present}</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-[#16A34A]">
                    {analytics.attendance_breakdown.present}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">{t.attendance.statuses.late}</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-amber-700">
                    {analytics.attendance_breakdown.late}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">{t.attendance.statuses.excused}</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-700">
                    {analytics.attendance_breakdown.excused}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">{t.attendance.statuses.absent}</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-red-600">
                    {analytics.attendance_breakdown.absent}
                  </p>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-700 mb-2">{t.analytics.absenceReasonsTitle}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  {absenceReasonsList.map((reason) => (
                    <div
                      key={reason.key}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-slate-50 border border-slate-200"
                    >
                      <span className="text-slate-600 truncate mr-2">{reason.label}</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {analytics.attendance_breakdown.reasons[reason.key] ?? 0}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Coach Praises & Warnings Summary */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">{t.analytics.remarksTitle}</h3>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-[#16A34A] font-semibold">
                  {t.analytics.positiveRemarks}: {analytics.remarks_summary.total_positive}
                </span>
                <span className="text-red-600 font-semibold">
                  {t.analytics.negativeRemarks}: {analytics.remarks_summary.total_negative}
                </span>
                <span className="text-slate-700 font-semibold">
                  {t.analytics.netAdjustment}:{' '}
                  {netAdj !== null ? `${netAdj > 0 ? '+' : ''}${netAdj.toFixed(2)}` : '—'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              {allRemarkCodes.map((code) => {
                const meta = EVALUATION_REMARK_CATALOG[code];
                const isPositive = meta.sentiment === EvaluationRemarkSentiment.POSITIVE;
                const count = analytics.remarks_summary.by_code[code] ?? 0;
                return (
                  <div
                    key={code}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  >
                    <div className="min-w-0">
                      <p className="text-slate-800 font-medium truncate">{t.performance.remarks[code]}</p>
                      <p
                        className={`text-[11px] font-mono tabular-nums font-semibold ${
                          isPositive ? 'text-[#16A34A]' : 'text-red-600'
                        }`}
                      >
                        {isPositive ? '+0.2' : '-0.2'}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-sm text-slate-900 shrink-0">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Category Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">{t.analytics.categoryBreakdownTitle}</h3>
            </div>

            {analytics.category_breakdown.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">{t.analytics.noCategoryData}</div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4">{t.analytics.categoryCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.playersCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.trainingsCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.attendanceCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.trainingRatingCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.matchesCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.recordCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.goalsCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.ratingCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.remarksCol}</th>
                        <th className="py-3 px-4 text-right">{t.analytics.plansCol}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {analytics.category_breakdown.map((cat) => (
                        <tr key={cat.category_id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-900">{cat.category_name}</p>
                            <p className="text-xs text-slate-500">
                              {cat.age_group} · {cat.season_name}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.player_count}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.completed_training_count}/{cat.training_count}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#16A34A]">
                            {cat.attendance_rate !== null ? `${cat.attendance_rate}%` : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0B1D39]">
                            {cat.avg_training_rating !== null ? `${cat.avg_training_rating.toFixed(2)}/10` : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.completed_match_count}/{cat.match_count}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.wins}-{cat.draws}-{cat.losses}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.goals_for}:{cat.goals_against}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {cat.avg_overall_rating !== null ? `${cat.avg_overall_rating.toFixed(2)}/10` : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            <span className="text-[#16A34A] font-semibold">
                              +{cat.positive_remarks_count}
                            </span>{' '}
                            /{' '}
                            <span className="text-red-600 font-semibold">
                              -{cat.negative_remarks_count}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {cat.active_plans_count}/{cat.achieved_plans_count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-200">
                  {analytics.category_breakdown.map((cat) => (
                    <div key={cat.category_id} className="p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{cat.category_name}</p>
                          <p className="text-xs text-slate-500">
                            {cat.age_group} · {cat.season_name}
                          </p>
                        </div>
                        <span className="text-sm font-mono tabular-nums font-bold text-[#16A34A]">
                          {cat.attendance_rate !== null ? `${cat.attendance_rate}%` : '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 font-mono tabular-nums">
                        <span>{t.analytics.playersCol}: {cat.player_count}</span>
                        <span>
                          {t.analytics.trainingRatingCol}:{' '}
                          {cat.avg_training_rating !== null ? `${cat.avg_training_rating.toFixed(2)}/10` : '—'}
                        </span>
                        <span>{t.analytics.recordCol}: {cat.wins}-{cat.draws}-{cat.losses}</span>
                        <span>{t.analytics.ratingCol}: {cat.avg_overall_rating !== null ? `${cat.avg_overall_rating.toFixed(2)}/10` : '—'}</span>
                        <span>
                          {t.analytics.remarksCol}: +{cat.positive_remarks_count} / -{cat.negative_remarks_count}
                        </span>
                        <span>{t.analytics.plansCol}: {cat.active_plans_count}/{cat.achieved_plans_count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {scoringPlayerId && analytics.top_contributors.some((item) => item.player_id === scoringPlayerId) &&
            <PlayerScoringPanel key={scoringPlayerId} playerId={scoringPlayerId} seasonId={seasonFilter} categoryId={categoryFilter} />}
          {/* Top Match Contributors */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">{t.analytics.topContributorsTitle}</h3>
            </div>

            {analytics.top_contributors.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">{t.analytics.noContributorData}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">{t.analytics.playerCol}</th>
                      <th className="py-3 px-4">{t.analytics.categoryCol}</th>
                      <th className="py-3 px-4 text-right">{t.analytics.appearancesCol}</th>
                      <th className="py-3 px-4 text-right">{t.analytics.minutesCol}</th>
                      <th className="py-3 px-4 text-right">{t.analytics.goalsCol}</th>
                      <th className="py-3 px-4 text-right">{t.analytics.assistsCol}</th>
                      <th className="py-3 px-4 text-right">{t.analytics.ratingCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {analytics.top_contributors.map((item) => (
                      <tr key={item.player_id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          <button type="button" className="min-h-[44px] text-left underline decoration-slate-400"
                            onClick={() => setScoringPlayerId(item.player_id)}>{item.first_name} {item.last_name}</button>{' '}
                          <span className="text-xs font-normal text-slate-500">· {item.position}</span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {item.category_name} · {item.season_name}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {item.appearances}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {item.minutes_played}&apos;
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#16A34A]">
                          {item.goals}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {item.assists}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {item.latest_overall_rating !== null ? `${item.latest_overall_rating.toFixed(2)}/10` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
