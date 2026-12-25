"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useAdminAuth } from "@/context/AdminAuthContext";

function AuthLoadingScreen({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-1 items-center justify-center bg-background px-4 font-sans"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <div
          className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-foreground"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-muted">
          {label}
        </p>
      </div>
    </div>
  );
}

/**
 * Guards authenticated routes (e.g. /dashboard).
 * Waits for initial refresh/me hydration before redirecting unauthenticated visitors to /login.
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login");
    }
  }, [isLoading, isAuthenticated, router]);

  if (isLoading) {
    return <AuthLoadingScreen label="Verifying your session..." />;
  }

  if (!isAuthenticated) {
    return <AuthLoadingScreen label="Redirecting to sign in..." />;
  }

  return <>{children}</>;
}

/**
 * Guards guest-only routes (/login, /register).
 * Redirects already-authenticated users to /dashboard.
 */
export function GuestRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      router.replace("/dashboard");
    }
  }, [isLoading, isAuthenticated, router]);

  if (isLoading) {
    return <AuthLoadingScreen label="Checking session..." />;
  }

  if (isAuthenticated) {
    return <AuthLoadingScreen label="Redirecting to dashboard..." />;
  }

  return <>{children}</>;
}

/**
 * Guards admin routes (/admin, /admin/users, /admin/audit-logs, etc.).
 * Uses the isolated AdminAuthContext and redirects unauthenticated/invalid visitors to /admin/login.
 */
export function AdminRoute({ children }: { children: ReactNode }) {
  const { admin, isAuthenticated, isLoading } = useAdminAuth();
  const router = useRouter();

  const isAuthorizedAdmin = Boolean(
    isAuthenticated &&
      admin &&
      admin.status === "active" &&
      (admin.role === "admin" || admin.role === "super_admin")
  );

  useEffect(() => {
    if (!isLoading && !isAuthorizedAdmin) {
      router.replace("/admin/login");
    }
  }, [isLoading, isAuthorizedAdmin, router]);

  if (isLoading) {
    return <AuthLoadingScreen label="Verifying admin session..." />;
  }

  if (!isAuthorizedAdmin) {
    return <AuthLoadingScreen label="Redirecting to admin sign in..." />;
  }

  return <>{children}</>;
}

/**
 * Guards /admin/login so already-authenticated admins are redirected to /admin.
 */
export function AdminGuestRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAdminAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      router.replace("/admin");
    }
  }, [isLoading, isAuthenticated, router]);

  if (isLoading) {
    return <AuthLoadingScreen label="Checking admin session..." />;
  }

  if (isAuthenticated) {
    return <AuthLoadingScreen label="Redirecting to admin dashboard..." />;
  }

  return <>{children}</>;
}
