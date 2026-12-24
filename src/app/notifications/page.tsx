"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { Badge, Button, Card } from "@/components/ui";
import { ApiError, notificationsApi } from "@/lib/api";
import type {
  NotificationItem,
  NotificationType,
  PostPagination,
} from "@/lib/auth-types";
import {
  formatNotificationTime,
  getNotificationHref,
} from "@/lib/notification-helpers";

const PAGE_LIMIT = 20;

type NotificationFilter = "all" | "unread";

function NotificationTypeIcon({ type }: { type: NotificationType }) {
  switch (type) {
    case "friend_request":
    case "friend_request_accepted":
    case "friend_request_rejected":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"
          />
        </svg>
      );
    case "post_reaction":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"
          />
        </svg>
      );
    case "post_comment":
    case "comment_reply":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 20.25c4.97 0 9-3.694 9-8.25s-4.03-8.25-9-8.25S3 7.444 3 12c0 2.104.859 4.023 2.273 5.48.432.447.74 1.04.586 1.641a4.483 4.483 0 0 1-.923 1.785A5.969 5.969 0 0 0 6 21c1.282 0 2.47-.402 3.445-1.087.81.22 1.668.337 2.555.337Z"
          />
        </svg>
      );
    case "group_join_request":
    case "group_request_approved":
    case "group_request_rejected":
    case "group_role_changed":
    case "group_member_removed":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z"
          />
        </svg>
      );
    case "new_message":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z"
          />
        </svg>
      );
  }
}

function NotificationsSkeletonList() {
  return (
    <div
      className="flex flex-col gap-3"
      aria-label="Loading notifications"
      aria-busy="true"
    >
      {[0, 1, 2, 3, 4].map((idx) => (
        <Card key={idx} className="flex items-center justify-between gap-4 p-4">
          <div className="flex flex-1 items-center gap-3.5">
            <div className="h-12 w-12 shrink-0 animate-pulse rounded-full bg-surface-muted" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-40 animate-pulse rounded bg-surface-muted" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-surface-muted" />
            </div>
          </div>
          <div className="flex gap-2">
            <div className="h-8 w-20 animate-pulse rounded-full bg-surface-muted" />
            <div className="h-8 w-16 animate-pulse rounded-full bg-surface-muted" />
          </div>
        </Card>
      ))}
    </div>
  );
}

function NotificationsContent() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState<PostPagination | null>(null);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function fetchInitial() {
      try {
        const res = await notificationsApi.list(1, PAGE_LIMIT);
        if (!active) return;
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
        setPagination(res.pagination);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load notifications."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    fetchInitial();
    return () => {
      active = false;
    };
  }, []);

  async function handleRetry() {
    setIsLoading(true);
    setError(null);
    try {
      const res = await notificationsApi.list(1, PAGE_LIMIT);
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
      setPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load notifications."
      );
    } finally {
      setIsLoading(false);
    }
  }

  async function handleLoadMore() {
    if (!pagination?.hasMore || isLoadingMore) return;
    setIsLoadingMore(true);
    setError(null);
    try {
      const res = await notificationsApi.list(pagination.page + 1, PAGE_LIMIT);
      setNotifications((prev) => {
        const seen = new Set(prev.map((n) => n.id));
        const incoming = res.notifications.filter((n) => !seen.has(n.id));
        return [...prev, ...incoming];
      });
      setUnreadCount(res.unreadCount);
      setPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load more notifications."
      );
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function handleMarkRead(item: NotificationItem) {
    if (item.isRead) return;
    setPendingId(`read-${item.id}`);
    setError(null);
    try {
      await notificationsApi.markRead(item.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to mark as read."
      );
    } finally {
      setPendingId(null);
    }
  }

  async function handleOpen(item: NotificationItem) {
    if (!item.isRead) {
      try {
        await notificationsApi.markRead(item.id);
      } catch {
        // Proceed with navigation
      }
    }
    router.push(getNotificationHref(item));
  }

  async function handleMarkAllRead() {
    setIsMarkingAll(true);
    setError(null);
    try {
      await notificationsApi.markAllRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to mark all as read."
      );
    } finally {
      setIsMarkingAll(false);
    }
  }

  async function handleDelete(item: NotificationItem) {
    setPendingId(`del-${item.id}`);
    setError(null);
    try {
      await notificationsApi.remove(item.id);
      setNotifications((prev) => prev.filter((n) => n.id !== item.id));
      if (!item.isRead) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete notification."
      );
    } finally {
      setPendingId(null);
    }
  }

  const displayedNotifications = useMemo(() => {
    if (filter === "unread") {
      return notifications.filter((n) => !n.isRead);
    }
    return notifications;
  }, [notifications, filter]);

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                Notifications
              </h1>
              <Badge tone={unreadCount > 0 ? "success" : "neutral"}>
                {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              Stay updated on friend requests, posts, comments, groups, and messages.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter notifications"
              className="flex items-center gap-1 rounded-xl border border-border bg-surface p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={filter === "all"}
                onClick={() => setFilter("all")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === "all"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted hover:text-foreground"
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "unread"}
                onClick={() => setFilter("unread")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === "unread"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted hover:text-foreground"
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>

            {unreadCount > 0 && (
              <Button
                variant="primary"
                size="md"
                disabled={isMarkingAll}
                onClick={handleMarkAllRead}
              >
                {isMarkingAll ? "Marking..." : "Mark all as read"}
              </Button>
            )}
          </div>
        </header>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={handleRetry}>
              Retry
            </Button>
          </div>
        )}

        {/* Content */}
        {isLoading ? (
          <NotificationsSkeletonList />
        ) : displayedNotifications.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface-muted text-muted">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"
                />
              </svg>
            </div>
            <h2 className="mt-4 text-sm font-semibold text-foreground">
              {filter === "unread"
                ? "No unread notifications"
                : "No notifications yet"}
            </h2>
            <p className="mt-1 max-w-sm text-xs text-muted">
              {filter === "unread"
                ? "You're all caught up. Switch to All to review earlier activity."
                : "Activity from friend requests, posts, comments, groups, and messages will appear here."}
            </p>
            {filter === "unread" && notifications.length > 0 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setFilter("all")}
                className="mt-4"
              >
                Show All Notifications
              </Button>
            )}
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {displayedNotifications.map((item) => {
              const actorName =
                item.actor?.name ||
                item.actor?.email?.split("@")[0] ||
                "Linkora User";

              return (
                <Card
                  key={item.id}
                  className={`flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                    item.isRead
                      ? "hover:bg-surface-muted/40"
                      : "border-emerald-500/35 bg-emerald-50/40 hover:bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/35"
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3.5">
                    <div className="relative shrink-0">
                      <UserAvatar
                        user={
                          item.actor || {
                            name: actorName,
                            email: "",
                            avatarUrl: "",
                          }
                        }
                      />
                      <span
                        className={`absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-border shadow-sm ${
                          item.isRead
                            ? "bg-surface text-muted"
                            : "bg-accent text-accent-foreground"
                        }`}
                      >
                        <NotificationTypeIcon type={item.type} />
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!item.isRead && (
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                            aria-label="Unread notification"
                          />
                        )}
                        <Link
                          href={`/profile/${item.actorId}`}
                          className="truncate text-xs font-semibold text-foreground underline-offset-4 hover:underline"
                        >
                          {actorName}
                        </Link>
                        <span className="text-[11px] text-muted">
                          {formatNotificationTime(item.createdAt)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpen(item)}
                        className="mt-1 text-left text-sm leading-5 text-foreground/90 underline-offset-4 hover:underline"
                      >
                        {item.message}
                      </button>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                    {!item.isRead && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pendingId === `read-${item.id}`}
                        onClick={() => handleMarkRead(item)}
                      >
                        {pendingId === `read-${item.id}`
                          ? "Marking..."
                          : "Mark read"}
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="danger"
                      disabled={pendingId === `del-${item.id}`}
                      onClick={() => handleDelete(item)}
                    >
                      {pendingId === `del-${item.id}` ? "Deleting..." : "Delete"}
                    </Button>
                  </div>
                </Card>
              );
            })}

            {pagination?.hasMore && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                >
                  {isLoadingMore ? "Loading more..." : "Load more"}
                </Button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <ProtectedRoute>
      <NotificationsContent />
    </ProtectedRoute>
  );
}
