"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type {
  AdminPostDetail,
  AdminPostItem,
  PostPagination,
} from "@/lib/auth-types";
import { Badge, Button, Card, Input, Modal, Select } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";

function formatDateTime(isoDate?: string): string {
  if (!isoDate) return "—";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminPostsPage() {
  const router = useRouter();
  const [posts, setPosts] = useState<AdminPostItem[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [authorIdInput, setAuthorIdInput] = useState("");
  const [appliedAuthorId, setAppliedAuthorId] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [detailPost, setDetailPost] = useState<AdminPostDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminPostItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          router.replace("/admin/login");
          return null;
        }
        if (err.status === 403) {
          router.replace("/dashboard");
          return null;
        }
        return err.message;
      }
      return fallbackMessage;
    },
    [router]
  );

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getPosts({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        authorId: appliedAuthorId || undefined,
        visibility: visibilityFilter || undefined,
        sort: sortOrder,
      });
      setPosts(res.posts);
      setPagination(res.pagination);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load posts.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, appliedAuthorId, visibilityFilter, sortOrder, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getPosts({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        authorId: appliedAuthorId || undefined,
        visibility: visibilityFilter || undefined,
        sort: sortOrder,
      })
      .then((res) => {
        if (!active) return;
        setPosts(res.posts);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load posts.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, appliedSearch, appliedAuthorId, visibilityFilter, sortOrder, handleApiError]);

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
    setAppliedAuthorId(authorIdInput.trim());
  };

  const handleOpenDetails = async (post: AdminPostItem) => {
    setActionError(null);
    setDetailLoading(true);
    setDetailPost({
      ...post,
      reactionCount: 0,
      commentCount: 0,
    });
    try {
      const res = await adminApi.getPostById(post.id);
      setDetailPost(res.post);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load post details.");
      if (msg) setActionError(msg);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDeletePost = async () => {
    if (!deleteTarget || actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await adminApi.deletePost(deleteTarget.id);
      setFeedback("Post deleted and associated media/engagement cleaned up.");
      setDeleteTarget(null);
      await loadPosts();
    } catch (err) {
      const msg = handleApiError(err, "Failed to delete post.");
      if (msg) setActionError(msg);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Posts Moderation
          </h1>
          <p className="mt-1 text-sm text-muted">
            Review platform posts, inspect engagement, and remove policy violations.
          </p>
        </div>
        <div className="text-xs font-medium text-muted">
          {pagination.total.toLocaleString()} post(s)
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <Card className="p-4">
        <form
          onSubmit={handleFilterSubmit}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
        >
          <div className="lg:col-span-2">
            <label htmlFor="admin-posts-search" className="sr-only">
              Search post content
            </label>
            <Input
              id="admin-posts-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search post content..."
            />
          </div>

          <div>
            <label htmlFor="admin-posts-author" className="sr-only">
              Filter by author ID
            </label>
            <Input
              id="admin-posts-author"
              value={authorIdInput}
              onChange={(e) => setAuthorIdInput(e.target.value)}
              placeholder="Author ID..."
            />
          </div>

          <div>
            <label htmlFor="admin-posts-visibility" className="sr-only">
              Filter by visibility
            </label>
            <Select
              id="admin-posts-visibility"
              value={visibilityFilter}
              onChange={(e) => {
                setVisibilityFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All visibility</option>
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Private</option>
            </Select>
          </div>

          <div>
            <label htmlFor="admin-posts-sort" className="sr-only">
              Sort posts
            </label>
            <Select
              id="admin-posts-sort"
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(
                  e.target.value === "oldest" ? "oldest" : "newest"
                );
                setPage(1);
              }}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" className="flex-1">
              Apply
            </Button>
            {(appliedSearch || appliedAuthorId || visibilityFilter) && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  setAppliedSearch("");
                  setAuthorIdInput("");
                  setAppliedAuthorId("");
                  setVisibilityFilter("");
                  setSortOrder("newest");
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        </form>
      </Card>

      {loading ? (
        <Card className="p-6 space-y-3" aria-busy="true">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-12 animate-pulse rounded-lg bg-surface-muted"
            />
          ))}
        </Card>
      ) : error ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-danger">{error}</p>
          <Button onClick={loadPosts} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : posts.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No posts found
          </h2>
          <p className="mt-1 text-sm text-muted">
            Try adjusting your search or filter criteria.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Author</th>
                  <th className="px-4 py-3 font-medium">Content</th>
                  <th className="px-4 py-3 font-medium">Visibility</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {posts.map((post) => (
                  <tr
                    key={post.id}
                    className="hover:bg-surface-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserAvatar
                          user={
                            post.author || {
                              name: "Unknown",
                              email: post.authorId,
                              avatarUrl: "",
                            }
                          }
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">
                            {post.author?.name || "Unknown User"}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted">
                            {post.authorId}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-sm">
                      <p className="line-clamp-2 text-sm text-foreground">
                        {post.content || (post.media ? "[Media post]" : "—")}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge>{post.visibility}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {formatDateTime(post.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleOpenDetails(post)}
                        >
                          Details
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setActionError(null);
                            setDeleteTarget(post);
                          }}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-border md:hidden">
            {posts.map((post) => (
              <div key={post.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      user={
                        post.author || {
                          name: "Unknown",
                          email: post.authorId,
                          avatarUrl: "",
                        }
                      }
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {post.author?.name || "Unknown User"}
                      </p>
                      <p className="text-xs text-muted">
                        {formatDateTime(post.createdAt)}
                      </p>
                    </div>
                  </div>
                  <Badge>{post.visibility}</Badge>
                </div>

                <p className="text-sm text-foreground break-words">
                  {post.content || (post.media ? "[Media post]" : "—")}
                </p>

                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleOpenDetails(post)}
                  >
                    Details
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setActionError(null);
                      setDeleteTarget(post);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-muted">
            Page {pagination.page} of {pagination.totalPages}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!pagination.hasMore || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {detailPost && (
        <Modal
          title="Post Details"
          subtitle={`ID: ${detailPost.id}`}
          onClose={() => setDetailPost(null)}
        >
          {detailLoading ? (
            <div className="py-6 text-center text-sm text-muted">
              Loading post details...
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatar
                    user={
                      detailPost.author || {
                        name: "Unknown",
                        email: detailPost.authorId,
                        avatarUrl: "",
                      }
                    }
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {detailPost.author?.name || "Unknown User"}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {detailPost.author?.email || detailPost.authorId}
                    </p>
                  </div>
                </div>
                <Badge>{detailPost.visibility}</Badge>
              </div>

              <div className="rounded-lg border border-border bg-surface-muted/40 p-3 text-sm text-foreground whitespace-pre-wrap break-words">
                {detailPost.content || "No text content."}
              </div>

              {detailPost.media?.url && (
                <div className="overflow-hidden rounded-lg border border-border">
                  {detailPost.media.type === "video" ? (
                    <video
                      src={detailPost.media.url}
                      controls
                      className="max-h-64 w-full object-contain bg-black"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={detailPost.media.url}
                      alt="Post attachment"
                      className="max-h-64 w-full object-contain"
                    />
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3 text-center">
                <div>
                  <p className="text-xs text-muted">Reactions</p>
                  <p className="text-base font-semibold text-foreground">
                    {detailPost.reactionCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted">Comments</p>
                  <p className="text-base font-semibold text-foreground">
                    {detailPost.commentCount}
                  </p>
                </div>
              </div>

              {actionError && (
                <p role="alert" className="text-xs text-danger">
                  {actionError}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDetailPost(null)}
                >
                  Close
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title="Delete Post"
          subtitle={`Post ID: ${deleteTarget.id}`}
          onClose={() => setDeleteTarget(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-muted">
              Are you sure you want to permanently delete this post? All
              reactions, comments, and post media associated with it will also
              be removed.
            </p>

            {actionError && (
              <p role="alert" className="text-xs text-danger">
                {actionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTarget(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeletePost}
                disabled={actionLoading}
              >
                {actionLoading ? "Deleting..." : "Confirm Delete"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
