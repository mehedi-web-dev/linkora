"use client";

import { useCallback, useEffect, useState } from "react";
import { StoryCreatorModal } from "@/components/StoryCreatorModal";
import { StoryViewerModal } from "@/components/StoryViewerModal";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { ApiError, storiesApi } from "@/lib/api";
import type { Story } from "@/lib/auth-types";

export function StoriesSection() {
  const { user } = useAuth();
  const [stories, setStories] = useState<Story[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCreatorOpen, setIsCreatorOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const fetchStories = useCallback(async () => {
    setError(null);
    try {
      const res = await storiesApi.getFeed();
      setStories(res.stories);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load stories."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadInitialStories() {
      try {
        const res = await storiesApi.getFeed();
        if (active) {
          setStories(res.stories);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load stories."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    loadInitialStories();
    return () => {
      active = false;
    };
  }, []);

  const handleStoryCreated = useCallback((created: Story) => {
    setStories((prev) => [created, ...prev]);
    setIsCreatorOpen(false);
  }, []);

  const handleStoryViewed = useCallback((updated: Story) => {
    setStories((prev) =>
      prev.map((s) => (s.id === updated.id ? updated : s))
    );
  }, []);

  const handleStoryDeleted = useCallback((storyId: string) => {
    setStories((prev) => {
      const next = prev.filter((s) => s.id !== storyId);
      if (next.length === 0) {
        setViewerIndex(null);
      }
      return next;
    });
  }, []);

  return (
    <section
      aria-label="Stories"
      className="rounded-2xl border border-black/[.08] bg-white p-5 shadow-sm dark:border-white/[.145] dark:bg-zinc-950"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            Stories
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Active for 24 hours
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsCreatorOpen(true)}
          className="flex h-8 items-center justify-center rounded-full bg-foreground px-4 text-xs font-medium text-background transition-colors hover:bg-[#383838] dark:hover:bg-[#ccc]"
        >
          + Add story
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              fetchStories();
            }}
            className="underline"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <p className="py-3 text-xs text-zinc-500 dark:text-zinc-400">
          Loading stories...
        </p>
      ) : stories.length === 0 ? (
        <p className="py-3 text-xs text-zinc-500 dark:text-zinc-400">
          No active stories yet. Share a photo or video story for your friends!
        </p>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-1">
          {stories.map((story, idx) => {
            const isOwn = Boolean(user && user.id === story.authorId);
            const authorName =
              story.author?.name ||
              story.author?.email?.split("@")[0] ||
              "User";
            const hasUnseenRing = !isOwn && !story.viewedByMe;

            return (
              <button
                key={story.id}
                type="button"
                onClick={() => setViewerIndex(idx)}
                className="group flex w-20 shrink-0 flex-col items-center gap-2 text-center"
              >
                <div
                  className={`rounded-full p-0.5 transition-transform group-hover:scale-105 ${
                    hasUnseenRing
                      ? "ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-zinc-950"
                      : "ring-2 ring-zinc-300 ring-offset-2 dark:ring-zinc-700 dark:ring-offset-zinc-950"
                  }`}
                >
                  <UserAvatar
                    user={
                      story.author || {
                        name: authorName,
                        email: "",
                        avatarUrl: "",
                      }
                    }
                  />
                </div>
                <div className="w-full">
                  <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    {isOwn ? "Your story" : authorName}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {story.viewerCount}{" "}
                    {story.viewerCount === 1 ? "view" : "views"}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {isCreatorOpen && (
        <StoryCreatorModal
          onCreated={handleStoryCreated}
          onClose={() => setIsCreatorOpen(false)}
        />
      )}

      {viewerIndex !== null && stories.length > 0 && (
        <StoryViewerModal
          stories={stories}
          initialIndex={viewerIndex}
          currentUserId={user?.id || null}
          onClose={() => setViewerIndex(null)}
          onStoryViewed={handleStoryViewed}
          onStoryDeleted={handleStoryDeleted}
        />
      )}
    </section>
  );
}
