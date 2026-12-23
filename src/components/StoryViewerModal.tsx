"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, storiesApi } from "@/lib/api";
import type { Story, StoryViewer } from "@/lib/auth-types";

interface StoryViewerModalProps {
  stories: Story[];
  initialIndex: number;
  currentUserId: string | null;
  onClose: () => void;
  onStoryViewed: (updatedStory: Story) => void;
  onStoryDeleted: (storyId: string) => void;
}

function formatExpiryRemaining(expiresAt: string): string {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) return "Expired";
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `Expires in ${hours}h ${minutes}m`;
  return `Expires in ${minutes}m`;
}

export function StoryViewerModal({
  stories,
  initialIndex,
  currentUserId,
  onClose,
  onStoryViewed,
  onStoryDeleted,
}: StoryViewerModalProps) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [progress, setProgress] = useState(0);
  const [showViewers, setShowViewers] = useState(false);
  const [viewersList, setViewersList] = useState<StoryViewer[]>([]);
  const [isLoadingViewers, setIsLoadingViewers] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState(false);

  const safeIndex = Math.min(currentIndex, Math.max(0, stories.length - 1));
  const activeStory = stories[safeIndex];

  const isOwner = Boolean(
    activeStory && currentUserId && currentUserId === activeStory.authorId
  );

  // Record view when activeStory changes
  useEffect(() => {
    if (!activeStory) return;
    let active = true;

    async function recordView() {
      if (activeStory.viewedByMe || isOwner) return;
      try {
        const { story } = await storiesApi.markViewed(activeStory.id);
        if (active) {
          onStoryViewed(story);
        }
      } catch {
        // Ignore transient view-tracking errors
      }
    }

    recordView();
    return () => {
      active = false;
    };
  }, [activeStory, isOwner, onStoryViewed]);

  // Auto-advance progress bar for image stories (6 seconds)
  useEffect(() => {
    if (!activeStory || showViewers || confirmDelete) return;
    if (activeStory.mediaType === "video") {
      return;
    }

    const durationMs = 6000;
    const stepMs = 100;
    const timer = setInterval(() => {
      setProgress((prev) => {
        const next = prev + (stepMs / durationMs) * 100;
        if (next >= 100) {
          clearInterval(timer);
          if (safeIndex < stories.length - 1) {
            setCurrentIndex((i) => i + 1);
            setProgress(0);
            setMediaError(false);
          } else {
            onClose();
          }
          return 100;
        }
        return next;
      });
    }, stepMs);

    return () => clearInterval(timer);
  }, [
    activeStory,
    safeIndex,
    stories.length,
    showViewers,
    confirmDelete,
    onClose,
  ]);

  // Keyboard navigation
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowRight") {
        if (safeIndex < stories.length - 1) {
          setCurrentIndex((i) => i + 1);
          setProgress(0);
          setShowViewers(false);
          setConfirmDelete(false);
          setMediaError(false);
        }
      } else if (e.key === "ArrowLeft") {
        if (safeIndex > 0) {
          setCurrentIndex((i) => i - 1);
          setProgress(0);
          setShowViewers(false);
          setConfirmDelete(false);
          setMediaError(false);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [safeIndex, stories.length, onClose]);

  if (!activeStory) {
    return null;
  }

  const authorName =
    activeStory.author?.name ||
    activeStory.author?.email?.split("@")[0] ||
    "Linkora User";

  async function handleToggleViewers() {
    if (!isOwner) return;
    if (showViewers) {
      setShowViewers(false);
      return;
    }

    setShowViewers(true);
    setIsLoadingViewers(true);
    setError(null);
    try {
      const res = await storiesApi.getViewers(activeStory.id);
      setViewersList(res.viewers);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load viewers."
      );
    } finally {
      setIsLoadingViewers(false);
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    setError(null);
    try {
      await storiesApi.remove(activeStory.id);
      onStoryDeleted(activeStory.id);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete story."
      );
      setIsDeleting(false);
    }
  }

  function goPrev() {
    if (safeIndex > 0) {
      setCurrentIndex((i) => i - 1);
      setProgress(0);
      setShowViewers(false);
      setConfirmDelete(false);
      setMediaError(false);
    }
  }

  function goNext() {
    if (safeIndex < stories.length - 1) {
      setCurrentIndex((i) => i + 1);
      setProgress(0);
      setShowViewers(false);
      setConfirmDelete(false);
      setMediaError(false);
    } else {
      onClose();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Story viewer"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 text-white"
    >
      <div className="relative flex h-full max-h-[820px] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/15 bg-zinc-950 shadow-2xl">
        {/* Progress Bars */}
        <div className="absolute inset-x-0 top-0 z-20 flex flex-col gap-3 bg-gradient-to-b from-black/80 to-transparent p-4">
          <div className="flex gap-1.5">
            {stories.map((s, idx) => {
              const barWidth =
                idx < safeIndex
                  ? "100%"
                  : idx === safeIndex
                  ? activeStory.mediaType === "video"
                    ? "100%"
                    : `${progress}%`
                  : "0%";

              return (
                <div
                  key={s.id}
                  className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
                >
                  <div
                    className="h-full bg-white transition-all duration-100"
                    style={{ width: barWidth }}
                  />
                </div>
              );
            })}
          </div>

          {/* Author & Controls */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <UserAvatar
                user={
                  activeStory.author || {
                    name: authorName,
                    email: "",
                    avatarUrl: "",
                  }
                }
                size="sm"
              />
              <div className="min-w-0">
                <Link
                  href={`/profile/${activeStory.authorId}`}
                  onClick={onClose}
                  className="block truncate text-xs font-semibold text-white hover:underline"
                >
                  {authorName}
                </Link>
                <p className="text-[11px] text-zinc-300">
                  {formatExpiryRemaining(activeStory.expiresAt)} ·{" "}
                  {activeStory.visibility}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isOwner &&
                (confirmDelete ? (
                  <>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleDelete}
                      className="rounded-full bg-red-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                    >
                      {isDeleting ? "Deleting..." : "Confirm"}
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/25"
                  >
                    Delete
                  </button>
                ))}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close story viewer"
                className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/25"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        {/* Story Media */}
        <div className="relative flex flex-1 items-center justify-center bg-black">
          {mediaError ? (
            <div className="px-6 text-center text-xs text-zinc-400">
              Unable to load media from{" "}
              <span className="break-all text-zinc-200">
                {activeStory.mediaUrl}
              </span>
            </div>
          ) : activeStory.mediaType === "video" ? (
            <video
              key={activeStory.id}
              src={activeStory.mediaUrl}
              controls
              autoPlay
              playsInline
              onEnded={goNext}
              onError={() => setMediaError(true)}
              className="max-h-full w-full object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={activeStory.id}
              src={activeStory.mediaUrl}
              alt={activeStory.caption || `${authorName}'s story`}
              onError={() => setMediaError(true)}
              className="max-h-full w-full object-contain"
            />
          )}

          {/* Left / Right Nav Zones */}
          {safeIndex > 0 && (
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous story"
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-sm text-white hover:bg-black/80"
            >
              ‹
            </button>
          )}
          <button
            type="button"
            onClick={goNext}
            aria-label="Next story"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-sm text-white hover:bg-black/80"
          >
            ›
          </button>
        </div>

        {/* Caption & Footer */}
        <div className="z-20 flex flex-col gap-2 bg-gradient-to-t from-black/90 to-black/60 p-4">
          {error && (
            <p className="text-xs text-red-300">{error}</p>
          )}

          {activeStory.caption && (
            <p className="text-sm text-zinc-100">{activeStory.caption}</p>
          )}

          <div className="flex items-center justify-between text-xs text-zinc-300">
            <span>
              {activeStory.viewerCount}{" "}
              {activeStory.viewerCount === 1 ? "view" : "views"}
            </span>

            {isOwner && (
              <button
                type="button"
                onClick={handleToggleViewers}
                className="font-medium text-white underline-offset-4 hover:underline"
              >
                {showViewers ? "Hide viewers" : "Viewers"}
              </button>
            )}
          </div>

          {showViewers && isOwner && (
            <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-white/15 bg-zinc-900/95 p-3">
              {isLoadingViewers ? (
                <p className="text-xs text-zinc-400">Loading viewers...</p>
              ) : viewersList.length === 0 ? (
                <p className="text-xs text-zinc-400">No viewers yet.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {viewersList.map((v) => (
                    <li
                      key={v.userId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate font-medium text-zinc-100">
                        {v.user?.name || v.user?.email || v.userId}
                      </span>
                      <span className="shrink-0 text-[11px] text-zinc-400">
                        {new Date(v.viewedAt).toLocaleTimeString(undefined, {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
