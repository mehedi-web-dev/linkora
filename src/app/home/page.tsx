"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { PostCard } from "@/components/PostCard";
import { PostComposer } from "@/components/PostComposer";
import { ProtectedRoute } from "@/components/RouteGuards";
import { StoriesSection } from "@/components/StoriesSection";
import { Button, Card } from "@/components/ui";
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
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              News Feed
            </h1>
            <p className="mt-1 text-sm text-muted">
              Updates from you, your friends, and the Linkora community.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={isLoading}
            onClick={handleRetry}
            className="w-fit"
          >
            Refresh Feed
          </Button>
        </header>

        <StoriesSection />

        <PostComposer onCreated={handlePostCreated} />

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

        {isLoading ? (
          <div
            className="flex flex-col gap-5"
            aria-label="Loading news feed"
            aria-busy="true"
          >
            {[0, 1, 2].map((idx) => (
              <Card key={idx} className="space-y-4 p-5 sm:p-6">
                <div className="flex items-center gap-3.5">
                  <div className="h-12 w-12 shrink-0 animate-pulse rounded-full bg-surface-muted" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-36 animate-pulse rounded bg-surface-muted" />
                    <div className="h-3 w-24 animate-pulse rounded bg-surface-muted" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-3.5 w-full animate-pulse rounded bg-surface-muted" />
                  <div className="h-3.5 w-4/5 animate-pulse rounded bg-surface-muted" />
                </div>
                <div className="flex gap-3 border-t border-border pt-3">
                  <div className="h-8 w-20 animate-pulse rounded-full bg-surface-muted" />
                  <div className="h-8 w-24 animate-pulse rounded-full bg-surface-muted" />
                </div>
              </Card>
            ))}
          </div>
        ) : posts.length === 0 ? (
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
                  d="M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 0 1-2.25 2.25M16.5 7.5V18a2.25 2.25 0 0 0 2.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 0 0 2.25 2.25h13.5"
                />
              </svg>
            </div>
            <h2 className="mt-4 text-sm font-semibold text-foreground">
              Your feed is empty
            </h2>
            <p className="mt-1 max-w-sm text-xs text-muted">
              Share your first post above or connect with friends to see their updates.
            </p>
            <Link
              href="/friends"
              className="lk-btn lk-btn-secondary mt-4 h-8 px-4 text-xs"
            >
              Find Friends
            </Link>
          </Card>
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
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                >
                  {isLoadingMore ? "Loading more..." : "Load more posts"}
                </Button>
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
