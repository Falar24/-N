import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { makeManifest, type DemoRow } from '../scripts/demo-school-data.ts';
import { order } from '../scripts/demo-school-db.ts';
import { packTables } from '../scripts/generate-demo-school-sql.ts';

// Split the column and constraint definitions in the checked-in DDL.
function definitions(sql: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const match of sql.matchAll(/'(?:''|[^'])*'|[(),]/g)) {
    if (match[0] === '(') depth++;
    if (match[0] === ')') depth--;
    if (match[0] === ',' && depth === 0) {
      parts.push(sql.slice(start, match.index).trim());
      start = match.index! + 1;
    }
  }
  return [...parts, sql.slice(start).trim()];
}

async function schema() {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(file => /^\d{4}_.+\.sql$/.test(file)).sort();
  const sql = (await Promise.all(files.map(file => readFile(new URL(file, dir), 'utf8'))))
    .join('\n').replace(/--[^\n]*/g, '').replace(/'(?:''|[^'])*'|[A-Z]+/g, token => token.startsWith("'") ? token : token.toLowerCase());
  const tables = new Map<string, { columns: Map<string, string>; constraints: string[] }>();
  for (const [, table, body] of sql.matchAll(/create table (?:if not exists )?public\.(\w+)\s*\(([\s\S]*?)\);/g)) {
    const columns = new Map<string, string>();
    const constraints = [];
    for (const definition of definitions(body)) {
      if (/^(primary key|unique|check|foreign key|constraint)\b/.test(definition)) {
        constraints.push(definition);
      } else {
        const [, name, declaration] = /^(\w+)\s+([\s\S]+)$/.exec(definition)!;
        columns.set(name, declaration);
      }
    }
    tables.set(table, { columns, constraints });
  }
  for (const [, table, body] of sql.matchAll(/alter table public\.(\w+)\s+((?:add|drop|alter)\b[^;]+);/g)) {
    const info = tables.get(table)!;
    for (const operation of definitions(body)) {
      const column = /^add column (\w+)\s+([\s\S]+)$/.exec(operation);
      const nullable = /^alter column (\w+) drop not null$/.exec(operation);
      const type = /^alter column (\w+) type (.+)$/.exec(operation);
      const constraint = /^add constraint (\w+)\s+([\s\S]+)$/.exec(operation);
      const drop = /^drop constraint (?:if exists )?(\w+)$/.exec(operation);
      if (column) info.columns.set(column[1], column[2]);
      else if (nullable) info.columns.set(nullable[1], info.columns.get(nullable[1])!.replace(/\bnot null\b/, ''));
      else if (type) info.columns.set(type[1], info.columns.get(type[1])!.replace(/^\S+/, type[2]));
      else if (constraint) info.constraints.push(`constraint ${constraint[1]} ${constraint[2]}`);
      else if (drop) {
        info.constraints = info.constraints.filter(definition => !definition.startsWith(`constraint ${drop[1]} `));
        for (const [name, declaration] of info.columns) {
          if (drop[1] === `${table}_${name}_check`) {
            info.columns.set(name, declaration.replace(/ check \([\s\S]+$/, ''));
          }
        }
      } else assert.fail(operation);
    }
  }
  return { tables, sql };
}

const keyColumns = (value: string) => value.split(',').map(column => column.trim());
const tuple = (row: DemoRow, keys: string[]) => JSON.stringify(keys.map(key => row[key]));
const timestamps = new Set(['created_at', 'updated_at', 'changed_at']);
const literalDefaults = new Map<string, DemoRow[string]>([
  ['true', true], ['false', false], ["''", ''], ["'parent'", 'parent'], ["'{}'", []], ["'[]'", []],
]);

function checkType(type: string, value: NonNullable<DemoRow[string]>, label: string) {
  switch (type) {
    case 'uuid': assert.match(String(value), /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, label); break;
    case 'date':
      assert.equal(new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10), value, label);
      break;
    case 'timestamptz': assert.ok(typeof value === 'string' && Number.isFinite(Date.parse(value)), label); break;
    case 'text': assert.equal(typeof value, 'string', label); break;
    case 'boolean': assert.equal(typeof value, 'boolean', label); break;
    case 'integer':
    case 'smallint': {
      const limit = type === 'smallint' ? 32768 : 2147483648;
      assert.ok(typeof value === 'number' && Number.isInteger(value) && value >= -limit && value < limit, label);
      break;
    }
    case 'numeric(4,2)':
    case 'numeric(3,1)': assert.ok(typeof value === 'number' && Math.abs(value) < 100, label); break;
    case 'text[]': assert.ok(Array.isArray(value) && value.every(item => typeof item === 'string'), label); break;
    case 'jsonb': assert.doesNotThrow(() => JSON.stringify(value), label); break;
    default: assert.fail(`${label}: nepoznat tip ${type}`);
  }
}

test('SQL manifest explicitly specifies home status for the scheduled friendly', () => {
  const data = makeManifest('2026-12-11');
  const scheduled = data.matches.filter(row => row.status === 'scheduled');
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].opponent, 'NK Srebrni Žir');
  assert.equal(scheduled[0].match_date, '2026-12-14');
  assert.equal(scheduled[0].competition_type, 'friendly');
  assert.equal(scheduled[0].is_home, true);
  assert.ok(data.matches.every(row => typeof row.is_home === 'boolean'));
  assert.ok(data.matches.some(row => row.is_home === false));
  const { tables } = packTables(data);
  assert.equal(tables.matches.rows.at(-1)![tables.matches.columns.indexOf('is_home')], true);
  assert.throws(() => packTables({ sample: [{ enabled: false }, {}] }), /sample.enabled.*2/);
  assert.doesNotThrow(() => packTables({ sample: [{ enabled: false }, { enabled: null }] }));
});

test('each generated row matches migrated column types, defaults, keys and foreign keys', async () => {
  const { tables, sql } = await schema();
  for (const date of ['2026-12-01', '2026-12-11', '2027-07-27']) {
    const raw = makeManifest(date);
    assert.deepEqual(Object.keys(raw).sort(), [...order].sort());
    packTables(raw);
    const materialized: Record<string, DemoRow[]> = {};
    for (const table of order) {
      const { columns, constraints } = tables.get(table)!;
      const keys = constraints.flatMap(definition => {
        const key = /^(?:constraint \w+\s+)?(?:primary key|unique)\s*\(([^)]+)\)/.exec(definition);
        return key ? [keyColumns(key[1])] : [];
      });
      const indexes = [...sql.matchAll(new RegExp(
        `create unique index (?:if not exists )?\\w+\\s+on public\\.${table}\\s*\\((.*?)\\)\\s*(?:where ([^;]+))?;`, 'g',
      ))];
      materialized[table] = raw[table].map((row, index) => {
        const data = { ...row };
        for (const name of Object.keys(row)) assert.ok(columns.has(name), `${table}.${name}`);
        for (const [name, declaration] of columns) {
          const label = `${table}[${index}].${name}`;
          if (declaration.includes('generated always')) {
            assert.ok(!Object.hasOwn(data, name), label);
            data[name] = table === 'event_discipline'
              ? data.event_type === name.replace(/_id$/, '') ? data.event_id : null
              : (Number(data.technical_rating) + Number(data.tactical_rating)
                + Number(data.physical_rating) + Number(data.mental_rating)) / 4;
          } else if (timestamps.has(name)) data[name] = `${date}T00:00:00Z`;
          else if (!Object.hasOwn(data, name)) {
            const expression = /\bdefault\s+('(?:''|[^'])*'|\S+)/.exec(declaration)?.[1];
            if (expression === undefined) data[name] = null;
            else if (/^-?\d+$/.test(expression)) data[name] = Number(expression);
            else {
              assert.ok(literalDefaults.has(expression), `${label}: ${expression}`);
              data[name] = literalDefaults.get(expression)!;
            }
          }
          if (data[name] === null) {
            assert.doesNotMatch(declaration.split('check (')[0], /\b(?:not null|primary key)\b/, label);
            continue;
          }
          checkType(declaration.split(/\s/)[0], data[name], label);
          const enumeration = new RegExp(`check \\(\\s*${name} in \\(([^)]+)\\)`).exec(declaration);
          if (enumeration) {
            const values = enumeration[1].split(',').map(part => part.trim());
            const literal = typeof data[name] === 'string' ? `'${data[name]}'` : String(data[name]);
            assert.ok(values.includes(literal), label);
          }
          const numericCheck = new RegExp(`check \\(\\s*${name} (>=|>) (-?\\d+)\\)`).exec(declaration);
          if (numericCheck) {
            assert.ok(Number(data[name]) >= Number(numericCheck[2]) + (numericCheck[1] === '>' ? 1 : 0), label);
          }
          const between = new RegExp(`check \\(\\s*${name} between (\\d+) and (\\w+)\\)`).exec(declaration);
          if (between) {
            const upper = Number(data[between[2]] ?? between[2]);
            assert.ok(Number(data[name]) >= Number(between[1]) && Number(data[name]) <= upper, label);
          }
          if (/\b(?:unique|primary key)\b/.test(declaration)) {
            if (!keys.some(key => key.length === 1 && key[0] === name)) keys.push([name]);
          }
        }
        return data;
      });
      const verifyUnique = (label: string, rows: DemoRow[], value: (row: DemoRow) => string) => {
        assert.equal(new Set(rows.map(value)).size, rows.length, label);
      };
      for (const key of keys) {
        verifyUnique(`${table}: ${key}`, materialized[table].filter(row => key.every(name => row[name] !== null)),
          row => tuple(row, key));
      }
      for (const [definition, fields, condition] of indexes) {
        const columns = keyColumns(fields);
        const applicable = materialized[table].filter(row => {
          if (!condition) return true;
          if (condition === 'is_current = true') return row.is_current === true;
          const [, name, expected] = /^(\w+) = '([^']+)'$/.exec(condition)
            ?? /^(\w+) is not null$/.exec(condition) ?? assert.fail(definition);
          return expected ? row[name] === expected : row[name] !== null;
        });
        if (definition.includes('idx_one_head_coach_per_category') && sql.includes('drop index if exists public.idx_one_head_coach_per_category')) continue;
        verifyUnique(definition, applicable, row => definition.includes('lower(email)')
          ? String(row.email).toLowerCase() : tuple(row, columns));
      }
    }
    for (const table of order) {
      const { columns, constraints } = tables.get(table)!;
      const references = (fields: string, parent: string, parentFields: string) => {
        const childKeys = keyColumns(fields);
        const parentKeys = keyColumns(parentFields);
        const rows = materialized[table].filter(row => childKeys.every(name => row[name] !== null));
        if (!rows.length) return;
        assert.ok(materialized[parent], `${table} → ${parent}`);
        assert.ok(order.indexOf(parent as typeof order[number]) < order.indexOf(table), `${table} → ${parent}`);
        const parentValues = new Set(materialized[parent].map(row => tuple(row, parentKeys)));
        for (const row of rows) assert.ok(parentValues.has(tuple(row, childKeys)), `${table} → ${parent}: ${childKeys}`);
      };
      for (const [name, declaration] of columns) {
        const ref = /references public\.(\w+)\s*\(([^)]+)\)/.exec(declaration);
        if (ref) references(name, ref[1], ref[2]);
      }
      for (const constraint of constraints) {
        const ref = /foreign key\s*\(([^)]+)\)\s*references public\.(\w+)\s*\(([^)]+)\)/.exec(constraint);
        if (ref) references(ref[1], ref[2], ref[3]);
      }
    }
  }
});

test('generated rows respect the event, attendance and assessment trigger preconditions', () => {
  const data = makeManifest('2026-12-11');
  const byId = (rows: DemoRow[]) => new Map(rows.map(row => [row.id, row]));
  const trainings = byId(data.training_sessions);
  const matches = byId(data.matches);
  const tournaments = byId(data.tournaments);
  const players = byId(data.players);
  const rosterKey = (row: DemoRow, training: DemoRow[string]) =>
    tuple({ ...row, training_id: training }, ['school_id', 'training_id', 'player_id']);
  const roster = new Set(data.training_roster_members.map(row => rosterKey(row, row.training_id)));
  const discipline = new Map(data.event_discipline.filter(row => row.event_type === 'training')
    .map(row => [rosterKey(row, row.event_id), row.status]));
  const scope = ['school_id', 'season_id', 'category_id'];
  const semester = data.season_semesters[0];
  const season = data.seasons[0];
  assert.ok(String(season.start_date) <= String(semester.start_date));
  assert.ok(String(semester.end_date) <= String(season.end_date));

  for (const row of data.attendance_records) {
    assert.ok(roster.has(rosterKey(row, row.training_session_id)));
    if (row.training_rating !== null) assert.ok(Number(row.training_rating) >= 1 && Number(row.training_rating) <= Number(row.rating_scale));
  }
  for (const row of data.event_discipline) {
    assert.equal(players.get(row.player_id)?.category_id, row.category_id);
    if (row.event_type === 'training') assert.ok(roster.has(rosterKey(row, row.event_id)));
    if (row.event_type === 'match') assert.equal(matches.get(row.event_id)?.tournament_id, null);
    if (row.reason_code !== null) assert.equal(row.status, 'absent_excused');
    if (row.late_minutes !== null) assert.ok(['late_excused', 'late_unexcused'].includes(String(row.status)));
    if (row.status === 'absent_unexcused') assert.equal(row.expected, true);
  }
  for (const row of data.matches) {
    if (row.tournament_id === null) assert.equal(row.stage, null);
    else {
      const cup = tournaments.get(row.tournament_id)!;
      assert.ok(row.stage);
      assert.equal(row.competition_type, null);
      assert.ok(String(cup.start_date) <= String(row.match_date) && String(row.match_date) <= String(cup.end_date));
    }
  }
  for (const row of data.tournament_players) assert.equal(players.get(row.player_id)?.category_id, row.category_id);
  for (const row of data.match_appearances) {
    const match = matches.get(row.match_id)!;
    assert.equal(tuple(row, scope), tuple(match, scope));
    assert.equal(players.get(row.player_id)?.category_id, row.category_id);
    assert.ok(Number(row.minutes_played) <= Number(match.duration_minutes));
  }
  const scores = ['technical_rating', 'tactical_rating', 'physical_rating', 'mental_rating', 'overall_rating'];
  const baselines = new Map(data.semester_baselines.map(row => [row.evaluation_id, row]));
  for (const row of data.player_evaluations) {
    assert.equal([row.training_id, row.match_id, row.tournament_id].filter(id => id !== null).length, 1);
    assert.ok(scores.every(name => Number(row[name]) >= 1 && Number(row[name]) <= Number(row.rating_scale)));
    assert.equal(players.get(row.player_id)?.category_id, row.category_id);
    if (row.match_id) assert.equal(matches.get(row.match_id)?.tournament_id, null);
    if (!row.training_id) continue;
    const key = rosterKey(row, row.training_id);
    assert.ok(roster.has(key));
    assert.ok(['on_time', 'late_excused', 'late_unexcused'].includes(String(discipline.get(key))));
    const training = trainings.get(row.training_id)!;
    assert.ok(String(semester.start_date) <= String(training.session_date) && String(training.session_date) <= String(semester.end_date));
    const baseline = baselines.get(row.id)!;
    assert.equal(baseline.training_date, training.session_date);
    assert.equal(baseline.sport_adjustment, row.comment_adjustment);
    assert.equal(tuple(baseline, scores), tuple(row, scores));
  }

  const history = new Map(data.player_category_history.map(row => [row.player_id, row]));
  for (const row of data.periodic_player_evaluations) {
    assert.ok(String(semester.start_date) <= String(row.period_start));
    assert.ok(String(row.period_end) <= String(semester.end_date));
    assert.ok(String(row.period_start) <= String(row.period_end));
    assert.ok(String(row.period_start) <= String(row.evaluation_date));
    if (row.kind === 'final') {
      assert.equal(row.period_start, semester.start_date);
      assert.equal(row.period_end, semester.end_date);
    }
    const membership = history.get(row.player_id)!;
    assert.equal(tuple(row, scope), tuple(membership, scope));
    assert.ok(String(membership.valid_from) <= String(row.period_end));
    assert.ok(String(players.get(row.player_id)?.joined_date) <= String(row.period_end));
  }
});
