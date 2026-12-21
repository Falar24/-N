import { displayPercentage, formatExportNumber } from '../../shared/analytics-format.ts';
import { sanitizeCsvCell } from '../../shared/csv.ts';
import type { AnalyticsOverview } from '../../shared/types.ts';

export type AnalyticsCsvRow = (string | number | null)[];
export function analyticsCsv(rows: AnalyticsCsvRow[], language: 'hr' | 'en' = 'hr') {
  return '\uFEFF' + rows.map((row) => row.map((cell) => sanitizeCsvCell(cell, ';', language === 'hr')).join(';')).join('\r\n') + '\r\n';
}

export function downloadAnalytics(rows: AnalyticsCsvRow[], language: 'hr' | 'en' = 'hr') {
  const url = URL.createObjectURL(new Blob([analyticsCsv(rows, language)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'analitika.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type PublicData = string | number | null | undefined | PublicData[] | { [key: string]: PublicData };
function collectRows(data: PublicData, path: string, rows: AnalyticsCsvRow[]) {
  if (data !== null && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) collectRows(value, `${path} / ${key}`, rows);
  } else {
    const key = path.split(' / ').at(-1) ?? '';
    const rate = /^(attendance_rate|attendance|explicit_coverage|coverage|plan_completion_rate|progress_percent|rate)$/.test(key);
    rows.push([path, typeof data === 'number' && rate ? formatExportNumber(displayPercentage(data)) : data ?? null]);
  }
}

export function overviewExport(overview: AnalyticsOverview, section: string): AnalyticsCsvRow[] {
  const { details, summary } = overview;
  const { dashboard } = details;
  const players = dashboard.rows.map(({ name, category, season, present, late, excused, absent, unknown, attendance, coverage, regular,
    tournament, tournamentInvites, tournamentEventsPlayed, minutes, goals, assists, minutesCount, goalsCount, assistsCount }) =>
    ({ name, category, season, present, late, excused, absent, unknown, attendance, coverage, regular,
      tournament, tournamentInvites, tournamentEventsPlayed, minutes, goals, assists, minutesCount, goalsCount, assistsCount }));
  const referenceIds = new Set(details.evaluations.map((item) => item.id));
  const evaluations = [...details.evaluations, ...details.baseline_references.filter((item) => !referenceIds.has(item.id))].map(({ player_id, source, date, ratings, overall, semester }) => ({
    player: dashboard.players.find((item) => item.id === player_id)?.name, source, date, ratings, overall, semester,
  }));
  const goals = details.development_goals.map(({ player_id, title, status, target_date, progress_percent }) => ({
    player: dashboard.players.find((item) => item.id === player_id)?.name, title, status, target_date, progress_percent,
  }));
  const sections: Record<string, PublicData> = {
    overview: { summary: { ...summary }, scores: dashboard.scores, training: details.training, progress: dashboard.progression, trend: dashboard.trend },
    training: { sessions: details.training, scores: details.scoring.training, focus: dashboard.focus, topics: dashboard.topics, trend: dashboard.trend },
    attendance: { attendance: { present: overview.attendance_breakdown.present, late: overview.attendance_breakdown.late,
      excused: overview.attendance_breakdown.excused, rate: summary.attendance_rate }, coverage: details.attendance_quality, players, trend: dashboard.trend },
    discipline: { classified: dashboard.disciplines, scores: details.scoring },
    abilities: { evaluations, sources: { ...details.evaluation_sources } as PublicData },
    matches: { matches: details.matches, shootouts: dashboard.shootouts, tournaments: details.tournaments, players, scores: details.scoring },
    development: { goals, progress: details.progress as unknown as PublicData },
  };
  const rows: AnalyticsCsvRow[] = [];
  if (section === 'profile') {
    const profile = details.player_profile;
    if (!profile) return rows;
    collectRows({ name: profile.name, position: profile.position, status: profile.status, history: profile.history,
      overview: sections.overview, attendance: sections.attendance, discipline: sections.discipline,
      matches: sections.matches, evaluations, goals }, section, rows);
  } else if (section in sections) collectRows(sections[section], section, rows);
  return rows;
}
