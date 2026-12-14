import { getTodayInZagreb } from '../shared/training-dates.ts';
import type { TrainingRosterDetails, TrainingRosterRevision } from '../shared/training-roster.ts';
import type { PublicUser, TrainingSession } from '../shared/types.ts';
import { attendanceCoverageForRecords } from './training-attendance-coverage.ts';
import { attendanceStatus } from './analytics.ts';
import { RepositoryError, type AcademyRepository } from './db/repository.ts';

export const canConfirmTrainingRoster = (user: Pick<PublicUser, 'role' | 'id'>) =>
  user.role === 'SCHOOL_ADMIN' || user.role === 'HEAD_COACH';

export async function trainingRosterDetails(repo: AcademyRepository, training: TrainingSession, user: Pick<PublicUser, 'role' | 'id'>): Promise<TrainingRosterDetails> {
  const assigned = user.role === 'HEAD_COACH' || user.role === 'ASSISTANT_COACH'
    ? await repo.getAssignedCategoryIdsForCoach(user.id, training.school_id) : null;
  const [revisions, membership, data, evidence, discipline, available] = await Promise.all([
    repo.listTrainingRosterRevisions(training), repo.getTrainingAttendanceMembership(training), repo.getTrainingAttendance(training.id),
    repo.trainingRosterEvidence(training), repo.listEventDiscipline(training.school_id, { eventId: training.id }),
    repo.listPlayers(training.school_id, { assignedCatIds: assigned }),
  ]);
  const confirmed = revisions[0] ?? null;
  const canConfirm = canConfirmTrainingRoster(user) && training.status !== 'cancelled';
  const date = training.session_date;
  const historical = new Set(membership.history.filter((row) => row.valid_from <= date && (!row.valid_to || date < row.valid_to))
    .map((row) => row.player_id));
  const eligible = new Set(membership.players.filter((player) => historical.has(player.id) && player.joined_date <= date)
    .map((player) => player.id));
  const historicalTraining = date < getTodayInZagreb();
  const suggested = membership.players.filter((player) => eligible.has(player.id) &&
    (historicalTraining || player.status === 'active' || player.status === 'injured')).map((player) => player.id);
  const known = new Set(evidence);
  const records = (data?.roster ?? []).flatMap(({ record }) => record ? [record] : []);
  const outcomes = new Map(discipline.filter((row) => row.event_type === 'training' && row.category_id === training.category_id &&
    row.season_id === training.season_id).map((row) => [row.player_id, row]));
  const attendance = new Map(records.filter((row) => row.category_id === training.category_id && row.season_id === training.season_id)
    .map((row) => [row.player_id, row]));
  const candidates = new Map<string, { name: string; category: string; selectable: boolean }>();
  for (const player of available) {
    if (!canConfirm && !historical.has(player.id) && !known.has(player.id) && !confirmed?.playerIds.includes(player.id)) continue;
    candidates.set(player.id, {
      name: `${player.first_name} ${player.last_name}`, category: player.category_name, selectable: canConfirm,
    });
  }
  const retained = new Set(confirmed?.playerIds);
  for (const player of data?.roster ?? []) {
    if (!candidates.has(player.player_id)) candidates.set(player.player_id, {
      name: `${player.first_name} ${player.last_name}`, category: '', selectable: canConfirm && retained.has(player.player_id),
    });
  }
  for (const id of new Set([...known, ...historical, ...retained])) {
    if (!candidates.has(id)) candidates.set(id, { name: '', category: '', selectable: canConfirm && retained.has(id) });
  }
  return {
    canConfirm, confirmed: confirmed && !canConfirmTrainingRoster(user) ? { ...confirmed, reason: null, confirmedBy: '' } : confirmed,
    history: canConfirmTrainingRoster(user) ? revisions : [],
    suggestedIds: suggested.filter((id) => !canConfirm || candidates.get(id)?.selectable),
    coverage: attendanceCoverageForRecords({ ...training, confirmed_roster: confirmed?.playerIds }, membership, records, discipline),
    candidates: [...candidates.entries()].map(([id, candidate]) => ({
      id, ...candidate, historical: eligible.has(id), hasEvidence: known.has(id),
      recorded: attendanceStatus(attendance.get(id), outcomes.get(id)) !== 'unknown',
    })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  };
}

export async function confirmTrainingRoster(repo: AcademyRepository, training: TrainingSession, user: Pick<PublicUser, 'role' | 'id'>, body: unknown) {
  if (!canConfirmTrainingRoster(user)) throw new RepositoryError(403, 'Only school administrators and assigned head coaches can confirm rosters');
  if (training.status === 'cancelled') throw new RepositoryError(409, 'A cancelled training cannot be confirmed');
  const { version, playerIds, reason } = (body ?? {}) as Record<string, unknown>;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 ||
      !Array.isArray(playerIds) || playerIds.length > 500 || playerIds.length !== new Set(playerIds).size ||
      playerIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      (version > 0 && (typeof reason !== 'string' || !reason.trim())) ||
      (reason !== undefined && (typeof reason !== 'string' || reason.length > 1000))) {
    throw new RepositoryError(400, 'Invalid roster, revision or change reason');
  }
  const [current] = await repo.listTrainingRosterRevisions(training);
  if ((current?.version ?? 0) !== version) throw new RepositoryError(409, 'Roster changed; reload before confirming');
  const assigned = user.role === 'HEAD_COACH' ? await repo.getAssignedCategoryIdsForCoach(user.id, training.school_id) : null;
  if (assigned && !assigned.has(training.category_id)) throw new RepositoryError(403, 'Training category is outside your assignments');
  const retained = new Set(current?.playerIds);
  const additions = playerIds.filter((id) => !retained.has(id));
  if (additions.length) {
    const allowed = new Set((await repo.listPlayers(training.school_id, { assignedCatIds: assigned })).map((player) => player.id));
    if (additions.some((id) => !allowed.has(id))) {
      throw new RepositoryError(403, 'A selected player is outside your school or assigned categories');
    }
  }
  const revision: TrainingRosterRevision = { version: version + 1, playerIds: [...playerIds].sort(),
    confirmedBy: user.id, confirmedAt: new Date().toISOString(), reason: typeof reason === 'string' ? reason.trim() || null : null };
  await repo.saveTrainingRoster(training, revision);
  return revision;
}
