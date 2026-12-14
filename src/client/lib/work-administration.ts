import { apiRequest } from './api.ts';
import { workHeaders } from './work-session.ts';

export const schoolRoles = ['SCHOOL_ADMIN', 'HEAD_COACH', 'ASSISTANT_COACH', 'PARENT'] as const;
export type SchoolRole = typeof schoolRoles[number];
export type CoachingRole = Extract<SchoolRole, 'HEAD_COACH' | 'ASSISTANT_COACH'>;
export type Relationship = 'parent' | 'guardian';
export type RoleStatus = { role: SchoolRole; status: 'active' | 'inactive' };
export type CoachAssignment = { role: CoachingRole; category_id: string };
export type ParentLink = { player_id: string; relationship: Relationship };

export interface AdminAction {
  path: string;
  method: 'POST' | 'PATCH';
  body: object;
  reauthenticate: boolean;
  label: string;
}

export function assignmentDraft(form: FormData) {
  const roles = schoolRoles.filter((role) => form.has('role:' + role));
  const coaching_assignments: CoachAssignment[] = [];
  for (const role of ['HEAD_COACH', 'ASSISTANT_COACH'] as const) {
    if (roles.includes(role)) {
      for (const category of form.getAll('category:' + role)) {
        coaching_assignments.push({ role, category_id: String(category) });
      }
    }
  }
  const parent_links: ParentLink[] = roles.includes('PARENT')
    ? [...form.entries()].flatMap(([key, value]) => key.startsWith('player:') && (value === 'parent' || value === 'guardian')
      ? [{ player_id: key.slice(7), relationship: value }] : [])
    : [];
  return { roles, coaching_assignments, parent_links };
}

export async function administer<T>(token: string, email: string, action: AdminAction, password: string) {
  const proof = action.reauthenticate
    ? await apiRequest<{ token: string }>('/api/auth/login', {
      method: 'POST', headers: workHeaders(null), body: { email, password },
    })
    : undefined;
  return apiRequest<T>(action.path, {
    method: action.method, token, body: action.body,
    headers: proof ? { 'X-Work-Session-Reauth': proof.token } : undefined,
  });
}
