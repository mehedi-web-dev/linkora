"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type { AdminCommentItem, PostPagination } from "@/lib/auth-types";
import { Badge, Button, Card, Input, Modal } from "@/components/ui";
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

export default function AdminCommentsPage() {
  const router = useRouter();
  const [comments, setComments] = useState<AdminCommentItem[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [postIdInput, setPostIdInput] = useState("");
  const [appliedPostId, setAppliedPostId] = useState("");
  const [authorIdInput, setAuthorIdInput] = useState("");
  const [appliedAuthorId, setAppliedAuthorId] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AdminCommentItem | null>(null);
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

  const loadComments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getComments({
        page,
        limit: 20,
        search: appliedSearch || undefined,
        postId: appliedPostId || undefined,
        authorId: appliedAuthorId || undefined,
      });
      setComments(res.comments);
      setPagination(res.pagination);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load comments.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, appliedPostId, appliedAuthorId, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getComments({
        page,
        limit: 20,
        search: appliedSearch || undefined,
        postId: appliedPostId || undefined,
        authorId: appliedAuthorId || undefined,
      })
      .then((res) => {
        if (!active) return;
        setComments(res.comments);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load comments.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, appliedSearch, appliedPostId, appliedAuthorId, handleApiError]);

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
    setAppliedPostId(postIdInput.trim());
    setAppliedAuthorId(authorIdInput.trim());
  };

  const handleDeleteComment = async () => {
    if (!deleteTarget || actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const res = await adminApi.deleteComment(deleteTarget.id);
      setFeedback(
        `Deleted ${res.deletedCount} comment(s) including any nested replies.`
      );
      setDeleteTarget(null);
      await loadComments();
    } catch (err) {
      const msg = handleApiError(err, "Failed to delete comment.");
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
            Comments Moderation
          </h1>
          <p className="mt-1 text-sm text-muted">
            Inspect user comments and remove abusive threads.
          </p>
        </div>
        <div className="text-xs font-medium text-muted">
          {pagination.total.toLocaleString()} comment(s)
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
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="lg:col-span-2">
            <label htmlFor="admin-comments-search" className="sr-only">
              Search comments
            </label>
            <Input
              id="admin-comments-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search comment content..."
            />
          </div>

          <div>
            <label htmlFor="admin-comments-postid" className="sr-only">
              Filter by post ID
            </label>
            <Input
              id="admin-comments-postid"
              value={postIdInput}
              onChange={(e) => setPostIdInput(e.target.value)}
              placeholder="Post ID..."
            />
          </div>

          <div>
            <label htmlFor="admin-comments-authorid" className="sr-only">
              Filter by author ID
            </label>
            <Input
              id="admin-comments-authorid"
              value={authorIdInput}
              onChange={(e) => setAuthorIdInput(e.target.value)}
              placeholder="Author ID..."
            />
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" className="flex-1">
              Apply
            </Button>
            {(appliedSearch || appliedPostId || appliedAuthorId) && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  setAppliedSearch("");
                  setPostIdInput("");
                  setAppliedPostId("");
                  setAuthorIdInput("");
                  setAppliedAuthorId("");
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
          <Button onClick={loadComments} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : comments.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No comments found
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
                  <th className="px-4 py-3 font-medium">Comment</th>
                  <th className="px-4 py-3 font-medium">Post Context</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {comments.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-surface-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserAvatar
                          user={
                            item.author || {
                              name: "Unknown",
                              email: item.authorId,
                              avatarUrl: "",
                            }
                          }
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {item.author?.name || "Unknown User"}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {item.author?.email || item.authorId}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      <p className="line-clamp-2 text-foreground">
                        {item.content}
                      </p>
                      {item.parentId && (
                        <Badge className="mt-1">Reply</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      {item.post ? (
                        <div>
                          <p className="line-clamp-1 text-xs text-foreground">
                            {item.post.content || "[Media post]"}
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            {item.post.id}
                          </p>
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-muted">
                          {item.postId}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {formatDateTime(item.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          setActionError(null);
                          setDeleteTarget(item);
                        }}
                      >
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-border md:hidden">
            {comments.map((item) => (
              <div key={item.id} className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      user={
                        item.author || {
                          name: "Unknown",
                          email: item.authorId,
                          avatarUrl: "",
                        }
                      }
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {item.author?.name || "Unknown User"}
                      </p>
                      <p className="text-xs text-muted">
                        {formatDateTime(item.createdAt)}
                      </p>
                    </div>
                  </div>
                  {item.parentId && <Badge>Reply</Badge>}
                </div>

                <p className="text-sm text-foreground break-words">
                  {item.content}
                </p>

                <p className="text-xs text-muted truncate">
                  Post: {item.post?.content || item.postId}
                </p>

                <div>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setActionError(null);
                      setDeleteTarget(item);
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

      {deleteTarget && (
        <Modal
          title="Delete Comment"
          subtitle={`Comment ID: ${deleteTarget.id}`}
          onClose={() => setDeleteTarget(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-muted">
              Are you sure you want to delete this comment?{" "}
              <strong className="text-foreground">
                Any nested replies under this comment will also be permanently
                deleted.
              </strong>
            </p>

            <div className="rounded-lg border border-border bg-surface-muted/40 p-3 text-xs text-foreground">
              {deleteTarget.content}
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
                onClick={() => setDeleteTarget(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeleteComment}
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
