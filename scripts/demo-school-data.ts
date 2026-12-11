import { createHash } from 'node:crypto';
import { getTodayInZagreb } from '../src/shared/training-dates.ts';
import { computeSportsScores } from '../src/shared/scoring.ts';

export const schoolId = 'c5ca9eb5-82f8-55cb-a15e-711d84094bd6';
export const schoolName = 'NK Demo – demonstracijska škola';
export const seed = 20261211;
export const seasonStart = '2026-08-01';
export const seasonEnd = '2027-07-31';
const autumnEnd = '2026-11-30';

type Value = string | number | boolean | null | string[];
export type DemoRow = Record<string, Value>;
export type Manifest = Record<string, DemoRow[]>;

function scopedId(schoolId: string, key: string) {
  const hex = createHash('sha256').update(`${schoolId}/${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const accounts = [
  ['admin', 'Tena', 'Ogledna', 'SCHOOL_ADMIN'],
  ['trener', 'Niko', 'Vježbarić', 'HEAD_COACH'],
  ['pomocnik', 'Lara', 'Vježbarić', 'ASSISTANT_COACH'],
  ['roditelj1', 'Iva', 'Loptarić', 'PARENT'],
  ['roditelj2', 'Ivan', 'Igralić', 'PARENT'],
].map(([key, firstName, lastName, role]) => ({
  id: scopedId(schoolId, `user/${key}`), email: `nk-demo-2026-${key}@example.com`, firstName, lastName, role,
}));

export const zagrebDate = getTodayInZagreb;

function shift(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const names = [
  'Tin Loptarić', 'Ema Igralić', 'Leon Vratarin', 'Jan Travnić', 'Mia Prečković',
  'Lovro Dodarić', 'Noa Kopačkić', 'Luka Zicerin', 'Lana Pogotkić', 'Jakov Terenski',
  'Vid Mrežarić', 'Roko Brzović', 'Una Udarčić', 'Matej Zaletin', 'Fran Krilarić',
  'Petar Obranić', 'Karlo Presrečić', 'Filip Primarić', 'Teo Povratin', 'Nina Kornerić',
];
const focuses = [
  ['technical', 'Prvi dodir i vođenje lopte', 'Primanje lopte u kretanju i vođenje slabijom nogom.'],
  ['tactical', 'Izlazak iz pritiska', 'Otvaranje linija dodavanja u igri 4 na 4.'],
  ['conditioning', 'Brzina reakcije', 'Kratke dionice i promjene smjera uz oporavak.'],
  ['match_prep', 'Priprema za utakmicu', 'Završnica i brza reakcija na izgubljenu loptu.'],
  ['recovery', 'Oporavak i koordinacija', 'Lagano kretanje, ravnoteža i rad u parovima.'],
];
const opponents = ['NK Srebrni Žir', 'NK Modri Bor', 'NK Jantarni Gaj', 'NK Crveni Izvor', 'NK Zeleni Kamen'];

export function makeManifest(
  today: string,
  authIds: Readonly<Record<string, string>> = {},
  identity?: { schoolId: string; userIds: Readonly<Record<string, string>> },
): Manifest {
  const targetSchool = identity?.schoolId ?? schoolId;
  const id = (key: string) => scopedId(targetSchool, key);
  const targetAccounts = accounts.map(account => ({ ...account, id: identity?.userIds[account.email] ?? account.id }));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || shift(today, 0) !== today ||
      today <= autumnEnd || shift(today, 4) > seasonEnd) {
    throw new Error('Operativni datum mora biti nakon 30.11.2026. i barem četiri dana prije kraja sezone.');
  }
  let state = seed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  const manifest: Manifest = {};
  function add(table: string, row: DemoRow) {
    (manifest[table] ??= []).push(row);
  }
  const season = id('season');
  const category = id('category');
  const scope = { school_id: targetSchool, category_id: category, season_id: season };
  const coach = targetAccounts[1].id;
  add('schools', { id: targetSchool, name: schoolName, short_name: 'NK Demo', is_demo: true });
  for (const account of targetAccounts) {
    add('users', {
      id: account.id, school_id: targetSchool, first_name: account.firstName, last_name: account.lastName,
      email: account.email, role: account.role, is_demo: true, auth_user_id: authIds[account.email] ?? null,
    });
  }
  add('seasons', { id: season, school_id: targetSchool, name: '2026/2027', start_date: seasonStart, end_date: seasonEnd, is_current: true });
  add('categories', { id: category, school_id: targetSchool, season_id: season, name: 'U11', age_group: 'U11' });
  add('season_semesters', { school_id: targetSchool, season_id: season, kind: 'autumn', start_date: seasonStart, end_date: autumnEnd });
  add('category_evaluation_frequency', { ...scope, frequency: 'monthly' });
  for (const account of targetAccounts.slice(1, 3)) {
    add('coach_category_assignments', { id: id(`assignment/${account.id}`), school_id: targetSchool, category_id: category,
      user_id: account.id, assignment_role: account.role });
  }
  const players = names.map((name, index) => {
    const player = id(`player/${index}`);
    const [first, last] = name.split(' ');
    const position = index % 10 === 0 ? 'GK' : ['DF', 'MF', 'FW'][index % 3];
    add('players', { id: player, school_id: targetSchool, category_id: category, first_name: first, last_name: last,
      date_of_birth: shift('2016-01-03', index * 17), gender: [1, 4, 8, 12, 19].includes(index) ? 'F' : 'M',
      position, dominant_foot: index % 4 === 0 ? 'left' : 'right', joined_date: seasonStart, status: 'active', is_demo: true });
    add('player_category_history', { ...scope, id: id(`history/${index}`), player_id: player, valid_from: seasonStart });
    if (index < 2) add('parent_player_links', { id: id(`parent/${index}`), school_id: targetSchool,
      player_id: player, parent_user_id: targetAccounts[index + 3].id });
    const focus = ['technical', 'tactical', 'physical', 'mental'][index % 4];
    add('development_plans', { ...scope, id: id(`goal/${index}`), player_id: player, created_by_user_id: coach,
      title: ['Prvi dodir pod pritiskom', 'Otvaranje bez lopte', 'Ravnoteža pri promjeni smjera', 'Dogovor sa suigračima'][index % 4],
      focus_area: focus, target_date: index === 0 ? shift(today, -3)
        : index === 1 ? shift(today, 3) : shift('2026-09-11', 4 * index),
      status: index < 2 ? 'active' : index % 3 === 0 ? 'achieved' : 'paused',
      progress_percent: index >= 2 && index % 3 === 0 ? 100 : 35 + (index * 7) % 55,
      coach_feedback: 'Ponoviti vježbu u igri na malom prostoru i usporediti sljedeća tri pokušaja.',
      goal_description: 'Primijeniti dogovoreni zadatak u tri uzastopne situacije na treningu.',
      action_steps: 'Kratka vježba u paru, primjena u igri i razgovor na kraju treninga.', is_demo: true });
    return { player, index, position };
  });
  const form = (index: number, progress: number) => index < 4 ? 7.5 + progress
    : index < 9 ? 5.7 + 3 * progress : index < 14 ? 6.4 + 0.3 * progress
      : index < 16 ? 7.7 + 0.4 * progress : index < 18 ? 5.4 + progress
        : index === 18 ? (progress < 0.35 ? 6.7 : 5 + progress * 2) : 7.6 - progress * 3;
  const rating = (score: number) => Math.min(10, Math.max(1, Math.round(score)));
  function evaluation(player: string, event: Record<string, string>, date: string, scores: [number, number, number, number]) {
    const [technical_rating, tactical_rating, physical_rating, mental_rating] = scores;
    const computed = computeSportsScores(...scores, []);
    add('player_evaluations', { ...scope, training_id: null, match_id: null, tournament_id: null, ...event, id: id(`eval/${Object.values(event)[0]}/${player}`),
      player_id: player, evaluator_user_id: coach, evaluation_date: date, period_label: date,
      rating_scale: 10, technical_rating, tactical_rating, physical_rating, mental_rating,
      base_rating: computed.base_rating, comment_adjustment: computed.comment_adjustment, overall_rating: computed.overall_rating,
      notes: 'Zabilježena primjena dogovorenih zadataka i suradnja u igri.', is_demo: true });
  }
  function training(index: number, date: string, completed: boolean) {
    const trainingId = id(`training/${index}`);
    const [focus, title, notes] = focuses[index % focuses.length];
    const end = ['18:00', '18:15', '18:30'][index % 3];
    add('training_sessions', { ...scope, id: trainingId, coach_id: coach, title, session_date: date, start_time: '17:00',
      end_time: end, location: index % 3 ? 'Igralište Javor' : 'Dvorana Srebrni bor',
      focus_area: focus, status: completed ? 'completed' : 'scheduled', notes, is_demo: true });
    if (!completed) return;
    add('training_roster_revisions', { ...scope, training_id: trainingId, version: 1, confirmed_by: coach, confirmed_at: `${date}T13:00:00Z` });
    for (const { player, index: playerIndex } of players) {
      add('training_roster_members', { school_id: targetSchool, training_id: trainingId, version: 1, player_id: player });
      if (index === 47 && playerIndex >= 17) continue;
      const injured = playerIndex === 18 && index >= 16 && index <= 25;
      const roll = random();
      const attendance = playerIndex < 4 ? 0.98 : playerIndex >= 14 && playerIndex < 16 ? 0.73 : 0.91;
      const status = index === 0 || (index === 49 && playerIndex < 3) ? 'present' : injured ? 'excused'
        : roll > attendance ? (random() < 0.7 ? 'excused' : 'absent')
          : roll < 0.07 ? 'late' : 'present';
      const sporting = status === 'present' || status === 'late';
      const score = sporting && !(index === 49 && playerIndex < 3)
        ? index === 0 ? 6 : rating(form(playerIndex, index / 50) + random() * 2 - 1) : null;
      const excusedLate = status === 'late' && playerIndex % 3 === 0;
      add('attendance_records', { ...scope, id: id(`attendance/${index}/${playerIndex}`), training_session_id: trainingId,
        player_id: player, recorded_by_user_id: coach, status, absence_reason: status === 'excused' ? injured ? 'injury' : 'school_obligations' : 'none',
        training_rating: index === 0 ? null : score, rating_scale: 10 });
      add('event_discipline', { ...scope, event_type: 'training', event_id: trainingId, event_date: date, player_id: player,
        expected: true, status: status === 'present' ? 'on_time' : status === 'late' ? excusedLate ? 'late_excused' : 'late_unexcused'
          : status === 'excused' ? 'absent_excused' : 'absent_unexcused',
        late_minutes: status === 'late' ? 3 + playerIndex % 8 : null, changed_by: coach,
        reason: injured ? 'Oporavak nakon ozljede' : '', reason_code: status === 'excused' ? injured ? 'injury' : 'approved' : null,
        rules_pinned: true });
      if (index === 0) evaluation(player, { training_id: trainingId }, date, [6, 6, 6, 6]);
    }
  }
  for (let week = 0; week < 17; week++) {
    for (let day = 0; day < 3; day++) training(week * 3 + day, shift('2026-08-03', 7 * week + 2 * day), true);
  }
  training(51, shift(today, -1), false);
  training(52, shift(today, 1), false);
  training(53, shift(today, 4), false);
  const periods = [['2026-08-01', '2026-08-31'], ['2026-09-01', '2026-09-30'],
    ['2026-10-01', '2026-10-31'], ['2026-11-01', autumnEnd], [seasonStart, autumnEnd]];
  for (const { player, index } of players) {
    periods.forEach(([start, end], month) => {
      const current = form(index, (month + 1) / 5);
      add('periodic_player_evaluations', { ...scope, id: id(`period/${index}/${month}`), semester_kind: 'autumn',
        kind: month === 4 ? 'final' : 'periodic', player_id: player, evaluator_user_id: coach,
        period_start: start, period_end: end, evaluation_date: end,
        technical_rating: rating(current + (index % 3 - 1) * 0.5), tactical_rating: rating(current - 0.3),
        physical_rating: rating(current + (index % 2 - 0.5)), mental_rating: rating(current + 0.35),
        notes: index === 18 && month === 1 ? 'Smanjeno opterećenje zbog ozljede. Povratak kroz kratke vježbe s loptom.'
          : index === 19 && month >= 2 ? 'U završnici vježbi pada preciznost. Uvesti kraće serije i pratiti kvalitetu dodavanja.'
            : month === 4 ? 'Završna procjena nakon jesenskog ciklusa.'
              : ['Pratiti prvi dodir pri okretu.', 'Nastaviti s otvaranjem linija dodavanja.',
                'Raditi na ravnoteži nakon promjene smjera.', 'U igri otvoreno tražiti loptu i pomoći suigračima.'][index % 4] });
    });
  }
  function lineup(week: number) {
    const progress = week / 16;
    const ranked = players.filter(({ index }) => !(index === 18 && week >= 6 && week <= 9))
      .map(entry => ({ ...entry, selection: form(entry.index, progress) + random() * 3 + (entry.position === 'GK' ? 2 : 0) }))
            .sort((a, b) => b.selection - a.selection);
    const keeper = ranked.find(entry => entry.position === 'GK')!;
    const outfield = ranked.filter(entry => entry.position !== 'GK');
    return [keeper, ...outfield.slice(0, 12), ...ranked.filter(entry => entry.position === 'GK' && entry !== keeper)];

  }
  function match(key: string, date: string, week: number, goals: number, conceded: number, invited: ReturnType<typeof lineup>,
    tournament?: { id: string; stage: string; hour: string }) {
    const matchId = id(`match/${key}`);
    const duration = tournament ? 30 : 60;
    const home = week % 2 === 0;
    add('matches', { ...scope, id: matchId, coach_id: coach, opponent: opponents[week % opponents.length],
      match_date: date, kickoff_time: tournament?.hour ?? '10:00', location: home ? 'Igralište Javor' : 'Igralište Breza',
      is_home: home, status: 'completed', goals_for: goals, goals_against: conceded, duration_minutes: duration,
      tournament_id: tournament?.id ?? null, stage: tournament?.stage ?? null, competition_type: tournament ? null : 'league', is_demo: true });
    const scorers = invited.slice(0, 4).filter(entry => entry.position !== 'GK');
    for (const [slot, entry] of invited.entries()) {
      // Four starters stay on, three starters share their positions with three substitutes (7v7).
      const minutes = slot < 4 ? duration : slot < 7 ? duration * 2 / 3 : slot < 10 ? duration / 3 : 0;
      const scored = Array.from({ length: goals }, (_, goal) => scorers[(goal + week) % scorers.length].player);
      const assisted = Array.from({ length: Math.max(0, goals - 1) }, (_, goal) => scorers[(goal + week + 1) % scorers.length].player);
      add('match_appearances', { ...scope, id: id(`appearance/${key}/${entry.index}`), match_id: matchId,
        player_id: entry.player, played: minutes > 0, started: slot < 7, minutes_played: minutes,
        goals: scored.filter(player => player === entry.player).length,
        assists: assisted.filter(player => player === entry.player).length, recorded_by_user_id: coach });
      if (!tournament) add('event_discipline', { ...scope, event_type: 'match', event_id: matchId,
        event_date: date, player_id: entry.player, expected: true, status: 'on_time',
        late_minutes: null, reason_code: null, changed_by: coach, reason: '', rules_pinned: true });
      if (!tournament && minutes) {
        const value = form(entry.index, week / 16);
        evaluation(entry.player, { match_id: matchId }, date, [rating(value + 0.3), rating(value),
          rating(value - 0.2), rating(value + random() - 0.5)]);
      }
    }
  }
  for (let week = 0; week < 17; week++) {
    match(`league/${week}`, shift('2026-08-08', week * 7), week, [3, 2, 1, 4, 0][week % 5],
      [1, 2, 3, 2, 1][week % 5], lineup(week));
  }
  for (const [index, first, last, placement] of [
    [0, '2026-09-13', '2026-09-13', 1], [1, '2026-10-25', '2026-10-26', 3],
  ] as const) {
    const tournamentId = id(`tournament/${index}`);
    add('tournaments', { ...scope, id: tournamentId, name: index ? 'Dani jantarne lopte' : 'Kup srebrnog žira',
      start_date: first, end_date: last, participant_count: 8, duration_minutes: 30, placement, status: 'completed',
      location: 'Sportski park Javor', organizer: 'Škola nogometa Srebrni Žir' });
    const invited = lineup(index ? 12 : 5);
    for (const entry of invited) {
      add('tournament_players', { ...scope, tournament_id: tournamentId, player_id: entry.player });
      add('event_discipline', { ...scope, event_type: 'tournament', event_id: tournamentId, event_date: first,
        player_id: entry.player, expected: true, status: 'on_time', late_minutes: null, reason_code: null, reason: '', changed_by: coach, rules_pinned: true });
    }
    const stages = index ? ['group', 'group', 'semifinal', 'third_place'] : ['group', 'semifinal', 'final'];
    stages.forEach((stage, slot) => match(`cup/${index}/${slot}`, index && slot >= 2 ? last : first, 5 + slot,
      index && slot === 2 ? 1 : 3, index && slot === 2 ? 2 : 1, invited,
      { id: tournamentId, stage, hour: ['10:00', '12:00', '14:00', '16:00'][slot] }));
    for (const entry of invited.slice(0, 10)) {
      const value = rating(form(entry.index, index ? 0.75 : 0.33));
      evaluation(entry.player, { tournament_id: tournamentId }, last, [value, value, value, value]);
    }
  }
  add('matches', { ...scope, id: id('match/future'), coach_id: coach, opponent: opponents[0], match_date: shift(today, 3),
    kickoff_time: '10:00', location: 'Igralište Javor', is_home: true, status: 'scheduled', competition_type: 'friendly',
    goals_for: null, goals_against: null, tournament_id: null, stage: null,
    duration_minutes: 60, is_demo: true });
  manifest.semester_baselines = manifest.player_evaluations.filter(row => row.training_id).map(row => ({
    ...scope, kind: 'autumn', player_id: row.player_id, training_id: row.training_id,
    evaluation_id: row.id, training_date: row.evaluation_date, technical_rating: 6, tactical_rating: 6,
    physical_rating: 6, mental_rating: 6, overall_rating: 6, sport_adjustment: row.comment_adjustment, history: [],
  }));
  return manifest;
}
