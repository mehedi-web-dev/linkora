"use client";

import Link from "next/link";
import { LinkoraMark } from "@/components/AuthFormShell";
import { useAuth } from "@/context/AuthContext";

export default function Home() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex w-full max-w-3xl flex-1 flex-col items-center justify-between bg-white px-8 py-24 sm:items-start sm:px-16 sm:py-32 dark:bg-black">
        <div className="flex w-full items-center justify-between">
          <div className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            <LinkoraMark />
            <span>Linkora</span>
          </div>

          {!isLoading && isAuthenticated && user && (
            <span className="rounded-full border border-black/[.08] px-3 py-1 text-xs font-medium text-zinc-700 dark:border-white/[.145] dark:text-zinc-300">
              {user.email}
            </span>
          )}
        </div>

        <div className="my-12 flex flex-col items-center gap-6 text-center sm:items-start sm:text-left">
          <h1 className="max-w-md text-3xl font-semibold leading-10 tracking-tight text-black dark:text-zinc-50">
            Your links and workspace, secured.
          </h1>
          <p className="max-w-md text-lg leading-8 text-zinc-600 dark:text-zinc-400">
            Sign in or create an account to access your Linkora dashboard with
            seamless HttpOnly refresh token authentication.
          </p>
        </div>

        <div className="flex w-full flex-col gap-4 text-base font-medium sm:w-auto sm:flex-row">
          {isLoading ? (
            <div className="flex h-12 items-center px-5 text-sm text-zinc-500 dark:text-zinc-400">
              Checking session...
            </div>
          ) : isAuthenticated ? (
            <>
              <Link
                href="/dashboard"
                className="flex h-12 w-full items-center justify-center rounded-full bg-foreground px-6 text-background transition-colors hover:bg-[#383838] sm:w-auto dark:hover:bg-[#ccc]"
              >
                Open Dashboard
              </Link>
              <button
                type="button"
                onClick={() => logout()}
                className="flex h-12 w-full items-center justify-center rounded-full border border-solid border-black/[.08] px-6 transition-colors hover:border-transparent hover:bg-black/[.04] sm:w-auto dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="flex h-12 w-full items-center justify-center rounded-full bg-foreground px-6 text-background transition-colors hover:bg-[#383838] sm:w-[158px] dark:hover:bg-[#ccc]"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="flex h-12 w-full items-center justify-center rounded-full border border-solid border-black/[.08] px-6 transition-colors hover:border-transparent hover:bg-black/[.04] sm:w-[158px] dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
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
