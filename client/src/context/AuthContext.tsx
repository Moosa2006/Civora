import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import type { User, AuthResponse } from '../types/auth';
import { AuthContext } from './AuthContextDefinition';

const TOKEN_KEY = 'civora_token';
const USER_KEY = 'civora_user';

/** Longest the UI may wait on the session check before rendering as a visitor. */
const SESSION_WAIT_LIMIT_MS = 4000;

function readCachedUser(): User | null {
  try {
    const cached = localStorage.getItem(USER_KEY);
    const parsed = cached ? JSON.parse(cached) : null;
    return parsed?.id && parsed?.role ? parsed : null;
  } catch {
    return null;
  }
}

function clearStoredSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Start from the last known session so the UI never blocks on a slow or sleeping backend.
  // The server still authorizes every request; /api/auth/me corrects this state when it answers.
  const [user, setUser] = useState<User | null>(readCachedUser);
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !readCachedUser() && Boolean(localStorage.getItem(TOKEN_KEY))
  );

  // Bumped on login/register/logout so a late session check cannot overwrite a newer session
  const sessionVersion = useRef(0);

  const refreshUser = useCallback(async () => {
    const version = sessionVersion.current;
    try {
      const res = await fetch('/api/auth/me');
      const json = await res.json().catch(() => null);
      if (version !== sessionVersion.current) return;

      if (res.status === 401 || json?.error?.code === 'ACCOUNT_SUSPENDED') {
        clearStoredSession();
        setUser(null);
        return;
      }
      if (res.ok && json) {
        if (json.success && json.data?.user) {
          const next = JSON.stringify(json.data.user);
          localStorage.setItem(USER_KEY, next);
          // Keep the same object when nothing changed to avoid needless refetches downstream
          setUser((prev) => (JSON.stringify(prev) === next ? prev : json.data.user));
        }
      }
    } catch {
      // Backend unreachable: keep the last known session
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
    const timer = window.setTimeout(() => setIsLoading(false), SESSION_WAIT_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [refreshUser]);

  const startSession = (nextUser: User, token?: string) => {
    sessionVersion.current += 1;
    if (token) localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    setUser(nextUser);
    setIsLoading(false);
  };

  const login = async (email: string, password: string) => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });

      let data: AuthResponse | null = null;
      try {
        data = await res.json();
      } catch {
        return {
          success: false,
          error: res.status >= 500
            ? 'The backend server is warming up or temporarily unavailable. Please retry in a few seconds.'
            : 'Authentication server response could not be parsed.',
        };
      }

      if (!res.ok || !data?.success || !data?.data) {
        return {
          success: false,
          error: data?.error?.message || 'Login failed. Please check your credentials.',
          errorCode: data?.error?.code,
          details: data?.error?.details,
        };
      }

      startSession(data.data.user, data.data.token);
      return { success: true, user: data.data.user };

    } catch {
      return {
        success: false,
        error: 'Unable to connect to the authentication server. Please check your network and try again.',
      };
    }
  };

  const register = async (name: string, email: string, password: string, phone?: string) => {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({ name, email, password, phone }),
      });

      let data: AuthResponse | null = null;
      try {
        data = await res.json();
      } catch {
        return {
          success: false,
          error: 'Registration server is currently unavailable. Please try again shortly.',
        };
      }

      if (!res.ok || !data?.success || !data?.data) {
        return {
          success: false,
          error: data?.error?.message || 'Registration failed. Please check your inputs.',
        };
      }

      startSession(data.data.user, data.data.token);
      return { success: true };
    } catch {
      return {
        success: false,
        error: 'Unable to connect to the registration server. Please try again.',
      };
    }
  };

  const logout = async () => {
    // Sign out locally first so the UI responds at once, then clear the server cookie
    sessionVersion.current += 1;
    clearStoredSession();
    setUser(null);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
      });
    } catch {
      // Already signed out locally
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
