import pg, { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { buildSupabaseJwtClaims, type DbRlsContext } from './rls-context.ts';

let typeParsersConfigured = false;

export function configurePgTypeParsers(): void {
  if (typeParsersConfigured) return;
  // DATE (1082): preserve exact YYYY-MM-DD string without local timezone shifts
  pg.types.setTypeParser(1082, (val: string) => val);
  // TIMESTAMP (1114) & TIMESTAMPTZ (1184): normalize to ISO-8601 UTC string
  pg.types.setTypeParser(1114, (val: string) => new Date(val).toISOString());
  pg.types.setTypeParser(1184, (val: string) => new Date(val).toISOString());
  // NUMERIC / DECIMAL (1700): parse as number
  pg.types.setTypeParser(1700, (val: string) => Number(val));
  // INT8 / BIGINT (20): parse COUNT(*) and sums safely as JS number
  pg.types.setTypeParser(20, (val: string) => Number(val));
  typeParsersConfigured = true;
}

export interface QueryableDb {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>>;
}

export interface PgConnectionLike extends QueryableDb {
  connect(): Promise<PoolClient>;
  end(): Promise<void>;
}

const poolsByConnString = new Map<string, Pool>();

function shouldUseSsl(connectionString: string): boolean {
  if (process.env.DATABASE_SSL === 'false') return false;
  if (process.env.DATABASE_SSL === 'true') return true;
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1';
  } catch {
    return true;
  }
}

export function createPgPool(connectionString = process.env.DATABASE_URL): Pool {
  if (!connectionString || !connectionString.trim()) {
    throw new Error('DATABASE_URL environment variable is required to initialize PostgreSQL pool');
  }
  configurePgTypeParsers();

  const useSsl = shouldUseSsl(connectionString);
  const defaultPoolMax = process.env.VERCEL ? 2 : 10;
  // pg-connection-string SSL parameters can replace the explicit ssl object.
  // Keep TLS configuration in one place for both system and runtime pools.
  const parsedUrl = new URL(connectionString.trim());
  for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) {
    parsedUrl.searchParams.delete(key);
  }
  const rejectUnauthorized = process.env.PG_REJECT_UNAUTHORIZED !== 'false';
  const ca = process.env.PG_CA_CERT?.trim().replace(/\\n/g, '\n');
  const sslOpts = useSsl
    ? {
        rejectUnauthorized,
        ...(ca ? { ca } : {}),
      }
    : false;

  const pool = new pg.Pool({
    connectionString: parsedUrl.toString(),
    max: Number(process.env.PG_POOL_MAX) || defaultPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: sslOpts,
  });
  pool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err.message);
  });
  return pool;
}

export function getPgPool(connectionString = process.env.DATABASE_URL): Pool {
  const normalized = connectionString?.trim();
  if (!normalized) {
    throw new Error('DATABASE_URL environment variable is required to initialize PostgreSQL pool');
  }
  let pool = poolsByConnString.get(normalized);
  if (!pool) {
    pool = createPgPool(normalized);
    poolsByConnString.set(normalized, pool);
  }
  return pool;
}

export function getRuntimePgPool(env: NodeJS.ProcessEnv = process.env): Pool {
  const runtimeUrl = env.DATABASE_RUNTIME_URL?.trim();
  const requireSeparate = env.REQUIRE_SEPARATE_RUNTIME_DB === 'true';
  if (requireSeparate && !runtimeUrl) {
    throw new Error(
      'DATABASE_RUNTIME_URL environment variable is required when REQUIRE_SEPARATE_RUNTIME_DB=true'
    );
  }
  const targetUrl = runtimeUrl || env.DATABASE_URL?.trim();
  if (!targetUrl) {
    throw new Error('DATABASE_RUNTIME_URL or DATABASE_URL environment variable is required');
  }
  return getPgPool(targetUrl);
}

export async function withPgTransaction<T>(
  pool: PgConnectionLike,
  fn: (client: QueryableDb) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore secondary rollback error so original error propagates
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function withPgRlsTransaction<T>(
  pool: PgConnectionLike,
  rlsCtx: DbRlsContext,
  fn: (client: QueryableDb) => Promise<T>
): Promise<T> {
  const claimsJson = JSON.stringify(buildSupabaseJwtClaims(rlsCtx));
  return withPgTransaction(pool, async (client) => {
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [claimsJson]);
    await client.query('SET LOCAL ROLE authenticated');
    return fn(client);
  });
}
