"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LinkoraMark } from "@/components/AuthFormShell";
import { NotificationBell } from "@/components/NotificationBell";
import { useAuth } from "@/context/AuthContext";
import { notificationsApi } from "@/lib/api";

export function Navbar() {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileUnreadCount, setMobileUnreadCount] = useState(0);

  useEffect(() => {
    if (!isMobileMenuOpen) return;

    let active = true;
    notificationsApi
      .getUnreadCount()
      .then((res) => {
        if (active) setMobileUnreadCount(res.unreadCount);
      })
      .catch(() => {});

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsMobileMenuOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMobileMenuOpen]);

  async function handleLogout() {
    setIsLoggingOut(true);
    setIsMobileMenuOpen(false);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setIsLoggingOut(false);
    }
  }

  const navItems = [
    { href: "/home", label: "Home" },
    { href: "/dashboard", label: "Dashboard" },
    { href: "/friends", label: "Friends" },
    { href: "/groups", label: "Groups" },
    { href: "/messages", label: "Messages" },
    { href: "/profile", label: "Profile" },
  ];

  function isRouteActive(href: string) {
    return (
      pathname === href ||
      (href === "/profile" && pathname.startsWith("/profile/")) ||
      (href === "/groups" && pathname.startsWith("/groups/"))
    );
  }

  return (
    <header className="border-b border-black/[.08] bg-white dark:border-white/[.145] dark:bg-zinc-950">
      <div className="mx-auto flex h-16 w-full max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            onClick={() => setIsMobileMenuOpen(false)}
            className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
          >
            <LinkoraMark />
            <span>Linkora</span>
          </Link>

          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-1 md:flex"
          >
            {navItems.map((item) => {
              const isActive = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-black/[.04] hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[.08] dark:hover:text-zinc-50"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <NotificationBell />

          {user && (
            <span className="hidden text-sm text-zinc-600 md:inline dark:text-zinc-400">
              {user.email}
            </span>
          )}

          <button
            type="button"
            onClick={handleLogout}
            disabled={isLoggingOut}
            className="hidden h-9 items-center justify-center rounded-full border border-black/[.08] px-4 text-sm font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 md:flex dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]"
          >
            {isLoggingOut ? "Signing out..." : "Sign out"}
          </button>

          <button
            type="button"
            onClick={() => setIsMobileMenuOpen((prev) => !prev)}
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobile-nav-menu"
            aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-black/[.08] text-zinc-700 transition-colors hover:bg-black/[.04] md:hidden dark:border-white/[.145] dark:text-zinc-200 dark:hover:bg-white/[.08]"
          >
            {isMobileMenuOpen ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18 18 6M6 6l12 12"
                />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5"
                />
              </svg>
            )}
          </button>
        </div>
      </div>

      {isMobileMenuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label="Mobile navigation"
          className="border-t border-black/[.06] bg-white px-4 py-4 md:hidden dark:border-white/[.08] dark:bg-zinc-950"
        >
          <div className="flex flex-col gap-1.5">
            {navItems.map((item) => {
              const isActive = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-700 hover:bg-black/[.04] dark:text-zinc-300 dark:hover:bg-white/[.08]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}

            <Link
              href="/notifications"
              onClick={() => setIsMobileMenuOpen(false)}
              className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                pathname === "/notifications"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-zinc-700 hover:bg-black/[.04] dark:text-zinc-300 dark:hover:bg-white/[.08]"
              }`}
            >
              <span>Notifications</span>
              {mobileUnreadCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold text-white">
                  {mobileUnreadCount > 99 ? "99+" : mobileUnreadCount}
                </span>
              )}
            </Link>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-black/[.06] pt-4 dark:border-white/[.08]">
            {user && (
              <span className="min-w-0 truncate text-xs text-zinc-500 dark:text-zinc-400">
                {user.email}
              </span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="flex h-9 shrink-0 items-center justify-center rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]"
            >
              {isLoggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
