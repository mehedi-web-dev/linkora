"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LinkoraMark } from "@/components/AuthFormShell";
import { ProtectedRoute } from "@/components/RouteGuards";
import { useAuth } from "@/context/AuthContext";

function DashboardContent() {
  const { user, logout, refreshSession } = useAuth();
  const router = useRouter();

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setIsLoggingOut(false);
    }
  }

  async function handleRefresh() {
    setIsRefreshing(true);
    setStatusMessage(null);
    try {
      const ok = await refreshSession();
      setStatusMessage(
        ok
          ? "Session refreshed using HttpOnly cookie."
          : "Session expired. Please sign in again."
      );
      if (!ok) {
        router.replace("/login");
      }
    } finally {
      setIsRefreshing(false);
    }
  }

  if (!user) {
    return null;
  }

  const formattedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <header className="border-b border-black/[.08] bg-white dark:border-white/[.145] dark:bg-zinc-950">
        <div className="mx-auto flex h-16 w-full max-w-4xl items-center justify-between px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
          >
            <LinkoraMark />
            <span>Linkora</span>
          </Link>

          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-zinc-600 sm:inline dark:text-zinc-400">
              {user.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="flex h-9 items-center justify-center rounded-full border border-black/[.08] px-4 text-sm font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]"
            >
              {isLoggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              {user.name ? `Welcome, ${user.name}` : "Dashboard"}
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Your authenticated Linkora workspace.
            </p>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="flex h-10 w-fit items-center justify-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
          >
            {isRefreshing ? "Refreshing..." : "Refresh session"}
          </button>
        </div>

        {statusMessage && (
          <div
            role="status"
            className="rounded-xl border border-black/[.08] bg-white px-4 py-3 text-sm text-zinc-700 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-300"
          >
            {statusMessage}
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-black/[.08] bg-white p-6 dark:border-white/[.145] dark:bg-zinc-950">
            <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
              Account Profile
            </h2>
            <dl className="mt-4 flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400">Name</dt>
                <dd className="font-medium text-zinc-950 dark:text-zinc-50">
                  {user.name || "Not set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400">Email</dt>
                <dd className="font-medium text-zinc-950 dark:text-zinc-50">
                  {user.email}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400">User ID</dt>
                <dd className="font-mono text-xs text-zinc-700 dark:text-zinc-300">
                  {user.id}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400">Joined</dt>
                <dd className="font-medium text-zinc-950 dark:text-zinc-50">
                  {formattedDate}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-black/[.08] bg-white p-6 dark:border-white/[.145] dark:bg-zinc-950">
            <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
              Session Security
            </h2>
            <div className="mt-4 flex flex-col gap-3 text-sm text-zinc-600 dark:text-zinc-400">
              <div className="flex items-center gap-2 text-zinc-950 dark:text-zinc-50">
                <span
                  className="inline-block h-2 w-2 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
                <span className="font-medium">Authenticated</span>
              </div>
              <p>
                Your short-lived access token is stored strictly in memory, and
                your session is backed by an HttpOnly refresh cookie.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}
