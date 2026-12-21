import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import { PeriodicEvaluationPanel } from './PeriodicEvaluationPanel.tsx';
import { eventButton } from './MatchEventForms.tsx';
import { computeSportsScores, isDisciplinaryRemark, ratingChoices } from '../../shared/scoring.ts';
import { evaluationSource } from '../../shared/match-events.ts';
import { eventInput } from './MatchEventForms.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Plus, X } from 'lucide-react';
import {
  EVALUATION_REMARK_CATALOG,
  EvaluationRemarkCode,
  EvaluationRemarkSentiment,
  UserRole,
  type CategoryWithDetails,
  type PlayerEvaluationWithDetails,
  type PlayerWithDetails,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function PerformanceView({ context }: { context?: NavigationContext } = {}) {
  const { token, user, clearSession, t } = useAuth();
  const canCreate =
    user?.role === UserRole.SUPERADMIN ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH ||
    user?.role === UserRole.ASSISTANT_COACH;

  const [showPeriodic, setShowPeriodic] = useState(context?.intent === 'periodic' || context?.intent === 'final');
  const [evaluations, setEvaluations] = useState<PlayerEvaluationWithDetails[]>([]);
  const [players, setPlayers] = useState<PlayerWithDetails[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sourceFilter, setSourceFilter] = useState<ReturnType<typeof evaluationSource> | 'all'>('all');
  const [seasonFilter, setSeasonFilter] = useState(context?.seasonId ?? 'ALL');
  const [categoryFilter, setCategoryFilter] = useState(context?.categoryId ?? 'ALL');
  const [playerFilter, setPlayerFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [ratingEdited, setRatingEdited] = useState(false);
  const [editingEval, setEditingEval] = useState<PlayerEvaluationWithDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    player_id: '',
    evaluation_date: new Date().toISOString().slice(0, 10),
    period_label: '',
    technical_rating: 4,
    tactical_rating: 4,
    physical_rating: 4,
    mental_rating: 4,
    remark_tags: [] as EvaluationRemarkCode[],
    strengths: '',
    improvement_areas: '',
    notes: '',
  });

  const praiseCodes = useMemo(
    () =>
      (Object.values(EvaluationRemarkCode) as EvaluationRemarkCode[]).filter(
        (code) => EVALUATION_REMARK_CATALOG[code].sentiment === EvaluationRemarkSentiment.POSITIVE
      ),
    []
  );

  const warningCodes = useMemo(
    () =>
      (Object.values(EvaluationRemarkCode) as EvaluationRemarkCode[]).filter(
        (code) => EVALUATION_REMARK_CATALOG[code].sentiment === EvaluationRemarkSentiment.NEGATIVE
      ),
    []
  );

  const { base_rating: basePreview, comment_adjustment: adjustmentPreview, overall_rating: overallPreview } =
    computeSportsScores(form.technical_rating, form.tactical_rating, form.physical_rating,
      form.mental_rating, form.remark_tags);

  const formatDelta = (delta: number) => `${delta > 0 ? '+' : ''}${delta.toFixed(2)}`;

  const toggleRemarkTag = (code: EvaluationRemarkCode) => {
    setRatingEdited(true);
    setForm((prev) => {
      const exists = prev.remark_tags.includes(code);
      return {
        ...prev,
        remark_tags: exists
          ? prev.remark_tags.filter((item) => item !== code)
          : [...prev.remark_tags, code],
      };
    });
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evalRes, playersRes, categoriesRes, seasonsRes] = await Promise.all([
        apiRequest<{ evaluations: PlayerEvaluationWithDetails[] }>('/api/evaluations', {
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
      setEvaluations(evalRes.evaluations);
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

  const filteredEvaluations = useMemo(() => {
    return evaluations.filter((ev) => {
      if (sourceFilter !== 'all' && evaluationSource(ev) !== sourceFilter) return false;
      if (seasonFilter !== 'ALL' && ev.season_id !== seasonFilter) return false;
      if (categoryFilter !== 'ALL' && ev.category_id !== categoryFilter) return false;
      if (playerFilter !== 'ALL' && ev.player_id !== playerFilter) return false;
      return true;
    });
  }, [evaluations, seasonFilter, categoryFilter, playerFilter, sourceFilter]);

  // Group evaluations by date so multiple coaches on the same day do not distort the timeline.
  const progressPoints = useMemo(() => {
    if (playerFilter === 'ALL') return [];
    const groups = new Map<string, { total: number; count: number }>();
    for (const ev of filteredEvaluations) {
      const date = ev.evaluation_date.slice(0, 10);
      if (!Number.isFinite(Date.parse(date)) || !Number.isFinite(ev.overall_rating)) continue;
      const group = groups.get(date) ?? { total: 0, count: 0 };
      group.total += ev.overall_rating;
      group.count += 1;
      groups.set(date, group);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, group]) => ({
      date, rating: group.total / group.count, count: group.count,
    }));
  }, [filteredEvaluations, playerFilter]);

  const canEditEvaluation = (ev: PlayerEvaluationWithDetails) => {
    if (!user) return false;
    if (
      user.role === UserRole.SUPERADMIN ||
      user.role === UserRole.SCHOOL_ADMIN ||
      user.role === UserRole.HEAD_COACH
    ) {
      return true;
    }
    return user.role === UserRole.ASSISTANT_COACH && ev.evaluator_user_id === user.id;
  };

  const openCreateModal = () => {
    setEditingEval(null);
    setFormError(null);
    const preferredPlayer =
      players.find((p) => (playerFilter !== 'ALL' ? p.id === playerFilter : true)) ?? players[0];
    setForm({
      player_id: preferredPlayer?.id ?? '',
      evaluation_date: new Date().toISOString().slice(0, 10),
      period_label: '',
      technical_rating: 4,
      tactical_rating: 4,
      physical_rating: 4,
      mental_rating: 4,
      remark_tags: [],
      strengths: '',
      improvement_areas: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (ev: PlayerEvaluationWithDetails) => {
    setEditingEval(ev);
    setRatingEdited(false);
    setFormError(null);
    setForm({
      player_id: ev.player_id,
      evaluation_date: ev.evaluation_date,
      period_label: ev.period_label,
      technical_rating: ev.rating_scale === 5 ? 0 : ev.technical_rating,
      tactical_rating: ev.rating_scale === 5 ? 0 : ev.tactical_rating,
      physical_rating: ev.rating_scale === 5 ? 0 : ev.physical_rating,
      mental_rating: ev.rating_scale === 5 ? 0 : ev.mental_rating,
      remark_tags: ev.remark_tags ?? [],
      strengths: ev.strengths,
      improvement_areas: ev.improvement_areas,
      notes: ev.notes,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editingEval) {
        await apiRequest(`/api/evaluations/${editingEval.id}`, {
          method: 'PATCH',
          token,
          body: {
            evaluation_date: form.evaluation_date,
            period_label: form.period_label,
            ...(editingEval.rating_scale === 5 && !ratingEdited ? {} : {
            technical_rating: form.technical_rating,
            tactical_rating: form.tactical_rating,
            physical_rating: form.physical_rating,
            mental_rating: form.mental_rating,
            remark_tags: form.remark_tags,
            }),
            strengths: form.strengths,
            improvement_areas: form.improvement_areas,
            notes: form.notes,
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/evaluations', {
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

  const renderRatingSelector = (
    label: string,
    value: number,
    onChange: (next: number) => void
  ) => (
    <div>
      <label className="block text-xs font-medium text-slate-700 mb-1.5">{label}</label>
      <div className="grid grid-cols-5 gap-1.5">
        {ratingChoices.map((score) => (
          <button
            key={score}
            type="button"
            onClick={() => { setRatingEdited(true); onChange(score); }}
            className={`min-h-[44px] rounded-lg text-sm font-bold font-mono tabular-nums transition-colors cursor-pointer ${
              value === score
                ? 'bg-[#0B1D39] text-white border border-[#0B1D39]'
                : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
            }`}
          >
            {score}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.performance.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.performance.subtitle}</p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            disabled={players.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.performance.addEvaluation}</span>
          </button>
        )}
      </div>

      {canCreate && <button className={eventButton} type="button" aria-expanded={showPeriodic}
        onClick={() => setShowPeriodic((value) => !value)}>{t.periodic.title}</button>}
      {showPeriodic && canCreate && !loading && <PeriodicEvaluationPanel categories={categories} context={context}
        onClose={() => setShowPeriodic(false)} />}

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
          value={playerFilter}
          onChange={(e) => setPlayerFilter(e.target.value)}
          className="min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.performance.allPlayers}</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.first_name} {p.last_name} ({p.category_name})
            </option>
          ))}
        </select>
        <label className="text-sm">{t.matchEvents.source}
          <select className={eventInput} value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}>
            {(Object.keys(t.matchEvents.sources) as (typeof sourceFilter)[]).map((source) =>
              <option key={source} value={source}>{t.matchEvents.sources[source]}</option>)}
          </select>
        </label>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && playerFilter !== 'ALL' && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h3 className="font-bold text-slate-900">{t.performance.progressTitle}</h3>
          <p className="text-xs text-slate-600">{t.performance.progressHint}</p>
          {progressPoints.length < 2 ? (
            <p className="text-sm text-slate-500">{t.performance.progressInsufficient}</p>
          ) : (() => {
            const first = Date.parse(progressPoints[0].date);
            const last = Date.parse(progressPoints[progressPoints.length - 1].date);
            const x = (date: string) => 44 + 532 * (Date.parse(date) - first) / (last - first);
            const y = (rating: number) => 156 - (rating - 1) * (136 / 9);
            return (
              <>
                <svg viewBox="0 0 600 180" className="w-full max-w-3xl" role="img" aria-label={t.performance.progressTitle}>
                  {ratingChoices.map((rating) => (
                    <g key={rating}>
                      <line x1={44} x2={576} y1={y(rating)} y2={y(rating)} stroke="#e2e8f0" />
                      <text x={28} y={y(rating) + 4} textAnchor="end" fontSize={12} fill="#475569">{rating}</text>
                    </g>
                  ))}
                  <polyline fill="none" stroke="#16a34a" strokeWidth={2.5} points={progressPoints.map((p) => `${x(p.date)},${y(p.rating)}`).join(' ')} />
                  {progressPoints.map((p) => (
                    <circle key={p.date} cx={x(p.date)} cy={y(p.rating)} r={4} fill="#16a34a">
                      <title>{p.date}: {p.rating.toFixed(2)}/10 ({p.count})</title>
                    </circle>
                  ))}
                  <text x={44} y={174} fontSize={11} fill="#475569">{progressPoints[0].date}</text>
                  <text x={576} y={174} textAnchor="end" fontSize={11} fill="#475569">{progressPoints[progressPoints.length - 1].date}</text>
                </svg>
                <details className="text-sm text-slate-700">
                  <summary className="cursor-pointer font-medium">{t.performance.progressDetails}</summary>
                  <table className="w-full mt-2 text-left text-xs">
                    <thead><tr><th scope="col">{t.performance.evaluationDate}</th><th scope="col">{t.performance.overall}</th><th scope="col">{t.performance.progressCount}</th></tr></thead>
                    <tbody>{progressPoints.map((p) => <tr key={p.date} className="border-t border-slate-100"><td className="py-2">{p.date}</td><td>{p.rating.toFixed(2)}/10</td><td>{p.count}</td></tr>)}</tbody>
                  </table>
                </details>
              </>
            );
          })()}
        </section>
      )}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.common.loading}
        </div>
      ) : filteredEvaluations.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.performance.emptyEvaluations}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEvaluations.map((ev) => (
            <div
              key={ev.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
            >
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500">
                  <span className="font-mono tabular-nums text-slate-700">{ev.evaluation_date}</span>
                  <span>·</span>
                  <span className="text-slate-700 font-semibold">{ev.category_name}</span>
                  <span>·</span>
                  <span>{ev.season_name}</span>
                  <span>·</span>
                  <span>{ev.period_label}</span>
                </div>

                <h3 className="text-base font-bold text-slate-900">
                  {ev.player_first_name} {ev.player_last_name}{' '}
                  <span className="text-xs font-medium text-slate-500">
                    ({t.players.positions[ev.player_position]})
                  </span>
                </h3>

                {ev.technical_rating != null && <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-slate-700 pt-1">
                  <span>
                    {t.performance.technical}:{' '}
                    <strong className="font-mono tabular-nums text-slate-900">{ev.technical_rating}/10</strong>
                  </span>
                  <span>
                    {t.performance.tactical}:{' '}
                    <strong className="font-mono tabular-nums text-slate-900">{ev.tactical_rating}/10</strong>
                  </span>
                  <span>
                    {t.performance.physical}:{' '}
                    <strong className="font-mono tabular-nums text-slate-900">{ev.physical_rating}/10</strong>
                  </span>
                  <span>
                    {t.performance.mental}:{' '}
                    <strong className="font-mono tabular-nums text-slate-900">{ev.mental_rating}/10</strong>
                  </span>
                </div>}

                {(ev.remark_tags ?? []).length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs pt-0.5">
                    {(ev.remark_tags ?? []).map((code, idx) => {
                      const meta = EVALUATION_REMARK_CATALOG[code];
                      const isPositive = meta?.sentiment === EvaluationRemarkSentiment.POSITIVE;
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
                            {t.performance.remarks[code]}{isDisciplinaryRemark(code) && ` · ${t.scoring.discipline}`}
                          </span>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}

                {(ev.strengths || ev.improvement_areas || ev.notes) && (
                  <div className="text-xs text-slate-600 space-y-1 pt-1">
                    {ev.strengths && (
                      <p>
                        <span className="font-semibold text-slate-700">{t.performance.strengths}:</span>{' '}
                        {ev.strengths}
                      </p>
                    )}
                    {ev.improvement_areas && (
                      <p>
                        <span className="font-semibold text-slate-700">
                          {t.performance.improvementAreas}:
                        </span>{' '}
                        {ev.improvement_areas}
                      </p>
                    )}
                    {ev.notes && (
                      <p>
                        <span className="font-semibold text-slate-700">{t.performance.notes}:</span>{' '}
                        {ev.notes}
                      </p>
                    )}
                  </div>
                )}

                {ev.evaluator_name && (
                  <p className="text-[11px] text-slate-500">
                    {t.performance.evaluator}: {ev.evaluator_name}
                  </p>
                )}
              </div>

              <div className="flex sm:flex-row lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                <div className="text-left lg:text-right">
                  <p className="text-[11px] font-medium text-slate-500">{t.performance.overall}</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-[#16A34A]">
                    {ev.overall_rating.toFixed(2)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {t.performance.baseScore}: {ev.base_rating.toFixed(2)}
                    {ev.comment_adjustment !== 0 && (
                      <span
                        className={`ml-1.5 font-semibold ${
                          ev.comment_adjustment > 0 ? 'text-[#16A34A]' : 'text-red-600'
                        }`}
                      >
                        ({formatDelta(ev.comment_adjustment)})
                      </span>
                    )}
                  </p>
                </div>

                {ev.technical_rating != null && canEditEvaluation(ev) && (
                  <button
                    type="button"
                    onClick={() => openEditModal(ev)}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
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

      {/* Create / Edit Evaluation Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingEval ? t.performance.editEvaluation : t.performance.addEvaluation}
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
              {!editingEval && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.performance.player} *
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.performance.evaluationDate} *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.evaluation_date}
                    onChange={(e) => setForm({ ...form, evaluation_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.performance.periodLabel} *
                  </label>
                  <input
                    required
                    value={form.period_label}
                    onChange={(e) => setForm({ ...form, period_label: e.target.value })}
                    placeholder={t.performance.periodPlaceholder}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {editingEval?.rating_scale === 5 && <p className="text-sm text-slate-600">{t.scoring.historical}</p>}
                {renderRatingSelector(t.performance.technical, form.technical_rating, (v) =>
                  setForm({ ...form, technical_rating: v })
                )}
                {renderRatingSelector(t.performance.tactical, form.tactical_rating, (v) =>
                  setForm({ ...form, tactical_rating: v })
                )}
                {renderRatingSelector(t.performance.physical, form.physical_rating, (v) =>
                  setForm({ ...form, physical_rating: v })
                )}
                {renderRatingSelector(t.performance.mental, form.mental_rating, (v) =>
                  setForm({ ...form, mental_rating: v })
                )}
              </div>

              {/* Structured Coach Praises & Warnings */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div>
                  <p className="text-xs font-semibold text-[#16A34A] mb-1.5">
                    {t.performance.praisesTitle}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {praiseCodes.map((code) => {
                      const active = form.remark_tags.includes(code);
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => toggleRemarkTag(code)}
                          className={`min-h-[44px] px-3 py-2 rounded-lg text-left text-xs font-medium border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-emerald-50 border-[#16A34A] text-slate-900'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>{t.performance.remarks[code]}{isDisciplinaryRemark(code) && ` · ${t.scoring.discipline}`}</span>
                          <span className="font-mono tabular-nums font-bold text-[#16A34A] shrink-0">
                            +0.2
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-red-600 mb-1.5">
                    {t.performance.warningsTitle}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {warningCodes.map((code) => {
                      const active = form.remark_tags.includes(code);
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => toggleRemarkTag(code)}
                          className={`min-h-[44px] px-3 py-2 rounded-lg text-left text-xs font-medium border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-red-50 border-red-500 text-slate-900'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>{t.performance.remarks[code]}{isDisciplinaryRemark(code) && ` · ${t.scoring.discipline}`}</span>
                          <span className="font-mono tabular-nums font-bold text-red-600 shrink-0">
                            -0.2
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="text-[11px] text-slate-500">{t.performance.remarksHint}</p>

                {/* Live Score Breakdown Preview */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-[11px] text-slate-500">{t.performance.baseScore}</p>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {basePreview.toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">{t.performance.commentImpact}</p>
                    <p
                      className={`text-base font-bold font-mono tabular-nums ${
                        adjustmentPreview > 0
                          ? 'text-[#16A34A]'
                          : adjustmentPreview < 0
                            ? 'text-red-600'
                            : 'text-slate-600'
                      }`}
                    >
                      {adjustmentPreview === 0 ? '0.0' : formatDelta(adjustmentPreview)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">{t.performance.overall}</p>
                    <p className="text-base font-bold font-mono tabular-nums text-[#0B1D39]">
                      {overallPreview.toFixed(2)} / 10
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.performance.strengths}
                </label>
                <input
                  value={form.strengths}
                  onChange={(e) => setForm({ ...form, strengths: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.performance.improvementAreas}
                </label>
                <input
                  value={form.improvement_areas}
                  onChange={(e) => setForm({ ...form, improvement_areas: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.performance.notes}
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
                  {saving ? t.school.saving : t.performance.saveEvaluation}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
