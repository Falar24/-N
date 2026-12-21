import { createHash } from 'node:crypto';
import { pairedAbilities, summarizePaired } from '../shared/analytics-comparison.ts';
import { resolveReportPeriod } from '../shared/report-periods.ts';
import { reportSectionLabels, reportTemplateLabels } from '../shared/report-labels.ts';
import { defaultReportLayout, type GeneratedReport, type ReportChart, type ReportConfiguration, type ReportSectionId } from '../shared/reports.ts';
import { abilityFields } from '../shared/scoring.ts';
import { UserRole, type PublicUser } from '../shared/types.ts';
import { RepositoryError, type AcademyRepository } from './db/repository.ts';

type ParentReportActor = Pick<PublicUser, 'id' | 'school_id' | 'role' | 'first_name' | 'last_name'>;

function deny(): never { throw new RepositoryError(403, 'Child is outside the authorized report scope'); }
function invalid(message: string): never { throw new RepositoryError(400, message); }

export async function listReportChildren(repo: AcademyRepository, user: ParentReportActor) {
  if (user.role !== UserRole.PARENT) return deny();
  const ids = await repo.getLinkedPlayerIdsForParent(user.id, user.school_id);
  const players = await Promise.all([...ids].map((id) => repo.getPlayerById(id)));
  return players.flatMap((player) => player?.school_id === user.school_id
    ? [{ id: player.id, name: `${player.first_name} ${player.last_name}` }] : []);
}

export async function parentReportScope(repo: AcademyRepository, schoolId: string, user: ParentReportActor, playerId: string, categoryId?: string) {
  if (user.role === UserRole.PARENT) {
    if (user.school_id !== schoolId || !(await repo.getLinkedPlayerIdsForParent(user.id, schoolId)).has(playerId)) return deny();
  } else if (user.role !== UserRole.SUPERADMIN && user.school_id !== schoolId) return deny();

  const [school, eligibleCategories] = await Promise.all([
    repo.getSchoolById(schoolId), repo.getPlayerCategoryIdsForReport(schoolId, playerId),
  ]);
  if (!school?.active || !eligibleCategories.size) return deny();
  const coach = user.role === UserRole.HEAD_COACH || user.role === UserRole.ASSISTANT_COACH;
  const assigned = coach ? await repo.getAssignedCategoryIdsForCoach(user.id, schoolId) : eligibleCategories;
  const categoryIds = [...eligibleCategories].filter((id) => assigned.has(id) && (!categoryId || id === categoryId));
  const categories = (await Promise.all(categoryIds.map((id) => repo.getCategoryById(id))))
    .filter((category) => category !== null).filter((category) => category.school_id === schoolId);
  if (!categories.length) return deny();
  const player = repo.getPlayerForParentReport ? await repo.getPlayerForParentReport(schoolId, playerId, categoryIds)
    : await repo.getPlayerById(playerId);
  if (!player || player.school_id !== schoolId) return deny();
  const seasons = (await repo.listSeasons(schoolId)).filter((season) => categories.some((category) => category.season_id === season.id));
  const semesters = (await Promise.all(seasons.map((season) => repo.listSemesters(schoolId, season.id)))).flat();
  return { school, player, categories, seasons, semesters };
}

export async function buildParentReport(repo: AcademyRepository, schoolId: string, user: ParentReportActor, config: ReportConfiguration): Promise<GeneratedReport> {
  const parent = user.role === UserRole.PARENT;
  const { playerId, categoryId, language } = config;
  if (config.template !== 'parent' || !playerId || config.source || config.tournamentId || config.trainingStatus) {
    return invalid('Select a child and a valid parent report');
  }
  if (parent && (config.schoolId || categoryId || config.seasonId || config.title || config.conclusion || config.recommendations)) {
    return deny();
  }
  const scope = await parentReportScope(repo, schoolId, user, playerId, categoryId);
  const period = config.periods[0];
  if (!period || typeof period !== 'object') return invalid('Invalid report period');
  const seasonId = config.seasonId ?? (period.kind === 'semester' || period.kind === 'season' ? period.seasonId : undefined);
  if (seasonId && (!scope.seasons.some((item) => item.id === seasonId) ||
      ((period.kind === 'semester' || period.kind === 'season') && period.seasonId !== seasonId))) return deny();
  const range = resolveReportPeriod(period, scope.seasons, scope.semesters);
  if (!range) return invalid('Invalid or unavailable report period');

  const allowed = scope.categories.filter((item) => !seasonId || item.season_id === seasonId);
  const overview = await repo.getAnalyticsOverview(schoolId, {
    assignedCatIds: new Set(allowed.map((item) => item.id)), playerId, categoryId, seasonId,
    dateFrom: range.from ?? undefined, dateTo: range.to ?? undefined, reportFacts: true, parentReport: true,
  });
  // Recheck after aggregation so concurrently revoked links cannot release the freshly built projection.
  if (parent && !(await repo.getLinkedPlayerIdsForParent(user.id, schoolId)).has(playerId)) return deny();

  const { details, attendance_breakdown: attendance, summary } = overview;
  const current = allowed.find((item) => item.id === scope.player.category_id);
  const relevant = new Set(overview.details.player_profile?.history.map((item) => item.category));
  const categories = [...new Set(allowed.filter((item) => relevant.size ? relevant.has(item.name) : item.id === current?.id).map((item) => item.name))].sort();
  const name = `${scope.player.first_name} ${scope.player.last_name}`.trim();
  const l = ([hr, en]: [string, string]) => language === 'hr' ? hr : en;
  const label = (hr: string, en: string) => l([hr, en]);
  const assessmentSource = {
    baseline: label('Početna', 'Baseline'), periodic: label('Periodična', 'Periodic'), final: label('Završna', 'Final'),
    match: label('Utakmica', 'Match'), tournament: label('Turnir', 'Tournament'),
  };
  const ratingLabels = [label('Tehnika', 'Technical'), label('Taktika', 'Tactical'), label('Fizika', 'Physical'), label('Mentalno', 'Mental')];
  const metric = [label('Pokazatelj', 'Metric'), label('Vrijednost', 'Value')];
  const quality = details.attendance_quality;
  const scores = details.dashboard.scores;
  const chartDates = details.dashboard.trend.map((item) => item.date);
  const scoreName = [label('Sportska ocjena /10', 'Sport score /10'), label('Disciplina %', 'Discipline %'), label('Konačna ocjena /10', 'Final score /10')];
  const labelReport = l(reportTemplateLabels.parent);
  const values = (value: number | null) => value === null ? null : Number(value.toFixed(2));
  type Section = GeneratedReport['sections'][number];
  const sections = new Map<string, Section>();
  function add(id: ReportSectionId, columns: string[], rows: (string | number | null)[][], recordCount: number,
    options: { chart?: ReportChart; methodology?: string; coverage?: number | null; denominator?: number | null } = {}) {
    sections.set(id, { id, title: l(reportSectionLabels[id]), recordCount, columns,
      rows: config.tables ? rows.map((row) => row.map((cell) => cell ?? '—')) : [],
      showTable: config.tables, showChart: config.charts && !!options.chart, methodology: options.methodology,
      chart: config.charts ? options.chart : undefined, coverage: options.coverage, denominator: options.denominator });
  }
  add('profile', [label('Podatak', 'Field'), metric[1]], [[label('Dijete', 'Child'), name],
    [label('Kategorija u opsegu', 'Category in scope'), categories.join(' / ') || null]], 1);
  const attendanceRows: [string, number][] = [[label('Dolasci', 'Present'), attendance.present], [label('Kašnjenja', 'Late'), attendance.late],
    [label('Opravdani izostanci', 'Excused absences'), attendance.excused], [label('Neopravdani izostanci', 'Unexcused absences'), quality.unexcused_absences]];
  add('attendanceSummary', metric, [[label('Relevantni održani treninzi', 'Relevant completed sessions'), details.training.completed],
    ...attendanceRows, [label('Prisutnost %', 'Attendance %'), summary.attendance_rate]], quality.known,
  { denominator: quality.explicitly_expected, coverage: quality.explicit_coverage,
    methodology: label('Prisutnost koristi poznate ishode održanih treninga. Pokrivenost koristi evidentirana očekivanja.',
      'Attendance uses known outcomes from completed sessions. Coverage uses recorded expectations.'),
    chart: { kind: 'bars', values: attendanceRows.map(([name, count]) => ({ label: name, count })) } });
  add('scoring', [...metric, label('Zapisi', 'Records')], [[scoreName[0], values(scores.sport), scores.sportCount],
    [scoreName[1], values(scores.discipline), scores.disciplineCount], [scoreName[2], values(scores.final), scores.finalCount]], scores.sportCount,
  { methodology: label('Sportska ocjena opisuje izvedbu. Disciplina opisuje dolaske i ponašanje prema pravilima škole. Konačna ocjena primjenjuje ta pravila na sportsku ocjenu.',
    'The sport score describes performance. Discipline reflects attendance and conduct under school rules. The final score applies those rules to the sport score.'),
    chart: { kind: 'trend', labels: chartDates, limit: 10, unit: '', series: [
      { label: scoreName[0], values: details.dashboard.trend.map((item) => item.sport), counts: details.dashboard.trend.map((item) => item.sportCount) },
      { label: scoreName[2], values: details.dashboard.trend.map((item) => item.final), counts: details.dashboard.trend.map((item) => item.finalCount) },
    ] } });
  add('parentDiscipline', [label('Datum', 'Date'), scoreName[1], label('Zapisi', 'Records')],
    details.dashboard.trend.filter((item) => item.discipline !== null).map((item) => [item.date, values(item.discipline), item.disciplineCount]), scores.disciplineCount,
    { chart: { kind: 'trend', labels: chartDates, limit: 100, unit: '%', series: [{ label: scoreName[1],
      values: details.dashboard.trend.map((item) => item.discipline), counts: details.dashboard.trend.map((item) => item.disciplineCount) }] } });
  const assessmentColumns = [label('Datum', 'Date'), label('Izvor', 'Source'), ...ratingLabels, label('Ukupno /10', 'Overall /10')];
  const assessment = (item: typeof details.evaluations[number]) =>
    [item.date, assessmentSource[item.source as keyof typeof assessmentSource], ...abilityFields.map((key) => item.ratings[key]), item.overall];
  const selected = details.evaluations.filter((item) => ['baseline', 'periodic', 'final'].includes(item.source));
  add('abilities', assessmentColumns, selected.map(assessment), selected.length);
  const latest = summarizePaired(pairedAbilities(details, 'latest'));
  const final = summarizePaired(pairedAbilities(details, 'final'));
  const followUp = final.count ? final : latest;
  const followUpLabel = final.count ? assessmentSource.final : assessmentSource.periodic;
  add('progress', [label('Sposobnost', 'Ability'), assessmentSource.baseline, followUpLabel, label('Promjena', 'Change')],
    abilityFields.map((field, index) => [ratingLabels[index], followUp.baseline?.[field] ?? null, followUp.followUp?.[field] ?? null,
      followUp.baseline && followUp.followUp ? values(followUp.followUp[field] - followUp.baseline[field]) : null]), followUp.records,
    { methodology: label('Uspoređuju se potvrđene evaluacije iste polusezone. Promjena je nedostupna bez usporedivog para.',
      'Confirmed assessments from the same half-season are compared. Change is unavailable without a comparable pair.'),
      chart: followUp.count ? { kind: 'radar', labels: ratingLabels, ratings: [
        { label: assessmentSource.baseline, values: followUp.baseline }, { label: followUpLabel, values: followUp.followUp },
      ] } : undefined });
  const participation = (['regular', 'tournament'] as const).map((key, index) => {
    const m = details.matches[key];
    return [index ? label('Turnirske utakmice', 'Tournament fixtures') : label('Redovne utakmice', 'Regular matches'),
      m.appearances, m.player_stats.minutes_played.total, m.player_stats.goals.total, m.player_stats.assists.total,
      m.player_stats.minutes_played.count, m.player_stats.goals.count, m.player_stats.assists.count];
  });
  const squads = details.tournaments.flatMap(t => t.teams?.map(team => ({ ...team, event: t.name })) ?? []);
  for (const team of squads) participation.push([
    [team.event, team.name, team.placement, team.invited ? label('Pozvan', 'Invited') : null].filter(Boolean).join(' · '),
    team.played, null, null, null, null, null, null,
  ]);
  add('parentMatches', [label('Vrsta', 'Type'), label('Nastupi', 'Appearances'), label('Minute', 'Minutes'), label('Golovi', 'Goals'),
    label('Asistencije', 'Assists'), label('Poznata minutaža', 'Known minutes'), label('Poznati golovi', 'Known goals'), label('Poznate asistencije', 'Known assists')],
    participation, details.matches.regular.appearances + details.matches.tournament.appearances +
      squads.reduce((count, team) => count + team.played, 0),
    { methodology: label('Poznati zapisi iskazani su u odnosu na broj nastupa. Turnirska evaluacija prikazuje se jednom po turniru.',
      'Known records are shown against appearances. Tournament assessments are shown once per tournament.') });
  for (const [id, source] of [['matchAssessments', 'match'], ['tournamentAssessments', 'tournament']] as const) {
    const points = details.evaluations.filter((item) => item.source === source);
    add(id, assessmentColumns, points.map(assessment), points.length);
  }
  const logo = scope.school.logo;
  const seasonNames = [...new Set(allowed.filter((item) => categories.includes(item.name))
    .flatMap((item) => scope.seasons.filter((season) => season.id === item.season_id).map((season) => season.name)))].sort();
  const payload: Omit<GeneratedReport, 'generatedAt' | 'revision'> = {
    template: 'parent', title: parent ? label('Izvješće o razvoju djeteta', 'Child development report') : config.title || labelReport,
    templateLabel: labelReport, language, layout: config.layout ?? defaultReportLayout,
    school: scope.school.name, subject: [name, categories.join(' / ')].filter(Boolean).join(' · '),
    season: scope.seasons.find((item) => item.id === seasonId)?.name ?? (seasonNames.join(' / ') || '—'),
    logo: logo && (/^https:\/\//i.test(logo) || /^\/(?![\/\\])/.test(logo) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) ? logo : null,
    author: `${user.first_name} ${user.last_name}`.trim(),
    periods: [{ from: range.from ?? details.dashboard.period.dateFrom ?? null, to: range.to ?? details.dashboard.period.dateTo ?? null }],
    sections: config.sections.map((id) => sections.get(id) ?? invalid('Invalid parent report section')),
    conclusion: parent ? '' : config.conclusion, recommendations: parent ? '' : config.recommendations,
  };
  const revision = createHash('sha256').update(JSON.stringify({ payload, schoolId, playerId, actor: user.id })).digest('hex');
  return { ...payload, generatedAt: new Date().toISOString(), revision };
}
