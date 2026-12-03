import { InMemoryRepository } from './in-memory-repository.ts';
import { getPgPool, getRuntimePgPool } from './postgres.ts';
import { PostgresRepository } from './postgres-repository.ts';
import type { AcademyRepository } from './repository.ts';
import { createSeededStore } from './store.ts';

export function isProductionEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' || Boolean(env.VERCEL);
}

export function createDefaultRepository(env: NodeJS.ProcessEnv = process.env): AcademyRepository {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const systemPool = getPgPool(databaseUrl);
    const runtimePool = getRuntimePgPool(env);
    return new PostgresRepository(systemPool, {
      runtimePool,
      requireRlsContext: true,
    });
  }

  if (isProductionEnvironment(env)) {
    throw new Error(
      'DATABASE_URL environment variable is required in production. In-memory storage fallback is disabled.'
    );
  }

  // Non-production local development preview fallback when DATABASE_URL is unset
  return new InMemoryRepository(createSeededStore());
}
