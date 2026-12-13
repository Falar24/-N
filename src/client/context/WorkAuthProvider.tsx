import React, { useEffect, useRef, useState } from 'react';
import { AuthContext, type AuthContextValue } from './AuthContext.tsx';
import { translations, type Language } from '../i18n/translations.ts';
import { ApiError, apiFetch, apiRequest } from '../lib/api.ts';
import { bindWorkspace, browserWorkHeaders, clearWorkspace, onlySchoolContext, type WorkSelection, type WorkSnapshot } from '../lib/work-session.ts';
import type { PublicUser, School } from '../../shared/types.ts';

interface Session {
  snapshot: WorkSnapshot;
  token: string | null;
  user: PublicUser | null;
  school: School | null;
}

function request<T>(path: string, snapshot?: WorkSnapshot, method?: 'POST' | 'PUT', body?: unknown) {
  return apiRequest<T>(path, { method, body, headers: browserWorkHeaders(snapshot) });
}

export function WorkAuthProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('hr');
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef<Session | null>(null);
  const generation = useRef(0);
  const broadcast = useRef<BroadcastChannel>(null);
  const handlers = useRef({ revalidate, invalidate, clear });

  function store(next: Session | null) {
    latest.current = next;
    setSession(next);
  }

  function invalidate() {
    const revision = ++generation.current;
    clearWorkspace();
    if (latest.current) store({ ...latest.current, token: null, school: null, user: null });
    setInitializing(true);
    return revision;
  }

  function clear(message: string | null = null) {
    generation.current++;
    clearWorkspace();
    store(null);
    setChoosing(false);
    setInitializing(false);
    setNotice(message);
  }

  async function publish(snapshot: WorkSnapshot, revision: number) {
    if (generation.current !== revision) return;
    const context = snapshot.mustChangePassword ? null : snapshot.context;
    const base = { snapshot, token: null, school: null, user: null };
    if (!context) {
      store(base);
      setInitializing(false);
      return;
    }
    const schoolId = context.kind === 'system' ? '' : context.schoolId;
    let school: School | null = null;
    let scope: string | null = null;
    if (schoolId) {
      const result = await apiFetch('/api/schools/current', { headers: browserWorkHeaders(snapshot) });
      const data = await result.json();
      if (!result.ok) throw new ApiError(result.status, data.error ?? 'CONTEXT_NOT_AVAILABLE');
      school = data.school;
      scope = result.headers.get('X-Work-Scope');
      if (!school || school.id !== schoolId || !scope) throw new ApiError(403, 'CONTEXT_NOT_AVAILABLE');
    }
    if (generation.current !== revision) return;
    const token = bindWorkspace(browserWorkHeaders(snapshot, scope), () => { void handlers.current.revalidate(true); });
    store({
      ...base, token, school,
      user: { ...snapshot.user, role: context.role, school_id: schoolId,
        active: true, is_demo: school?.is_demo ?? false, created_at: '', updated_at: '' },
    });
    setInitializing(false);
  }

  async function revalidate(reportInvalidation = false, retry = true) {
    const hadSession = Boolean(latest.current);
    const revision = invalidate();
    try {
      const snapshot = await request<WorkSnapshot>('/api/auth/me');
      await publish(snapshot, revision);
      if (generation.current === revision) {
        setNotice(reportInvalidation && !snapshot.context ? 'CONTEXT_NOT_AVAILABLE' : null);
      }
    } catch (error) {
      if (generation.current === revision) {
        if (retry && error instanceof ApiError && error.status === 409) {
          await revalidate(reportInvalidation, false);
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          clear(hadSession ? 'SESSION_EXPIRED' : null);
        } else {
          clear(error instanceof ApiError && error.message === 'IDENTITY_INACTIVE' ? 'IDENTITY_INACTIVE' : 'SESSION_RESTORE_FAILED');
        }
      }
    }
  }

  handlers.current = { revalidate, invalidate, clear };

  useEffect(() => {
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('academy-work-session');
    broadcast.current = channel;
    const restore = () => { void handlers.current.revalidate(); };
    let pendingTimer: number | undefined;
    channel?.addEventListener('message', ({ data }) => {
      window.clearTimeout(pendingTimer);
      if (data === 'pending') {
        handlers.current.invalidate();
        pendingTimer = window.setTimeout(restore, 10_000);
      } else if (data === 'settled') {
        restore();
      }
    });
    const resume = (event: PageTransitionEvent) => { if (event.persisted) restore(); };
    const suspend = () => { handlers.current.invalidate(); };
    window.addEventListener('pageshow', resume);
    window.addEventListener('pagehide', suspend);
    restore();
    return () => {
      generation.current++;
      clearWorkspace();
      window.clearTimeout(pendingTimer);
      channel?.close();
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('pagehide', suspend);
    };
  }, []);

  const deadline = session?.snapshot.expiresAt;
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setTimeout(() => handlers.current.clear('SESSION_EXPIRED'), Math.max(0, deadline * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [deadline]);

  async function login(email: string, password: string) {
    const revision = invalidate();
    broadcast.current?.postMessage('pending');
    try {
      const snapshot = await request<WorkSnapshot>('/api/auth/login', undefined, 'POST', { email, password });
      const automatic = onlySchoolContext(snapshot);
      const selected = automatic ? await request<WorkSnapshot>('/api/me/context', snapshot, 'PUT', {
        ...automatic, expectedVersion: snapshot.contextVersion,
      }) : snapshot;
      await publish({ ...selected, expiresAt: snapshot.expiresAt }, revision);
    } catch (error) {
      if (generation.current === revision) clear();
      throw error;
    } finally {
      broadcast.current?.postMessage('settled');
    }
  }

  async function select(selection: WorkSelection) {
    const current = latest.current;
    if (!current) return;
    const revision = invalidate();
    broadcast.current?.postMessage('pending');
    try {
      const snapshot = await request<WorkSnapshot>('/api/me/context', current.snapshot, 'PUT', {
        ...selection, expectedVersion: current.snapshot.contextVersion,
      });
      await publish({ ...snapshot, expiresAt: current.snapshot.expiresAt }, revision);
      if (generation.current === revision) {
        setChoosing(false);
        setNotice(null);
      }
    } catch (error) {
      if (generation.current === revision) await revalidate(true);
      throw error;
    } finally {
      broadcast.current?.postMessage('settled');
    }
  }

  async function logout() {
    const current = latest.current;
    if (!current) return;
    const revision = invalidate();
    broadcast.current?.postMessage('pending');
    try {
      await request('/api/auth/logout', current.snapshot, 'POST', { expectedVersion: current.snapshot.contextVersion });
      if (generation.current === revision) clear();
    } catch {
      if (generation.current !== revision) return;
      await revalidate(true);
      if (latest.current) {
        setChoosing(true);
        setNotice('LOGOUT_FAILED');
      }
    } finally {
      broadcast.current?.postMessage('settled');
    }
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    const current = latest.current;
    if (!current?.snapshot.mustChangePassword) return;
    await request('/api/auth/change-initial-password', current.snapshot, 'POST', { currentPassword, newPassword });
    if (latest.current === current) clear('PASSWORD_CHANGED');
    broadcast.current?.postMessage('settled');
  }

  const value: AuthContextValue = {
    initializing, token: session?.token ?? null, user: session?.user ?? null, school: session?.school ?? null,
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
