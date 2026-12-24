"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LinkoraMark } from "@/components/AuthFormShell";
import { NotificationBell } from "@/components/NotificationBell";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { notificationsApi } from "@/lib/api";

function NavIcon({
  href,
  sizeClass,
}: {
  href: string;
  sizeClass: string;
}) {
  const props = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: `${sizeClass} shrink-0`,
    "aria-hidden": true as const,
  };

  switch (href) {
    case "/home":
      return (
        <svg {...props}>
          <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
          <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </svg>
      );
    case "/friends":
      return (
        <svg {...props}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "/groups":
      return (
        <svg {...props}>
          <path d="M18 21a8 8 0 0 0-16 0" />
          <circle cx="10" cy="8" r="5" />
          <path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" />
        </svg>
      );
    case "/messages":
      return (
        <svg {...props}>
          <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
        </svg>
      );
    case "/dashboard":
      return (
        <svg {...props}>
          <rect width="7" height="9" x="3" y="3" rx="1" />
          <rect width="7" height="5" x="14" y="3" rx="1" />
          <rect width="7" height="9" x="14" y="12" rx="1" />
          <rect width="7" height="5" x="3" y="16" rx="1" />
        </svg>
      );
    default:
      return null;
  }
}

export function Navbar() {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const profileMenuRef = useRef<HTMLDivElement>(null);

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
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

  useEffect(() => {
    if (!isProfileMenuOpen) return;

    function handleClickOutside(e: MouseEvent) {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setIsProfileMenuOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsProfileMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isProfileMenuOpen]);

  async function handleLogout() {
    setIsLoggingOut(true);
    setIsMobileMenuOpen(false);
    setIsProfileMenuOpen(false);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setIsLoggingOut(false);
    }
  }

  const desktopNavItems = [
    { href: "/home", label: "Home" },
    { href: "/friends", label: "Friends" },
    { href: "/groups", label: "Groups" },
    { href: "/messages", label: "Messages" },
    { href: "/dashboard", label: "Dashboard" },
  ];

  const mobileDrawerItems = [
    ...desktopNavItems,
    { href: "/profile", label: "Profile" },
    { href: "/settings", label: "Settings" },
  ];

  function isRouteActive(href: string) {
    return (
      pathname === href ||
      (href === "/profile" && pathname.startsWith("/profile/")) ||
      (href === "/groups" && pathname.startsWith("/groups/"))
    );
  }

  const displayName =
    user?.name || user?.email?.split("@")[0] || "Account";

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-6">
          <Link
            href="/home"
            onClick={() => {
              setIsMobileMenuOpen(false);
              setIsProfileMenuOpen(false);
            }}
            className="inline-flex shrink-0 items-center gap-2.5 text-base font-semibold tracking-tight text-foreground"
          >
            <LinkoraMark />
            <span>Linkora</span>
          </Link>

          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-1 md:flex"
          >
            {desktopNavItems.map((item) => {
              const isActive = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-muted hover:bg-surface-muted hover:text-foreground"
                  }`}
                >
                  <NavIcon href={item.href} sizeClass="h-[18px] w-[18px]" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <NotificationBell />

          {/* Desktop User Profile Dropdown */}
          {user && (
            <div ref={profileMenuRef} className="relative hidden md:block">
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                aria-label="User menu"
                className="flex h-9 items-center gap-2 rounded-full border border-border bg-surface pl-1.5 pr-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
              >
                <span className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                  {displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-28 truncate text-xs font-medium">
                  {displayName}
                </span>
                <svg
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="h-3.5 w-3.5 text-muted"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {isProfileMenuOpen && (
                <div
                  role="menu"
                  className="lk-dropdown absolute right-0 z-50 mt-2 w-60 overflow-hidden p-1.5"
                >
                  <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
                    <UserAvatar user={user} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">
                        {displayName}
                      </p>
                      <p className="truncate text-[11px] text-muted">
                        {user.email}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-0.5 py-1">
                    <Link
                      href="/profile"
                      role="menuitem"
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="rounded-xl px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                    >
                      Your Profile
                    </Link>
                    <Link
                      href="/dashboard"
                      role="menuitem"
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="rounded-xl px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                    >
                      Dashboard
                    </Link>
                    <Link
                      href="/settings"
                      role="menuitem"
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="rounded-xl px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                    >
                      Settings
                    </Link>
                  </div>

                  <div className="border-t border-border pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      disabled={isLoggingOut}
                      className="w-full rounded-xl px-3 py-2 text-left text-xs font-medium text-danger transition-colors hover:bg-surface-muted disabled:opacity-60"
                    >
                      {isLoggingOut ? "Signing out..." : "Sign out"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mobile Hamburger Toggle */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen((prev) => !prev)}
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobile-nav-menu"
            aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-foreground transition-colors hover:bg-surface-muted md:hidden"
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

      {/* Facebook-style Mobile Icon Navigation Bar */}
      <nav
        aria-label="Mobile primary navigation"
        className="grid grid-cols-5 border-t border-border bg-surface/95 md:hidden"
      >
        {desktopNavItems.map((item) => {
          const isActive = isRouteActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              onClick={() => setIsMobileMenuOpen(false)}
              className={`relative flex min-h-[44px] w-full items-center justify-center transition-colors active:bg-surface-muted ${
                isActive
                  ? "text-foreground"
                  : "text-muted hover:bg-surface-muted/60 hover:text-foreground"
              }`}
            >
              <NavIcon href={item.href} sizeClass="h-[22px] w-[22px]" />
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-accent"
                />
              )}
            </Link>
          );
        })}
      </nav>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label="Mobile navigation"
          className="border-t border-border bg-surface px-4 py-4 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {mobileDrawerItems.map((item) => {
              const isActive = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground hover:bg-surface-muted"
                  }`}
                >
                  <NavIcon href={item.href} sizeClass="h-[18px] w-[18px]" />
                  <span>{item.label}</span>
                </Link>
              );
            })}

            <Link
              href="/notifications"
              onClick={() => setIsMobileMenuOpen(false)}
              className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                pathname === "/notifications"
                  ? "bg-accent text-accent-foreground"
                  : "text-foreground hover:bg-surface-muted"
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

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4">
            {user && (
              <div className="flex min-w-0 items-center gap-2.5">
                <UserAvatar user={user} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {displayName}
                  </p>
                  <p className="truncate text-[11px] text-muted">
                    {user.email}
                  </p>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="lk-btn lk-btn-secondary h-9 shrink-0 px-4 text-xs"
            >
              {isLoggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
