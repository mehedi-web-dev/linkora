"use client";

import { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { PostCard } from "@/components/PostCard";
import { PostComposer } from "@/components/PostComposer";
import { ProtectedRoute } from "@/components/RouteGuards";
import { StoriesSection } from "@/components/StoriesSection";
import { useAuth } from "@/context/AuthContext";
import { ApiError, postsApi } from "@/lib/api";
import type { Post, PostPagination } from "@/lib/auth-types";

const PAGE_LIMIT = 10;

function HomeFeedContent() {
  const { user } = useAuth();
  const [posts, setPosts] = useState<Post[]>([]);
  const [pagination, setPagination] = useState<PostPagination | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function fetchInitialFeed() {
      try {
        const res = await postsApi.getFeed(1, PAGE_LIMIT);
        if (!active) return;
        setPosts(res.posts);
        setPagination(res.pagination);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load news feed."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    fetchInitialFeed();
    return () => {
      active = false;
    };
  }, []);

  async function handleRetry() {
    setIsLoading(true);
    setError(null);
    try {
      const res = await postsApi.getFeed(1, PAGE_LIMIT);
      setPosts(res.posts);
      setPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load news feed."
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
      const nextPage = pagination.page + 1;
      const res = await postsApi.getFeed(nextPage, PAGE_LIMIT);
      setPosts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const incoming = res.posts.filter((p) => !existingIds.has(p.id));
        return [...prev, ...incoming];
      });
      setPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load more posts."
      );
    } finally {
      setIsLoadingMore(false);
    }
  }

  function handlePostCreated(newPost: Post) {
    setPosts((prev) => [newPost, ...prev]);
  }

  function handlePostUpdated(updated: Post) {
    setPosts((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }

  function handlePostDeleted(postId: string) {
    setPosts((prev) => prev.filter((item) => item.id !== postId));
  }

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            News Feed
          </h1>
          <p className="mt-1 text-sm text-muted">
            Updates from you, your friends, and the Linkora community.
          </p>
        </div>

        <StoriesSection />

        <PostComposer onCreated={handlePostCreated} />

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
          <div className="lk-card flex items-center justify-center py-16">
            <p className="text-sm text-muted">
              Loading feed...
            </p>
          </div>
        ) : posts.length === 0 ? (
          <div className="lk-card flex flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-sm font-medium text-foreground">
              Your feed is empty
            </p>
            <p className="mt-1 text-xs text-muted">
              Share your first post above or connect with friends to see their
              updates.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                isOwner={Boolean(user && user.id === post.authorId)}
                onUpdated={handlePostUpdated}
                onDeleted={handlePostDeleted}
              />
            ))}

            {pagination?.hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="lk-btn lk-btn-secondary h-10 px-6 text-sm"
                >
                  {isLoadingMore ? "Loading more..." : "Load more posts"}
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function HomeFeedPage() {
  return (
    <ProtectedRoute>
      <HomeFeedContent />
    </ProtectedRoute>
  );
}
