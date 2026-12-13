import React, { useEffect, useRef, useState } from 'react';
import { AuthContext, type AuthContextValue } from './AuthContext.tsx';
import { translations, type Language } from '../i18n/translations.ts';
import { ApiError, apiRequest } from '../lib/api.ts';
import { bindWorkspace, clearWorkspace, onlySchoolContext, workHeaders, type WorkSelection, type WorkSnapshot } from '../lib/work-session.ts';
import type { PublicUser, School } from '../../shared/types.ts';

interface Session {
  bearer: string;
  snapshot: WorkSnapshot;
  token: string | null;
  user: PublicUser | null;
  school: School | null;
}

function expiry(token: string) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return Number(payload.exp) * 1000;
  } catch {
    return 0;
  }
}

export function WorkAuthProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('hr');
  const [session, setSession] = useState<Session | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef<Session | null>(null);
  const generation = useRef(0);

  function store(next: Session | null) {
    latest.current = next;
    setSession(next);
  }

  function clear(message: string | null = null) {
    generation.current++;
    clearWorkspace();
    store(null);
    setChoosing(false);
    setNotice(message);
  }

  function request<T>(path: string, bearer: string, snapshot?: WorkSnapshot, method?: 'POST' | 'PUT', body?: unknown) {
    return apiRequest<T>(path, { method, body, headers: workHeaders(bearer, snapshot) });
  }

  async function publish(bearer: string, snapshot: WorkSnapshot, revision: number) {
    if (generation.current !== revision) return;
    clearWorkspace();
    const context = snapshot.mustChangePassword ? null : snapshot.context;
    const base = { bearer, snapshot, token: null, school: null, user: null };
    store(base);
    if (!context) return;
    const schoolId = context.kind === 'system' ? '' : context.schoolId;
    const school = schoolId
      ? (await request<{ school: School }>('/api/schools/current', bearer, snapshot)).school
      : null;
    if (generation.current !== revision) return;
    const token = bindWorkspace(workHeaders(bearer, snapshot), () => { void revalidate(); });
    store({
      ...base, token, school,
      user: { ...snapshot.user, role: context.role, school_id: schoolId,
        active: true, is_demo: school?.is_demo ?? false, created_at: '', updated_at: '' },
    });
  }

  async function revalidate() {
    const current = latest.current;
    if (!current) return;
    const revision = ++generation.current;
    clearWorkspace();
    store({ ...current, token: null, user: null, school: null });
    try {
      const snapshot = await request<WorkSnapshot>('/api/auth/me', current.bearer, current.snapshot);
      await publish(current.bearer, snapshot, revision);
      if (generation.current === revision && !snapshot.context) setNotice('CONTEXT_NOT_AVAILABLE');
    } catch (error) {
      if (generation.current === revision) clear(error instanceof ApiError && error.status === 401 ? 'SESSION_EXPIRED' : 'CONTEXT_NOT_AVAILABLE');
    }
  }

  const bearer = session?.bearer;
  useEffect(() => {
    if (!bearer) return;
    const deadline = expiry(bearer);
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => clear('SESSION_EXPIRED'), Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [bearer]);

  async function login(email: string, password: string) {
    clear();
    const revision = generation.current;
    const result = await apiRequest<WorkSnapshot & { token: string }>('/api/auth/login', {
      method: 'POST', body: { email, password }, headers: workHeaders(null),
    });
    const { token, ...snapshot } = result;
    try {
      const automatic = onlySchoolContext(snapshot);
      const selected = automatic ? await request<WorkSnapshot>(
        '/api/me/context', token, snapshot, 'PUT', { ...automatic, expectedVersion: snapshot.contextVersion },
      ) : snapshot;
      await publish(token, selected, revision);
    } catch (error) {
      if (generation.current === revision) clear();
      throw error;
    }
  }

  async function select(selection: WorkSelection) {
    const current = latest.current;
    if (!current) return;
    const revision = ++generation.current;
    try {
      const snapshot = await request<WorkSnapshot>('/api/me/context', current.bearer, current.snapshot, 'PUT', {
        ...selection, expectedVersion: current.snapshot.contextVersion,
      });
      await publish(current.bearer, snapshot, revision);
      if (generation.current === revision) {
        setChoosing(false);
        setNotice(null);
      }
    } catch (error) {
      if (generation.current === revision) await revalidate();
      throw error;
    }
  }

  async function logout() {
    const current = latest.current;
    clear();
    if (current) await request('/api/auth/logout', current.bearer, current.snapshot, 'POST', {
      expectedVersion: current.snapshot.contextVersion,
    }).catch(() => undefined);
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    const current = latest.current;
    if (!current?.snapshot.mustChangePassword) return;
    await request('/api/auth/change-initial-password', current.bearer, current.snapshot, 'POST', {
      currentPassword, newPassword,
    });
    if (latest.current === current) clear('PASSWORD_CHANGED');
  }

  const value: AuthContextValue = {
    initializing: false, token: session?.token ?? null, user: session?.user ?? null, school: session?.school ?? null,
    language, setLanguage, t: translations[language], login, logout,
    refreshSession: revalidate, clearSession: () => clear('SESSION_EXPIRED'),
    updateCurrentSchool: (school) => {
      const current = latest.current;
      if (current?.school?.id === school.id) store({ ...current, school });
    },
    work: {
      snapshot: session?.snapshot ?? null, choosing, notice, select, changePassword,
      open: () => { setNotice(null); setChoosing(true); },
      close: () => setChoosing(false),
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
