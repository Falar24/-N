import React, { createContext, useCallback, useContext, useState } from 'react';
import type { PublicUser, School } from '../../shared/types.ts';
import { translations, type Language } from '../i18n/translations.ts';
import { apiRequest } from '../lib/api.ts';

interface AuthState {
  token: string | null;
  user: PublicUser | null;
  school: School | null;
}

interface AuthContextValue extends AuthState {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (typeof translations)['hr'] | (typeof translations)['en'];
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateCurrentSchool: (school: School) => void;
  clearSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('hr');
  // Session token is kept strictly in React memory (never localStorage/sessionStorage)
  const [authState, setAuthState] = useState<AuthState>({
    token: null,
    user: null,
    school: null,
  });

  const clearSession = useCallback(() => {
    setAuthState({ token: null, user: null, school: null });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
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
    clearSession();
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
  }, [authState.token, clearSession]);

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
