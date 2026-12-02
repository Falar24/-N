import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { getPgPool, withPgTransaction, type PgConnectionLike } from './postgres.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../../../supabase/migrations');

export async function runMigrations(
  pool: PgConnectionLike,
  migrationsDir = DEFAULT_MIGRATIONS_DIR
): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((name) => name.endsWith('.sql')).sort();
  const applied: string[] = [];

  for (const filename of sqlFiles) {
    const existsRes = await pool.query(
      'SELECT 1 FROM public.schema_migrations WHERE filename = $1 LIMIT 1',
      [filename]
    );
    if (existsRes.rows.length > 0) continue;

    const sql = await fs.readFile(path.join(migrationsDir, filename), 'utf8');
    await withPgTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO public.schema_migrations (filename) VALUES ($1)', [filename]);
    });
    applied.push(filename);
  }

  return applied;
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  dotenv.config();
  const pool = getPgPool();
  runMigrations(pool)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Applied migrations: ${applied.join(', ')}`
          : 'All migrations are already applied.'
      );
    })
    .finally(() => pool.end());
}
