import { withPgTransaction, type PgConnectionLike, type QueryableDb } from '../db/postgres.ts';
import type { SupabaseAuthProvider, VerifiedSupabaseToken } from './supabase-auth.ts';

export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const schoolRoles = ['SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT'] as const;
type SchoolRole = typeof schoolRoles[number];
export const administrationReasons = ['MEMBERSHIP_ADMINISTRATION', 'SCHOOL_SETTINGS', 'ADMINISTRATIVE_REVIEW'] as const;
type AdministrationReason = typeof administrationReasons[number];

export type AuthorizedWorkContext =
  | { kind: 'school'; schoolId: string; role: SchoolRole }
  | { kind: 'system'; role: 'SUPERADMIN' }
  | { kind: 'school_administration'; schoolId: string; role: 'SUPERADMIN' };

export type ContextSelection =
  | { kind: 'school'; schoolId: string; role: SchoolRole }
  | { kind: 'system' }
  | { kind: 'school_administration'; schoolId: string; reason: AdministrationReason };

export class WorkSessionError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
  }
}

export function initialPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || Buffer.byteLength(value) > 72) {
    throw new WorkSessionError(400, 'INVALID_PASSWORD');
  }
  return value;
}

export type WorkSessionAction = 'login' | 'inspect' | 'contexts' | 'select_context' | 'logout' | 'change_initial_password';
type AuditAction = WorkSessionAction | 'school_administration' | 'context_invalidated';

type Operation =
  | { action: Exclude<WorkSessionAction, 'select_context' | 'logout'> }
  | { action: 'select_context'; expectedVersion: string; selection: ContextSelection }
  | { action: 'logout'; expectedVersion: string };

interface Identity {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  active: boolean;
}

export interface WorkSessionSnapshot {
  user: Omit<Identity, 'active'>;
  sessionId: string;
  contextVersion: string;
  context: AuthorizedWorkContext | null;
  mustChangePassword: boolean;
  contexts: {
    schools: SchoolOption[];
    system: boolean;
    administration: { schoolId: string; name: string }[];
  };
}

interface SessionRow {
  id: string;
  user_id: string;
  credential_version: string;
  context_version: string;
  school_id: string | null;
  school_role: SchoolRole | null;
  system_context: boolean;
  expired: boolean;
  revoked: boolean;
}

interface SchoolOption {
  schoolId: string;
  name: string;
  role: SchoolRole;
}

const sessionFields = `id, user_id, credential_version::text, context_version::text,
  school_id, school_role, system_context, expires_at <= clock_timestamp() AS expired, revoked_at IS NOT NULL AS revoked`;

function storedContext(session: SessionRow): AuthorizedWorkContext | null {
  if (session.system_context) {
    return session.school_id
      ? { kind: 'school_administration', schoolId: session.school_id, role: 'SUPERADMIN' }
      : { kind: 'system', role: 'SUPERADMIN' };
  }
  if (session.school_id && session.school_role) {
    return { kind: 'school', schoolId: session.school_id, role: session.school_role };
  }
  return null;
}

function mayUseContext(context: AuthorizedWorkContext, schools: SchoolOption[], system: boolean, administration: { schoolId: string }[]) {
  if (context.kind === 'school') {
    return schools.some((option) => option.schoolId === context.schoolId && option.role === context.role);
  }
  return system && (context.kind === 'system' || administration.some((school) => school.schoolId === context.schoolId));
}

async function saveContext(
  db: QueryableDb, session: SessionRow, selection: ContextSelection | AuthorizedWorkContext | null,
) {
  const schoolId = selection && 'schoolId' in selection ? selection.schoolId : null;
  const schoolRole = selection?.kind === 'school' ? selection.role : null;
  const reason = selection && 'reason' in selection ? selection.reason : null;
  const result = await db.query<SessionRow>(
    `UPDATE public.work_sessions
     SET school_id = $2, school_role = $3, system_context = $4, system_reason = $5,
         context_version = context_version + 1
     WHERE id = $1 AND context_version = $6 RETURNING ${sessionFields}`,
    [session.id, schoolId, schoolRole, selection !== null && selection.kind !== 'school', reason, session.context_version],
  );
  if (!result.rows[0]) throw new WorkSessionError(409, 'STALE_CONTEXT');
  return result.rows[0];
}

async function audit(
  db: QueryableDb, action: AuditAction, outcome: 'success' | 'denied',
  actor: string | null, session: string | null,
  context: AuthorizedWorkContext | null = null, reason: string | null = null,
) {
  await db.query(
    `INSERT INTO public.work_session_security_events
       (actor_user_id, work_session_id, school_id, effective_role, action, outcome, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor, session, context && 'schoolId' in context ? context.schoolId : null, context?.role ?? null, action, outcome, reason],
  );
}

export class WorkSessions {
  constructor(private readonly pool: PgConnectionLike, private readonly production = false) {}

  async changeInitialPassword(verified: VerifiedSupabaseToken, current: unknown, replacement: unknown, auth: SupabaseAuthProvider) {
    if (!verified.emailConfirmed || !verified.email) throw new WorkSessionError(401, 'CONFIRMED_PASSWORD_LOGIN_REQUIRED');
    if (!auth.canProvisionUsers()) throw new WorkSessionError(503, 'AUTH_PROVISIONING_UNAVAILABLE');
    if (typeof current !== 'string' || Buffer.byteLength(current) > 72 || !current) {
      throw new WorkSessionError(400, 'INVALID_PASSWORD');
    }
    const password = initialPassword(replacement);
    if (current === password) throw new WorkSessionError(400, 'PASSWORD_MUST_DIFFER');
    const email = verified.email;
    return withPgTransaction(this.pool, async (db) => {
      const { rows: [identity] } = await db.query<{ id: string }>(
        'SELECT id FROM public.users WHERE auth_user_id = $1 AND active AND lower(email) = $2 FOR UPDATE',
        [verified.authUserId, email.trim().toLowerCase()],
      );
      if (!identity) throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      const pending = await db.query(
        'SELECT 1 FROM public.user_auth_security WHERE user_id = $1 AND must_change_password AND pending_reset IS NULL AND pending_auth_activation IS NULL',
        [identity.id],
      );
      if (!pending.rowCount) throw new WorkSessionError(409, 'PASSWORD_CHANGE_UNAVAILABLE');
      const signIn = await auth.signInWithPassword(email, current);
      if (signIn?.authUserId !== verified.authUserId) throw new WorkSessionError(401, 'INVALID_CREDENTIALS');
      await auth.updateAuthUser(verified.authUserId, { password });
      await db.query(this.production ? 'SELECT public.academy_finish_initial_password($1)'
        : 'SELECT public.advance_work_session_credentials($1,false)', [identity.id]);
      await audit(db, 'change_initial_password', 'success', identity.id, null);
      return { success: true };
    });
  }

  async auditDenied(action: WorkSessionAction, code: string, verifiedAuthUserId?: string) {
    const actor = verifiedAuthUserId && uuidPattern.test(verifiedAuthUserId)
      ? (await this.pool.query<{ id: string }>(
        'SELECT id FROM public.users WHERE auth_user_id = $1', [verifiedAuthUserId],
      )).rows[0]?.id
      : null;
    await audit(this.pool, action, 'denied', actor ?? null, null, null, code);
  }

  async operate(verified: VerifiedSupabaseToken, operation: Operation): Promise<WorkSessionSnapshot | { success: true }> {
    const proof = verified.workSession;
    if (!proof || !uuidPattern.test(verified.authUserId) || !uuidPattern.test(proof.id) ||
        !Number.isSafeInteger(proof.passwordAuthenticatedAt) || proof.passwordAuthenticatedAt <= 0 ||
        !Number.isSafeInteger(proof.expiresAt) || proof.expiresAt <= Math.floor(Date.now() / 1000)) {
      await this.auditDenied(operation.action, 'FRESH_AUTH_REQUIRED', verified.authUserId);
      throw new WorkSessionError(401, 'FRESH_AUTH_REQUIRED');
    }

    let actor: string | null = null;
    let knownSession: string | null = null;
    try {
      return await withPgTransaction(this.pool, async (db) => {
        // Global changes and all application sessions for this identity use the same lock order.
        const identity = (await db.query<Identity>(
          'SELECT id, first_name, last_name, email, active FROM public.users WHERE auth_user_id = $1 FOR UPDATE',
          [verified.authUserId],
        )).rows[0];
        if (!identity) throw new WorkSessionError(401, 'IDENTITY_NOT_LINKED');
        actor = identity.id;
        if (!identity.active) throw new WorkSessionError(403, 'IDENTITY_INACTIVE');
        if (proof.expiresAt <= Math.floor(Date.now() / 1000)) {
          throw new WorkSessionError(401, 'FRESH_AUTH_REQUIRED');
        }

        const security = (await db.query<{
          credential_version: string; fresh_password_after: string; must_change_password: boolean;
        }>(`SELECT credential_version::text, fresh_password_after::text, must_change_password
             FROM public.user_auth_security WHERE user_id = $1 FOR SHARE`, [identity.id])).rows[0];
        const credentialVersion = security?.credential_version ?? '0';
        const mustChangePassword = security?.must_change_password ?? false;
        if (security && BigInt(proof.passwordAuthenticatedAt) <= BigInt(security.fresh_password_after)) {
          throw new WorkSessionError(401, 'FRESH_AUTH_REQUIRED');
        }

        let session = (await db.query<SessionRow>(
          `SELECT ${sessionFields} FROM public.work_sessions WHERE auth_session_id = $1 FOR UPDATE`, [proof.id],
        )).rows[0];
        const created = !session;
        if (session) {
          if (session.user_id !== identity.id) throw new WorkSessionError(401, 'SESSION_IDENTITY_MISMATCH');
          knownSession = session.id;
          if (session.revoked || session.expired || session.credential_version !== credentialVersion) {
            throw new WorkSessionError(401, 'SESSION_INVALID');
          }
        } else {
          // A refresh token (or old client bearer) cannot bootstrap app authorization.
          if (operation.action !== 'login') throw new WorkSessionError(401, 'LOGIN_REQUIRED');
          session = (await db.query<SessionRow>(
            `INSERT INTO public.work_sessions(user_id, auth_session_id, credential_version, expires_at)
             VALUES ($1, $2, $3, now() + interval '12 hours') RETURNING ${sessionFields}`,
            [identity.id, proof.id, credentialVersion],
          )).rows[0];
        }

        if ('expectedVersion' in operation && operation.expectedVersion !== session.context_version) {
          throw new WorkSessionError(409, 'STALE_CONTEXT');
        }
        if (operation.action === 'logout') {
          await db.query('UPDATE public.work_sessions SET revoked_at = clock_timestamp() WHERE id = $1', [session.id]);
          await audit(db, 'logout', 'success', identity.id, session.id);
          return { success: true };
        }

        const system = !mustChangePassword && Boolean((await db.query(
          'SELECT 1 FROM public.global_user_roles WHERE user_id = $1 FOR SHARE', [identity.id],
        )).rows[0]);
        const schools = mustChangePassword ? [] : (await db.query<SchoolOption>(
          `SELECT s.id AS "schoolId", s.name, r.role FROM public.school_memberships m
           JOIN public.school_membership_roles r USING (school_id, user_id)
           JOIN public.schools s ON s.id = m.school_id
           WHERE m.user_id = $1 AND m.status = 'active' AND r.status = 'active' AND s.active
             AND NOT EXISTS (SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = s.id)
           ORDER BY s.id, r.role FOR SHARE OF m, r, s`, [identity.id],
        )).rows;
        const administration = system ? (await db.query<{ schoolId: string; name: string }>(
          `SELECT s.id AS "schoolId", s.name FROM public.schools s
           WHERE s.active AND NOT EXISTS (
             SELECT 1 FROM public.platform_administration_schools p WHERE p.school_id = s.id
           ) ORDER BY s.id FOR SHARE OF s`,
        )).rows : [];

        const previous = storedContext(session);
        if (operation.action === 'select_context') {
          if (mustChangePassword) throw new WorkSessionError(403, 'PASSWORD_CHANGE_REQUIRED');
          const requested: AuthorizedWorkContext = operation.selection.kind === 'school'
            ? operation.selection
            : operation.selection.kind === 'system'
              ? { kind: 'system', role: 'SUPERADMIN' }
              : { kind: 'school_administration', schoolId: operation.selection.schoolId, role: 'SUPERADMIN' };
          if (!mayUseContext(requested, schools, system, administration)) {
            throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
          }
          session = await saveContext(db, session, operation.selection);
          const reason = operation.selection.kind === 'school_administration' ? operation.selection.reason : null;
          await audit(db, reason ? 'school_administration' : 'select_context', 'success', identity.id, session.id, requested, reason);
        } else if (previous && !mayUseContext(previous, schools, system, administration)) {
          session = await saveContext(db, session, null);
          await audit(db, 'context_invalidated', 'success', identity.id, session.id, previous);
        } else if (created && schools.length + Number(system) === 1) {
          const selected: AuthorizedWorkContext = system
            ? { kind: 'system', role: 'SUPERADMIN' }
            : { kind: 'school', schoolId: schools[0].schoolId, role: schools[0].role };
          session = await saveContext(db, session, selected);
          await audit(db, 'select_context', 'success', identity.id, session.id, selected);
        }

        if (operation.action === 'login') {
          await audit(db, 'login', 'success', identity.id, session.id, storedContext(session));
        }
        return {
          user: { id: identity.id, first_name: identity.first_name, last_name: identity.last_name, email: identity.email },
          sessionId: session.id,
          contextVersion: session.context_version,
          context: storedContext(session),
          mustChangePassword,
          contexts: { schools, system, administration },
        };
      });
    } catch (error) {
      // The business transaction has already rolled back. Record only stable codes.
      if (error instanceof WorkSessionError) {
        await audit(this.pool, operation.action, 'denied', actor, knownSession, null, error.code);
      }
      throw error;
    }
  }
}
