import { randomUUID } from 'node:crypto';
import { withPgTransaction, type PgConnectionLike } from '../db/postgres.ts';
import type { Router } from 'express';
import { UserRole } from '../../shared/types.ts';
import { initialPassword, WorkSessionError } from '../security/work-sessions.ts';
import type { SupabaseAuthProvider } from '../security/supabase-auth.ts';
import { EventResponse } from './business-events.ts';
import { field, required, text, uuid, type Endpoint } from './business-master-data.ts';

const roles = [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH, UserRole.PARENT];
const coaching = [UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH];

function name(value: unknown) {
  const result = text(value);
  if (!result || result.length > 150) throw new WorkSessionError(400, 'INVALID_NAME');
  return result;
}

function list(value: unknown, maximum: number): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > maximum || value.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new WorkSessionError(400, 'INVALID_ENROLLMENTS');
  }
  return value;
}

function enrollments(value: unknown) {
  const records = list(value, 30).map((item) => {
    if (!Array.isArray(item.roles) || !item.roles.length || item.roles.length > roles.length ||
        new Set(item.roles).size !== item.roles.length) throw new WorkSessionError(400, 'INVALID_SCHOOL_ROLE');
    return {
      school_id: uuid(item.school_id),
      roles: item.roles.map((role) => required(field(role, roles), 'INVALID_SCHOOL_ROLE')),
      coaching_assignments: list(item.coaching_assignments ?? [], 100).map((assignment) => ({
        category_id: uuid(assignment.category_id),
        role: required(field(assignment.role, coaching), 'INVALID_COACH_ROLE'),
      })),
      parent_links: list(item.parent_links ?? [], 100).map((link) => ({
        player_id: uuid(link.player_id),
        relationship: required(field(link.relationship ?? 'parent', ['parent', 'guardian'] as const), 'INVALID_RELATIONSHIP'),
      })),
    };
  });
  if (!records.length || new Set(records.map((record) => record.school_id)).size !== records.length) {
    throw new WorkSessionError(400, 'INVALID_ENROLLMENTS');
  }
  return records;
}

export function registerSystemAdministration(router: Router, endpoint: Endpoint, auth: SupabaseAuthProvider) {
  for (const [resource, field] of [['users', 'users'], ['enrollment-categories', 'categories']] as const) {
    router.get('/system/' + resource, endpoint(async (db, scope) => {
      if (scope.effective_role !== 'SYSTEM_GLOBAL') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      const { rows } = await db.query<{ entry: object }>(
        'SELECT public.academy_system_administration_directory($1) AS entry', [resource],
      );
      return { [field]: rows.map(({ entry }) => entry) };
    }, undefined, true));
  }
  for (const resource of ['users', 'schools'] as const) {
    router.post('/' + resource, endpoint(async (db, scope, req, proof) => {
      if (scope.effective_role !== 'SYSTEM_GLOBAL') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      if (!proof) throw new WorkSessionError(403, 'MEMBERSHIP_REAUTH_REQUIRED');
      if (!auth.canProvisionUsers()) throw new WorkSessionError(503, 'AUTH_PROVISIONING_UNAVAILABLE');
      const body = req.body ?? {};
      const account = resource === 'schools' ? body.administrator ?? {} : body;
      const email = typeof account.email === 'string' ? account.email.trim().toLowerCase() : '';
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkSessionError(400, 'INVALID_EMAIL');
      const password = initialPassword(account.password);
      const activationId = randomUUID();
      const data = JSON.stringify({
        activation_id: activationId, email, first_name: name(account.first_name), last_name: name(account.last_name),
        ...(resource === 'schools' ? { school: { name: name(body.name), short_name: name(body.short_name) } }
          : { enrollments: enrollments(body.enrollments) }),
      });
      const sql = 'SELECT public.academy_system_admin($1,$2,$3,$4,$5,$6) AS result';
      const params = [data, proof.id, proof.passwordAuthenticatedAt, proof.expiresAt];
      await db.query('SAVEPOINT system_create_preflight');
      await db.query(sql, ['prepare_create', null, ...params]);
      await db.query('ROLLBACK TO SAVEPOINT system_create_preflight');
      const created = await auth.createAuthUser({
        email, password, firstName: account.first_name.trim(), lastName: account.last_name.trim(),
        active: false, emailConfirmed: false, schoolId: '', role: UserRole.PARENT,
      }).catch(() => { throw new WorkSessionError(409, 'AUTH_PROVISIONING_FAILED'); });
      req.systemProvisionedAuthId = created.authUserId;
      const { rows: [row] } = await db.query<{ result: { id: string; school_id: string | null } }>(sql, ['finish_create', created.authUserId, ...params]);
      req.systemAuditTarget = row.result.id;
      return new AccountCreated(row.result, email, activationId);
    }, resource === 'schools' ? 'system_school_create' : 'system_user_create', true, true));
  }

  for (const operation of ['deactivate', 'reset_password', 'grant_global', 'revoke_global', 'grant_school_admin', 'revoke_school_admin'] as const) {
    router.post('/system/users/:id/' + operation.replaceAll('_', '-'), endpoint(async (db, scope, req, proof) => {
      if (scope.effective_role !== 'SYSTEM_GLOBAL') throw new WorkSessionError(403, 'CONTEXT_NOT_AVAILABLE');
      if (!proof) throw new WorkSessionError(403, 'MEMBERSHIP_REAUTH_REQUIRED');
      if ((operation === 'reset_password' || operation === 'deactivate') && !auth.canProvisionUsers()) throw new WorkSessionError(503, 'AUTH_PROVISIONING_UNAVAILABLE');
      const password = operation === 'reset_password' ? initialPassword(req.body?.password) : undefined;
      const resetId = password === undefined ? null : randomUUID();
      const data = resetId ? { reset_id: resetId } : operation.endsWith('_school_admin')
        ? { school_id: uuid(req.body?.school_id) } : null;
      const { rows: [row] } = await db.query<{ result: { id: string; auth_id?: string } }>(
        'SELECT public.academy_system_admin($1,$2,$3,$4,$5,$6) AS result',
        [operation, uuid(req.params.id), data && JSON.stringify(data), proof.id, proof.passwordAuthenticatedAt, proof.expiresAt],
      );
      if (operation === 'deactivate' && row.result.auth_id) {
        return new AccountDeactivated(row.result.id, row.result.auth_id);
      }
      return password === undefined ? { id: row.result.id } : new PasswordReset(row.result.id, resetId!, password);
    }, 'system_' + operation, true, true));
  }
}

export class AccountCreated {
  constructor(private account: { id: string }, private email: string, private capability: string) {}

  async confirm(auth: SupabaseAuthProvider, pool: PgConnectionLike) {
    try {
      await applyAuthTransition(pool, this.account.id, this.capability, 'activate', (subject) =>
        auth.updateAuthUser(subject, { active: true }));
    } catch {
      return new EventResponse(503, { ...this.account, error: 'AUTH_PROVISIONING_ACTIVATION_REQUIRED' });
    }
    let confirmation = 'unavailable';
    try {
      if (auth.sendAccountConfirmation) {
        await auth.sendAccountConfirmation(this.email);
        confirmation = 'requested';
      }
    } catch { /* The unconfirmed account remains gated. */ }
    return new EventResponse(201, { ...this.account, confirmation });
  }
}

export class AccountDeactivated {
  constructor(public id: string, private authId: string) {}

  async apply(auth: SupabaseAuthProvider) {
    try {
      await auth.updateAuthUser(this.authId, { active: false });
      return new EventResponse(200, { id: this.id });
    } catch {
      return new EventResponse(503, { id: this.id, error: 'AUTH_DEACTIVATION_INCOMPLETE' });
    }
  }
}

export class PasswordReset {
  constructor(public id: string, private capability: string, private password: string) {}

  async apply(auth: SupabaseAuthProvider, pool: PgConnectionLike) {
    try {
      await applyAuthTransition(pool, this.id, this.capability, 'reset', (subject) =>
        auth.updateAuthUser(subject, { password: this.password }));
      return new EventResponse(200, { id: this.id });
    } catch {
      return new EventResponse(503, { error: 'PASSWORD_RESET_INCOMPLETE' });
    }
  }
}

async function applyAuthTransition(
  pool: PgConnectionLike, id: string, capability: string, transition: 'activate' | 'reset',
  apply: (subject: string) => Promise<void>,
) {
  await withPgTransaction(pool, async (db) => {
    const sql = 'SELECT public.academy_complete_auth_transition($1,$2,$3,$4) AS subject';
    const { rows: [row] } = await db.query<{ subject: string }>(sql, [id, capability, transition, false]);
    await apply(row.subject);
    await db.query(sql, [id, capability, transition, true]);
  });
}

declare module 'express-serve-static-core' {
  interface Request {
    systemProvisionedAuthId?: string;
    systemAuditTarget?: string;
  }
}
