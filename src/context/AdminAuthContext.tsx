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
  adminAuthApi,
  refreshAdminAccessToken,
  setAdminAccessToken,
  setOnAdminUnauthorized,
} from "@/lib/api";
import type { AdminAccount, LoginPayload } from "@/lib/auth-types";

interface AdminAuthContextValue {
  admin: AdminAccount | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<AdminAccount>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | undefined>(
  undefined
);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminAccount | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const clearAdminSession = useCallback(() => {
    setAdminAccessToken(null);
    setAdmin(null);
  }, []);

  useEffect(() => {
    setOnAdminUnauthorized(clearAdminSession);
    return () => setOnAdminUnauthorized(null);
  }, [clearAdminSession]);

  const hydrateAdminSession = useCallback(async (): Promise<boolean> => {
    const token = await refreshAdminAccessToken();
    if (!token) {
      setAdmin(null);
      return false;
    }

    try {
      const { admin: currentAdmin } = await adminAuthApi.me();
      setAdmin(currentAdmin);
      return true;
    } catch {
      clearAdminSession();
      return false;
    }
  }, [clearAdminSession]);

  useEffect(() => {
    let active = true;
    refreshAdminAccessToken()
      .then(async (token) => {
        if (!active) return;
        if (!token) {
          setAdmin(null);
          setIsLoading(false);
          return;
        }
        try {
          const { admin: currentAdmin } = await adminAuthApi.me();
          if (!active) return;
          setAdmin(currentAdmin);
        } catch {
          if (!active) return;
          clearAdminSession();
        } finally {
          if (active) setIsLoading(false);
        }
      })
      .catch(() => {
        if (!active) return;
        clearAdminSession();
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [clearAdminSession]);

  const login = useCallback(async (payload: LoginPayload): Promise<AdminAccount> => {
    const { admin: loggedInAdmin } = await adminAuthApi.login(payload);
    setAdmin(loggedInAdmin);
    return loggedInAdmin;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await adminAuthApi.logout();
    } finally {
      clearAdminSession();
    }
  }, [clearAdminSession]);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      admin,
      isAuthenticated: Boolean(
        admin &&
          admin.status === "active" &&
          (admin.role === "admin" || admin.role === "super_admin")
      ),
      isLoading,
      login,
      logout,
      refreshSession: hydrateAdminSession,
    }),
    [admin, isLoading, login, logout, hydrateAdminSession]
  );

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error("useAdminAuth must be used within an AdminAuthProvider");
  }
  return ctx;
}
