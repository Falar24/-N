import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createDefaultRepository, isProductionEnvironment } from './db/index.ts';
import { RepositoryError, type AcademyRepository } from './db/repository.ts';
import { createApiRouter } from './routes/api.ts';
import { createPgPool, getPgPool, type PgConnectionLike } from './db/postgres.ts';
import { createBusinessContextRouter } from './routes/business-context-api.ts';
import { createWorkSessionRouter } from './routes/work-session-api.ts';
import { WorkSessions } from './security/work-sessions.ts';
import { createSupabaseAuthProviderFromEnv, type SupabaseAuthProvider } from './security/supabase-auth.ts';

export interface CreateAppOptions {
  supabaseAuth?: SupabaseAuthProvider;
  workSessionPool?: PgConnectionLike;
  businessPool?: PgConnectionLike;
}

function isLocalService(value?: string) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value ?? '').hostname);
  } catch {
    return false;
  }
}

export function createApp(
  customRepo?: AcademyRepository,
  options?: CreateAppOptions
) {
  const workSessionsEnabled = process.env.ENABLE_LOCAL_WORK_SESSIONS === 'true';
  if (workSessionsEnabled && (
    isProductionEnvironment() ||
    (!options?.workSessionPool && !isLocalService(process.env.DATABASE_URL)) ||
    (!options?.supabaseAuth && !isLocalService(process.env.SUPABASE_URL))
  )) {
    throw new Error('0B.3 work sessions require local services outside production');
  }
  const runtimeUrl = workSessionsEnabled ? process.env.DATABASE_RUNTIME_URL?.trim() : undefined;
  if (runtimeUrl && !isLocalService(runtimeUrl)) {
    throw new Error('0B.4 business runtime requires a local database');
  }
  const repo: AcademyRepository = customRepo ?? createDefaultRepository();
  const supabaseAuth = options?.supabaseAuth ?? createSupabaseAuthProviderFromEnv();

  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(['/api/auth', '/api/me'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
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
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Work-Session-Protocol,X-Work-Session-Id,X-Context-Version');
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
    workSessionsEnabled || process.env.ENABLE_RATE_LIMIT === 'true' ||
    (process.env.NODE_ENV === 'production' && !customRepo);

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

  if (workSessionsEnabled) {
    // Local bound on verification and audit writes. Distributed production
    // enforcement and trusted proxy attribution are separate prerequisites.
    app.use(['/api/auth/me', '/api/auth/logout', '/api/me'], rateLimit({
      windowMs: 60_000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
    }));
  }

  app.get('/api/health', async (_req, res, next) => {
    try {
      const ok = await repo.ping();
      if (!ok) {
        return res.status(503).json({ status: 'degraded' });
      }
      return res.json({
        status: 'ok',
        storage: repo.storageBackend,
      });
    } catch (err) {
      return next(err);
    }
  });

  if (workSessionsEnabled) {
    if (!supabaseAuth.isEnabled()) throw new Error('0B.3 work sessions require a Supabase Auth provider');
    app.use('/api', (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    });
    const businessPool = options?.businessPool ?? (runtimeUrl ? createPgPool(runtimeUrl, true) : undefined);
    const business = businessPool ? createBusinessContextRouter(businessPool, supabaseAuth) : undefined;
    app.use('/api', createWorkSessionRouter(new WorkSessions(options?.workSessionPool ?? getPgPool()), supabaseAuth, business));
  } else {
    app.use('/api', createApiRouter(repo, supabaseAuth));
  }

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

  return { app, repo };
}
