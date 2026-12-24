"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { Badge, Button, Card } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import {
  friendsApi,
  groupsApi,
  notificationsApi,
  postsApi,
} from "@/lib/api";

interface DashboardStats {
  friendsCount: number;
  pendingRequestsCount: number;
  groupsCount: number;
  postsCount: number;
  unreadNotificationsCount: number;
}

function DashboardContent() {
  const { user, refreshSession } = useAuth();
  const router = useRouter();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;

    async function loadSummary() {
      try {
        const [friendsRes, groupsRes, postsRes, notifRes] = await Promise.all([
          friendsApi.getOverview(),
          groupsApi.getMyGroups(),
          postsApi.getFeed(1, 1, user!.id),
          notificationsApi.getUnreadCount(),
        ]);
        if (!active) return;
        setStats({
          friendsCount: friendsRes.friends.length,
          pendingRequestsCount: friendsRes.incomingRequests.length,
          groupsCount: groupsRes.groups.length,
          postsCount: postsRes.pagination.total,
          unreadNotificationsCount: notifRes.unreadCount,
        });
      } catch {
        // Leave stats null if summary fetch fails
      } finally {
        if (active) {
          setIsLoadingStats(false);
        }
      }
    }

    loadSummary();
    return () => {
      active = false;
    };
  }, [user]);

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

  const displayName = user.name || user.email.split("@")[0];
  const joinedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

  const summaryCards = [
    {
      label: "Friends",
      value: stats ? stats.friendsCount : "—",
      hint:
        stats && stats.pendingRequestsCount > 0
          ? `${stats.pendingRequestsCount} incoming request${
              stats.pendingRequestsCount === 1 ? "" : "s"
            }`
          : "Accepted connections",
      href: "/friends",
    },
    {
      label: "Groups",
      value: stats ? stats.groupsCount : "—",
      hint: "Joined communities",
      href: "/groups",
    },
    {
      label: "Your Posts",
      value: stats ? stats.postsCount : "—",
      hint: "Published updates",
      href: "/home",
    },
    {
      label: "Unread Alerts",
      value: stats ? stats.unreadNotificationsCount : "—",
      hint: "Pending notifications",
      href: "/notifications",
    },
  ];

  const quickActions = [
    { href: "/home", label: "News Feed", primary: true },
    { href: "/messages", label: "Messages", primary: false },
    { href: "/friends", label: "Find Friends", primary: false },
    { href: "/groups", label: "Browse Groups", primary: false },
    { href: "/profile", label: "Profile", primary: false },
    { href: "/settings", label: "Settings", primary: false },
  ];

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Welcome Banner */}
        <section className="lk-card flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <UserAvatar user={user} />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">
                Welcome back, {displayName}
              </h1>
              <p className="mt-1 text-sm text-muted">
                {user.headline || "Your Linkora workspace overview."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {quickActions.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                className={`lk-btn h-9 px-4 text-xs ${
                  action.primary ? "lk-btn-primary" : "lk-btn-secondary"
                }`}
              >
                {action.label}
              </Link>
            ))}
          </div>
        </section>

        {statusMessage && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              aria-label="Dismiss status message"
              className="text-xs font-medium underline-offset-2 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Real Summary Cards */}
        <section
          aria-label="Account summary"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          {summaryCards.map((card) => (
            <Link
              key={card.label}
              href={card.href}
              className="lk-card flex flex-col justify-between gap-2 p-5 transition-all hover:bg-surface-muted/60 hover:shadow-md"
            >
              <span className="text-xs font-medium text-muted">
                {card.label}
              </span>
              {isLoadingStats ? (
                <div className="my-0.5 h-7 w-12 animate-pulse rounded-lg bg-surface-muted" />
              ) : (
                <span className="text-2xl font-semibold tracking-tight text-foreground">
                  {card.value}
                </span>
              )}
              <span className="text-xs text-muted">{card.hint}</span>
            </Link>
          ))}
        </section>

        {/* Profile & Session Details */}
        <section className="grid gap-4 md:grid-cols-2">
          <div className="lk-card p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Account Profile
              </h2>
              <Link
                href="/profile"
                className="text-xs font-medium text-muted underline-offset-4 hover:text-foreground hover:underline"
              >
                View full profile
              </Link>
            </div>
            <dl className="mt-4 flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">Name</dt>
                <dd className="font-medium text-foreground">
                  {user.name || "Not set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">Headline</dt>
                <dd className="font-medium text-foreground">
                  {user.headline || "Not set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">Email</dt>
                <dd className="font-medium text-foreground">{user.email}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">Joined</dt>
                <dd className="font-medium text-foreground">{joinedDate}</dd>
              </div>
            </dl>
          </div>

          <Card className="flex flex-col justify-between gap-4 p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  Session Security
                </h2>
                <Badge tone="success">Authenticated</Badge>
              </div>
              <p className="mt-3 text-sm leading-6 text-muted">
                Your short-lived access token is stored strictly in memory and
                backed by an HttpOnly refresh cookie.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={handleRefresh}
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh session"}
              </Button>
              <Link
                href="/settings"
                className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
              >
                Manage in Settings
              </Link>
            </div>
          </Card>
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
