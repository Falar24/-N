import type { ReportSectionId, ReportTemplate } from './reports.ts';

export const reportTemplateLabels: Record<ReportTemplate, [string, string]> = {
  parent: ['Izvješće za roditelje', 'Report for parents'],
  player: ['Individualno izvješće igrača', 'Individual player report'], category: ['Izvješće kategorije', 'Category report'],
  school: ['Izvješće nogometne škole', 'Football school report'], training: ['Treninzi', 'Training'],
  attendance: ['Prisutnost', 'Attendance'], discipline: ['Disciplina', 'Discipline'],
  abilities: ['Sposobnosti', 'Abilities'], development: ['Razvoj igrača', 'Player development'],
  matches: ['Utakmice', 'Matches'], tournaments: ['Turniri', 'Tournaments'],
  comparison: ['Usporedba dvaju razdoblja', 'Two-period comparison'], roster: ['Popis igrača', 'Roster'],
};
export const reportSectionLabels: Record<ReportSectionId, [string, string]> = {
  parentDiscipline: ['Disciplinska ocjena kroz vrijeme', 'Discipline over time'],
  parentMatches: ['Sudjelovanje na utakmicama i turnirima', 'Match and tournament participation'],
  profile: ['Profil igrača', 'Player profile'], history: ['Povijest kategorija', 'Category history'],
  attendance: ['Prisutnost igrača', 'Player attendance'], scoring: ['Sportska, disciplinska i konačna ocjena', 'Sport, discipline and final scores'],
  abilities: ['Potvrđene evaluacije', 'Confirmed assessments'], abilitySources: ['Pokrivenost prema izvoru', 'Coverage by source'],
  progress: ['Napredak prema početnoj evaluaciji', 'Progress from baseline'], regular: ['Nastupi na redovnim utakmicama', 'Regular match appearances'],
  tournaments: ['Turniri i plasmani', 'Tournaments and placements'], goals: ['Trenutačno stanje ciljeva', 'Current goals'],
  overview: ['Ključni pokazatelji', 'Key indicators'], training: ['Sažetak treninga', 'Training summary'],
  results: ['Rezultati utakmica i turnira', 'Match and tournament results'], players: ['Pregled igrača', 'Player overview'],
  categories: ['Pregled kategorija', 'Category overview'], sessions: ['Evidencija treninga', 'Training sessions'],
  topics: ['Teme i vrste treninga', 'Training topics and types'], trainingScores: ['Ocjene treninga', 'Training scores'],
  attendanceSummary: ['Sažetak i pokrivenost', 'Summary and coverage'], discipline: ['Učinak discipline', 'Discipline impact'],
  regularResults: ['Rezultati redovnih utakmica', 'Regular match results'], fixtures: ['Raspored i rezultati', 'Fixtures and results'],
  matchAssessments: ['Evaluacije utakmica', 'Match assessments'], tournamentResults: ['Rezultati turnirskih utakmica', 'Tournament fixture results'],
  tournamentFixtures: ['Turnirske utakmice i faze', 'Tournament fixtures and stages'],
  tournamentMatches: ['Turnirski nastupi igrača', 'Player appearances at tournaments'],
  tournamentAssessments: ['Evaluacije turnira', 'Tournament assessments'], comparison: ['Razdoblja A i B', 'Periods A and B'],
  roster: ['Popis igrača', 'Roster'],
};
