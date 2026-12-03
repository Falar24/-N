import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createServerGeminiClient,
  DEFAULT_GEMINI_MODEL,
  isGeminiConfigured,
} from '../src/server/ai/gemini.ts';

const ROOT_DIR = process.cwd();

function collectFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

test('1. Client source and Vite config never reference server secrets or @google/genai', () => {
  const clientFiles = [
    ...collectFiles(path.join(ROOT_DIR, 'src/client')),
    path.join(ROOT_DIR, 'src/App.tsx'),
    path.join(ROOT_DIR, 'src/main.tsx'),
  ];

  const forbiddenPatterns = [
    'GEMINI_API_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'DATABASE_URL',
    'DATABASE_RUNTIME_URL',
    'SESSION_SECRET',
    '@google/genai',
  ];

  for (const filePath of clientFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        content.includes(pattern),
        false,
        `Forbidden server reference "${pattern}" found in client file ${filePath}`
      );
    }
  }

  const viteConfig = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');
  assert.equal(viteConfig.includes('GEMINI_API_KEY'), false);
  assert.equal(viteConfig.includes('SUPABASE_SERVICE_ROLE_KEY'), false);
});

test('2. Server-side Gemini client requires GEMINI_API_KEY and uses supported model alias', () => {
  assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-4-hydrogen');
  assert.equal(isGeminiConfigured({}), false);
  assert.throws(() => createServerGeminiClient({}), /GEMINI_API_KEY is not configured/);

  const client = createServerGeminiClient({ GEMINI_API_KEY: 'test-key-placeholder' });
  assert.ok(client);
  assert.equal(isGeminiConfigured({ GEMINI_API_KEY: 'test-key-placeholder' }), true);
});

test('3. All schema tables have RLS enabled and policies defined in 0002_rls_policies.sql', () => {
  const schemaSql = fs.readFileSync(
    path.join(ROOT_DIR, 'supabase/migrations/0001_initial_schema.sql'),
    'utf8'
  );
  const rlsSql = fs.readFileSync(
    path.join(ROOT_DIR, 'supabase/migrations/0002_rls_policies.sql'),
    'utf8'
  );

  const tableMatches = Array.from(
    schemaSql.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+)/g),
    (m) => m[1]
  );
  assert.ok(tableMatches.length >= 15);

  for (const table of tableMatches) {
    assert.ok(
      rlsSql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`),
      `Missing ENABLE ROW LEVEL SECURITY for table public.${table}`
    );
    assert.ok(
      rlsSql.includes(`ON public.${table}`),
      `Missing RLS policy for table public.${table}`
    );
  }
});

test('4. Vercel config and .env.example contain required production settings without secrets', () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'vercel.json'), 'utf8')) as {
    buildCommand: string;
    outputDirectory: string;
    rewrites: Array<{ source: string; destination: string }>;
  };

  assert.equal(vercelConfig.buildCommand, 'npm run build');
  assert.equal(vercelConfig.outputDirectory, 'dist');
  assert.ok(
    vercelConfig.rewrites.some((r) => r.source === '/api/(.*)' && r.destination === '/api')
  );
  assert.ok(vercelConfig.rewrites.some((r) => r.destination === '/index.html'));

  const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  const requiredVars = [
    'GEMINI_API_KEY=',
    'APP_URL=',
    'DATABASE_URL=',
    'DATABASE_RUNTIME_URL=',
    'REQUIRE_SEPARATE_RUNTIME_DB=',
    'SUPABASE_URL=',
    'SUPABASE_ANON_KEY=',
    'SUPABASE_SERVICE_ROLE_KEY=',
    'SEED_DEMO_DATA=',
    'VITE_SUPABASE_URL=',
    'VITE_SUPABASE_ANON_KEY=',
    'VITE_ENABLE_DEMO_LOGIN=',
  ];

  for (const v of requiredVars) {
    assert.ok(envExample.includes(v), `Missing ${v} in .env.example`);
  }
});

test('5. Express app has no in-memory store coupling and schema.sql includes full RLS policies', () => {
  const appSource = fs.readFileSync(path.join(ROOT_DIR, 'src/server/app.ts'), 'utf8');
  assert.equal(appSource.includes('AcademyDataStore'), false);
  assert.equal(appSource.includes('InMemoryRepository'), false);
  assert.equal(appSource.includes('createSeededStore'), false);

  const schemaSql = fs.readFileSync(path.join(ROOT_DIR, 'src/server/db/schema.sql'), 'utf8');
  const migration001 = fs.readFileSync(
    path.join(ROOT_DIR, 'supabase/migrations/0001_initial_schema.sql'),
    'utf8'
  );
  const tableMatches = Array.from(
    migration001.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+)/g),
    (m) => m[1]
  );

  for (const table of tableMatches) {
    assert.ok(
      schemaSql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`),
      `src/server/db/schema.sql is missing ENABLE ROW LEVEL SECURITY for ${table}`
    );
    assert.ok(
      schemaSql.includes(`ON public.${table}`),
      `src/server/db/schema.sql is missing RLS policies for ${table}`
    );
  }
});

