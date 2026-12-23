import Link from "next/link";
import type { ReactNode } from "react";

interface AuthFormShellProps {
  title: string;
  subtitle: string;
  error: string | null;
  footerText: string;
  footerLinkLabel: string;
  footerLinkHref: string;
  children: ReactNode;
}

export function LinkoraMark() {
  return (
    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background">
      L
    </span>
  );
}

export function AuthFormShell({
  title,
  subtitle,
  error,
  footerText,
  footerLinkLabel,
  footerLinkHref,
  children,
}: AuthFormShellProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-zinc-50 px-4 py-12 font-sans dark:bg-black">
      <div className="w-full max-w-md rounded-2xl border border-black/[.08] bg-white p-8 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
        <div className="mb-8 flex flex-col gap-3">
          <Link
            href="/"
            className="inline-flex w-fit items-center gap-2.5 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
          >
            <LinkoraMark />
            <span>Linkora</span>
          </Link>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              {title}
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {subtitle}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {children}

        <p className="mt-6 text-center text-sm text-zinc-600 dark:text-zinc-400">
          {footerText}{" "}
          <Link
            href={footerLinkHref}
            className="font-medium text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
          >
            {footerLinkLabel}
          </Link>
        </p>
      </div>
    </div>
  );
}
