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
  const migration0005Sql = await fs.readFile(path.join(migrationsDir, '0005_rls_runtime_role.sql'), 'utf8');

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

  // Migration 0005 least-privilege runtime role & RLS helper checks
  assert.match(migration0005Sql, /CREATE ROLE academy_runtime/i);
  assert.match(migration0005Sql, /NOINHERIT/i);
  assert.match(migration0005Sql, /NOBYPASSRLS/i);
  assert.match(migration0005Sql, /GRANT authenticated TO academy_runtime/i);
  assert.match(migration0005Sql, /REVOKE ALL ON TABLE public\.revoked_tokens FROM PUBLIC, authenticated, academy_runtime/i);
  assert.match(migration0005Sql, /REVOKE ALL ON TABLE public\.revoked_tokens FROM anon/i);
  assert.match(migration0005Sql, /CREATE OR REPLACE FUNCTION public\.get_school_staff_profiles/i);
  assert.match(migration0005Sql, /CREATE OR REPLACE FUNCTION public\.complete_training_session_from_attendance/i);
  assert.match(migration0005Sql, /CREATE OR REPLACE FUNCTION public\.complete_match_from_appearances/i);
  assert.match(migration0005Sql, /CREATE OR REPLACE FUNCTION public\.is_coach_assigned_to_player_session_history/i);
  assert.equal(/PASSWORD\s+'/i.test(migration0005Sql), false, 'Migration must not hardcode role passwords');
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
    '0005_rls_runtime_role.sql',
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
  const prevRuntimeUrl = process.env.DATABASE_RUNTIME_URL;
  process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5432/academy_test';
  try {
    const prodRepo = createDefaultRepository({
      NODE_ENV: 'production',
      DATABASE_URL: process.env.DATABASE_URL,
    });
    assert.equal(prodRepo.storageBackend, 'database');

    assert.throws(
      () =>
        createDefaultRepository({
          NODE_ENV: 'production',
          DATABASE_URL: process.env.DATABASE_URL,
          REQUIRE_SEPARATE_RUNTIME_DB: 'true',
        }),
      /DATABASE_RUNTIME_URL environment variable is required/
    );

    const dualPoolRepo = createDefaultRepository({
      NODE_ENV: 'production',
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_RUNTIME_URL: 'postgres://academy_runtime:runtimepass@127.0.0.1:6543/academy_test',
      REQUIRE_SEPARATE_RUNTIME_DB: 'true',
    });
    assert.equal(dualPoolRepo.storageBackend, 'database');
  } finally {
    if (prevDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = prevDbUrl;
    }
    if (prevRuntimeUrl === undefined) {
      delete process.env.DATABASE_RUNTIME_URL;
    } else {
      process.env.DATABASE_RUNTIME_URL = prevRuntimeUrl;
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
