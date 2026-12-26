import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UserRole } from '../../shared/types.ts';
import { withPgTransaction, type PgConnectionLike } from '../db/postgres.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';
import { WorkSessionError } from '../security/work-sessions.ts';
import { field, required, schoolFor, uuid, type Endpoint } from './business-master-data.ts';

const schoolRoles = [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH, UserRole.PARENT];
const coachingRoles = [UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH];
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export class InvitationIssued {
  constructor(public invitation: { email: string }, public token: string) {}

  async send(res: Response, auth: SupabaseAuthProvider) {
    // The local mode can use a manual handoff. The optional native Auth
    // invitation is sent only after the database transaction has committed.
    let authDelivery: 'manual' | 'sent' | 'unavailable' = 'manual';
    try {
      if (auth.sendAccountInvitation) authDelivery = await auth.sendAccountInvitation(this.invitation.email);
    } catch {
      authDelivery = 'unavailable';
    }
    return res.status(201).json({ invitation: this.invitation, token: this.token, authDelivery });
  }
}

function list(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) throw new WorkSessionError(400, 'INVALID_INVITATION');
  return value;
}

function draft(req: Request) {
  const { email, roles, coaching_assignments = [], parent_links = [] } = req.body ?? {};
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new WorkSessionError(400, 'INVALID_INVITATION_EMAIL');
  const selected = list(roles, 4).map((role) => required(field(role, schoolRoles), 'INVALID_SCHOOL_ROLE'));
  if (!selected.length || new Set(selected).size !== selected.length) throw new WorkSessionError(400, 'INVALID_INVITATION_ROLES');
  return {
    address, roles: selected,
    coaches: list(coaching_assignments, 100).map((item) => ({
      role: required(field(item?.role, coachingRoles), 'INVALID_COACH_ROLE'),
      category_id: uuid(item?.category_id, 'INVALID_CATEGORY_ID'),
    })),
    parents: list(parent_links, 100).map((item) => ({
      player_id: uuid(item?.player_id, 'INVALID_PLAYER_ID'),
      relationship: required(field(item?.relationship ?? 'parent', ['parent', 'guardian'] as const), 'INVALID_RELATIONSHIP'),
    })),
  };
}

export function registerInvitationRoutes(router: Router, endpoint: Endpoint, pool: PgConnectionLike, auth: SupabaseAuthProvider, distributedLimits = false) {
  router.get('/invitations', endpoint(async (db, scope) => {
    schoolFor(scope, [UserRole.SCHOOL_ADMIN]);
    const { rows } = await db.query('SELECT public.academy_list_invitations() AS invitation');
    return { invitations: rows.map((row) => row.invitation) };
  }));

  for (const [operation, path] of [['create', '/invitations'], ['resend', '/invitations/:id/resend'],
    ['revoke', '/invitations/:id/revoke']] as const) {
    router.post(path, endpoint(async (db, scope, req, proof) => {
      schoolFor(scope, [UserRole.SCHOOL_ADMIN]);
      if (req.get('X-Work-Session-Reauth') && !proof) throw new WorkSessionError(403, 'MEMBERSHIP_REAUTH_REQUIRED');
      const id = operation === 'create' ? null : uuid(req.params.id);
      const data = operation === 'create' ? draft(req) : null;
      const secret = operation === 'revoke' ? null : randomBytes(32).toString('base64url');
      const { rows: [result] } = await db.query<{ invitation: { email: string } }>(
        'SELECT public.academy_manage_invitation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS invitation',
        [operation, id, data?.address, secret && hash(secret), data?.roles,
          JSON.stringify(data?.coaches ?? []), JSON.stringify(data?.parents ?? []),
          proof?.id, proof?.passwordAuthenticatedAt, proof?.expiresAt],
      );
      return secret ? new InvitationIssued(result.invitation, secret) : { invitation: result.invitation };
    }, 'invitation_change', false, true));
  }

  const limiter = distributedLimits ? [] : [rateLimit({
    windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    message: { error: 'INVITATION_RATE_LIMIT' },
  })];
  for (const decision of ['accept', 'decline', 'lookup'] as const) {
    router.post('/invitations/' + decision, ...limiter, async (req, res) => {
      try {
        if (req.get('X-Work-Session-Protocol') !== '1') return res.status(426).json({ error: 'WORK_SESSION_PROTOCOL_REQUIRED' });
        const bearer = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
        const user = bearer ? await auth.verifyAccessToken(bearer) : null;
        if (decision === 'lookup') {
          if (!user?.invited || !user.emailConfirmed || !user.email) return res.status(401).json({ error: 'INVITATION_UNAVAILABLE' });
          const invitations = await withPgTransaction(pool, async (db) =>
            (await db.query('SELECT * FROM public.academy_pending_invitations($1)', [user.email])).rows);
          return res.set('Cache-Control', 'no-store').json({ invitations });
        }
        if (!user?.email || !user.emailConfirmed || !user.workSession) return res.status(401).json({ error: 'CONFIRMED_PASSWORD_LOGIN_REQUIRED' });
        const { token, invitation_id, first_name, last_name } = req.body ?? {};
        const byIdentity = invitation_id !== undefined;
        const valid = byIdentity
          ? user.invited && token === undefined && typeof invitation_id === 'string' &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(invitation_id)
          : typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
        if (!valid ||
            [first_name, last_name].some((value) => value !== undefined && (typeof value !== 'string' || value.length > 100))) {
          return res.status(400).json({ error: 'INVALID_INVITATION' });
        }
        const status = await withPgTransaction(pool, async (db) => {
          const { rows: [row] } = await db.query(
            byIdentity
              ? 'SELECT public.academy_resolve_identity_invitation($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome'
              : 'SELECT public.academy_resolve_invitation($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome',
            [user.authUserId, user.email, byIdentity ? invitation_id : hash(token), decision, first_name ?? null, last_name ?? null,
              user.workSession!.id, user.workSession!.passwordAuthenticatedAt, user.workSession!.expiresAt],
          );
          return row.outcome;
        });
        if (status === 'rate_limited') return res.status(429).json({ error: 'INVITATION_RATE_LIMIT' });
        if (status === 'unavailable') return res.status(404).json({ error: 'INVITATION_UNAVAILABLE' });
        return res.json({ status });
      } catch (error) {
        if (error instanceof Error && 'code' in error && ['23514', '23505', '40001', '40P01'].includes(String(error.code))) {
          return res.status(409).json({ error: 'INVITATION_CONFLICT' });
        }
        return res.status(500).json({ error: 'INVITATION_UNAVAILABLE' });
      }
    });
  }
}
