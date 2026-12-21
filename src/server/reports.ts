import { formatMeasure } from '../shared/analytics-format.ts';
import { createHash } from 'node:crypto';
import type { AnalyticsScope } from '../shared/analytics.ts';
import { sanitizeCsvCell } from '../shared/csv.ts';
import type { ReportDocument, ReportSection } from '../shared/reports.ts';
import { ZAGREB_TIMEZONE } from '../shared/training-dates.ts';
import { ReportType, type AnalyticsOverview, type School, type Season, type ReportPreview } from '../shared/types.ts';
import type { AcademyRepository } from './db/repository.ts';

interface ReportRequest extends AnalyticsScope {
  type: ReportType;
  language: 'hr' | 'en';
  periodLabel?: string;
  numericCells?: boolean;
}

export async function buildReportDocument(repo: AcademyRepository, schoolId: string, request: ReportRequest, snapshot?: [School | null, AnalyticsOverview, Season | null]): Promise<ReportDocument> {
  const { type, language, categoryId, seasonId, dateFrom, dateTo, periodLabel } = request;
  const [school, analytics, chosenSeason] = snapshot ?? await Promise.all([
    repo.getSchoolById(schoolId),
    repo.getAnalyticsOverview(schoolId, { ...request, reportFacts: true }),
    seasonId ? repo.getSeasonById(seasonId) : null,
  ]);
  const { details } = analytics;
  const players = details.reportPlayers ?? [];
  const l = (hr: string, en: string) => language === 'hr' ? hr : en;
  const identity = [l('Igrač', 'Player'), l('Kategorija', 'Category'), l('Sezona', 'Season')];
  const cells = (values: (string | number | null)[]) => values.map((value) => value ?? '—');
  const percent = (value: number | null) => request.numericCells ? value
    : formatMeasure(value, language, '%').replace(/\s+%$/, '%');
  const score = (value: number | null, unit = '') => request.numericCells || value === null
    ? value : `${value.toFixed(2)}${unit}`;
  const name = (player: typeof players[number]) => [player.name, player.category, player.season];
  const section = (id: string, title: string, columns: string[], rows: ReportPreview['rows'], recordCount = rows.length): ReportSection =>
    ({ id, title, columns, rows, recordCount });
  const assessmentLabels = {
    general: l('Opća', 'General'), baseline: l('Početna', 'Baseline'), training: l('Trening', 'Training'),
    match: l('Utakmica', 'Match'), tournament: l('Turnir', 'Tournament'), periodic: l('Periodična', 'Periodic'),
    final: l('Završna', 'Final'), extraordinary: l('Izvanredna', 'Extraordinary'),
  };
  const quality = details.attendance_quality;
  let sections: ReportSection[];
  switch (type) {
    case ReportType.ATTENDANCE:
      sections = [{
        ...section('attendance', l('Prisutnost', 'Attendance'), [...identity, l('Evidencija', 'Records'), l('Prisutan', 'Present'),
          l('Kasni', 'Late'), l('Opravdano', 'Excused'), l('Odsutan', 'Absent'), l('Prisutnost %', 'Attendance %'),
          l('Pros. ocjena treninga', 'Avg Training Rating'), l('Neopravdano', 'Unexcused'), l('Neklasificirano', 'Unclassified'),
          l('Nepoznato', 'Unknown'), l('Broj ocjena', 'Ratings'), l('Očekivano', 'Expected'), l('Pokrivenost %', 'Coverage %')],
        players.map((player) => {
          const a = player.attendance;
          return cells([...name(player), a.known, a.present, a.late, a.excused, a.absent + a.unclassified, percent(a.rate),
            score(a.sport, '/10'), a.absent, a.unclassified, a.unknown, a.rated, a.expected, percent(a.coverage)]);
        }), quality.known),
        denominator: quality.explicitly_expected,
        coverage: quality.explicit_coverage,
        methodology: l('Prisutnost se računa iz poznatih ishoda održanih treninga. Pokrivenost koristi potvrđeni ili pouzdano rekonstruirani očekivani sastav.',
          'Attendance uses known outcomes from completed sessions. Coverage uses the confirmed or reliably reconstructed expected roster.'),
      }];
      break;
    case ReportType.PERFORMANCE:
      sections = [section('performance', l('Izvedba', 'Performance'), [...identity, l('Broj ocjena', 'Evaluations'),
        l('Tehnika', 'Technical'), l('Taktika', 'Tactical'), l('Fizika', 'Physical'), l('Mentalno', 'Mental'),
        l('Osnovna', 'Base'), l('Korekcija', 'Adjustment'), l('Ukupno', 'Overall'), l('Pohvale', 'Praises'), l('Opomene', 'Warnings'),
        l('Aktivni planovi', 'Active Plans'), l('Ostvareni planovi', 'Achieved Plans'), l('Izvor ocjene', 'Assessment source')],
      players.flatMap((player) => {
        if (!player.evaluations.length) return [cells([...name(player), 0, ...Array<null>(9).fill(null), player.activePlans, player.achievedPlans, null])];
        return player.evaluations.map((evaluation, index) => cells([...name(player), evaluation.count, ...evaluation.ratings,
          evaluation.base, evaluation.adjustment, evaluation.overall, evaluation.positive, evaluation.negative,
          index === 0 ? player.activePlans : null, index === 0 ? player.achievedPlans : null, assessmentLabels[evaluation.source]]));
      }), details.evaluations.length),
      section('progress', l('Napredak po polusezoni', 'Progress by sporting half-season'),
        [l('Kategorija', 'Category'), l('Sezona', 'Season'), l('Polusezona', 'Half-season'), l('Izvor', 'Source'),
          l('Usporedivi igrači', 'Comparable players'), l('Zapisi', 'Records'), l('Prosječna promjena', 'Average change')],
        details.progress.map((item) => {
          const category = analytics.category_breakdown.find((row) => row.category_id === item.category_id);
          return cells([category?.category_name ?? null, category?.season_name ?? null, item.semester === 'autumn' ? l('Jesenska', 'Autumn') : l('Proljetna', 'Spring'),
            assessmentLabels[item.source], item.players, item.evaluations, item.average_ability_change]);
        }))];
      break;
    case ReportType.MATCHES: {
      const matchSection = (index: number, id: string, title: string) => section(id, title, [...identity,
        l('Nastupi', 'Appearances'), l('Početnih 11', 'Starts'), l('Minute', 'Minutes'), l('Golovi', 'Goals'),
        l('Asistencije', 'Assists'), l('Žuti', 'Yellow'), l('Crveni', 'Red'), l('Poznata minutaža', 'Known minutes'),
        l('Poznati golovi', 'Known goals'), l('Poznate asistencije', 'Known assists'), l('Redovni nastupi', 'Regular appearances'),
        l('Turnirski nastupi', 'Tournament appearances')], players.filter(player => index !== 2 || player.matches[index].appearances > 0).map((player) => {
        const m = player.matches[index];
        return cells([...name(player), m.appearances, m.starts, m.minutes, m.goals, m.assists, m.yellow, m.red, ...m.counts,
          player.matches[1].appearances, player.matches[2].appearances]);
      }), players.reduce((sum, player) => sum + player.matches[index].appearances, 0));
      sections = [matchSection(0, 'matches', l('Svi evidentirani nastupi', 'All recorded appearances')),
        matchSection(1, 'regular', l('Redovne utakmice', 'Regular matches')),
        matchSection(2, 'tournamentMatches', l('Turnirske utakmice', 'Tournament fixtures')),
        section('tournaments', l('Turniri', 'Tournaments'), [l('Turnir', 'Tournament'), l('Od', 'From'), l('Do', 'To'), l('Momčad', 'Team'), l('Plasman', 'Placement'), l('Pozvani', 'Invited'), l('Nastupili', 'Played')],
          details.tournaments.flatMap(item => item.teams?.map(team =>
            cells([item.name, item.start_date, item.end_date, team.name, team.placement, team.invited, team.played]))
            ?? [cells([item.name, item.start_date, item.end_date, null, item.placement, null, null])]), details.tournaments.length)];
      break;
    }
    case ReportType.SCORING: {
      const scoreSection = (id: string, title: string, project: (player: typeof players[number]) => typeof players[number]['scores']) =>
        section(id, title, [l('Igrač', 'Player'), l('Sportski prosjek /10', 'Sports average /10'), l('Konačni prosjek /10', 'Final average /10'),
          l('Disciplina %', 'Discipline %'), ...identity.slice(1), l('Sportski zapisi', 'Sport records'), l('Konačni zapisi', 'Final records'),
          l('Disciplinski zapisi', 'Discipline records')], players.map((player) => {
          const scores = project(player);
          return cells([player.name, score(scores.sport), score(scores.final), score(scores.discipline),
            player.category, player.season, ...scores.counts]);
        }), players.reduce((sum, player) => sum + project(player).counts[0], 0));
      sections = [scoreSection('scoring', l('Sva vrednovanja', 'All scores'), (player) => player.scores),
        scoreSection('training', l('Treninzi', 'Training'), (player) => player.scoringByEvent.training),
        scoreSection('match', l('Redovne utakmice', 'Regular matches'), (player) => player.scoringByEvent.match),
        scoreSection('tournament', l('Turniri', 'Tournaments'), (player) => player.scoringByEvent.tournament)];
      break;
    }
    case ReportType.ROSTER:
      sections = [section('roster', l('Popis igrača', 'Roster'), [l('Ime', 'First Name'), l('Prezime', 'Last Name'),
        l('Pozicija', 'Position'), l('Noga', 'Foot'), l('Status', 'Status'), ...identity.slice(1)], players.flatMap(({ roster }) =>
        roster ? [[roster.first_name, roster.last_name, roster.position, roster.foot, roster.status, roster.category, roster.season]] : []))];
      break;
  }
  if (type === ReportType.ATTENDANCE || type === ReportType.SCORING) {
    sections.push(section('sessions', l('Treninzi prema statusu', 'Training by status'), [l('Status', 'Status'), l('Broj', 'Count')], [
      [l('Planirani', 'Scheduled'), details.training.scheduled], [l('Održani', 'Completed'), details.training.completed],
      [l('Otkazani', 'Cancelled'), details.training.cancelled],
    ], analytics.summary.training_count));
  }
  const main = sections[0];
  const scopeCategory = analytics.category_breakdown.find((item) => item.category_id === categoryId);
  const scopeSeason = analytics.category_breakdown.find((item) => item.season_id === seasonId);
  const payload: Omit<ReportDocument, 'generated_at' | 'revision'> = {
    type, school_name: school?.name ?? '', season_label: scopeSeason?.season_name ?? (chosenSeason?.school_id === schoolId ? chosenSeason?.name : undefined) ?? l('Sve sezone', 'All seasons'),
    category_label: scopeCategory?.category_name ?? l('Sve kategorije', 'All categories'),
    period_label: periodLabel ?? (dateFrom || dateTo ? `${dateFrom ?? '…'} – ${dateTo ?? '…'}` : undefined),
    subject: { schoolId, categoryId }, filters: { seasonId, dateFrom, dateTo, timeZone: ZAGREB_TIMEZONE },
    columns: main.columns, rows: main.rows, sections,
  };
  const revision = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return { ...payload, generated_at: new Date().toISOString(), revision };
}

export function reportCsv(document: ReportDocument, allSections = false) {
  const rows = allSections ? document.sections.flatMap((section, index) =>
    [...(index ? [[], [section.title]] : []), section.columns, ...section.rows]) : [document.columns, ...document.rows];
  return '\uFEFF' + rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(',')).join('\r\n');
}
