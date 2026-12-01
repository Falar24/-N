import type { NextFunction, Request, Response } from 'express';
import { UserRole, type User } from '../../shared/types.ts';
import type { AcademyDataStore } from '../db/store.ts';
import { verifySessionToken } from '../security/auth.ts';

export interface AuthContext {
  user: User;
  schoolId: string;
  tokenJti: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

export function requireAuth(store: AcademyDataStore) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
    }

    if (store.revokedTokenIds.has(payload.jti)) {
      return res.status(401).json({ error: 'Unauthorized: Session has been logged out' });
    }

    const user = store.users.get(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized: User account not found' });
    }

    if (!user.active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    const school = store.schools.get(user.school_id);
    if (!school) {
      return res.status(403).json({ error: 'Assigned school does not exist' });
    }

    if (user.role !== UserRole.SUPERADMIN && !school.active) {
      return res.status(403).json({ error: 'School account is deactivated' });
    }

    req.auth = {
      user,
      schoolId: user.school_id,
      tokenJti: payload.jti,
    };

    next();
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!allowedRoles.includes(req.auth.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
    }
    next();
  };
}

/**
 * Central multi-tenant isolation helper.
 * Non-SUPERADMIN users can NEVER override or access any school_id other than their own.
 */
export function resolveScopedSchoolId(
  req: AuthenticatedRequest,
  res: Response,
  store: AcademyDataStore,
  requestedSchoolId?: string | null
): string | null {
  if (!req.auth) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }

  const { user } = req.auth;
  const trimmedRequested = requestedSchoolId?.trim();

  if (user.role === UserRole.SUPERADMIN) {
    const targetId = trimmedRequested || user.school_id;
    if (!store.schools.has(targetId)) {
      res.status(404).json({ error: 'Requested school not found' });
      return null;
    }
    return targetId;
  }

  if (trimmedRequested && trimmedRequested !== user.school_id) {
    res.status(403).json({
      error: 'Forbidden: Cross-school data access denied (school_id mismatch)',
    });
    return null;
  }

  return user.school_id;
}

/**
 * Verifies resource.school_id === user.school_id for any tenant-scoped resource access.
 */
export function assertResourceBelongsToTenant(
  req: AuthenticatedRequest,
  res: Response,
  resourceSchoolId: string
): boolean {
  if (!req.auth) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  if (req.auth.user.role === UserRole.SUPERADMIN) {
    return true;
  }

  if (req.auth.user.school_id !== resourceSchoolId) {
    res.status(403).json({
      error: 'Forbidden: Cross-school resource access denied',
    });
    return false;
  }

  return true;
}

/**
 * Verifies coach-level category assignment for HEAD_COACH and ASSISTANT_COACH.
 */
export function assertCoachCategoryAccess(
  store: AcademyDataStore,
  req: AuthenticatedRequest,
  res: Response,
  categoryId: string
): boolean {
  if (!req.auth) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  const { user } = req.auth;
  if (user.role === UserRole.SUPERADMIN || user.role === UserRole.SCHOOL_ADMIN) {
    return true;
  }

  if (user.role === UserRole.PARENT) {
    res.status(403).json({ error: 'Forbidden: Parent role cannot access academy-wide category endpoints' });
    return false;
  }

  const assignedIds = store.getAssignedCategoryIdsForCoach(user.id, user.school_id);
  if (!assignedIds.has(categoryId)) {
    res.status(403).json({ error: 'Forbidden: You are not assigned to this category' });
    return false;
  }

  return true;
}

/**
 * Verifies parent-level player link ownership within the parent's school.
 */
export function assertParentLinkedToPlayer(
  store: AcademyDataStore,
  req: AuthenticatedRequest,
  res: Response,
  playerId: string
): boolean {
  if (!req.auth) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }

  const { user } = req.auth;
  if (user.role !== UserRole.PARENT) {
    return true;
  }

  const linkedPlayerIds = store.getLinkedPlayerIdsForParent(user.id, user.school_id);
  if (!linkedPlayerIds.has(playerId)) {
    res.status(403).json({ error: 'Forbidden: Parents can only access data of their linked children' });
    return false;
  }

  return true;
}
