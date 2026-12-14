import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { WorkSelection, WorkSnapshot } from '../lib/work-session.ts';
import type { PublicUser, School } from '../../shared/types.ts';
import { translations, type Language } from '../i18n/translations.ts';
import { ApiError, apiRequest } from '../lib/api.ts';
import { isSupabaseAuthEnabled, supabaseClient } from '../lib/supabase.ts';

interface AuthState {
  token: string | null;
  user: PublicUser | null;
  school: School | null;
}

export interface AuthContextValue extends AuthState {
  initializing: boolean;
  work?: {
    snapshot: WorkSnapshot | null;
    choosing: boolean;
    notice: string | null;
    open: () => void;
    close: () => void;
    select: (selection: WorkSelection) => Promise<void>;
    changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  };
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (typeof translations)['hr'] | (typeof translations)['en'];
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateCurrentSchool: (school: School) => void;
  clearSession: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('hr');
  const [initializing, setInitializing] = useState<boolean>(isSupabaseAuthEnabled);
  // In local/non-Supabase mode, session token is kept strictly in React memory.
  const [authState, setAuthState] = useState<AuthState>({
    token: null,
    user: null,
    school: null,
  });

  const clearSession = useCallback(() => {
    setAuthState({ token: null, user: null, school: null });
    if (isSupabaseAuthEnabled && supabaseClient) {
      void supabaseClient.auth.signOut().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseAuthEnabled || !supabaseClient) {
      setInitializing(false);
      return;
    }

    let mounted = true;

    async function restoreSession() {
      try {
        const { data } = await supabaseClient!.auth.getSession();
        const accessToken = data.session?.access_token;
        if (!accessToken) {
          return;
        }
        const profile = await apiRequest<{ user: PublicUser; school: School | null }>('/api/auth/me', {
          token: accessToken,
        });
        if (mounted) {
          setAuthState({
            token: accessToken,
            user: profile.user,
            school: profile.school,
          });
        }
      } catch {
        await supabaseClient!.auth.signOut().catch(() => {});
        if (mounted) {
          setAuthState({ token: null, user: null, school: null });
        }
      } finally {
        if (mounted) {
          setInitializing(false);
        }
      }
    }

    void restoreSession();

    const {
      data: { subscription },
    } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !session?.access_token) {
        setAuthState({ token: null, user: null, school: null });
        return;
      }
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setAuthState((prev) =>
          prev.user
            ? {
                ...prev,
                token: session.access_token,
              }
            : prev
        );
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    if (isSupabaseAuthEnabled && supabaseClient) {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (error || !data.session?.access_token) {
        throw new ApiError(401, error?.message || 'Invalid email or password');
      }

      const accessToken = data.session.access_token;
      try {
        const profile = await apiRequest<{ user: PublicUser; school: School | null }>('/api/auth/me', {
          token: accessToken,
        });
        setAuthState({
          token: accessToken,
          user: profile.user,
          school: profile.school,
        });
      } catch (err) {
        await supabaseClient.auth.signOut().catch(() => {});
        setAuthState({ token: null, user: null, school: null });
        throw err;
      }
      return;
    }

    const data = await apiRequest<{ token: string; user: PublicUser; school: School }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setAuthState({
      token: data.token,
      user: data.user,
      school: data.school,
    });
  }, []);

  const logout = useCallback(async () => {
    const activeToken = authState.token;
    setAuthState({ token: null, user: null, school: null });
    if (activeToken) {
      try {
        await apiRequest('/api/auth/logout', {
          method: 'POST',
          token: activeToken,
        });
      } catch {
        // Ignore network errors during logout after clearing local memory
      }
    }
    if (isSupabaseAuthEnabled && supabaseClient) {
      await supabaseClient.auth.signOut().catch(() => {});
    }
  }, [authState.token]);

  const refreshSession = useCallback(async () => {
    if (!authState.token) return;
    const data = await apiRequest<{ user: PublicUser; school: School | null }>('/api/auth/me', {
      token: authState.token,
      onUnauthorized: clearSession,
    });
    setAuthState((prev) => ({
      ...prev,
      user: data.user,
      school: data.school,
    }));
  }, [authState.token, clearSession]);

  const updateCurrentSchool = useCallback((school: School) => {
    setAuthState((prev) => ({
      ...prev,
      school: prev.school?.id === school.id ? school : prev.school,
    }));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        ...authState,
        initializing,
        language,
        setLanguage,
        t: translations[language],
        login,
        logout,
        refreshSession,
        updateCurrentSchool,
        clearSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
