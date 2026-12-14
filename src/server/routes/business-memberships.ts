import type { Request, Router } from 'express';
import { UserRole } from '../../shared/types.ts';
import { WorkSessionError } from '../security/work-sessions.ts';
import { field, flag, required, schoolFor, uuid, type Endpoint } from './business-master-data.ts';

const administrators = [UserRole.SCHOOL_ADMIN];
const schoolRoles = [UserRole.SCHOOL_ADMIN, UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH, UserRole.PARENT];
const coachingRoles = [UserRole.HEAD_COACH, UserRole.ASSISTANT_COACH];
const actions = ['grant_role', 'revoke_role', 'deactivate_membership', 'set_coach_assignment', 'set_parent_link'] as const;

function membershipChange(req: Request) {
  const value: unknown = req.body;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkSessionError(400, 'INVALID_MEMBERSHIP_CHANGE');
  const body = value as Record<string, unknown>;
  const action = required(field(body.action, actions), 'INVALID_MEMBERSHIP_CHANGE');
  const exact = (...fields: string[]) => {
    if (Object.keys(body).some((key) => key !== 'action' && !fields.includes(key))) {
      throw new WorkSessionError(400, 'INVALID_MEMBERSHIP_CHANGE');
    }
  };
  switch (action) {
    case 'grant_role':
    case 'revoke_role':
      exact('role');
      return { action, role: required(field(body.role, schoolRoles), 'INVALID_SCHOOL_ROLE') };
    case 'deactivate_membership':
      exact();
      return { action };
    case 'set_coach_assignment':
      exact('role', 'category_id', 'assigned');
      return { action, role: required(field(body.role, coachingRoles), 'INVALID_COACH_ROLE'),
        subject: uuid(body.category_id, 'INVALID_CATEGORY_ID'), assigned: required(flag(body.assigned), 'INVALID_ASSIGNMENT') };
    case 'set_parent_link': {
      exact('player_id', 'linked', 'relationship');
      const assigned = required(flag(body.linked), 'INVALID_PARENT_LINK');
      if (!assigned && Object.hasOwn(body, 'relationship')) throw new WorkSessionError(400, 'INVALID_MEMBERSHIP_CHANGE');
      return { action, role: UserRole.PARENT, subject: uuid(body.player_id, 'INVALID_PLAYER_ID'), assigned,
        relationship: assigned ? required(field(body.relationship, ['parent', 'guardian'] as const), 'INVALID_RELATIONSHIP') : undefined };
    }
  }
}

export function registerMembershipRoutes(router: Router, endpoint: Endpoint) {
  router.get('/users', endpoint(async (db, scope) => {
    schoolFor(scope, administrators);
    const { rows } = await db.query<{ member: object }>('SELECT public.academy_list_school_members() AS member');
    return { users: rows.map(({ member }) => member) };
  }));

  router.patch('/users/:id', endpoint(async (db, scope, req, proof) => {
    schoolFor(scope, administrators);
    const id = uuid(req.params.id, 'INVALID_MEMBER_ID');
    const change = membershipChange(req);
    if (req.get('X-Work-Session-Reauth') && !proof) throw new WorkSessionError(403, 'MEMBERSHIP_REAUTH_REQUIRED');
    const { rows: [result] } = await db.query<{ member: object }>(
      'SELECT public.academy_change_school_membership($1,$2,$3,$4,$5,$6,$7,$8,$9) AS member',
      [id, change.action, change.role ?? null, change.subject ?? null, change.assigned ?? null,
        change.relationship ?? null, proof?.id ?? null, proof?.passwordAuthenticatedAt ?? null, proof?.expiresAt ?? null],
    );
    return { user: result.member };
  }, 'membership_change', false, true));
}
