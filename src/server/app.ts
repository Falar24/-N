import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createDefaultRepository } from './db/index.ts';
import { InMemoryRepository } from './db/in-memory-repository.ts';
import { RepositoryError, type AcademyRepository } from './db/repository.ts';
import type { AcademyDataStore } from './db/store.ts';
import { createApiRouter } from './routes/api.ts';
import { createSupabaseAuthProviderFromEnv, type SupabaseAuthProvider } from './security/supabase-auth.ts';

function isAcademyRepository(candidate: AcademyDataStore | AcademyRepository): candidate is AcademyRepository {
  return typeof (candidate as AcademyRepository).ping === 'function';
}

export interface CreateAppOptions {
  supabaseAuth?: SupabaseAuthProvider;
}

export function createApp(
  customStoreOrRepo?: AcademyDataStore | AcademyRepository,
  options?: CreateAppOptions
) {
  let store: AcademyDataStore | undefined;
  let repo: AcademyRepository;

  if (!customStoreOrRepo) {
    const resolved = createDefaultRepository();
    repo = resolved.repo;
    store = resolved.store;
  } else if (isAcademyRepository(customStoreOrRepo)) {
    repo = customStoreOrRepo;
    store = repo instanceof InMemoryRepository ? repo.store : undefined;
  } else {
    store = customStoreOrRepo;
    repo = new InMemoryRepository(store);
  }

  const supabaseAuth = options?.supabaseAuth ?? createSupabaseAuthProviderFromEnv();

  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  const allowedOrigins = (process.env.APP_URL ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.length > 0) {
    app.use('/api', (req, res, next) => {
      const origin = req.headers.origin;
      if (origin) {
        const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').toLowerCase();
        let isSameOrigin = false;
        try {
          isSameOrigin = Boolean(reqHost && new URL(origin).host.toLowerCase() === reqHost);
        } catch {
          isSameOrigin = false;
        }

        if (!isSameOrigin && !allowedOrigins.includes(origin)) {
          return res.status(403).json({ error: 'Forbidden: CORS origin denied' });
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      }
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
      return next();
    });
  }

  app.use(express.json({ limit: '2mb' }));

  const shouldEnableRateLimit =
    process.env.ENABLE_RATE_LIMIT === 'true' ||
    (process.env.NODE_ENV === 'production' && !customStoreOrRepo);

  if (shouldEnableRateLimit) {
    const loginLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many login attempts, please try again later' },
    });
    app.use('/api/auth/login', loginLimiter);
  }

  app.get('/api/health', async (_req, res, next) => {
    try {
      const ok = await repo.ping();
      if (!ok) {
        return res.status(503).json({ status: 'degraded' });
      }
      return res.json({
        status: 'ok',
        storage: repo instanceof InMemoryRepository ? 'memory' : 'database',
      });
    } catch (err) {
      return next(err);
    }
  });

  app.use('/api', createApiRouter(repo, supabaseAuth));

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof RepositoryError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    console.error('[API Error]', err instanceof Error ? err.message : err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, store, repo };
}
