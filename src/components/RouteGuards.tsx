"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";

function AuthLoadingScreen({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-zinc-50 px-4 font-sans dark:bg-black">
      <div className="flex flex-col items-center gap-3 text-center">
        <div
          className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900 dark:border-zinc-700 dark:border-t-zinc-100"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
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
