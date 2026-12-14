import rateLimit from 'express-rate-limit';
import { Router, type Request, type Response } from 'express';
import { acceptsBrowserWorkSession, browserWorkTransport, clearWorkCookie, readWorkCookie, setWorkCookie } from '../security/work-session-cookie.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';
import {
  administrationReasons, schoolRoles, uuidPattern, WorkSessionError, WorkSessions,
  type ContextSelection, type WorkSessionAction,
} from '../security/work-sessions.ts';

export function contextVersion(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new WorkSessionError(400, 'INVALID_CONTEXT_VERSION');
  }
  return value;
}

function readSelection(body: Record<string, unknown> | undefined): ContextSelection {
  if (body?.kind === 'system') return { kind: 'system' };
  const schoolId = body?.schoolId;
  if (typeof schoolId === 'string' && uuidPattern.test(schoolId)) {
    if (body?.kind === 'school' && schoolRoles.some((role) => role === body.role)) {
      return { kind: 'school', schoolId: schoolId.toLowerCase(), role: body.role as typeof schoolRoles[number] };
    }
    const reason = administrationReasons.find((allowed) => allowed === body?.reason);
    if (body?.kind === 'school_administration' && reason) {
      return { kind: 'school_administration', schoolId: schoolId.toLowerCase(), reason };
    }
  }
  throw new WorkSessionError(400, 'INVALID_CONTEXT_SELECTION');
}

export function createWorkSessionRouter(sessions: WorkSessions, auth: SupabaseAuthProvider, businessRouter?: Router, distributedLimits = false) {
  const router = Router();
  router.use((req, res, next) => {
    if (!browserWorkTransport(req)) return next();
    if (!acceptsBrowserWorkSession(req) || req.get('Authorization')) {
      return res.status(403).json({ error: 'BROWSER_SESSION_FORBIDDEN' });
    }
    const cookie = readWorkCookie(req);
    if (!cookie) return next();
    const requested = req.get('X-Work-Session-Id');
    if (requested && requested !== cookie.sessionId) {
      return res.status(409).json({ error: 'STALE_CONTEXT' });
    }
    req.headers.authorization = 'Bearer ' + cookie.token;
    return next();
  });
  const endpoint = (action: WorkSessionAction) => async (req: Request, res: Response) => {
    let handedToService = false;
    let verifiedAuthUserId: string | undefined;
    try {
      if (req.get('X-Work-Session-Protocol') !== '1') {
        throw new WorkSessionError(426, 'WORK_SESSION_PROTOCOL_REQUIRED');
      }

      if (action === 'login') {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        if (!email || !password) throw new WorkSessionError(400, 'CREDENTIALS_REQUIRED');
        const signIn = await auth.signInWithPassword(email, password);
        const verified = signIn ? await auth.verifyAccessToken(signIn.accessToken) : null;
        if (!signIn || !verified || signIn.authUserId !== verified.authUserId) {
          throw new WorkSessionError(401, 'INVALID_CREDENTIALS');
        }
        handedToService = true;
        const result = await sessions.operate(verified, { action });
        if (browserWorkTransport(req) && 'sessionId' in result && verified.workSession) {
          const expiresAt = Math.min(verified.workSession.expiresAt, Math.floor(Date.now() / 1000) + 3600);
          setWorkCookie(req, res, result.sessionId, signIn.accessToken, expiresAt);
          return res.json({ ...result, expiresAt });
        }
        return res.json({ ...result, token: signIn.accessToken, refreshToken: signIn.refreshToken });
      }

      const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      const verified = token ? await auth.verifyAccessToken(token) : null;
      if (!verified) throw new WorkSessionError(401, 'INVALID_ACCESS_TOKEN');
      verifiedAuthUserId = verified.authUserId;

      if (action === 'change_initial_password') {
        const result = await sessions.changeInitialPassword(verified, req.body?.currentPassword, req.body?.newPassword, auth);
        if (browserWorkTransport(req)) clearWorkCookie(req, res);
        return res.json(result);
      }

      if (action === 'select_context') {
        const operation = { action, expectedVersion: contextVersion(req.body?.expectedVersion), selection: readSelection(req.body) };
        handedToService = true;
        return res.json(await sessions.operate(verified, operation));
      }
      if (action === 'logout') {
        const expectedVersion = contextVersion(req.body?.expectedVersion);
        handedToService = true;
        const result = await sessions.operate(verified, { action, expectedVersion });
        if (browserWorkTransport(req)) clearWorkCookie(req, res);
        return res.json(result);
      }
      handedToService = true;
      const result = await sessions.operate(verified, { action });
      if (browserWorkTransport(req) && verified.workSession) {
        return res.json({ ...result, expiresAt: verified.workSession.expiresAt });
      }
      return res.json(result);
    } catch (error) {
      if (error instanceof WorkSessionError) {
        if (!handedToService) {
          try {
            await sessions.auditDenied(action, error.code, verifiedAuthUserId);
          } catch {
            return res.status(500).json({ error: 'SECURITY_AUDIT_UNAVAILABLE' });
          }
        }
        return res.status(error.status).json({ error: error.code });
      }
      return res.status(500).json({ error: 'WORK_SESSION_UNAVAILABLE' });
    }
  };

  router.post('/auth/login', endpoint('login'));
  const passwordLimit = distributedLimits ? [] : [rateLimit({
    windowMs: 60_000, limit: 15, standardHeaders: true, legacyHeaders: false,
    message: { error: 'PASSWORD_CHANGE_RATE_LIMIT' },
  })];
  router.post('/auth/change-initial-password', ...passwordLimit, endpoint('change_initial_password'));
  router.get('/auth/me', endpoint('inspect'));
  router.post('/auth/logout', endpoint('logout'));
  router.get('/me/contexts', endpoint('contexts'));
  router.put('/me/context', endpoint('select_context'));
  if (businessRouter) router.use(businessRouter);
  // No legacy authorization path is reachable while the new model is selected.
  router.use((_req, res) => res.status(403).json({ error: 'WORK_CONTEXT_MODULE_UNAVAILABLE' }));
  return router;
}
