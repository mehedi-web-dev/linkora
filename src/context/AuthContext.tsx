"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  authApi,
  refreshAccessToken,
  setAccessToken,
  setOnUnauthorized,
} from "@/lib/api";
import type { LoginPayload, RegisterPayload, User } from "@/lib/auth-types";

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (payload: LoginPayload) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<User>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
  clearSession: () => void;
  setCurrentUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const clearAuthState = useCallback(() => {
    setAccessToken(null);
    setUser(null);
  }, []);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    const token = await refreshAccessToken();
    if (!token) {
      setUser(null);
      return false;
    }

    try {
      const { user: currentUser } = await authApi.me();
      setUser(currentUser);
      return true;
    } catch {
      clearAuthState();
      return false;
    }
  }, [clearAuthState]);

  useEffect(() => {
    setOnUnauthorized(clearAuthState);
    return () => setOnUnauthorized(null);
  }, [clearAuthState]);

  useEffect(() => {
    let active = true;

    async function hydrateSession() {
      try {
        const token = await refreshAccessToken();
        if (!token || !active) {
          return;
        }
        const { user: currentUser } = await authApi.me();
        if (active) {
          setUser(currentUser);
        }
      } catch {
        if (active) {
          clearAuthState();
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    hydrateSession();

    return () => {
      active = false;
    };
  }, [clearAuthState]);

  const login = useCallback(async (payload: LoginPayload): Promise<User> => {
    const res = await authApi.login(payload);
    setAccessToken(res.accessToken);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: RegisterPayload): Promise<User> => {
      const res = await authApi.register(payload);
      setAccessToken(res.accessToken);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authApi.logout();
    } finally {
      clearAuthState();
    }
  }, [clearAuthState]);

  const setCurrentUser = useCallback((nextUser: User) => {
    setUser(nextUser);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      login,
      register,
      logout,
      refreshSession,
      clearSession: clearAuthState,
      setCurrentUser,
    }),
    [
      user,
      isLoading,
      login,
      register,
      logout,
      refreshSession,
      clearAuthState,
      setCurrentUser,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
