import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, MapPin, Users } from 'lucide-react';
import {
  AbsenceReason,
  AttendanceStatus,
  TrainingStatus,
  UserRole,
  type AttendanceRosterItem,
  type TrainingSessionWithDetails,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

interface DraftAttendanceEntry {
  status: AttendanceStatus | null;
  absence_reason: AbsenceReason;
  training_rating: number | null;
  notes: string;
}

interface AttendanceViewProps {
  selectedTrainingId: string | null;
  onSelectTraining: (trainingId: string | null) => void;
}

export function AttendanceView({ selectedTrainingId, onSelectTraining }: AttendanceViewProps) {
  const { token, user, clearSession, t } = useAuth();
  const canRecord =
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH ||
    user?.role === UserRole.ASSISTANT_COACH ||
    user?.role === UserRole.SUPERADMIN;

  const [trainings, setTrainings] = useState<TrainingSessionWithDetails[]>([]);
  const [activeTraining, setActiveTraining] = useState<TrainingSessionWithDetails | null>(null);
  const [roster, setRoster] = useState<AttendanceRosterItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftAttendanceEntry>>({});
  const [loadingList, setLoadingList] = useState(true);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadTrainings = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const res = await apiRequest<{ trainings: TrainingSessionWithDetails[] }>('/api/trainings', {
        token,
        onUnauthorized: clearSession,
      });
      const selectable = res.trainings.filter((tr) => tr.status !== TrainingStatus.CANCELLED);
      setTrainings(selectable);

      if (selectable.length > 0) {
        const hasSelected = selectedTrainingId && selectable.some((tr) => tr.id === selectedTrainingId);
        if (!hasSelected) {
          const preferred =
            selectable.find((tr) => tr.status === TrainingStatus.SCHEDULED) ?? selectable[0];
          onSelectTraining(preferred.id);
        }
      } else {
        onSelectTraining(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoadingList(false);
    }
  }, [token, clearSession, selectedTrainingId, onSelectTraining, t.common.errorGeneric]);

  useEffect(() => {
    loadTrainings();
  }, [loadTrainings]);

  const loadRoster = useCallback(
    async (trainingId: string) => {
      setLoadingRoster(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await apiRequest<{
          training: TrainingSessionWithDetails;
          roster: AttendanceRosterItem[];
        }>(`/api/trainings/${trainingId}/attendance`, {
          token,
          onUnauthorized: clearSession,
        });
        setActiveTraining(res.training);
        setRoster(res.roster);

        const initialDrafts: Record<string, DraftAttendanceEntry> = {};
        for (const item of res.roster) {
          initialDrafts[item.player_id] = {
            status: item.record?.status ?? null,
            absence_reason: item.record?.absence_reason ?? AbsenceReason.NONE,
            training_rating: item.record?.training_rating ?? null,
            notes: item.record?.notes ?? '',
          };
        }
        setDrafts(initialDrafts);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      } finally {
        setLoadingRoster(false);
      }
    },
    [token, clearSession, t.common.errorGeneric]
  );

  useEffect(() => {
    if (selectedTrainingId) {
      loadRoster(selectedTrainingId);
    } else {
      setActiveTraining(null);
      setRoster([]);
      setDrafts({});
    }
  }, [selectedTrainingId, loadRoster]);

  const updatePlayerDraft = (playerId: string, patch: Partial<DraftAttendanceEntry>) => {
    setSuccessMessage(null);
    setDrafts((prev) => {
      const current = prev[playerId] ?? {
        status: null,
        absence_reason: AbsenceReason.NONE,
        training_rating: null,
        notes: '',
      };
      const nextStatus = patch.status !== undefined ? patch.status : current.status;
      const isAbsentOrExcused =
        nextStatus === AttendanceStatus.ABSENT || nextStatus === AttendanceStatus.EXCUSED;

      let nextReason = patch.absence_reason !== undefined ? patch.absence_reason : current.absence_reason;
      if (!isAbsentOrExcused) {
        nextReason = AbsenceReason.NONE;
      } else if (nextReason === AbsenceReason.NONE) {
        nextReason = AbsenceReason.OTHER;
      }

      const nextRating = isAbsentOrExcused
        ? null
        : patch.training_rating !== undefined
          ? patch.training_rating
          : current.training_rating;

      return {
        ...prev,
        [playerId]: {
          status: nextStatus,
          absence_reason: nextReason,
          training_rating: nextRating,
          notes: patch.notes !== undefined ? patch.notes : current.notes,
        },
      };
    });
  };

  const handleMarkAllPresent = () => {
    setSuccessMessage(null);
    setDrafts((prev) => {
      const next: Record<string, DraftAttendanceEntry> = { ...prev };
      for (const item of roster) {
        const existing = next[item.player_id];
        next[item.player_id] = {
          status: AttendanceStatus.PRESENT,
          absence_reason: AbsenceReason.NONE,
          training_rating: existing?.training_rating ?? null,
          notes: existing?.notes ?? '',
        };
      }
      return next;
    });
  };

  const draftStats = useMemo(() => {
    let recorded = 0;
    let present = 0;
    let late = 0;
    let excused = 0;
    let absent = 0;
    let rated = 0;
    let ratingSum = 0;
    for (const item of roster) {
      const d = drafts[item.player_id];
      if (!d?.status) continue;
      recorded += 1;
      if (d.status === AttendanceStatus.PRESENT) present += 1;
      else if (d.status === AttendanceStatus.LATE) late += 1;
      else if (d.status === AttendanceStatus.EXCUSED) excused += 1;
      else if (d.status === AttendanceStatus.ABSENT) absent += 1;
      if (d.training_rating !== null) {
        rated += 1;
        ratingSum += d.training_rating;
      }
    }
    return {
      total: roster.length,
      recorded,
      present,
      late,
      excused,
      absent,
      rated,
      avgRating: rated > 0 ? Number((ratingSum / rated).toFixed(1)) : null,
    };
  }, [roster, drafts]);

  const handleSave = async (markCompleted: boolean) => {
    if (!activeTraining) return;
    const entries = roster
      .map((item) => {
        const d = drafts[item.player_id];
        if (!d || !d.status) return null;
        return {
          player_id: item.player_id,
          status: d.status,
          absence_reason: d.absence_reason,
          training_rating: d.training_rating,
          notes: d.notes,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    if (entries.length === 0) return;

    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await apiRequest<{
        training: TrainingSessionWithDetails;
        roster: AttendanceRosterItem[];
      }>(`/api/trainings/${activeTraining.id}/attendance`, {
        method: 'POST',
        token,
        body: {
          entries,
          mark_completed: markCompleted,
        },
        onUnauthorized: clearSession,
      });

      setActiveTraining(res.training);
      setRoster(res.roster);
      setTrainings((prev) =>
        prev.map((tr) => (tr.id === res.training.id ? res.training : tr))
      );

      const refreshedDrafts: Record<string, DraftAttendanceEntry> = {};
      for (const item of res.roster) {
        refreshedDrafts[item.player_id] = {
          status: item.record?.status ?? null,
          absence_reason: item.record?.absence_reason ?? AbsenceReason.NONE,
          training_rating: item.record?.training_rating ?? null,
          notes: item.record?.notes ?? '',
        };
      }
      setDrafts(refreshedDrafts);
      setSuccessMessage(t.attendance.savedSuccess);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const statusButtonClass = (active: boolean, status: AttendanceStatus) => {
    if (!active) {
      return 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
    }
    switch (status) {
      case AttendanceStatus.PRESENT:
        return 'border border-[#16A34A] bg-[#16A34A] text-white';
      case AttendanceStatus.LATE:
        return 'border border-amber-500 bg-amber-500 text-white';
      case AttendanceStatus.EXCUSED:
        return 'border border-[#0B1D39] bg-[#0B1D39] text-white';
      case AttendanceStatus.ABSENT:
        return 'border border-red-600 bg-red-600 text-white';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-900">{t.attendance.title}</h2>
        <p className="text-sm text-slate-600 mt-1">{t.attendance.subtitle}</p>

        {/* Training Selector */}
        <div className="mt-4 pt-4 border-t border-slate-100">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {t.attendance.selectTraining}
          </label>
          {loadingList ? (
            <p className="text-sm text-slate-500">{t.common.loading}</p>
          ) : trainings.length === 0 ? (
            <p className="text-sm text-slate-500">{t.attendance.noTrainingsAvailable}</p>
          ) : (
            <select
              value={selectedTrainingId ?? ''}
              onChange={(e) => onSelectTraining(e.target.value || null)}
              className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium text-slate-900"
            >
              {trainings.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.session_date} ({tr.start_time}) · {tr.category_name} — {tr.title} [
                  {t.trainings.statuses[tr.status]}]
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>
      )}

      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {loadingRoster ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.common.loading}
        </div>
      ) : activeTraining ? (
        <div className="space-y-4">
          {/* Active Training Summary & Quick Action Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                <span className="text-[#0B1D39]">{activeTraining.category_name}</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-500">{activeTraining.season_name}</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-600">{t.trainings.statuses[activeTraining.status]}</span>
              </div>
              <h3 className="text-base font-bold text-slate-900">{activeTraining.title}</h3>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  {activeTraining.session_date}
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  {activeTraining.start_time} – {activeTraining.end_time}
                </span>
                {activeTraining.location && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {activeTraining.location}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs font-mono tabular-nums text-slate-600 pr-2">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                  {draftStats.recorded}/{draftStats.total}
                  {draftStats.avgRating !== null && (
                    <span className="ml-2 text-[#16A34A]">
                      · {t.attendance.avgTrainingRating}: {draftStats.avgRating.toFixed(1)}/5
                    </span>
                  )}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  {t.attendance.statuses.present}: {draftStats.present} · {t.attendance.statuses.late}:{' '}
                  {draftStats.late} · {t.attendance.statuses.excused}: {draftStats.excused} ·{' '}
                  {t.attendance.statuses.absent}: {draftStats.absent}
                </span>
              </div>

              {canRecord && roster.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllPresent}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  {t.attendance.markAllPresent}
                </button>
              )}
            </div>
          </div>

          {/* Roster List */}
          {roster.length === 0 ? (
            <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
              {t.attendance.noPlayersInRoster}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {roster.map((item) => {
                const draft = drafts[item.player_id] ?? {
                  status: null,
                  absence_reason: AbsenceReason.NONE,
                  training_rating: null,
                  notes: '',
                };
                const isParticipated =
                  draft.status === AttendanceStatus.PRESENT ||
                  draft.status === AttendanceStatus.LATE;
                const needsReason =
                  draft.status === AttendanceStatus.ABSENT ||
                  draft.status === AttendanceStatus.EXCUSED;
                const showDetailsRow =
                  draft.status !== null || Boolean(draft.notes) || draft.training_rating !== null;

                return (
                  <div key={item.player_id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">
                          {item.first_name} {item.last_name}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {t.players.positions[item.position]} · {t.players.statuses[item.player_status]}
                        </p>
                      </div>

                      {/* Segmented 4-status touch buttons */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
                        {(
                          [
                            AttendanceStatus.PRESENT,
                            AttendanceStatus.LATE,
                            AttendanceStatus.EXCUSED,
                            AttendanceStatus.ABSENT,
                          ] as AttendanceStatus[]
                        ).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={!canRecord}
                            onClick={() => updatePlayerDraft(item.player_id, { status: st })}
                            className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${statusButtonClass(
                              draft.status === st,
                              st
                            )}`}
                          >
                            {t.attendance.statuses[st]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {showDetailsRow && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
                        {isParticipated && (
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                {t.attendance.trainingRating}
                              </label>
                              <span className="text-[11px] font-medium text-slate-500">
                                {draft.training_rating
                                  ? `${draft.training_rating}/5 · ${
                                      t.attendance.ratingScale[
                                        draft.training_rating as 1 | 2 | 3 | 4 | 5
                                      ]
                                    }`
                                  : t.attendance.notRated}
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1.5">
                              {[1, 2, 3, 4, 5].map((score) => {
                                const isSelected = draft.training_rating === score;
                                return (
                                  <button
                                    key={score}
                                    type="button"
                                    disabled={!canRecord}
                                    onClick={() =>
                                      updatePlayerDraft(item.player_id, {
                                        training_rating: isSelected ? null : score,
                                      })
                                    }
                                    className={`min-h-[44px] rounded-lg text-sm font-bold font-mono tabular-nums transition-colors cursor-pointer disabled:opacity-60 ${
                                      isSelected
                                        ? 'bg-[#0B1D39] text-white border border-[#0B1D39]'
                                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                                    }`}
                                  >
                                    {score}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {needsReason && (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              {t.attendance.absenceReason}
                            </label>
                            <select
                              disabled={!canRecord}
                              value={draft.absence_reason}
                              onChange={(e) =>
                                updatePlayerDraft(item.player_id, {
                                  absence_reason: e.target.value as AbsenceReason,
                                })
                              }
                              className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                            >
                              <option value={AbsenceReason.ILLNESS}>{t.attendance.reasons.illness}</option>
                              <option value={AbsenceReason.INJURY}>{t.attendance.reasons.injury}</option>
                              <option value={AbsenceReason.SCHOOL_OBLIGATIONS}>
                                {t.attendance.reasons.school_obligations}
                              </option>
                              <option value={AbsenceReason.FAMILY}>{t.attendance.reasons.family}</option>
                              <option value={AbsenceReason.OTHER}>{t.attendance.reasons.other}</option>
                            </select>
                          </div>
                        )}

                        <div className={!isParticipated && !needsReason ? 'lg:col-span-2' : ''}>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {t.attendance.commentLabel}
                          </label>
                          <input
                            disabled={!canRecord}
                            value={draft.notes}
                            onChange={(e) =>
                              updatePlayerDraft(item.player_id, { notes: e.target.value })
                            }
                            placeholder={t.attendance.commentPlaceholder}
                            className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Save Footer */}
          {canRecord && roster.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">
              <button
                type="button"
                disabled={saving || draftStats.recorded === 0}
                onClick={() => handleSave(false)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-sm font-semibold text-slate-800 cursor-pointer"
              >
                {saving ? t.school.saving : t.attendance.saveAttendance}
              </button>
              <button
                type="button"
                disabled={saving || draftStats.recorded === 0}
                onClick={() => handleSave(true)}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
              >
                {saving ? t.school.saving : t.attendance.saveAndComplete}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
