"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, notificationsApi } from "@/lib/api";
import type { NotificationItem, PostPagination } from "@/lib/auth-types";
import {
  formatNotificationTime,
  getNotificationHref,
} from "@/lib/notification-helpers";

const PAGE_LIMIT = 20;

function NotificationsContent() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState<PostPagination | null>(null);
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

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              Notifications
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {unreadCount > 0
                ? `${unreadCount} unread ${
                    unreadCount === 1 ? "notification" : "notifications"
                  }`
                : "All caught up."}
            </p>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={isMarkingAll}
              onClick={handleMarkAllRead}
              className="flex h-10 w-fit items-center justify-center rounded-full bg-foreground px-5 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isMarkingAll ? "Marking..." : "Mark all as read"}
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={handleRetry}
              className="rounded-full border border-red-300 px-3 py-1 text-xs font-medium hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-900/40"
            >
              Retry
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-black/[.08] bg-white py-16 dark:border-white/[.145] dark:bg-zinc-950">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Loading notifications...
            </p>
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-black/[.08] bg-white px-6 py-16 text-center dark:border-white/[.145] dark:bg-zinc-950">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              No notifications yet
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Activity from friend requests, posts, comments, and groups will
              appear here.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {notifications.map((item) => {
              const actorName =
                item.actor?.name ||
                item.actor?.email?.split("@")[0] ||
                "Linkora User";

              return (
                <article
                  key={item.id}
                  className={`flex flex-col gap-3 rounded-2xl border p-4 shadow-sm transition-colors sm:flex-row sm:items-center sm:justify-between ${
                    item.isRead
                      ? "border-black/[.08] bg-white dark:border-white/[.145] dark:bg-zinc-950"
                      : "border-emerald-500/30 bg-emerald-50/40 dark:border-emerald-500/30 dark:bg-emerald-950/20"
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3.5">
                    <UserAvatar
                      user={
                        item.actor || {
                          name: actorName,
                          email: "",
                          avatarUrl: "",
                        }
                      }
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {!item.isRead && (
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                            aria-label="Unread"
                          />
                        )}
                        <Link
                          href={`/profile/${item.actorId}`}
                          className="truncate text-xs font-semibold text-zinc-950 hover:underline dark:text-zinc-50"
                        >
                          {actorName}
                        </Link>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatNotificationTime(item.createdAt)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpen(item)}
                        className="mt-1 text-left text-sm leading-5 text-zinc-800 hover:underline dark:text-zinc-200"
                      >
                        {item.message}
                      </button>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!item.isRead && (
                      <button
                        type="button"
                        disabled={pendingId === `read-${item.id}`}
                        onClick={() => handleMarkRead(item)}
                        className="h-8 rounded-full border border-black/[.08] px-3 text-xs font-medium text-zinc-700 hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
                      >
                        Mark read
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={pendingId === `del-${item.id}`}
                      onClick={() => handleDelete(item)}
                      className="h-8 rounded-full border border-red-200 px-3 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
                    >
                      Delete
                    </button>
                  </div>
                </article>
              );
            })}

            {pagination?.hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="flex h-10 items-center justify-center rounded-full border border-black/[.08] bg-white px-6 text-sm font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-[#1a1a1a]"
                >
                  {isLoadingMore ? "Loading more..." : "Load more"}
                </button>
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
