import { InMemoryRepository } from '../src/server/db/in-memory-repository.ts';
import { createSeededStore } from '../src/server/db/store.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../src/server/app.ts';
import { createDefaultRepository } from '../src/server/db/index.ts';
import { runMigrations } from '../src/server/db/migrate.ts';
import type { PgConnectionLike } from '../src/server/db/postgres.ts';
import { PostgresRepository } from '../src/server/db/postgres-repository.ts';
import { RepositoryError } from '../src/server/db/repository.ts';
import { toDeterministicUuid } from '../src/server/db/seed-postgres.ts';

interface RecordedQuery {
  text: string;
  values?: unknown[];
}

function createFakePgPool(
  responder: (text: string, values?: unknown[]) => { rows: QueryResultRow[]; rowCount?: number }
): { pool: PgConnectionLike; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const exec = async <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>> => {
    queries.push({ text, values });
    const res = responder(text, values);
    return {
      rows: res.rows as R[],
      rowCount: res.rowCount ?? res.rows.length,
      command: 'SELECT',
      oid: 0,
      fields: [],
    };
  };

  const fakeClient = {
    query: exec,
    release: () => undefined,
  } as unknown as PoolClient;

  const pool: PgConnectionLike = {
    query: exec,
    connect: async () => fakeClient,
    end: async () => undefined,
  };

  return { pool, queries };
}

test('PostgreSQL migrations 0001, 0002, and 0003 define all tables, indexes, and hardened RLS policies', async () => {
  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
  const schemaSql = await fs.readFile(path.join(migrationsDir, '0001_initial_schema.sql'), 'utf8');
  const rlsSql = await fs.readFile(path.join(migrationsDir, '0002_rls_policies.sql'), 'utf8');
  const hardeningSql = await fs.readFile(path.join(migrationsDir, '0003_rls_hardening.sql'), 'utf8');

  const expectedTables = [
    'schools',
    'users',
    'seasons',
    'categories',
    'coach_category_assignments',
    'players',
    'player_category_history',
    'training_sessions',
    'attendance_records',
    'player_evaluations',
    'development_plans',
    'matches',
    'match_appearances',
    'parent_player_links',
    'revoked_tokens',
  ];

  for (const tbl of expectedTables) {
    assert.match(schemaSql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i'));
    assert.match(rlsSql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY;`, 'i'));
  }

  assert.match(schemaSql, /auth_user_id UUID UNIQUE/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.current_app_user_id\(\)/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.is_school_admin\(/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.is_coach_assigned_to_category\(/);
  assert.match(rlsSql, /CREATE OR REPLACE FUNCTION public\.is_parent_linked_to_player\(/);
  assert.match(rlsSql, /CREATE POLICY revoked_tokens_deny_all ON public\.revoked_tokens/);

  const migration0004Sql = await fs.readFile(path.join(migrationsDir, '0004_multiple_head_coaches.sql'), 'utf8');

  // Migration 0003 hardening checks
  assert.match(hardeningSql, /chk_player_evaluations_overall_rating_range/);
  assert.match(hardeningSql, /idx_categories_season/);
  assert.match(hardeningSql, /idx_trainings_coach/);
  assert.match(hardeningSql, /idx_matches_coach/);
  assert.match(hardeningSql, /idx_evaluations_evaluator/);
  assert.match(hardeningSql, /idx_dev_plans_created_by/);
  assert.match(hardeningSql, /is_head_coach_assigned_to_category\(school_id, category_id\)/);
  assert.match(hardeningSql, /role <> 'SUPERADMIN'/);

  // Migration 0004 checks
  assert.match(migration0004Sql, /DROP INDEX IF EXISTS public\.idx_one_head_coach_per_category/);
  assert.match(migration0004Sql, /idx_coach_assignments_category_role/);
});

test('runMigrations applies SQL files in order and skips already applied ones', async () => {
  const appliedSet = new Set<string>();
  const { pool } = createFakePgPool((text, values) => {
    if (text.includes('SELECT 1 FROM public.schema_migrations')) {
      const filename = String(values?.[0] ?? '');
      return { rows: appliedSet.has(filename) ? [{ '?column?': 1 }] : [] };
    }
    if (text.includes('INSERT INTO public.schema_migrations')) {
      appliedSet.add(String(values?.[0] ?? ''));
    }
    return { rows: [] };
  });

  const firstRun = await runMigrations(pool);
  assert.deepEqual(firstRun, [
    '0001_initial_schema.sql',
    '0002_rls_policies.sql',
    '0003_rls_hardening.sql',
    '0004_multiple_head_coaches.sql',
    '0006_matches_tournaments.sql',
    '0007_scoring_and_discipline.sql',
    '0008_semester_baseline_evaluation.sql',
    '0009_periodic_player_evaluation.sql',
    '0010_training_roster_confirmation.sql',
    '0011_multi_school_structure.sql',
    '0012_multi_school_backfill.sql',
    '0013_work_session_security.sql',
    '0014_business_context.sql',
    '0015_administrator_invariants.sql',
    '0016_administration_master_data.sql',
    '0017_training_business_scope.sql',
    '0018_evaluation_business_scope.sql',
    '0019_competition_business_scope.sql',
    '0020_reporting_business_scope.sql',
    '0021_parent_business_scope.sql',
    '0022_business_authorization_consolidation.sql',
    '0023_school_membership_administration.sql',
    '0024_school_invitation_lifecycle.sql',
    '0025_system_administration.sql',
    '0026_administration_consolidation.sql',
    '0027_work_scope_revision.sql',
    '0028_system_administration_directory.sql',
    '0029_production_work_sessions.sql',
    '0030_tournament_rosters.sql',
    '0031_historical_training_metadata.sql',
    '0032_controlled_training_deletion.sql',
    '0033_dashboard_record_availability.sql',
    '0034_restrict_legacy_table_privileges.sql',
    '0035_invitation_identity_resolution.sql',
  ]);

  const secondRun = await runMigrations(pool);
  assert.deepEqual(secondRun, []);
});

test('PostgresRepository safely returns null/false for non-UUID identifiers and reports health', async () => {
  const { pool, queries } = createFakePgPool((text) => {
    if (text === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    return { rows: [] };
  });
  const repo = new PostgresRepository(pool);

  assert.equal(await repo.ping(), true);
  assert.equal(await repo.findUserById('not-a-uuid'), null);
  assert.equal(await repo.getSchoolById('school-demo-a'), null);
  assert.equal(await repo.hasSchool('invalid'), false);
  assert.equal(await repo.getPlayerById('invalid'), null);
  assert.equal(await repo.getCategoryById('invalid'), null);
  assert.equal(await repo.getSeasonById('invalid'), null);
  assert.equal(await repo.getTrainingById('invalid'), null);
  assert.equal(await repo.getMatchById('invalid'), null);
  assert.equal(await repo.getEvaluationById('invalid'), null);
  assert.equal(await repo.getDevelopmentPlanById('invalid'), null);

  // Only SELECT 1 was sent to PostgreSQL; invalid UUIDs never caused 22P02 query errors
  assert.equal(queries.length, 1);
});

test('PostgresRepository createSchoolWithDefaults aborts transaction cleanly on duplicate admin email', async () => {
  const { pool, queries } = createFakePgPool((text) => {
    if (text.includes('FROM public.users WHERE LOWER(email)')) {
      return { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] };
    }
    return { rows: [] };
  });
  const repo = new PostgresRepository(pool);

  await assert.rejects(
    () =>
      repo.createSchoolWithDefaults({
        name: 'NK Test',
        short_name: 'NKT',
        address: '',
        city: 'Zagreb',
        country: 'HR',
        contact_email: 'info@nktest.hr',
        phone: '',
        initial_admin: {
          first_name: 'Admin',
          last_name: 'Test',
          email: 'existing@demo-skola.hr',
          password_hash: 'hash',
        },
      }),
    (err) => err instanceof RepositoryError && err.status === 409
  );

  assert.ok(queries.some((q) => q.text === 'BEGIN'));
  assert.ok(queries.some((q) => q.text === 'ROLLBACK'));
  assert.ok(!queries.some((q) => q.text.includes('INSERT INTO public.schools')));
});

test('createApp wires custom PostgresRepository for /api/health', async () => {
  const { pool } = createFakePgPool(() => ({ rows: [{ '?column?': 1 }] }));
  const repo = new PostgresRepository(pool);
  const { app } = createApp(repo);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind server');
  }

  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, { status: 'ok', storage: 'database' });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('createApp reports 503 degraded when PostgreSQL ping fails', async () => {
  const failingPool: PgConnectionLike = {
    query: async () => {
      throw new Error('ECONNREFUSED');
    },
    connect: async () => {
      throw new Error('ECONNREFUSED');
    },
    end: async () => undefined,
  };
  const repo = new PostgresRepository(failingPool);
  const { app } = createApp(repo);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind server');
  }

  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.deepEqual(body, { status: 'degraded' });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('createDefaultRepository refuses in-memory fallback in production or Vercel environments', () => {
  assert.throws(
    () => createDefaultRepository({ NODE_ENV: 'production' }),
    /DATABASE_URL environment variable is required in production/
  );
  assert.throws(
    () => createDefaultRepository({ VERCEL: '1' }),
    /DATABASE_URL environment variable is required in production/
  );
  assert.throws(
    () => createDefaultRepository({ NODE_ENV: 'production', DATABASE_URL: '   ' }),
    /DATABASE_URL environment variable is required in production/
  );

  const prevDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5432/academy_test';
  try {
    const prodRepo = createDefaultRepository({
      NODE_ENV: 'production',
      DATABASE_URL: process.env.DATABASE_URL,
    });
    assert.equal(prodRepo.storageBackend, 'database');
  } finally {
    if (prevDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = prevDbUrl;
    }
  }
});

test('toDeterministicUuid generates valid stable UUIDs', () => {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const a1 = toDeterministicUuid('school-demo-a');
  const a2 = toDeterministicUuid('school-demo-a');
  const b1 = toDeterministicUuid('school-demo-b');

  assert.match(a1, uuidRegex);
  assert.equal(a1, a2);
  assert.notEqual(a1, b1);

  const existing = '123e4567-e89b-12d3-a456-426614174000';
  assert.equal(toDeterministicUuid(existing), existing);
});

test('Scoring migration preserves the legacy default and defines event uniqueness and private data policies', async () => {
  const sql = await fs.readFile(path.join(process.cwd(), 'supabase/migrations/0007_scoring_and_discipline.sql'), 'utf8');
  assert.match(sql, /rating_scale smallint NOT NULL DEFAULT 5/);
  assert.match(sql, /one_evaluation_per_training_player/);
  assert.match(sql, /PRIMARY KEY \(school_id, event_type, event_id, player_id\)/);
  assert.match(sql, /FOREIGN KEY \(rule_id, school_id\)/);
  assert.match(sql, /event_discipline ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /attendance_private_columns.+AS RESTRICTIVE/);
});

test('PostgreSQL and in-memory reads expose the same normalized sports scores', async () => {
  const store = createSeededStore();
  const memory = new InMemoryRepository(store);
  for (const id of ['eval-demo-1', 'eval-demo-b-1']) {
    const raw = store.playerEvaluations.get(id)!;
    const uuid = toDeterministicUuid(id);
    const { pool } = createFakePgPool((sql) => ({
      rows: sql.includes('public.player_evaluations') ? [{ ...raw, id: uuid }] : [],
    }));
    const pg = new PostgresRepository(pool);
    const pgResult = await pg.getEvaluationById(uuid);
    const memoryResult = await memory.getEvaluationById(id);
    assert.equal(pgResult?.rating_scale, memoryResult?.rating_scale);
    assert.equal(pgResult?.technical_rating, memoryResult?.technical_rating);
    assert.equal(pgResult?.overall_rating, memoryResult?.overall_rating);
    assert.equal(pgResult?.comment_adjustment, memoryResult?.comment_adjustment);
  }
});

test('Semester migration adds scoped dates, a unique snapshot, and server-only writes without a backfill', async () => {
  const sql = await fs.readFile(path.join(process.cwd(), 'supabase/migrations/0008_semester_baseline_evaluation.sql'), 'utf8');
  assert.match(sql, /PRIMARY KEY \(school_id, season_id, kind, player_id\)/);
  assert.match(sql, /AFTER INSERT ON public\.player_evaluations/);
  assert.match(sql, /ON CONFLICT \(school_id, season_id, kind, player_id\) DO NOTHING/);
  assert.match(sql, /semester_baselines ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FOREIGN KEY \(training_id, school_id, category_id, season_id\)/);
  assert.doesNotMatch(sql, /CREATE POLICY .* FOR (INSERT|UPDATE|ALL)/);
});

test('Periodic evaluation migration adds scoped assessments without altering training ratings', async () => {
  const sql = await fs.readFile(path.join(process.cwd(), 'supabase/migrations/0009_periodic_player_evaluation.sql'), 'utf8');
  assert.match(sql, /WHERE kind = 'periodic'/);
  assert.match(sql, /WHERE kind = 'final'/);
  assert.match(sql, /overall_rating numeric\(4,2\) GENERATED ALWAYS AS/);
  assert.match(sql, /FOREIGN KEY \(school_id, season_id, semester_kind\)/);
  assert.match(sql, /periodic_player_evaluations ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /ALTER TABLE public\.(attendance_records|player_evaluations)/);
});
