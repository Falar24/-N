import { displayPercentage, formatExportNumber, isReportPercentage, percentage } from '../shared/analytics-format.ts';
import { createHash } from 'node:crypto';
import { analyticsMetrics, averageAbilities, compareValues, pairedAbilities, summarizePaired } from '../shared/analytics-comparison.ts';
import { abilityFields } from '../shared/scoring.ts';
import { sanitizeCsvCell } from '../shared/csv.ts';
import { defaultReportLayout, reportTemplates, type GeneratedReport, type MatchResultSeries, type ReportChart, type ReportConfiguration, type ReportSection, type ReportSectionId } from '../shared/reports.ts';
import { reportSectionLabels, reportTemplateLabels } from '../shared/report-labels.ts';
import { resolveReportPeriod } from '../shared/report-periods.ts';
import { ReportType, TrainingStatus, UserRole, type AnalyticsOverview, type PublicUser } from '../shared/types.ts';
import { RepositoryError, type AcademyRepository } from './db/repository.ts';
import { buildReportDocument } from './reports.ts';

const evaluationSources = ['general', 'baseline', 'training', 'match', 'tournament', 'periodic', 'final', 'extraordinary'] as const;
const invalid = (message: string): never => { throw new RepositoryError(400, message); };
const forbidden = (message: string): never => { throw new RepositoryError(403, message); };
const templateKeys = Object.keys(reportTemplates);

export function parseReportConfiguration(value: unknown): ReportConfiguration {
  if (!value || typeof value !== 'object') return invalid('Invalid report configuration');
  const input = value as ReportConfiguration;
  if (!templateKeys.includes(input.template) || !['hr', 'en'].includes(input.language)) return invalid('Invalid template or language');
  const allowed: readonly ReportSectionId[] = reportTemplates[input.template];
  if (!Array.isArray(input.sections) || !input.sections.length || new Set(input.sections).size !== input.sections.length ||
      input.sections.some((section) => !allowed.includes(section))) return invalid('Invalid report sections');
  if (typeof input.tables !== 'boolean' || typeof input.charts !== 'boolean') return invalid('Invalid report display options');
  const layout = input.layout === undefined ? defaultReportLayout : input.layout;
  if (!layout || !['portrait', 'landscape'].includes(layout.orientation) || !['standard', 'compact'].includes(layout.density) ||
      typeof layout.showLogo !== 'boolean') return invalid('Invalid report layout');
  if (!Array.isArray(input.periods) || input.periods.length !== (input.template === 'comparison' ? 2 : 1)) return invalid('Invalid report periods');
  for (const id of [input.schoolId, input.seasonId, input.categoryId, input.playerId, input.tournamentId]) {
    if (id !== undefined && (typeof id !== 'string' || !id.trim() || id.length > 128)) return invalid('Invalid report filter');
  }
  if (input.source !== undefined && !evaluationSources.includes(input.source)) return invalid('Invalid evaluation source');
  if (input.trainingStatus !== undefined && (input.template !== 'training' ||
      !Object.values(TrainingStatus).includes(input.trainingStatus))) return invalid('Invalid training status filter');
  if (input.template === 'roster' && input.periods[0]?.kind !== 'all') return invalid('The current roster does not accept a date range');
  if ((input.template === 'player' || input.template === 'development' || input.template === 'parent') && !input.playerId) return invalid('Select a player');
  if (input.template === 'category' && !input.categoryId) return invalid('Select a category');
  if (input.template === 'school' && (input.categoryId || input.playerId)) return invalid('School reports cover the whole school');
  if (input.tournamentId && input.template !== 'tournaments') return invalid('Tournament filter does not apply to this template');
  const text = (value: string, limit: number) => {
    if (typeof value !== 'string' || value.length > limit) return invalid('Invalid report text');
    return value.trim();
  };
  return { ...input, layout: { orientation: layout.orientation, density: layout.density, showLogo: layout.showLogo }, title: text(input.title, 160), conclusion: text(input.conclusion, 2000), recommendations: text(input.recommendations, 2000) };
}

function isCoach(user: PublicUser) {
  return user.role === UserRole.HEAD_COACH || user.role === UserRole.ASSISTANT_COACH;
}

export async function reportMetadata(repo: AcademyRepository, schoolId: string, user: PublicUser, seasonId?: string, categoryId?: string) {
  const assignedCatIds = isCoach(user) ? await repo.getAssignedCategoryIdsForCoach(user.id, schoolId) : null;
  const [school, allSeasons, categories, tournaments] = await Promise.all([
    repo.getSchoolById(schoolId), repo.listSeasons(schoolId), repo.listCategories(schoolId, { assignedCatIds }),
    repo.listTournaments(schoolId, assignedCatIds),
  ]);
  if (!school) return forbidden('School is not available');
  const allowedSeasons = allSeasons.filter((season) => !assignedCatIds || categories.some((category) => category.season_id === season.id));
  if (seasonId && !allowedSeasons.some((season) => season.id === seasonId)) return forbidden('Season is outside the authorized scope');
  if (categoryId && !categories.some((category) => category.id === categoryId && (!seasonId || category.season_id === seasonId))) {
    return forbidden('Category is outside the authorized scope');
  }
  const semesters = (await Promise.all(allowedSeasons.map((item) => repo.listSemesters(schoolId, item.id)))).flat();
  return { school, assignedCatIds, seasons: allowedSeasons, categories, tournaments, semesters };
}

export async function buildGeneratedReport(repo: AcademyRepository, schoolId: string, user: PublicUser, request: ReportConfiguration): Promise<GeneratedReport> {
  const { template, language, seasonId, categoryId, playerId, tournamentId } = request;
  if (template === 'school' && isCoach(user)) return forbidden('School reports are restricted to administrators');
  const meta = await reportMetadata(repo, schoolId, user, seasonId, categoryId);
  if (tournamentId && !meta.tournaments.some((item) => item.id === tournamentId &&
      (!seasonId || item.season_id === seasonId) && (!categoryId || item.category_id === categoryId))) {
    return forbidden('Tournament is outside the authorized scope');
  }
  const range = request.periods.map((period) => {
    if ((period?.kind === 'season' || period?.kind === 'semester') &&
        ((seasonId && period.seasonId !== seasonId) || (categoryId && !meta.categories.some((item) => item.id === categoryId && item.season_id === period.seasonId)))) {
      return invalid('Period is outside the selected season or category');
    }
    const resolved = resolveReportPeriod(period, meta.seasons, meta.semesters);
    if (!resolved) return invalid('Invalid or unavailable report period');
    return resolved;
  });
  const scope = { assignedCatIds: meta.assignedCatIds, seasonId, categoryId, playerId, tournamentId, trainingStatus: request.trainingStatus, reportFacts: true };
  const overviews = await Promise.all(range.map(({ from, to }, index) => repo.getAnalyticsOverview(schoolId, {
    ...scope, seasonId: seasonId ?? (['semester', 'season'].includes(request.periods[index].kind) ? request.periods[index].seasonId : undefined),
    dateFrom: from ?? undefined, dateTo: to ?? undefined,
  })));
  const [first, second] = overviews;
  const profile = first.details.player_profile;
  if (playerId && !profile) return forbidden('Player is outside the authorized scope');
  const l = (hr: string, en: string) => language === 'hr' ? hr : en;
  const localized = (labels: [string, string]) => l(...labels);
  const sources: Record<typeof evaluationSources[number], string> = {
    general: l('Opća', 'General'), baseline: l('Početna', 'Baseline'), training: l('Trening', 'Training'),
    match: l('Utakmica', 'Match'), tournament: l('Turnir', 'Tournament'), periodic: l('Periodična', 'Periodic'),
    final: l('Završna', 'Final'), extraordinary: l('Izvanredna', 'Extraordinary'),
  };
  const labelsByValue: Record<string, string> = {
    scheduled: l('Planirano', 'Scheduled'), completed: l('Održano', 'Completed'), cancelled: l('Otkazano', 'Cancelled'),
    active: l('Aktivan', 'Active'), inactive: l('Neaktivan', 'Inactive'), injured: l('Ozljeda', 'Injured'), archived: l('Arhiviran', 'Archived'), achieved: l('Ostvaren', 'Achieved'), paused: l('Pauziran', 'Paused'),
    group: l('Skupina', 'Group'), playoff: l('Razigravanje', 'Playoff'), round_of_16: l('Osmina finala', 'Round of 16'),
    quarterfinal: l('Četvrtfinale', 'Quarter-final'), semifinal: l('Polufinale', 'Semi-final'), third_place: l('Treće mjesto', 'Third place'),
    final: l('Finale', 'Final'), placement: l('Plasman', 'Placement'), technical: l('Tehnika', 'Technical'),
    tactical: l('Taktika', 'Tactical'), conditioning: l('Kondicija', 'Conditioning'), match_prep: l('Priprema za utakmicu', 'Match preparation'),
    recovery: l('Oporavak', 'Recovery'), unknown: l('Nepoznato', 'Unknown'),
  };
  const display = (key?: string | null) => key ? labelsByValue[key] ?? key : null;
  const { details, summary } = first;
  const { dashboard, training, attendance_quality: quality } = details;
  const players = new Map(dashboard.players.map((item) => [item.id, item.name]));
  const season = meta.seasons.find((item) => item.id === seasonId) ?? null;
  const category = meta.categories.find((item) => item.id === categoryId);
  const sections = new Map<string, ReportSection & { chart?: ReportChart }>();
  const add = (id: ReportSectionId, columns: string[], rows: (string | number | null | undefined)[][],
    options: { chart?: ReportChart; methodology?: string; recordCount?: number; denominator?: number | null; coverage?: number | null } = {}) => {
    sections.set(id, { id, title: localized(reportSectionLabels[id]), columns, rows: rows.map((row) => row.map((value) => value ?? '—')),
      recordCount: rows.length, ...options });
  };
  const bars = (values: [string, number][]): ReportChart => ({ kind: 'bars', values: values.map(([label, count]) => ({ label, count })) });
  const labels = dashboard.trend.map((item) => item.date);
  const metric = l('Pokazatelj', 'Metric');
  const value = l('Vrijednost', 'Value');
  const date = l('Datum', 'Date');
  const playerName = l('Igrač', 'Player');
  const record = l('Zapisi', 'Records');
  const categoryName = l('Kategorija', 'Category');
  const technical = [l('Tehnika', 'Technical'), l('Taktika', 'Tactical'), l('Fizika', 'Physical'), l('Mentalno', 'Mental')];
  const scored = [l('Sport /10', 'Sport /10'), l('Konačna /10', 'Final /10'), l('Disciplina %', 'Discipline %')];
  const attendance = l('Prisutnost %', 'Attendance %');
  const coverage = l('Pokrivenost %', 'Coverage %');
  const completed = l('Održani treninzi', 'Completed training');
  const summaryCols = [metric, value];
  const needed = request.sections;
  const legacyTypes = [
    [ReportType.ATTENDANCE, ['attendance']], [ReportType.SCORING, ['scoring']],
    [ReportType.MATCHES, ['regular', 'tournamentMatches', 'tournaments']], [ReportType.ROSTER, ['roster']],
  ] as const;
  for (const [type, keys] of legacyTypes) {
    if (!keys.some((key) => needed.includes(key))) continue;
    const doc = await buildReportDocument(repo, schoolId, { ...scope, type, language, numericCells: true }, [meta.school, first, season]);
    for (const item of doc.sections) {
      sections.set(item.id, {
        ...item,
        columns: item.columns.map((column, index) => item.id === 'attendance' && index === 9 ? `${column} /10` : column),
      });
    }
  }
  if (profile) {
    add('profile', summaryCols, [[playerName, profile.name], [l('Pozicija', 'Position'), profile.position], [l('Status', 'Status'), display(profile.status)]]);
    add('history', [categoryName, l('Sezona', 'Season'), l('Od', 'From'), l('Do', 'To')],
      profile.history.map((item) => [item.category, item.season, item.from, item.to]));
  }
  add('overview', summaryCols, [[l('Igrači', 'Players'), summary.total_players], [l('Kategorije', 'Categories'), first.category_breakdown.length],
    [completed, training.completed], [attendance, summary.attendance_rate], [coverage, quality.explicit_coverage]]);
  add('categories', [categoryName, l('Sezona', 'Season'), l('Igrači', 'Players'), completed, attendance],
    first.category_breakdown.map((item) => [item.category_name, item.season_name, item.player_count, item.completed_training_count, item.attendance_rate]),
    { chart: bars(first.category_breakdown.map((item) => [`${item.category_name} · ${item.season_name}`, item.completed_training_count])),
      methodology: l('Prikaz aktivnosti po kategoriji. Dobne skupine imaju različit razvojni kontekst.', 'Activity by category. Age groups have different development contexts.') });
  add('players', [playerName, categoryName, attendance, coverage], [...dashboard.rows]
    .sort((a, b) => (a.sortName ?? a.name).localeCompare(b.sortName ?? b.name, language)
      || a.category.localeCompare(b.category, language) || a.id.localeCompare(b.id))
    .map((item) => [item.name, item.category, item.attendance, item.coverage]));
  const statuses: [string, number][] = [[l('Planirani', 'Scheduled'), training.scheduled], [completed, training.completed], [l('Otkazani', 'Cancelled'), training.cancelled]];
  add('training', summaryCols, [...statuses, [l('Ukupno trajanje (min)', 'Total minutes'), training.total_minutes],
    [l('Prosječno trajanje (min)', 'Average minutes'), training.average_minutes],
    [l('Trajanje poznato za', 'Sessions with known duration'), training.known_duration_count],
    [l('Ocijenjeni treninzi', 'Rated sessions'), details.reportEvents?.ratedTrainingCount]], { chart: bars(statuses), recordCount: summary.training_count });
  add('sessions', [date, l('Trening', 'Session'), l('Tema', 'Focus'), l('Status', 'Status')],
    (details.reportEvents?.trainings ?? []).map((item) => [item.session_date, item.title, display(item.focus_area), display(item.status)]));
  add('topics', [l('Tema ili vrsta', 'Topic or focus'), record],
    [...dashboard.focus.map((item) => [display(item.key), item.count]), ...dashboard.topics.map((item) => [item.key, item.count])]);
  const trainingScore = details.scoring.training;
  add('trainingScores', [metric, value, record], [[scored[0], trainingScore.sport, trainingScore.sport_count],
    [scored[1], trainingScore.final, trainingScore.final_count]], {
    chart: { kind: 'trend', labels, limit: 10, unit: '', series: [
      { label: scored[0], values: dashboard.trend.map((item) => item.trainingSport), counts: dashboard.trend.map((item) => item.trainingSportCount) },
      { label: scored[1], values: dashboard.trend.map((item) => item.trainingFinal), counts: dashboard.trend.map((item) => item.trainingFinalCount) },
    ] },
  });
  const a = first.attendance_breakdown;
  const outcomes: [string, number][] = [[l('Dolasci', 'Present'), a.present], [l('Kašnjenja', 'Late'), a.late],
    [l('Opravdani izostanci', 'Excused absences'), a.excused], [l('Neopravdani izostanci', 'Unexcused absences'), quality.unexcused_absences],
    [l('Neklasificirani', 'Unclassified'), quality.unclassified_absences], [l('Nepoznati', 'Unknown'), quality.unknown]];
  add('attendanceSummary', summaryCols, [...outcomes, [attendance, summary.attendance_rate], [coverage, quality.explicit_coverage],
    [l('Očekivani zapisi', 'Expected records'), quality.explicitly_expected]], {
    chart: bars(outcomes), denominator: quality.explicitly_expected, coverage: quality.explicit_coverage, recordCount: quality.known,
    methodology: l('Nazivnik prisutnosti čine poznati ishodi. Pokrivenost koristi potvrđeni ili pouzdano rekonstruirani sastav.', 'Attendance uses known outcomes. Coverage uses confirmed or reliably reconstructed rosters.'),
  });
  const disciplineNames = [l('Trening', 'Training'), l('Utakmica', 'Match'), l('Turnir', 'Tournament')];
  add('discipline', [l('Događaj', 'Event'), ...scored, l('Opravdano kašnjenje', 'Excused late'), l('Neopravdano kašnjenje', 'Unexcused late'),
    l('Kašnjenje min', 'Late minutes'), l('Opravdani izostanci', 'Excused absences'), l('Neopravdani izostanci', 'Unexcused absences'),
    l('Prosječni odbitak', 'Average deduction'), l('Usporedivi zapisi', 'Paired records')],
  (['training', 'match', 'tournament'] as const).map((key, index) => {
    const d = dashboard.disciplines[key];
    const s = details.scoring[key];
    return [disciplineNames[index], s.sport, s.final, s.discipline, d.late_excused, d.late_unexcused,
      d.lateMinutes, d.absent_excused, d.absent_unexcused, d.deduction, d.paired];
  }));
  const assessmentRows = (selected?: typeof evaluationSources[number]) => {
    const points = selected === 'baseline' ? details.evaluations.filter((item) => item.source === 'baseline')
      : details.evaluations.filter((item) => !selected || item.source === selected);
    return points.map((point) => [players.get(point.player_id), point.date, sources[point.source],
      ...abilityFields.map((field) => point.ratings[field]), point.overall]);
  };
  const evalCols = [playerName, date, l('Izvor', 'Source'), ...technical, l('Ukupno', 'Overall')];
  const selectedSource = request.source;
  const chartSource = selectedSource ?? 'periodic';
  const timeline = details.evaluations.filter((item) => item.source === chartSource);
  const timelineDays = [...new Set(timeline.map((item) => item.date))];
  const byDay = new Map<string, typeof timeline>();
  for (const point of timeline) {
    const day = byDay.get(point.date) ?? [];
    day.push(point);
    byDay.set(point.date, day);
  }
  const dailyAbilities = new Map([...byDay].map(([day, assessments]) =>
    [day, averageAbilities(assessments.map((point) => point.ratings))]));
  add('abilities', evalCols, assessmentRows(selectedSource), {
    methodology: l('Prikazane su potvrđene evaluacije. Graf prikazuje jedan izvor: ', 'Only confirmed assessments are shown. The chart uses one source: ') + sources[chartSource],
    chart: { kind: 'trend', labels: timelineDays, limit: 10, unit: '', series: abilityFields.map((field, index) => ({
      label: technical[index], values: timelineDays.map((day) => dailyAbilities.get(day)?.[field] ?? null),
      counts: timelineDays.map((day) => byDay.get(day)!.length),
    })) },
  });
  const eligible = new Set(dashboard.rows.map((item) => item.id));
  const sourcesShown = selectedSource ? [selectedSource] : evaluationSources;
  add('abilitySources', [l('Izvor', 'Source'), record, l('Ocijenjeni igrači', 'Assessed players'), l('Obuhvaćeni igrači', 'Players in scope')],
    sourcesShown.map((key) => [sources[key], details.evaluation_sources[key]?.count ?? 0,
      new Set(details.evaluations.filter((point) => point.source === key).map((point) => point.player_id)).size, eligible.size]));
  const comparableProgress = summarizePaired(pairedAbilities(details, selectedSource === 'final' ? 'final' : 'latest'));
  add('progress', [categoryName, l('Sezona', 'Season'), l('Polusezona', 'Half-season'), l('Izvor', 'Source'), ...technical,
    l('Prosječna promjena', 'Average change'), l('Usporedivi igrači', 'Comparable players'), record], details.progress
    .filter((item) => !selectedSource || item.source === selectedSource)
    .map((item) => {
      const row = first.category_breakdown.find((candidate) => candidate.category_id === item.category_id);
      return [row?.category_name, row?.season_name, item.semester === 'autumn' ? l('Jesenska', 'Autumn') : l('Proljetna', 'Spring'), sources[item.source],
        ...abilityFields.map((field) => item.change[field]), item.average_ability_change, item.players, item.evaluations];
    }), { methodology: l('Promjena koristi potvrđenu početnu evaluaciju iste polusezone i jednaku težinu svakog usporedivog igrača. Radar prikazuje početnu i posljednju usporedivu potvrđenu procjenu odabranog tipa.',
      'Change uses a confirmed baseline in the same half-season and weights comparable players equally. The radar shows baseline and the latest comparable confirmed assessment of the selected type.'),
      ...(comparableProgress.count && (!selectedSource || selectedSource === 'periodic' || selectedSource === 'final') ? {
        chart: { kind: 'radar', labels: technical, ratings: [
          { label: sources.baseline, values: comparableProgress.baseline },
          { label: sources[selectedSource === 'final' ? 'final' : 'periodic'], values: comparableProgress.followUp },
        ] },
      } : {}),
    });
  add('goals', [playerName, l('Cilj', 'Goal'), l('Rok', 'Due'), l('Trenutačni status', 'Current status'), l('Napredak %', 'Progress %')],
    details.development_goals.map((item) => [players.get(item.player_id), item.title, item.target_date, display(item.status), item.progress_percent]),
    { methodology: l('Status cilja je trenutačno spremljeno stanje. Povijesno stanje nije evidentirano.',
      'Goal status reflects the current saved value. Historical status is not recorded.') });
  const matchResult = (key: 'regular' | 'tournament'): MatchResultSeries => {
    const m = details.matches[key];
    return {
      label: key === 'regular' ? l('Redovne utakmice', 'Regular matches') : l('Turnirske utakmice', 'Tournament matches'),
      known: m.known_results, fixtures: m.fixtures,
      outcomes: ([[l('Pobjede', 'Wins'), m.wins], [l('Neriješeno', 'Draws'), m.draws],
        [l('Porazi', 'Losses'), m.losses]] as const).map(([label, count]) => ({
        label, count: m.known_results ? count : null, percentage: percentage(count, m.known_results),
      })),
      goals: [
        { label: l('Postignuti golovi', 'Goals scored'), count: m.goals_for },
        { label: l('Primljeni golovi', 'Goals conceded'), count: m.goals_against },
        { label: l('Gol-razlika', 'Goal difference'), count: m.goals_for === null || m.goals_against === null
          ? null : m.goals_for - m.goals_against },
      ],
    };
  };
  const resultRows = (result: MatchResultSeries, shootouts: number): [string, number | null][] => [
    [l('Utakmice', 'Fixtures'), result.fixtures], [l('Poznati rezultati', 'Known results'), result.known],
    ...result.outcomes.flatMap(({ label, count, percentage }): [string, number | null][] =>
      [[label, count], [`${label} %`, percentage]]),
    ...result.goals.map(({ label, count }): [string, number | null] => [label, count]),
    [l('Raspucavanja', 'Shootouts'), shootouts],
  ];
  const regular = matchResult('regular');
  const tournamentSeries = matchResult('tournament');
  const regularRows = resultRows(regular, dashboard.shootouts.regular);
  const tournamentRows = resultRows(tournamentSeries, dashboard.shootouts.tournament);
  const noFixtures = !tournamentSeries.fixtures && details.tournaments.some(t => t.teams);
  const resultsMethod = l('Postoci uključuju samo utakmice s poznatim rezultatom. Golovi ne uključuju raspucavanja.',
    'Percentages include matches with known results only. Goals exclude penalty shootouts.');
  add('results', [metric, l('Redovne', 'Regular'), l('Turnirske', 'Tournament')],
    [...regularRows.map(([label, count], index) => [label, count, noFixtures ? null : tournamentRows[index][1]]),
      [l('Turniri', 'Tournaments'), null, details.tournaments.length]],
    { chart: { kind: 'matchResults', series: [regular, tournamentSeries] }, methodology: resultsMethod });
  add('regularResults', summaryCols, regularRows,
    { chart: { kind: 'matchResults', series: [regular] }, methodology: resultsMethod });
  add('tournamentResults', summaryCols, noFixtures ? [] : tournamentRows,
    noFixtures ? {} : { chart: { kind: 'matchResults', series: [tournamentSeries] }, methodology: resultsMethod });
  const fixtureColumns = [date, l('Protivnik', 'Opponent'), l('Faza', 'Stage'), l('Status', 'Status'), l('Za', 'For'), l('Protiv', 'Against'),
    l('Raspucavanje za', 'Shootout for'), l('Raspucavanje protiv', 'Shootout against')];
  const tournamentNames = new Map(details.tournaments.map((item) => [item.id, item.name]));
  for (const [id, isTournament] of [['fixtures', false], ['tournamentFixtures', true]] as const) {
    add(id, isTournament ? [l('Turnir', 'Tournament'), ...fixtureColumns] : fixtureColumns, (details.reportEvents?.fixtures ?? []).filter((item) => Boolean(item.tournament_id) === isTournament)
      .map((item) => [...(isTournament ? [tournamentNames.get(item.tournament_id!)] : []),
        item.match_date, item.opponent, display(item.stage), display(item.status), item.goals_for, item.goals_against, item.penalties_for, item.penalties_against]));
  }
  add('matchAssessments', evalCols, assessmentRows('match'));
  add('tournamentAssessments', evalCols, assessmentRows('tournament'));
  if (second) {
    const source = selectedSource ?? 'periodic';
    const comparable = (overview: AnalyticsOverview) => new Set(overview.details.evaluations.filter((item) => item.source === source).map((item) => item.player_id));
    const bPlayers = comparable(second);
    const common = new Set([...comparable(first)].filter((id) => bPlayers.has(id)));
    const mode = source === 'final' ? 'final' : 'latest';
    const aPair = pairedAbilities(first.details, mode);
    const bPair = pairedAbilities(second.details, mode);
    const paired = new Set([...aPair.keys()].filter((id) => bPair.has(id)));
    const A = { ...analyticsMetrics(first, source, common), progress: summarizePaired(aPair, paired).progress };
    const B = { ...analyticsMetrics(second, source, common), progress: summarizePaired(bPair, paired).progress };
    const comparisons: [string, keyof typeof A, '' | '%' | 'min' | '/10'][] = [
      [completed, 'trainings', ''], [l('Treninzi / tjedan', 'Training / week'), 'weekly', ''],
      [l('Trajanje (dani)', 'Duration (days)'), 'days', ''], [attendance, 'attendance', '%'], [coverage, 'coverage', '%'],
      [scored[0], 'sport', '/10'], [scored[1], 'final', '/10'], [scored[2], 'discipline', '%'],
      ...technical.map((label, i): [string, keyof typeof A, '/10'] => [label, (['technical', 'tactical', 'physical', 'mental'] as const)[i], '/10']),
      [l('Napredak', 'Progress'), 'progress', '/10'], [l('Utakmice', 'Matches'), 'matches', ''], [l('Turniri', 'Tournaments'), 'tournaments', ''],
      [l('Zapisi ocjena', 'Assessment records'), 'records', ''], [l('Zapisi prisutnosti', 'Attendance records'), 'attendanceRecords', ''],
    ];
    add('comparison', [metric, 'A', 'B', l('B − A (postotni bodovi za %)', 'B − A (percentage points for %)'),
      l('Relativna promjena %', 'Relative change %')], comparisons.map(([label, key, unit]) => {
      const delta = compareValues(A[key], B[key], unit);
      return [label, A[key], B[key], delta.difference, delta.relative];
    }), { methodology: l(`Izvor: ${sources[source]}. Zajednički skup sposobnosti: ${common.size}; zajednički skup napretka: ${paired.size}.`,
      `Source: ${sources[source]}. Matched ability cohort: ${common.size}; matched progress cohort: ${paired.size}.`),
      chart: bars([[l('A · Održani treninzi', 'A · Completed training'), A.trainings], [l('B · Održani treninzi', 'B · Completed training'), B.trainings]]) });
  }

  const templateLabel = localized(reportTemplateLabels[template]);
  const logo = meta.school.logo;
  const tournament = meta.tournaments.find((item) => item.id === tournamentId);
  const payload = {
    template, language, layout: request.layout ?? defaultReportLayout, title: request.title || templateLabel, templateLabel, school: meta.school.name,
    logo: logo && (/^https:\/\//i.test(logo) || /^\/(?![\/\\])/.test(logo) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) ? logo : null,
    author: `${user.first_name} ${user.last_name}`.trim(),
    subject: tournament ? [tournament.name, profile?.name].filter(Boolean).join(' · ') : profile?.name ?? category?.name ?? meta.school.name, season: season?.name ?? (request.periods.every((period) => ['season', 'semester'].includes(period.kind))
      ? [...new Set(request.periods.map((period) => meta.seasons.find((item) => item.id === period.seasonId)?.name))].join(' / ')
      : l('Sve ovlaštene sezone', 'All authorized seasons')),
    periods: range.map((period, index) => ({
      from: period.from ?? overviews[index].details.dashboard.period.dateFrom ?? null,
      to: period.to ?? overviews[index].details.dashboard.period.dateTo ?? null,
    })),
    sections: needed.map((id) => {
      const item = sections.get(id);
      if (!item) return invalid('Section is unavailable for this report');
      const showChart = request.charts && Boolean(item.chart);
      return { ...item, rows: request.tables ? item.rows : [], chart: showChart ? item.chart : undefined, showTable: request.tables, showChart };
    }),
    conclusion: request.conclusion, recommendations: request.recommendations,
  };
  const revision = createHash('sha256').update(JSON.stringify({ payload, scope: { schoolId, seasonId, categoryId, playerId, tournamentId, trainingStatus: request.trainingStatus, language } })).digest('hex');
  return { ...payload, revision, generatedAt: new Date().toISOString() };
}

export function generatedReportCsv(document: GeneratedReport, sectionId?: string) {
  const local = (hr: string, en: string) => document.language === 'hr' ? hr : en;
  const rows: (string | number | null)[][] = [
    [local('Izvješće', 'Report'), document.title],
    [local('Predložak', 'Template'), document.templateLabel],
    [local('Škola', 'School'), document.school],
    [local('Predmet', 'Subject'), document.subject],
    [local('Sezona', 'Season'), document.season],
    [local('Autor', 'Author'), document.author],
    [local('Vremenska zona', 'Time zone'), 'Europe/Zagreb'],
    ...document.periods.map((period, index) => [local('Razdoblje', 'Period'), String.fromCharCode(65 + index), period.from, period.to]),
  ];
  for (const section of document.sections.filter((item) => !sectionId || item.id === sectionId)) {
    rows.push([], [local('Odjeljak', 'Section'), section.id, section.title]);
    if (section.methodology) rows.push([local('Metodologija', 'Methodology'), section.methodology]);
    rows.push([local('Zapisi / nazivnik / pokrivenost (%)', 'Records / denominator / coverage (%)'),
      section.recordCount, section.denominator ?? null, section.coverage == null ? null : displayPercentage(section.coverage)]);
    if (section.showTable) rows.push([local('Tablica', 'Table')], section.columns, ...section.rows.map(row => row.map((cell, index) =>
      typeof cell === 'number' && isReportPercentage(section.columns, row, index) ? displayPercentage(cell) : cell)));
    if (!sectionId && section.chart) {
      rows.push([local('Podaci grafikona', 'Chart data')]);
      const chart = section.chart;
      if (chart.kind === 'bars') rows.push([local('Pokazatelj', 'Indicator'), local('Vrijednost', 'Value')],
        ...chart.values.map((point) => [point.label, point.count]));
      if (chart.kind === 'matchResults') {
        rows.push([local('Vrsta utakmice', 'Match type'), local('Pokazatelj', 'Indicator'), local('Vrijednost', 'Value'),
          local('Udio %', 'Share %')]);
        for (const series of chart.series) {
          rows.push(...series.outcomes.map(point => [series.label, point.label, point.count,
            point.percentage === null ? null : displayPercentage(point.percentage)]));
          rows.push(...series.goals.map(point => [series.label, point.label, point.count, null]));
        }
      }
      if (chart.kind === 'trend') {
        rows.push([local('Datum', 'Date'), local('Pokazatelj', 'Indicator'), local('Vrijednost', 'Value'), local('Jedinica', 'Unit'), local('Zapisi', 'Records')]);
        for (const series of chart.series) rows.push(...chart.labels.map((label, index) => [label, series.label,
          chart.unit === '%' && series.values[index] !== null ? displayPercentage(series.values[index]) : series.values[index],
          chart.unit || '/10', series.counts[index]]));
      }
      if (chart.kind === 'radar') rows.push([local('Serija', 'Series'), ...chart.labels],
        ...chart.ratings.map((item) => [item.label, ...abilityFields.map((field) => item.values?.[field] ?? null)]));
    }
  }
  if (!sectionId) rows.push([], [local('Zaključak', 'Conclusion'), document.conclusion], [local('Preporuke', 'Recommendations'), document.recommendations]);
  return '\uFEFF' + rows.map((row) => row.map((cell) =>
    sanitizeCsvCell(typeof cell === 'number' ? formatExportNumber(cell) : cell, ';', document.language === 'hr')).join(';')).join('\r\n');
}
