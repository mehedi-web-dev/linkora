"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";

export default function Home() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      router.replace("/dashboard");
    }
  }, [isLoading, isAuthenticated, router]);

  return (
    <div className="flex min-h-dvh flex-1 items-center justify-center bg-[#090909] px-4 py-6 font-sans text-white sm:px-6 sm:py-10">
      <main className="flex min-h-[540px] w-full max-w-[732px] flex-col justify-between rounded-2xl border border-[#303030] bg-[#111111] p-7 sm:p-12 md:min-h-[808px] md:p-16">
        {/* Top-left Brand Header */}
        <div className="inline-flex w-fit items-center gap-3">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#090909]">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244"
              />
            </svg>
          </span>
          <span className="text-lg font-semibold tracking-tight text-white">
            Linkora
          </span>
        </div>

        {/* Center Main Content */}
        <div className="my-12 flex flex-col gap-5 sm:my-16">
          <h1 className="max-w-md text-3xl font-semibold leading-tight tracking-tight text-white sm:text-4xl">
            Your links and workspace, secured.
          </h1>
          <p className="max-w-md text-base leading-relaxed text-[#a1a1aa] sm:text-lg">
            Sign in or create an account to access your Linkora dashboard with
            seamless HttpOnly refresh token authentication.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
          {isLoading || isAuthenticated ? (
            <div
              role="status"
              aria-live="polite"
              className="flex h-11 items-center text-sm text-[#a1a1aa]"
            >
              {isAuthenticated ? "Redirecting to dashboard..." : "Checking session..."}
            </div>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex h-11 w-full items-center justify-center rounded-full bg-white px-7 text-sm font-medium text-[#090909] transition-colors hover:bg-zinc-200 sm:w-auto"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="inline-flex h-11 w-full items-center justify-center rounded-full border border-[#303030] bg-transparent px-7 text-sm font-medium text-white transition-colors hover:bg-white/[0.06] sm:w-auto"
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
