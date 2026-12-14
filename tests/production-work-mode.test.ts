import test from 'node:test';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import assert from 'node:assert/strict';
import { productionWorkConfiguration } from '../src/server/security/production-work.ts';
import { createVerifiedPgPool } from '../src/server/db/postgres.ts';

const valid = {
  ENABLE_PRODUCTION_WORK_SESSIONS: 'true', VITE_ENABLE_PRODUCTION_WORK_SESSIONS: 'true',
  VERCEL: '1', VERCEL_ENV: 'production', APP_URL: 'https://academy.example.invalid',
  SUPABASE_URL: 'https://auth.example.invalid', VITE_SUPABASE_URL: 'https://auth.example.invalid',
  SUPABASE_ANON_KEY: 'synthetic', VITE_SUPABASE_ANON_KEY: 'synthetic', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-admin',
  SUPABASE_INVITATION_REDIRECT_URL: 'https://academy.example.invalid/',
  DATABASE_SYSTEM_URL: 'postgresql://academy_work_system.project@db.example.invalid/postgres',
  DATABASE_RUNTIME_URL: 'postgresql://academy_business_runtime.project@db.example.invalid/postgres',
  WORK_RATE_LIMIT_SECRET: 'abc12345'.repeat(8),
};

test('production work activation is opt-in and rejects Preview, mismatched flags and shared logins', () => {
  assert.equal(productionWorkConfiguration({}), undefined);
  assert.equal(productionWorkConfiguration(valid)?.origin, valid.APP_URL);
  for (const change of [{ VERCEL_ENV: 'preview' }, { VITE_ENABLE_PRODUCTION_WORK_SESSIONS: 'false' },
    { ENABLE_LOCAL_WORK_SESSIONS: 'true' }, { DATABASE_RUNTIME_URL: valid.DATABASE_SYSTEM_URL },
    { DATABASE_URL: valid.DATABASE_SYSTEM_URL }, { WORK_RATE_LIMIT_SECRET: 'short' }]) {
    assert.throws(() => productionWorkConfiguration({ ...valid, ...change }));
  }
});

test('verified PostgreSQL refuses URI overrides and requires certificate validation', async () => {
  for (const search of ['?sslmode=disable', '?sslmode=no-verify', '?sslrootcert=unsafe']) {
    assert.throws(() => createVerifiedPgPool(valid.DATABASE_SYSTEM_URL + search));
  }
  const pool = createVerifiedPgPool(valid.DATABASE_SYSTEM_URL, 'synthetic CA fixture');
  try {
    assert.deepEqual((pool as unknown as { options: { ssl: object } }).options.ssl,
      { rejectUnauthorized: true, ca: 'synthetic CA fixture' });
  } finally { await pool.end(); }
});

test('production ingress rejects foreign origins and untrusted IP metadata, and fails closed on limiter errors', async (t) => {
  const { default: express } = await import('express');
  const { productionWorkIngress } = await import('../src/server/security/production-work.ts');
  const app = express();
  let requests = 0;
  let choice: 'allow' | 'deny' | 'failure' = 'allow';
  app.use('/api', productionWorkIngress(valid.APP_URL, valid.WORK_RATE_LIMIT_SECRET, {
    async query<T>() {
      requests++;
      if (choice === 'failure') throw new Error('test failure');
      return { rows: [{ allowed: choice === 'allow' } as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
    },
  }));
  app.post('/api/auth/login', (_req, res) => res.status(200).end());
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const headers = { Host: 'academy.example.invalid', Origin: valid.APP_URL,
    'X-Forwarded-Proto': 'https', 'X-Vercel-Forwarded-For': '192.0.2.1', 'Sec-Fetch-Site': 'same-origin' };
  const submit = (override: Record<string, string> = {}) => new Promise<{
    status?: number; headers: Record<string, string | string[] | undefined>;
  }>((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port: address.port, path: '/api/auth/login',
      method: 'POST', headers: { ...headers, ...override } }, (response) => {
      response.resume();
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers }));
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal((await submit({ Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await submit({ 'X-Vercel-Forwarded-For': '192.0.2.1, 192.0.2.2' })).status, 403);
  assert.equal((await submit({ 'X-Vercel-Forwarded-For': '', 'X-Forwarded-For': '192.0.2.1' })).status, 403);
  assert.equal(requests, 0);
  assert.equal((await submit()).status, 200);
  choice = 'deny';
  const limited = await submit();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers['retry-after'], '900');
  choice = 'failure';
  assert.equal((await submit()).status, 503);
});
