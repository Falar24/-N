import type { TrainingAttendanceCoverage } from '../shared/dashboard.ts';
import type { EventDiscipline } from '../shared/scoring.ts';
import { AttendanceStatus, PlayerStatus, type AttendanceRecord, type Player, type PlayerCategoryHistory, type TrainingSession } from '../shared/types.ts';


type Scope = Pick<TrainingSession, 'school_id' | 'category_id' | 'season_id' | 'session_date' | 'confirmed_roster'>;
export interface AttendanceMembership {
  players: Pick<Player, 'id' | 'category_id' | 'joined_date' | 'status'>[];
  history: Pick<PlayerCategoryHistory, 'school_id' | 'category_id' | 'season_id' | 'player_id' | 'valid_from' | 'valid_to'>[];
}

export function trainingAttendanceMembers(training: Scope, membership: AttendanceMembership): ReadonlySet<string> | null {
  const members = new Set<string>();
  const futureMembers = new Set<string>();
  for (const row of membership.history) {
    if (row.school_id !== training.school_id || row.category_id !== training.category_id || row.season_id !== training.season_id) continue;
    if (row.valid_from > training.session_date) futureMembers.add(row.player_id);
    // Category changes close the old interval on the effective date of the new one.
    else if (!row.valid_to || training.session_date < row.valid_to) members.add(row.player_id);
  }

  let unreliable = false;
  const eligible = new Set<string>();
  for (const player of membership.players) {
    if (player.joined_date > training.session_date) continue;
    if (members.has(player.id)) {
      eligible.add(player.id);
    } else if (player.category_id === training.category_id &&
      (player.status === PlayerStatus.ACTIVE || player.status === PlayerStatus.INJURED) &&
      !futureMembers.has(player.id)) {
      unreliable = true;
    }
  }

  return unreliable || !members.size || eligible.size !== members.size ? null : eligible;
}

export function trainingAttendanceCoverage(members: ReadonlySet<string> | null,
  observed: ReadonlySet<string>, excluded: ReadonlySet<string>, confirmed = false): TrainingAttendanceCoverage {
  if (confirmed && members) {
    const recorded = [...members].filter((id) => observed.has(id)).length;
    return { expected: members.size, recorded, outside: observed.size - recorded };
  }
  if (!members || [...observed].some((id) => !members.has(id))) return { expected: null, recorded: observed.size };
  const expected = [...members].filter((id) => !excluded.has(id));
  return { expected: expected.length, recorded: expected.filter((id) => observed.has(id)).length };
}

export function attendanceCoverageForRecords(
  training: Scope & { id: string }, membership: AttendanceMembership, records: AttendanceRecord[], discipline: EventDiscipline[],
) {
  const matches = (row: Pick<Scope, 'school_id' | 'category_id' | 'season_id'>) =>
    row.school_id === training.school_id && row.category_id === training.category_id && row.season_id === training.season_id;
  const attendance = new Map(records.filter((row) => row.training_session_id === training.id && matches(row))
    .map((row) => [row.player_id, row]));
  const outcomes = new Map(discipline.filter((row) => row.event_type === 'training' && row.event_id === training.id && matches(row))
    .map((row) => [row.player_id, row]));
  const observed = new Set([...new Set([...attendance.keys(), ...outcomes.keys()])]
    .filter((id) => attendanceStatus(attendance.get(id), outcomes.get(id)) !== 'unknown'));
  const excluded = new Set([...outcomes.values()].filter((row) => !row.expected).map((row) => row.player_id));
  return trainingAttendanceCoverage(training.confirmed_roster ? new Set(training.confirmed_roster) :
    trainingAttendanceMembers(training, membership), observed, excluded, !!training.confirmed_roster);
}

export function attendanceStatus(record?: Pick<AttendanceRecord, 'status'>, discipline?: Pick<EventDiscipline, 'status'>) {
  switch (discipline?.status) {
    case 'on_time': return 'present';
    case 'late_excused':
    case 'late_unexcused': return 'late';
    case 'absent_excused': return 'excused';
    case 'absent_unexcused': return 'unexcused';
  }
  switch (record?.status) {
    case AttendanceStatus.PRESENT: return 'present';
    case AttendanceStatus.LATE: return 'late';
    case AttendanceStatus.EXCUSED: return 'excused';
    case AttendanceStatus.ABSENT: return 'unclassified';
    default: return 'unknown';
  }
}
