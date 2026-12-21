import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { dashboardObligations } from '../src/server/dashboard-obligations.ts';
import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import { attendanceCoverageForRecords } from '../src/server/training-attendance-coverage.ts';
import type { TrainingRosterDetails } from '../src/shared/training-roster.ts';

test('confirmed historical roster resolves 23 + 2, protects evidence and enforces actor scope and versions', async (t) => {
  const store = createSeededStore();
  const repo = new InMemoryRepository(store);
  const scope = { school_id: 'school-demo-a', category_id: 'test-roster-category', season_id: 'season-demo-a-26-27' };
  const category = { ...store.categories.get('cat-demo-a-26-u11')!, ...scope, id: scope.category_id };
  store.categories.set(category.id, category);
  const headId = 'user-demo-head-coach-a';
  const assistantId = 'user-demo-assistant-coach-a';
  store.setCategoryCoaches(scope.school_id, category.id, headId, [assistantId]);
  const assignment = [...store.coachAssignments.values()].find((item) => item.category_id === category.id && item.user_id === headId)!;
  const training = { ...store.trainingSessions.get('train-demo-a-26-u11-1')!, ...scope, id: 'test-roster-training',
    start_time: null, end_time: null, focus_area: 'unknown' as const,
    title: 'Synthetic first training', status: 'completed' as const, session_date: '2026-08-01', created_at: '2026-12-04T10:00:00Z' };
  store.trainingSessions.set(training.id, training);
  const templatePlayer = store.players.get('player-demo-3')!;
  const templateRecord = [...store.attendanceRecords.values()][0];
  const ids = Array.from({ length: 25 }, (_, index) => 'synthetic-player-' + index);
  for (const [index, id] of ids.entries()) {
    const date = index < 23 ? '2026-08-01' : '2026-08-10';
    store.players.set(id, { ...templatePlayer, id, first_name: 'Synthetic', last_name: String(index),
      category_id: category.id, joined_date: date, created_at: '2026-12-04T11:00:00Z' });
    store.playerHistory.set(id, { ...scope, id, player_id: id, valid_from: date, valid_to: null, notes: '', created_at: training.created_at });
    store.attendanceRecords.set(id, { ...templateRecord, ...scope, id, training_session_id: training.id,
      player_id: id, status: 'present', training_rating: 6, rating_scale: 10 });
  }
  const { app } = createApp(repo);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  async function login(email: string) {
    const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'DemoPass2026!' }) });
    assert.equal(response.status, 200);
    return (await response.json()).token as string;
  }
  const [admin, head, assistant, parent, foreign] = await Promise.all([
    login('admin@demo-skola.hr'), login('glavni.trener@demo-skola.hr'), login('pomocni.trener@demo-skola.hr'),
    login('roditelj@demo-skola.hr'), login('admin@demo-jug.hr'),
  ]);
  const route = `/trainings/${training.id}`;
  function request(token: string, path: string, body?: unknown) {
    return fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  async function roster(token: string): Promise<TrainingRosterDetails> {
    const response = await request(token, route + '/roster');
    assert.equal(response.status, 200);
    return response.json();
  }
  async function obligations() {
    return dashboardObligations(await repo.getDashboardOperations(scope.school_id, [category], '2026-12-11', '2027-01-09'),
      '2026-12-11', new Date('2026-12-11T12:00Z')).obligations.filter((item) => item.type === 'ATTENDANCE');
  }
  assert.equal((await request(parent, route + '/roster')).status, 403);
  assert.equal((await request(foreign, route + '/roster')).status, 403);
  assert.equal((await request(head, '/trainings/unknown/roster')).status, 404);
  assert.equal((await request(assistant, route + '/roster', { version: 0, playerIds: ids })).status, 403);
  assert.equal((await roster(assistant)).canConfirm, false);
  assert.equal((await request(head, route + '/roster', { version: 0, playerIds: [...ids, 'player-demo-5'] })).status, 403);
  const initial = await roster(head);
  assert.deepEqual(initial.coverage, { expected: null, recorded: 25 });
  assert.equal(initial.suggestedIds.length, 23);
  assert.equal(initial.candidates.filter((player) => player.hasEvidence && !player.historical).length, 2);
  assert.equal((await obligations())[0].expected, null);
  const oldPlayers = structuredClone(ids.map((id) => store.players.get(id)));
  const oldRecords = structuredClone(ids.map((id) => store.attendanceRecords.get(id)));
  const before = { version: 0, playerIds: ids };
  assert.equal((await request(head, route + '/roster', { ...before, playerIds: ids.slice(0, 23) })).status, 409);
  const attempts = await Promise.all([request(head, route + '/roster', before), request(admin, route + '/roster', before)]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
  assert.deepEqual((await (await request(head, route + '/attendance')).json()).coverage, { expected: 25, recorded: 25, outside: 0 });
  assert.equal((await obligations()).length, 0);
  assert.deepEqual(ids.map((id) => store.players.get(id)), oldPlayers);
  assert.deepEqual(ids.map((id) => store.attendanceRecords.get(id)), oldRecords);

  const analytics = await repo.getAnalyticsOverview(scope.school_id, { assignedCatIds: new Set([category.id]), reportFacts: true });
  assert.equal(analytics.details.attendance_quality.explicitly_expected, 25);
  assert.equal(analytics.details.attendance_quality.explicit_coverage, 100);
  assert.equal(analytics.details.reportPlayers?.filter((item) => item.attendance.expected === 1).length, 25);
  assert.equal(analytics.details.dashboard.scores.sport, 6);
  assert.equal((await request(admin, route + '/roster', { version: 1, playerIds: ids })).status, 400);
  assert.equal((await request(admin, route + '/roster', { version: 1, playerIds: ids.slice(1), reason: 'Remove participant' })).status, 409);
  assert.equal((await request(admin, route + '/roster', { version: 1, playerIds: [...ids, 'player-demo-5'], reason: 'Additional player expected' })).status, 200);
  const edited = await roster(admin);
  assert.equal(edited.confirmed?.version, 2);
  assert.equal(edited.history[0].reason, 'Additional player expected');
  assert.equal(edited.history[1].playerIds.length, 25);
  assert.equal(edited.coverage.expected, 26);
  assert.equal((await obligations())[0].affectedPlayers, 1);

  const changed = store.players.get(ids[0])!;
  changed.status = 'archived';
  changed.category_id = 'cat-demo-a-26-u13';
  changed.joined_date = '2026-12-11';
  assert.equal((await roster(admin)).coverage.expected, 26);
  const membership = await repo.getTrainingAttendanceMembership(training);
  const confirmed = { ...training, confirmed_roster: ids };
  const savedRecords = ids.map((id) => store.attendanceRecords.get(id)!);
  assert.deepEqual(attendanceCoverageForRecords(confirmed, membership, savedRecords.slice(0, 20), []),
    { expected: 25, recorded: 20, outside: 0 });
  assert.deepEqual(attendanceCoverageForRecords(confirmed, membership, [], []), { expected: 25, recorded: 0, outside: 0 });

  store.coachAssignments.delete(assignment.id);
  assert.equal((await request(head, route + '/roster')).status, 403);
  assert.equal((await request(head, route + '/roster', { version: 2, playerIds: ids, reason: 'Unauthorized' })).status, 403);
});

test('roster migration adds tenant-scoped immutable revisions without backfilling existing trainings', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(new URL('../supabase/migrations/0010_training_roster_confirmation.sql', import.meta.url), 'utf8');
  assert.match(sql, /FOREIGN KEY \(training_id, school_id, category_id, season_id\)/);
  assert.match(sql, /FOREIGN KEY \(player_id, school_id\)/);
  assert.match(sql, /PRIMARY KEY \(training_id, version, player_id\)/);
  assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length, 2);
  assert.match(sql, /REVOKE ALL ON public\.training_roster_revisions, public\.training_roster_members FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT SELECT, INSERT ON public\.training_roster_revisions, public\.training_roster_members TO service_role/);
  assert.doesNotMatch(sql, /^\s*(?:UPDATE|DELETE FROM|INSERT INTO) public\./im);
});
