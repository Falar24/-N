import { InMemoryRepository } from './in-memory-repository.ts';
import { getPgPool } from './postgres.ts';
import { PostgresRepository } from './postgres-repository.ts';
import type { AcademyRepository } from './repository.ts';
import { seedPostgresDemoDataIfNeeded } from './seed-postgres.ts';
import { createSeededStore, type AcademyDataStore } from './store.ts';

export function createDefaultRepository(): { repo: AcademyRepository; store?: AcademyDataStore } {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const pool = getPgPool();
    if (process.env.SEED_DEMO_DATA === 'true') {
      void seedPostgresDemoDataIfNeeded(pool).catch((err) => {
        console.error('[DB Seed Warning]', err instanceof Error ? err.message : err);
      });
    }
    return { repo: new PostgresRepository(pool) };
  }

  const store = createSeededStore();
  return { repo: new InMemoryRepository(store), store };
}
