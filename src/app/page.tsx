"use client";

import Link from "next/link";
import { LinkoraMark } from "@/components/AuthFormShell";
import { useAuth } from "@/context/AuthContext";

export default function Home() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-background px-4 py-8 font-sans">
      <main className="lk-card flex w-full max-w-3xl flex-1 flex-col items-center justify-between px-6 py-16 sm:items-start sm:px-14 sm:py-24">
        <div className="flex w-full items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight text-foreground">
            <LinkoraMark />
            <span>Linkora</span>
          </div>

          {!isLoading && isAuthenticated && user && (
            <span className="lk-badge max-w-[200px] truncate">
              {user.email}
            </span>
          )}
        </div>

        <div className="my-12 flex flex-col items-center gap-5 text-center sm:items-start sm:text-left">
          <h1 className="max-w-md text-3xl font-semibold leading-10 tracking-tight text-foreground sm:text-4xl sm:leading-tight">
            Your links and workspace, secured.
          </h1>
          <p className="max-w-md text-base leading-7 text-muted sm:text-lg sm:leading-8">
            Sign in or create an account to access your Linkora dashboard with
            seamless HttpOnly refresh token authentication.
          </p>
        </div>

        <div className="flex w-full flex-col gap-3 text-sm font-medium sm:w-auto sm:flex-row">
          {isLoading ? (
            <div className="flex h-11 items-center px-4 text-sm text-muted">
              Checking session...
            </div>
          ) : isAuthenticated ? (
            <>
              <Link
                href="/dashboard"
                className="lk-btn lk-btn-primary h-11 w-full px-6 text-sm sm:w-auto"
              >
                Open Dashboard
              </Link>
              <button
                type="button"
                onClick={() => logout()}
                className="lk-btn lk-btn-secondary h-11 w-full px-6 text-sm sm:w-auto"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="lk-btn lk-btn-primary h-11 w-full px-6 text-sm sm:w-40"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="lk-btn lk-btn-secondary h-11 w-full px-6 text-sm sm:w-40"
              >
                Create account
              </Link>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
