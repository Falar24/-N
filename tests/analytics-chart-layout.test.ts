import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutTimeTicks, timePosition } from '../src/client/lib/analytics-chart-layout.ts';

const dates = (...values: string[]) => values.map(Date.parse);
const measure = (label: string) => label.length * 8;
const ticks = (timeline: number[], width: number, locale = 'hr-HR') =>
  layoutTimeTicks(timeline, width, 48, width - 14, locale, measure);

test('one date is centered and uses a localized day and month', () => {
  const timeline = dates('2026-08-01');
  const [croatian] = ticks(timeline, 260);
  const [english] = ticks(timeline, 260, 'en-GB');
  assert.equal(croatian.tickX, (48 + 246) / 2);
  assert.match(croatian.label, /1.*kol/u);
  assert.match(english.label, /1.*Aug/u);
});

test('labels on a clustered axis fit the available width without overlapping', () => {
  const timeline = dates('2026-08-01', '2026-11-27', '2026-12-02', '2026-12-04');
  for (const width of [168, 260, 360, 768, 1920]) {
    const labels = ticks(timeline, width, 'en-GB');
    assert.equal(labels[0].label, 'Aug 2026');
    assert.equal(labels.at(-1)?.label, 'Dec 2026');
    assert.ok(labels.every((label) => label.left >= 0 && label.right <= width));
    assert.ok(labels.slice(1).every((label, index) => label.left - labels[index].right >= 8));
    assert.equal(labels.filter((label) => label.label === 'Dec 2026').length, 1);
  }
  const positions = timeline.map((time) => timePosition(time, timeline[0], timeline[3], 48, 246));
  assert.ok(positions[1] - positions[0] > 15 * (positions[3] - positions[1]));
  assert.ok(positions[2] < positions[3]);
});

test('tick density depends on width and remains collision-free for 2, 30 and 100 dates', () => {
  for (const count of [2, 30, 100]) {
    const timeline = Array.from({ length: count }, (_, index) => Date.UTC(2026, 8, index + 1));
    const narrow = ticks(timeline, 236, 'en-GB');
    const wide = ticks(timeline, 1440, 'en-GB');
    assert.ok(narrow.length >= 2 && wide.length >= narrow.length && wide.length <= count);
    assert.ok(wide.slice(1).every((label, index) => label.left - wide[index].right >= 8));
    if (count === 30) assert.ok(wide.length > narrow.length);
  }
  assert.deepEqual(ticks([], 300), []);
});

test('report column groups keep complete row keys and cover each measure exactly once', async () => {
  const { reportColumnGroups, reportNeedsRowNumbers } = await import('../src/client/lib/report-output.ts');
  for (const [section, count, key] of [
    ['progress', 11, [0, 1, 2, 3]],
    ['attendance', 16, [0, 1, 2]],
    ['scoring', 10, [0, 4, 5]],
    ['performance', 16, [0, 1, 2, 15]],
    ['regular', 15, [0, 1, 2]],
    ['tournamentMatches', 15, [0, 1, 2]],
    ['discipline', 11, [0]],
  ] as const) {
    const groups = reportColumnGroups(section, count);
    assert.ok(groups.length > 1, section);
    assert.ok(groups.every(group => group.length <= 9 && key.every(index => group.includes(index))), section);
    const measures = groups.flat().filter(index => !(key as readonly number[]).includes(index)).sort((a, b) => a - b);
    assert.deepEqual(measures, Array.from({ length: count }, (_, index) => index)
      .filter(index => !(key as readonly number[]).includes(index)), section);
  }
  assert.deepEqual(reportColumnGroups('players', 4), [[0, 1, 2, 3]]);
  const progressRows = [['U11', '2026/27', 'Jesenska', 'Periodična', 1], ['U11', '2026/27', 'Jesenska', 'Završna', 3]];
  assert.equal(reportNeedsRowNumbers('progress', progressRows), false);
  assert.equal(reportNeedsRowNumbers('progress', [...progressRows, [...progressRows[0], 5]]), true);
  assert.ok(reportColumnGroups('progress', 11, true).every(group => group.length <= 8));
});

test('progress displays an explicit sign and at most two localized decimals', async () => {
  const { formatProgress } = await import('../src/shared/analytics-format.ts');
  assert.equal(formatProgress(1.475, 'hr'), '+1,48');
  assert.equal(formatProgress(1.475, 'en'), '+1.48');
  assert.equal(formatProgress(-1.475, 'hr'), '−1,48');
  assert.equal(formatProgress(0, 'en'), '0');
  assert.equal(formatProgress(null, 'hr'), '—');
});
