import { TrainingRosterPanel } from './TrainingRosterPanel.tsx';
import type { TrainingAttendanceCoverage } from '../../shared/dashboard.ts';
import type { NavigationContext } from '../lib/dashboard-navigation.ts';
import { TrainingEvaluationEditor } from './TrainingEvaluationEditor.tsx';
import { EventDisciplinePanel } from './ScoringPanels.tsx';
import { isSportsRating } from '../../shared/scoring.ts';
import type { TrainingRatingSuggestion } from '../../shared/periodic-evaluation.ts';
import { eventButton, eventInput } from './MatchEventForms.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Edit2,
  FileText,
  MapPin,
  Trash2,
  Users,
} from 'lucide-react';
import {
  AbsenceReason,
  AttendanceStatus,
  TrainingStatus,
  UserRole,
  type AttendanceRosterItem,
  type TrainingSessionWithDetails,
} from '../../shared/types.ts';
import {
  formatCroatianDate,
  formatDurationLabel,
  formatWeekdayName,
} from '../../shared/training-dates.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';

interface DraftAttendanceEntry {
  status: AttendanceStatus | null;
  absence_reason: AbsenceReason;
  training_rating: number | null;
  notes: string;
}

interface TrainingDetailPanelProps {
  trainingId: string;
  onBack?: () => void;
  backLabel?: string;
  onEditTraining?: (training: TrainingSessionWithDetails) => void;
  onTrainingUpdated?: (training: TrainingSessionWithDetails) => void;
  onDeleted?: (trainingId: string) => void;
  refreshKey?: number;
  initialScoringTab?: 'evaluations';
  initialRosterOpen?: boolean;
  linkedScope?: NavigationContext;
}

export function TrainingDetailPanel({
  trainingId,
  onBack,
  backLabel,
  onEditTraining,
  onTrainingUpdated,
  onDeleted,
  refreshKey = 0, initialScoringTab, initialRosterOpen, linkedScope,
}: TrainingDetailPanelProps) {
  const { token, user, clearSession, t, language } = useAuth();

  const canMutateTrainings =
    user?.role === UserRole.SUPERADMIN ||
    user?.role === UserRole.SCHOOL_ADMIN ||
    user?.role === UserRole.HEAD_COACH;

  const canRecord =
    canMutateTrainings || user?.role === UserRole.ASSISTANT_COACH;

  const [scoringTab, setScoringTab] = useState<'discipline' | 'evaluations' | null>(initialScoringTab ?? null);
  const [training, setTraining] = useState<TrainingSessionWithDetails | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, TrainingRatingSuggestion>>({});
  const [classifiedAbsent, setClassifiedAbsent] = useState<string[]>([]);
  const [quickSelection, setQuickSelection] = useState<string[]>([]);
  const [coverage, setCoverage] = useState<TrainingAttendanceCoverage | null>(null);
  const [rosterOpen, setRosterOpen] = useState(initialRosterOpen || linkedScope?.intent === 'roster');
  const [roster, setRoster] = useState<AttendanceRosterItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftAttendanceEntry>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const hydrateDrafts = (items: AttendanceRosterItem[]) => {
    const initialDrafts: Record<string, DraftAttendanceEntry> = {};
    for (const item of items) {
      initialDrafts[item.player_id] = {
        status: item.record?.status ?? null,
        absence_reason: item.record?.absence_reason ?? AbsenceReason.NONE,
        training_rating: item.record?.training_rating ?? null,
        notes: item.record?.notes ?? '',
      };
    }
    setDrafts(initialDrafts);
  };

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await apiRequest<{
        training: TrainingSessionWithDetails;
        roster: AttendanceRosterItem[];
        coverage: TrainingAttendanceCoverage;
        suggestions: Record<string, TrainingRatingSuggestion>;
        classifiedAbsent: string[];

      }>(`/api/trainings/${encodeURIComponent(trainingId)}/attendance`, {
        token,
        onUnauthorized: clearSession,
      });
      if ((linkedScope?.categoryId && res.training.category_id !== linkedScope.categoryId) ||
        (linkedScope?.seasonId && res.training.season_id !== linkedScope.seasonId)) {
        throw new Error(language === 'hr' ? 'Povezani trening više nije dostupan u odabranom opsegu.' :
          'The linked training is no longer available in the selected scope.');
      }
      setSuggestions(res.suggestions ?? {});
      setClassifiedAbsent(res.classifiedAbsent ?? []);
      setQuickSelection([]);
      setTraining(res.training);
      setRoster(res.roster);
      setCoverage(res.coverage);
      hydrateDrafts(res.roster);
    } catch (err) {
      setTraining(null);
      setRoster([]);
      setCoverage(null);
      setError(linkedScope && err instanceof ApiError && (err.status === 403 || err.status === 404)
        ? (language === 'hr' ? 'Povezani trening više nije dostupan.' : 'The linked training is no longer available.')
        : err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [trainingId, token, clearSession, t.common.errorGeneric, linkedScope, language]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails, refreshKey]);

  async function closeDiscipline() {
    setScoringTab(null);
    try {
      const result = await apiRequest<{ suggestions: Record<string, TrainingRatingSuggestion>; classifiedAbsent: string[] }>(
        `/api/trainings/${encodeURIComponent(trainingId)}/attendance`, { token, onUnauthorized: clearSession },
      );
      setSuggestions(result.suggestions);
      setClassifiedAbsent(result.classifiedAbsent);
      setQuickSelection((current) => current.filter((id) => !result.classifiedAbsent.includes(id)));
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  }

  const updatePlayerDraft = (playerId: string, patch: Partial<DraftAttendanceEntry>) => {
    setSuccessMessage(null);
    if (patch.status === AttendanceStatus.ABSENT || patch.status === AttendanceStatus.EXCUSED) {
      setQuickSelection((current) => current.filter((id) => id !== playerId));
    }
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

      let nextReason =
        patch.absence_reason !== undefined ? patch.absence_reason : current.absence_reason;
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
      recorded,
      present,
      late,
      excused,
      absent,
      rated,
      avgRating: rated > 0 ? Number((ratingSum / rated).toFixed(2)) : null,
    };
  }, [roster, drafts]);

  function canGrade(item: AttendanceRosterItem, draft = drafts[item.player_id]) {
    const status = draft?.status;
    const present = status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE;
    return present && training?.status !== TrainingStatus.CANCELLED &&
      (!classifiedAbsent.includes(item.player_id) || status !== item.record?.status);
  }

  const saveInProgress = useRef(false);
  const handleSave = async (markCompleted: boolean, selection?: string[]) => {
    if (!training || saveInProgress.current) return;
    const entries = roster
      .map((item) => {
        const d = drafts[item.player_id];
        if (!d || !d.status || (selection && (!selection.includes(item.player_id) || !canGrade(item, d)))) return null;
        const rating = selection ? d.training_rating ?? suggestions[item.player_id]?.rating : d.training_rating;
        return {
          player_id: item.player_id,
          status: d.status,
          absence_reason: d.absence_reason,
          training_rating: rating === item.record?.training_rating ? undefined : rating,
          notes: d.notes,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    if (entries.some((entry) => entry.training_rating != null && !isSportsRating(entry.training_rating))) {
      setError(t.matchEvents.evaluationHint);
      return;
    }

    if (entries.length === 0) return;

    saveInProgress.current = true;
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await apiRequest<{
        training: TrainingSessionWithDetails;
        roster: AttendanceRosterItem[];
        coverage: TrainingAttendanceCoverage;
      }>(`/api/trainings/${training.id}/attendance`, {
        method: 'POST',
        token,
        body: {
          entries,
          mark_completed: markCompleted,
        },
        onUnauthorized: clearSession,
      });

      setTraining(res.training);
      setRoster(res.roster);
      setCoverage(res.coverage);
      if (selection) {
        const savedIds = new Set(entries.map((entry) => entry.player_id));
        setDrafts((current) => {
          const updated = { ...current };
          for (const item of res.roster) {
            if (!savedIds.has(item.player_id) || !item.record) continue;
            const { status, absence_reason, training_rating, notes } = item.record;
            updated[item.player_id] = { status, absence_reason, training_rating, notes };
          }
          return updated;
        });
      } else {
        hydrateDrafts(res.roster);
      }
      setQuickSelection([]);

      setSuccessMessage(t.attendance.savedSuccess);
      onTrainingUpdated?.(res.training);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!training) return;
    setDeleting(true);
    setError(null);
    try {
      await apiRequest(`/api/trainings/${training.id}`, {
        method: 'DELETE',
        token,
        onUnauthorized: clearSession,
      });
      setDeleteConfirmOpen(false);
      onDeleted?.(training.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setDeleting(false);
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

  const getStatusTextClass = (status: TrainingStatus) => {
    switch (status) {
      case TrainingStatus.COMPLETED:
        return 'text-[#16A34A]';
      case TrainingStatus.SCHEDULED:
        return 'text-[#0B1D39]';
      case TrainingStatus.CANCELLED:
        return 'text-slate-500';
    }
  };

  const formattedCoaches = useMemo(() => {
    if (!training) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const c of training.category_coaches ?? []) {
      if (!seen.has(c.user_id)) {
        seen.add(c.user_id);
        names.push(`${c.first_name} ${c.last_name}`.trim());
      }
    }
    if (training.coach_id && training.coach_name && !seen.has(training.coach_id)) {
      names.push(training.coach_name);
    }
    return names;
  }, [training]);

  if (loading) {
    return (
      <div className="space-y-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel ?? t.trainings.backToList}</span>
          </button>
        )}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-4 w-48 bg-slate-200 rounded" />
          <div className="h-6 w-72 bg-slate-200 rounded" />
          <div className="h-4 w-64 bg-slate-100 rounded" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-12 bg-slate-100 rounded-lg" />
          <div className="h-12 bg-slate-100 rounded-lg" />
          <div className="h-12 bg-slate-100 rounded-lg" />
        </div>
      </div>
    );
  }

  if (error && !training) {
    return (
      <div className="space-y-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel ?? t.trainings.backToList}</span>
          </button>
        )}
        <div className="p-5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      </div>
    );
  }

  if (!training) return null;

  const isCancelled = training.status === TrainingStatus.CANCELLED;
  const weekday = formatWeekdayName(training.session_date, language);
  const dateLabel = formatCroatianDate(training.session_date);
  const durationText = formatDurationLabel(training.duration_minutes);

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      {(onBack || (canMutateTrainings && (onEditTraining || onDeleted))) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{backLabel ?? t.trainings.backToList}</span>
            </button>
          ) : (
            <div />
          )}

          {canMutateTrainings && (
            <div className="flex flex-wrap items-center gap-2">
              {onEditTraining && (
                <button
                  type="button"
                  onClick={() => onEditTraining(training)}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit2 className="w-4 h-4" />
                  <span>{t.common.edit}</span>
                </button>
              )}
              {onDeleted && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs sm:text-sm font-semibold text-red-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{t.trainings.deleteTraining}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {canRecord && <>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm" onClick={() => setScoringTab('discipline')}>{t.scoring.attendance}</button>
          <button type="button" className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm" onClick={() => setScoringTab('evaluations')}>{t.matchEvents.evaluations}</button>
        </div>
        {scoringTab === 'discipline' && <EventDisciplinePanel key={training.id} type="training" eventId={training.id} onClose={closeDiscipline} />}
        {scoringTab === 'evaluations' && <TrainingEvaluationEditor key={training.id} training={training}
          onClose={() => setScoringTab(null)} />}
      </>}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Training Details Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
              <span className={getStatusTextClass(training.status)}>
                {t.trainings.statuses[training.status]}
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-900">{training.category_name}</span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-500">{training.season_name}</span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-600">{t.trainings.focuses[training.focus_area]}</span>
            </div>

            <h3 className="text-lg sm:text-xl font-bold text-slate-900">{training.title}</h3>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs sm:text-sm text-slate-600 pt-1">
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  {dateLabel}
                  {weekday ? ` · ${weekday}` : ''}
                </span>
              </span>

              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  {training.start_time && training.end_time ? `${training.start_time} – ${training.end_time} (${durationText})` : t.trainings.focuses.unknown}
                </span>
              </span>

              {training.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{training.location}</span>
                </span>
              )}
            </div>

            {formattedCoaches.length > 0 && (
              <p className="text-xs text-slate-600 pt-1">
                <span className="font-semibold text-slate-700">{t.trainings.coaches}: </span>
                <span>{formattedCoaches.join(', ')}</span>
              </p>
            )}

            {training.notes && (
              <p className="text-xs sm:text-sm text-slate-600 pt-1.5 flex items-start gap-2">
                <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <span>{training.notes}</span>
              </p>
            )}
          </div>

          {/* Live Draft Summary */}
          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
            <div className="text-left lg:text-right font-mono tabular-nums">
              <p className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Users className="w-4 h-4 text-slate-400" />
                <span>
                  {
                    coverage?.expected != null ? `${t.trainings.recordedCount}: ${coverage.recorded}/${coverage.expected}` :
                      language === 'hr' ? 'Potrebno potvrditi sastav treninga' : 'Training roster needs confirmation'
                  }
                </span>
              </p>
              {coverage?.expected != null && coverage.expected !== roster.length && (
                <p className="text-xs text-slate-600 mt-1">
                  {language === 'hr' ? 'Pokrivenost se računa prema sastavu na datum treninga.' :
                    'Coverage uses the roster on the training date.'}
                </p>
              )}
              <p className="text-xs text-slate-500 mt-1">
                {t.attendance.statuses.present}: {draftStats.present} · {t.attendance.statuses.late}:{' '}
                {draftStats.late} · {t.attendance.statuses.excused}: {draftStats.excused} ·{' '}
                {t.attendance.statuses.absent}: {draftStats.absent}
              </p>
              {draftStats.avgRating !== null && (
                <p className="text-xs font-semibold text-[#16A34A] mt-0.5">
                  {t.attendance.avgTrainingRating}: {draftStats.avgRating.toFixed(2)}/10
                </p>
              )}
            </div>

            {!isCancelled && canRecord && roster.length > 0 && (
              <button
                type="button"
                onClick={handleMarkAllPresent}
                className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                {t.attendance.markAllPresent}
              </button>
            )}
          </div>
        </div>
      </div>

      {user && (user.role === UserRole.SCHOOL_ADMIN || user.role === UserRole.HEAD_COACH || user.role === UserRole.ASSISTANT_COACH) &&
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-semibold dark:border-slate-600"
            aria-expanded={rosterOpen} onClick={() => setRosterOpen(!rosterOpen)}>
            {language === 'hr' ? 'Sastav treninga' : 'Training roster'}
          </button>
          {rosterOpen && <TrainingRosterPanel key={trainingId} trainingId={trainingId} onSaved={() => void loadDetails()} />}
        </section>}

      {/* Attendance & Rating Section */}
      {isCancelled ? (
        <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-600">
          {t.trainings.cancelledAttendanceNotice}
        </div>
      ) : roster.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.attendance.noPlayersInRoster}
        </div>
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            {roster.map((item) => {
              const draft = drafts[item.player_id] ?? {
                status: null,
                absence_reason: AbsenceReason.NONE,
                training_rating: null,
                notes: '',
              };
              const isParticipated = canGrade(item, draft);
              const needsReason =
                draft.status === AttendanceStatus.ABSENT ||
                draft.status === AttendanceStatus.EXCUSED;
              const suggestion = suggestions[item.player_id];
              const isSelectedForRating = quickSelection.includes(item.player_id);
              const isSaved = item.record?.training_rating != null && item.record.training_rating === draft.training_rating;
              const changeRating = (rating: number | null) => updatePlayerDraft(item.player_id, { training_rating: rating });
              const reference = draft.training_rating ?? suggestion?.rating ?? 6;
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
                          data-draft-action aria-pressed={draft.status === st}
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
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-medium text-slate-700" htmlFor={`quick-rating-${item.player_id}`}>
                              {t.attendance.trainingRating}
                            </label>
                            <span className="text-xs text-slate-600">{isSaved ? t.periodic.savedRating :
                              draft.training_rating !== null ? t.periodic.pendingRating : t.attendance.notRated}</span>
                          </div>
                          <div className="mt-1 grid max-w-64 grid-cols-[44px_minmax(0,1fr)_44px] gap-1">
                            <button type="button" className={eventButton} disabled={!canRecord || reference <= 1}
                              aria-label={`− ${item.first_name} ${item.last_name}`} onClick={() => changeRating(Math.ceil(reference) - 1)}>−</button>
                            <input id={`quick-rating-${item.player_id}`} className={`${eventInput} text-center`} type="number"
                              inputMode="numeric" min={1} max={10} step={1} disabled={!canRecord} data-editable-workspace value={draft.training_rating ?? ''}
                              placeholder={suggestion ? String(suggestion.rating) : undefined}
                              onChange={(e) => changeRating(e.target.value === '' ? null : e.target.valueAsNumber)} />
                            <button type="button" className={eventButton} disabled={!canRecord || reference >= 10}
                              aria-label={`+ ${item.first_name} ${item.last_name}`} onClick={() => changeRating(Math.floor(reference) + 1)}>+</button>
                          </div>
                          {!isSaved && suggestion && <p className="mt-1 text-xs text-slate-600">
                            {t.periodic.suggestion} {suggestion.rating}/10 · {t.periodic.suggestionSources[suggestion.source]}
                            {!suggestion.hasBaseline && ` · ${t.periodic.noPriorBaseline}`}
                          </p>}
                          {canRecord && <div className="mt-1 flex flex-wrap items-center gap-2">
                            {suggestion && !isSaved && <button className={eventButton} type="button"
                              onClick={() => changeRating(suggestion.rating)}>{t.periodic.useSuggestion}</button>}
                            {!isSaved && (suggestion || isSportsRating(draft.training_rating)) && <label className="flex min-h-[44px] items-center gap-2 text-sm">
                              <input type="checkbox" checked={isSelectedForRating} disabled={saving}
                                onChange={(e) => setQuickSelection((current) => e.target.checked
                                  ? [...current, item.player_id] : current.filter((id) => id !== item.player_id))} />
                              {t.semester.select}
                            </label>}
                          </div>}
                        </div>
                      )}

                      {needsReason && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {t.attendance.absenceReason}
                          </label>
                          <select
                            disabled={!canRecord}
                            data-editable-workspace value={draft.absence_reason}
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
                          data-editable-workspace value={draft.notes}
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

          {canRecord && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">
              <button type="button" data-draft-action
                disabled={saving || !roster.some((item) => !item.record && !drafts[item.player_id]?.status)}
                onClick={() => {
                  setSuccessMessage(null);
                  setDrafts((current) => {
                    const next = { ...current };
                    for (const item of roster) {
                      if (item.record || next[item.player_id]?.status) continue;
                      next[item.player_id] = {
                        ...(next[item.player_id] ?? { absence_reason: AbsenceReason.NONE, training_rating: null, notes: '' }),
                        status: AttendanceStatus.PRESENT,
                      };
                    }
                    return next;
                  });
                }} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm disabled:opacity-50">
                {language === 'hr' ? 'Prazne označi prisutnima' : 'Mark blank entries present'}
              </button>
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
        </>
      )}

      {/* In-app Delete Confirmation Modal (no window.confirm) */}
      {canRecord && quickSelection.some((id) => roster.some((item) => item.player_id === id && canGrade(item))) &&
        <div className="flex flex-wrap gap-2">
          <button type="button" className={eventButton} disabled={saving} onClick={() => handleSave(false, quickSelection)}>
            {t.semester.confirmSelected} ({roster.filter((item) => quickSelection.includes(item.player_id) && canGrade(item)).length})
          </button>
          <button type="button" className={eventButton} onClick={() => setQuickSelection([])}>{t.common.cancel}</button>
        </div>}
      {deleteConfirmOpen && (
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
                  {training.title} · {dateLabel}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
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
