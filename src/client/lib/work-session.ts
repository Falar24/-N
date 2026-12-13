import type { PublicUser, UserRole } from '../../shared/types.ts';

export type WorkSelection = { kind: 'system' } | { kind: 'school'; schoolId: string; role: UserRole };
export type WorkContext = (WorkSelection & { role: UserRole }) | {
  kind: 'school_administration'; schoolId: string; role: 'SUPERADMIN';
};
export interface WorkSnapshot {
  user: Pick<PublicUser, 'id' | 'email' | 'first_name' | 'last_name'>;
  sessionId: string;
  contextVersion: string;
  expiresAt?: number;
  context: WorkContext | null;
  mustChangePassword: boolean;
  contexts: {
    schools: { schoolId: string; name: string; role: UserRole }[];
    system: boolean;
  };
}

export function onlySchoolContext(snapshot: WorkSnapshot): WorkSelection | undefined {
  const { schools, system } = snapshot.contexts;
  if (!snapshot.mustChangePassword && !snapshot.context && !system && schools.length === 1) {
    return { kind: 'school', schoolId: schools[0].schoolId, role: schools[0].role };
  }
}

export function workHeaders(token: string | null, snapshot?: Pick<WorkSnapshot, 'sessionId' | 'contextVersion'>) {
  return {
    'X-Work-Session-Protocol': '1',
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
    ...(snapshot ? { 'X-Work-Session-Id': snapshot.sessionId, 'X-Context-Version': snapshot.contextVersion } : {}),
  };
}

export function browserWorkHeaders(snapshot?: Pick<WorkSnapshot, 'sessionId' | 'contextVersion'>, scope?: string | null) {
  return {
    ...workHeaders(null, snapshot),
    'X-Work-Session-Transport': 'cookie',
    ...(scope ? { 'X-Work-Scope': scope } : {}),
  };
}

// A mounted workspace can only send requests for its own server context.
let workspace: { handle: string; headers: Record<string, string>; invalidated: () => void; controller: AbortController } | undefined;
export function bindWorkspace(headers: Record<string, string>, invalidated: () => void) {
  clearWorkspace();
  const handle = 'workspace:' + crypto.randomUUID();
  workspace = { handle, headers, invalidated, controller: new AbortController() };
  return handle;
}
export function clearWorkspace() {
  workspace?.controller.abort();
  workspace = undefined;
}
export function getWorkspace(handle: string) {
  return workspace?.handle === handle ? workspace : undefined;
}

export function invitationFromUrl(url: URL) {
  const token = url.searchParams.get('invitation');
  if (token !== null) url.searchParams.delete('invitation');
  return token;
}
