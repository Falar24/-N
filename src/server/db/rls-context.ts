import { AsyncLocalStorage } from 'node:async_hooks';
import type { UserRole } from '../../shared/types.ts';

export interface DbRlsContext {
  userId: string;
  authUserId: string | null;
  schoolId: string;
  role: UserRole;
}

export interface SupabaseJwtClaims {
  sub: string;
  role: 'authenticated';
  app_user_id: string;
  app_school_id: string;
  app_role: UserRole;
}

const rlsContextStorage = new AsyncLocalStorage<DbRlsContext>();

export function runWithRlsContext<T>(ctx: DbRlsContext, fn: () => T): T {
  return rlsContextStorage.run(ctx, fn);
}

export function getCurrentRlsContext(): DbRlsContext | undefined {
  return rlsContextStorage.getStore();
}

export function buildSupabaseJwtClaims(ctx: DbRlsContext): SupabaseJwtClaims {
  return {
    sub: ctx.authUserId || ctx.userId,
    role: 'authenticated',
    app_user_id: ctx.userId,
    app_school_id: ctx.schoolId,
    app_role: ctx.role,
  };
}
