import pg, { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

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

let sharedPool: Pool | null = null;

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

export function createPgPool(connectionString = process.env.DATABASE_URL, verifyTls = false): Pool {
  if (!connectionString || !connectionString.trim()) {
    throw new Error('DATABASE_URL environment variable is required to initialize PostgreSQL pool');
  }
  configurePgTypeParsers();

  const useSsl = shouldUseSsl(connectionString);
  const defaultPoolMax = process.env.VERCEL ? 3 : 10;
  const pool = new pg.Pool({
    connectionString: connectionString.trim(),
    max: Number(process.env.PG_POOL_MAX) || defaultPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: useSsl ? { rejectUnauthorized: verifyTls } : false,
  });
  pool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err.message);
  });
  return pool;
}

export function createVerifiedPgPool(connectionString: string, ca?: string): Pool {
  let url: URL;
  try { url = new URL(connectionString); }
  catch { throw new Error('Invalid PostgreSQL connection URI for verified TLS'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
      [...url.searchParams].length || url.hash) {
    throw new Error('Use a PostgreSQL connection URI without options for verified TLS');
  }
  configurePgTypeParsers();
  return new pg.Pool({
    connectionString, max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
  }).on('error', () => console.error('[Verified PostgreSQL Pool Error]'));
}

export function getPgPool(): Pool {
  if (!sharedPool) {
    const url = process.env.DATABASE_URL?.trim();
    sharedPool = process.env.DATABASE_LEGACY_VERIFY_TLS === 'true' && url
      ? createVerifiedPgPool(url, process.env.DATABASE_TLS_CA_PEM?.replace(/\\n/g, '\n'))
      : createPgPool();
  }
  return sharedPool;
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
