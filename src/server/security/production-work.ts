import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import type { QueryableDb } from '../db/postgres.ts';

export function productionWorkConfiguration(env: NodeJS.ProcessEnv) {
  if (env.ENABLE_PRODUCTION_WORK_SESSIONS !== 'true') return;
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'production' || env.ENABLE_LOCAL_WORK_SESSIONS === 'true' ||
      env.VITE_ENABLE_PRODUCTION_WORK_SESSIONS !== 'true' || env.VITE_ENABLE_LOCAL_WORK_SESSIONS === 'true') {
    throw new Error('Production work sessions require matching Production-only settings');
  }
  const origin = env.APP_URL?.trim() ?? '';
  const auth = env.SUPABASE_URL?.trim() ?? '';
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin ||
      !auth.startsWith('https://') || new URL(auth).origin !== auth || auth !== env.VITE_SUPABASE_URL?.trim() ||
      !env.SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY !== env.VITE_SUPABASE_ANON_KEY ||
      !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_INVITATION_REDIRECT_URL ||
      new URL(env.SUPABASE_INVITATION_REDIRECT_URL).origin !== origin) {
    throw new Error('Production work sessions require canonical HTTPS origins and Auth configuration');
  }
  const systemUrl = env.DATABASE_SYSTEM_URL?.trim();
  const businessUrl = env.DATABASE_RUNTIME_URL?.trim();
  const secret = env.WORK_RATE_LIMIT_SECRET?.trim();
  if (!systemUrl || !businessUrl || !secret || !/^[a-f0-9]{64}$/i.test(secret)) {
    throw new Error('Production work sessions require separate database credentials and a 32-byte rate-limit secret');
  }
  const role = (url: string) => {
    try { return decodeURIComponent(new URL(url).username).split('.')[0]; }
    catch { throw new Error('Invalid production PostgreSQL connection URI'); }
  };
  if (role(systemUrl) !== 'academy_work_system' || role(businessUrl) !== 'academy_business_runtime' ||
      (env.DATABASE_URL && ['academy_work_system', 'academy_business_runtime'].includes(role(env.DATABASE_URL)))) {
    throw new Error('Production PostgreSQL connections must use distinct approved roles');
  }
  return { origin, systemUrl, businessUrl, secret, ca: env.DATABASE_TLS_CA_PEM?.replace(/\\n/g, '\n') };
}

export function productionWorkIngress(origin: string, secret: string, system: QueryableDb): RequestHandler {
  const host = new URL(origin).host;
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const requestOrigin = req.get('origin');
    const site = req.get('Sec-Fetch-Site');
    const ip = req.get('x-vercel-forwarded-for')?.trim() ?? '';
    if (req.get('host') !== host || req.get('x-forwarded-proto') !== 'https' ||
        (requestOrigin && requestOrigin !== origin) ||
        (site && site !== 'same-origin' && site !== 'none') || !isIP(ip)) {
      return res.status(403).json({ error: 'BROWSER_SESSION_FORBIDDEN' });
    }
    const group = req.path === '/auth/login' ? 'login'
      : req.path === '/auth/change-initial-password' ? 'password'
      : /^\/invitations\/(accept|decline|lookup)$/.test(req.path) ? 'invitation'
      : /^\/(auth|me)(\/|$)/.test(req.path) ? 'session' : null;
    if (!group || req.method === 'OPTIONS') return next();
    const key = createHmac('sha256', secret).update(ip).digest('hex');
    try {
      const result = await system.query<{ allowed: boolean }>(
        'SELECT public.academy_consume_work_rate($1,$2) AS allowed', [group, key],
      );
      if (!result.rows[0]?.allowed) {
        res.set('Retry-After', group === 'login' ? '900' : '60');
        return res.status(429).json({ error: 'WORK_RATE_LIMIT' });
      }
      return next();
    } catch {
      return res.status(503).json({ error: 'WORK_SESSION_UNAVAILABLE' });
    }
  };
}
