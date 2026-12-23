"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, notificationsApi } from "@/lib/api";
import type { NotificationItem } from "@/lib/auth-types";
import {
  formatNotificationTime,
  getNotificationHref,
} from "@/lib/notification-helpers";

export function NotificationBell() {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [recent, setRecent] = useState<NotificationItem[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let inFlight = false;

    async function fetchUnreadCount() {
      if (!active || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const res = await notificationsApi.getUnreadCount();
        if (active) {
          setUnreadCount(res.unreadCount);
        }
      } catch {
        // Ignore transient badge polling errors
      } finally {
        inFlight = false;
      }
    }

    fetchUnreadCount();
    const intervalId = setInterval(fetchUnreadCount, 15000);

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        fetchUnreadCount();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  async function loadRecent() {
    setIsLoadingList(true);
    setError(null);
    try {
      const res = await notificationsApi.list(1, 6);
      setRecent(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load notifications."
      );
    } finally {
      setIsLoadingList(false);
    }
  }

  function handleToggle() {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);
    if (nextOpen) {
      loadRecent();
    }
  }

  async function handleNotificationClick(item: NotificationItem) {
    if (!item.isRead) {
      try {
        await notificationsApi.markRead(item.id);
        setRecent((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // Continue navigation even if markRead fails
      }
    }
    setIsOpen(false);
    router.push(getNotificationHref(item));
  }

  async function handleMarkAllRead() {
    setIsMarkingAll(true);
    setError(null);
    try {
      await notificationsApi.markAllRead();
      setRecent((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to mark all as read."
      );
    } finally {
      setIsMarkingAll(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        aria-expanded={isOpen}
        aria-haspopup="true"
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-black/[.08] text-zinc-700 transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-200 dark:hover:bg-white/[.08]"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          className="h-4 w-4"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"
          />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-semibold text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-black/[.08] bg-white shadow-xl sm:w-96 dark:border-white/[.145] dark:bg-zinc-950"
        >
          <div className="flex items-center justify-between border-b border-black/[.06] px-4 py-3 dark:border-white/[.08]">
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Notifications
            </h2>
            {unreadCount > 0 && (
              <button
                type="button"
                disabled={isMarkingAll}
                onClick={handleMarkAllRead}
                className="text-xs font-medium text-zinc-700 underline-offset-4 hover:underline disabled:opacity-60 dark:text-zinc-300"
              >
                {isMarkingAll ? "Marking..." : "Mark all read"}
              </button>
            )}
          </div>

          {error && (
            <div className="border-b border-black/[.06] bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-white/[.08] dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="max-h-96 overflow-y-auto">
            {isLoadingList ? (
              <p className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                Loading notifications...
              </p>
            ) : recent.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                You&apos;re all caught up.
              </p>
            ) : (
              <ul className="divide-y divide-black/[.05] dark:divide-white/[.06]">
                {recent.map((item) => {
                  const actorName =
                    item.actor?.name ||
                    item.actor?.email?.split("@")[0] ||
                    "Linkora User";
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleNotificationClick(item)}
                        className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[.03] dark:hover:bg-white/[.04] ${
                          !item.isRead
                            ? "bg-zinc-50/90 dark:bg-zinc-900/60"
                            : ""
                        }`}
                      >
                        <UserAvatar
                          user={
                            item.actor || {
                              name: actorName,
                              email: "",
                              avatarUrl: "",
                            }
                          }
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs leading-5 text-zinc-800 dark:text-zinc-200">
                            {item.message}
                          </p>
                          <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                            {formatNotificationTime(item.createdAt)}
                          </p>
                        </div>
                        {!item.isRead && (
                          <span
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                            aria-label="Unread"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-black/[.06] px-4 py-2.5 text-center dark:border-white/[.08]">
            <Link
              href="/notifications"
              onClick={() => setIsOpen(false)}
              className="text-xs font-medium text-zinc-900 underline-offset-4 hover:underline dark:text-zinc-100"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
