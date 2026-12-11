import { formatMeasure } from '../../shared/analytics-format.ts';
import { ParentReportView } from './ParentReportView.tsx';
import { PlayerScoringPanel } from './ScoringPanels.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Calendar, ClipboardCheck, Lock, TrendingUp, Trophy, UserSquare2 } from 'lucide-react';
import {
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkSentiment,
  type ParentChildProfile,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

type ChildTab = 'overview' | 'attendance' | 'performance' | 'matches' | 'report';

export function ParentPortalView() {
  const { token, clearSession, t, language } = useAuth();

  const [children, setChildren] = useState<ParentChildProfile[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ChildTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadChildren = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ children: ParentChildProfile[] }>('/api/parent/children', {
        token,
        onUnauthorized: clearSession,
      });
      setChildren(res.children);
      if (res.children.length > 0) {
        setSelectedPlayerId((prev) =>
          res.children.some((c) => c.player.id === prev) ? prev : res.children[0].player.id
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadChildren();
  }, [loadChildren]);

  const activeChild = useMemo(
    () => children.find((c) => c.player.id === selectedPlayerId) ?? children[0] ?? null,
    [children, selectedPlayerId]
  );

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
        {t.common.loading}
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-sm text-red-700">
        {error}
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6 [overflow-wrap:anywhere]">
      {/* Header & Read-Only Notice */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">{t.parentPortal.title}</h2>
            <p className="text-sm text-slate-600 mt-1">{t.parentPortal.subtitle}</p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <Lock className="w-3.5 h-3.5 text-[#0B1D39] shrink-0" />
            <span>{t.parentPortal.readonlyNote}</span>
          </div>
        </div>

        {/* Multi-child selector when more than 1 child is linked */}
        {children.length > 1 && (
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 mr-1">{t.parentPortal.selectChild}:</span>
            {children.map((child) => {
              const isSelected = activeChild?.player.id === child.player.id;
              return (
                <button
                  key={child.player.id}
                  type="button"
                  onClick={() => setSelectedPlayerId(child.player.id)}
                  className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer ${
                    isSelected
                      ? 'bg-[#0B1D39] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {child.player.first_name} {child.player.last_name} · {child.player.category_name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!activeChild ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          {t.parentPortal.noLinkedChildren}
        </div>
      ) : (
        <>
          {/* Player Identity Summary */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-[#0B1D39] text-white flex items-center justify-center shrink-0">
                <UserSquare2 className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {activeChild.player.first_name} {activeChild.player.last_name}
                </h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  {activeChild.player.category_name} ({activeChild.player.season_name}) ·{' '}
                  {t.players.positions[activeChild.player.position]} · {t.players.feet[activeChild.player.dominant_foot]}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {t.players.dateOfBirth}: {activeChild.player.date_of_birth} · {t.players.joinedDate}:{' '}
                  {activeChild.player.joined_date}
                </p>
              </div>
            </div>
            <div className="text-sm font-semibold text-[#16A34A]">
              {t.players.statuses[activeChild.player.status]}
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.parentPortal.attendanceRate}</p>
                <ClipboardCheck className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {activeChild.attendance.summary.rate !== null ? `${activeChild.attendance.summary.rate}%` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {activeChild.attendance.summary.present + activeChild.attendance.summary.late}/
                {activeChild.attendance.summary.total}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.parentPortal.latestRating}</p>
                <Award className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {activeChild.evaluations[0] ? `${activeChild.evaluations[0].overall_rating.toFixed(2)}/10` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 truncate">
                {activeChild.evaluations[0]?.period_label ?? '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.parentPortal.activePlans}</p>
                <TrendingUp className="w-4 h-4 text-[#16A34A]" />
              </div>
              <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {activeChild.development_plans.filter((p) => p.status === 'active').length}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {t.development.title}: {activeChild.development_plans.length}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">{t.parentPortal.matchStats}</p>
                <Trophy className="w-4 h-4 text-[#0B1D39]" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {activeChild.matches.summary.appearances} / {activeChild.matches.summary.minutes_played}&apos; /{' '}
                {activeChild.matches.summary.goals}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {t.matches.assists}: {activeChild.matches.summary.assists}
              </p>
            </div>
          </div>

          {/* Tab Switcher + Content */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="border-b border-slate-200 px-4 sm:px-6 flex flex-wrap gap-1 pt-2 bg-slate-50">
              {(
                [
                  { id: 'overview', label: t.parentPortal.tabs.overview },
                  { id: 'attendance', label: t.parentPortal.tabs.attendance },
                  { id: 'performance', label: t.parentPortal.tabs.performance },
                  { id: 'matches', label: t.parentPortal.tabs.matches },
                  { id: 'report', label: language === 'hr' ? 'Izvješće o razvoju djeteta' : 'Child development report' },
                ] as Array<{ id: ChildTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[44px] px-4 py-2 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? 'border-[#16A34A] text-[#0B1D39] bg-white rounded-t-lg'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-6">
              {activeTab === 'report' && <ParentReportView selectedChild={selectedPlayerId} onSelectChild={setSelectedPlayerId} />}
              {activeTab === 'overview' && (
                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-[#16A34A]" />
                    <span>{t.players.historyTitle}</span>
                  </h4>
                  <div className="space-y-2.5">
                    {activeChild.player.history.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {entry.category_name} · {entry.season_name}
                          </p>
                          {entry.notes && <p className="text-xs text-slate-600 mt-0.5">{entry.notes}</p>}
                        </div>
                        <p className="text-xs font-mono tabular-nums text-slate-500">
                          {entry.valid_from} → {entry.valid_to ?? t.players.currentAssignment}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'attendance' && <PlayerScoringPanel key={activeChild.player.id} playerId={activeChild.player.id} parent />}
              {activeTab === 'attendance' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">{t.attendance.statuses.present}</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#16A34A]">
                        {activeChild.attendance.summary.present}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">{t.attendance.statuses.late}</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-amber-700">
                        {activeChild.attendance.summary.late}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">{t.attendance.statuses.excused}</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-slate-700">
                        {activeChild.attendance.summary.excused}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">{t.attendance.statuses.absent}</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-red-600">
                        {activeChild.attendance.summary.absent}
                      </p>
                    </div>
                  </div>

                  {activeChild.attendance.summary.avg_training_rating !== null && (
                    <p className="text-xs font-mono tabular-nums text-slate-600">
                      {t.attendance.avgTrainingRating}:{' '}
                      <strong className="text-[#16A34A]">
                        {activeChild.attendance.summary.avg_training_rating.toFixed(2)}/10
                      </strong>
                    </p>
                  )}

                  {activeChild.attendance.history.length === 0 ? (
                    <p className="text-sm text-slate-500">{t.players.attendanceEmpty}</p>
                  ) : (
                    <div className="space-y-2.5">
                      {activeChild.attendance.history.map((item) => (
                        <div
                          key={item.id}
                          className="p-3.5 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{item.training_title}</p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                              {item.session_date} · {item.category_name} ({item.season_name})
                            </p>
                          </div>
                          <div className="text-xs sm:text-right">
                            <p className="font-semibold text-slate-900">
                              {t.attendance.statuses[item.status]}
                              {item.training_rating !== null && (
                                <span className="ml-2 font-mono tabular-nums font-bold text-[#16A34A]">
                                  · {item.training_rating}/10
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'performance' && (
                <div className="space-y-6">
                  {/* Coach Evaluations */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-bold text-slate-900">{t.performance.title}</h4>
                    {activeChild.evaluations.length === 0 ? (
                      <p className="text-sm text-slate-500">{t.players.evaluationsEmpty}</p>
                    ) : (
                      <div className="space-y-3">
                        {activeChild.evaluations.map((ev) => (
                          <div key={ev.id} className="p-4 rounded-lg border border-slate-200 space-y-2">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold text-slate-900">{ev.period_label}</p>
                                <p className="text-xs text-slate-500 font-mono tabular-nums">
                                  {ev.evaluation_date} · {ev.category_name} ({ev.season_name}) · {ev.evaluator_name}
                                </p>
                              </div>
                              <div className="text-left sm:text-right">
                                <p className="text-lg font-bold font-mono tabular-nums text-[#16A34A]">
                                  {ev.overall_rating.toFixed(2)}/10
                                </p>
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
                              </div>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                              <div className="p-2 rounded bg-slate-50">
                                {t.performance.technical}: <strong>{ev.technical_rating}/10</strong>
                              </div>
                              <div className="p-2 rounded bg-slate-50">
                                {t.performance.tactical}: <strong>{ev.tactical_rating}/10</strong>
                              </div>
                              <div className="p-2 rounded bg-slate-50">
                                {t.performance.physical}: <strong>{ev.physical_rating}/10</strong>
                              </div>
                              <div className="p-2 rounded bg-slate-50">
                                {t.performance.mental}: <strong>{ev.mental_rating}/10</strong>
                              </div>
                            </div>
                            {(ev.remark_tags ?? []).length > 0 && (
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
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
                              <p className="text-xs text-slate-700">
                                <span className="font-semibold">{t.performance.improvementAreas}:</span>{' '}
                                {ev.improvement_areas}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Development Plans */}
                  <div className="space-y-3 pt-4 border-t border-slate-200">
                    <h4 className="text-sm font-bold text-slate-900">{t.development.title}</h4>
                    {activeChild.development_plans.length === 0 ? (
                      <p className="text-sm text-slate-500">{t.players.plansEmpty}</p>
                    ) : (
                      <div className="space-y-3">
                        {activeChild.development_plans.map((plan) => (
                          <div key={plan.id} className="p-4 rounded-lg border border-slate-200 space-y-2">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold text-slate-900">{plan.title}</p>
                                <p className="text-xs text-slate-500">
                                  {t.development.focuses[plan.focus_area]} · {plan.category_name} ({plan.season_name}) ·{' '}
                                  <span className="font-mono tabular-nums">{plan.target_date}</span>
                                </p>
                              </div>
                              <div className="text-xs font-semibold text-slate-800 font-mono tabular-nums">
                                {t.development.statuses[plan.status]} · {formatMeasure(plan.progress_percent, language, '%')}
                              </div>
                            </div>
                            <div className="h-2 w-full rounded bg-slate-100 overflow-hidden">
                              <div
                                className="h-full bg-[#16A34A]"
                                style={{ width: `${formatMeasure(plan.progress_percent, language, '%')}` }}
                              />
                            </div>
                            {plan.goal_description && (
                              <p className="text-xs text-slate-700">{plan.goal_description}</p>
                            )}
                            {plan.coach_feedback && (
                              <p className="text-xs text-slate-600">
                                <span className="font-semibold">{t.parentPortal.coachFeedback}:</span>{' '}
                                {plan.coach_feedback}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'matches' && (
                <div className="space-y-3">
                  {activeChild.matches.history.length === 0 ? (
                    <p className="text-sm text-slate-500">{t.players.matchesEmpty}</p>
                  ) : (
                    <div className="space-y-2.5">
                      {activeChild.matches.history.map((m) => (
                        <div
                          key={m.id}
                          className="p-3.5 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-slate-900">
                              vs {m.opponent} ({m.is_home ? t.matches.home : t.matches.away})
                            </p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                              {m.match_date} · {m.competition || m.category_name} ({m.season_name})
                              {m.goals_for !== null && m.goals_against !== null
                                ? ` · ${m.goals_for}:${m.goals_against}`
                                : ''}
                            </p>
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-800">
                            {m.played ? (
                              <span>
                                {m.minutes_played}&apos; · {t.matches.goals}: {m.goals} · {t.matches.assists}:{' '}
                                {m.assists}
                                {(m.yellow_cards > 0 || m.red_cards > 0) &&
                                  ` · YC:${m.yellow_cards} RC:${m.red_cards}`}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
