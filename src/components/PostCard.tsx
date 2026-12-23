"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { CommentsSection } from "@/components/CommentsSection";
import { ReactionsBar } from "@/components/ReactionsBar";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { ApiError, commentsApi, postsApi, reactionsApi } from "@/lib/api";
import type {
  CommentItem,
  Post,
  PostMediaType,
  PostVisibility,
  ReactionSummary,
  ReactionType,
} from "@/lib/auth-types";

interface PostCardProps {
  post: Post;
  isOwner: boolean;
  onUpdated: (updated: Post) => void;
  onDeleted: (postId: string) => void;
}

const VISIBILITY_LABELS: Record<PostVisibility, string> = {
  public: "Public",
  friends: "Friends",
  private: "Private",
};

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const EMPTY_REACTIONS: ReactionSummary = {
  reactionCount: 0,
  reactionCounts: {
    like: 0,
    love: 0,
    haha: 0,
    wow: 0,
    sad: 0,
    angry: 0,
  },
  userReaction: null,
};

export function PostCard({
  post,
  isOwner,
  onUpdated,
  onDeleted,
}: PostCardProps) {
  const { user } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reactionSummary, setReactionSummary] = useState<ReactionSummary>(() =>
    post.reactionCounts !== undefined
      ? {
          reactionCount: post.reactionCount ?? 0,
          reactionCounts: post.reactionCounts,
          userReaction: post.userReaction ?? null,
        }
      : EMPTY_REACTIONS
  );
  const [isUpdatingReaction, setIsUpdatingReaction] = useState(false);

  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentCount, setCommentCount] = useState(post.commentCount ?? 0);
  const [hasLoadedComments, setHasLoadedComments] = useState(false);
  const [isCommentsOpen, setIsCommentsOpen] = useState(false);
  const [isLoadingComments, setIsLoadingComments] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  const [editContent, setEditContent] = useState(post.content);
  const [editVisibility, setEditVisibility] = useState<PostVisibility>(
    post.visibility
  );
  const [editMediaMode, setEditMediaMode] = useState<"none" | PostMediaType>(
    post.media ? post.media.type : "none"
  );
  const [editMediaUrl, setEditMediaUrl] = useState(post.media?.url || "");

  const loadComments = useCallback(async () => {
    setIsLoadingComments(true);
    setCommentsError(null);
    try {
      const res = await commentsApi.list(post.id);
      setComments(res.comments);
      setCommentCount(res.commentCount);
      setHasLoadedComments(true);
    } catch (err) {
      setCommentsError(
        err instanceof ApiError ? err.message : "Failed to load comments."
      );
    } finally {
      setIsLoadingComments(false);
    }
  }, [post.id]);

  // Fallback only if post was created/hydrated without embedded engagement counts
  useEffect(() => {
    if (post.reactionCounts !== undefined) return;
    let active = true;

    reactionsApi
      .get(post.id)
      .then((reactRes) => {
        if (active) setReactionSummary(reactRes);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [post.id, post.reactionCounts]);

  function handleToggleComments() {
    const nextOpen = !isCommentsOpen;
    setIsCommentsOpen(nextOpen);
    if (nextOpen && !hasLoadedComments) {
      loadComments();
    }
  }

  async function handleReact(type: ReactionType) {
    if (isUpdatingReaction) return;
    setIsUpdatingReaction(true);
    setError(null);
    try {
      const nextSummary =
        reactionSummary.userReaction === type
          ? await reactionsApi.remove(post.id)
          : await reactionsApi.set(post.id, type);
      setReactionSummary(nextSummary);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update reaction."
      );
    } finally {
      setIsUpdatingReaction(false);
    }
  }

  const author = post.author;
  const authorName =
    author?.name || author?.email?.split("@")[0] || "Linkora User";
  const isEdited =
    Boolean(post.updatedAt) && post.updatedAt !== post.createdAt;

  function openEditMode() {
    setEditContent(post.content);
    setEditVisibility(post.visibility);
    setEditMediaMode(post.media ? post.media.type : "none");
    setEditMediaUrl(post.media?.url || "");
    setError(null);
    setConfirmDelete(false);
    setIsEditing(true);
  }

  async function handleSaveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedContent = editContent.trim();
    const trimmedUrl = editMediaUrl.trim();

    if (editMediaMode !== "none") {
      if (!trimmedUrl || !isValidHttpUrl(trimmedUrl)) {
        setError("Media URL must be a valid http:// or https:// URL.");
        return;
      }
    }

    if (!trimmedContent && editMediaMode === "none") {
      setError("Post must contain text or media.");
      return;
    }

    setIsSaving(true);
    try {
      const { post: updated } = await postsApi.update(post.id, {
        content: trimmedContent,
        visibility: editVisibility,
        media:
          editMediaMode === "none"
            ? null
            : { type: editMediaMode, url: trimmedUrl },
      });
      setImageFailed(false);
      setIsEditing(false);
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update post."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    setError(null);
    try {
      await postsApi.remove(post.id);
      onDeleted(post.id);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete post."
      );
      setIsDeleting(false);
    }
  }

  return (
    <article className="lk-card p-5 sm:p-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <UserAvatar
            user={
              author || {
                name: authorName,
                email: "",
                avatarUrl: "",
              }
            }
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/profile/${post.authorId}`}
                className="truncate text-sm font-semibold text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
              >
                {authorName}
              </Link>
              <span className="rounded-full border border-black/[.08] px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-white/[.145] dark:text-zinc-400">
                {VISIBILITY_LABELS[post.visibility]}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {formatTimestamp(post.createdAt)}
              {isEdited ? " · Edited" : ""}
            </p>
          </div>
        </div>

        {isOwner && !isEditing && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={openEditMode}
              className="rounded-full border border-black/[.08] px-3 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-[#1a1a1a]"
            >
              Edit
            </button>

            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={isDeleting}
                  className="rounded-full bg-red-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                >
                  {isDeleting ? "Deleting..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={isDeleting}
                  className="rounded-full border border-black/[.08] px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-400"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="rounded-full border border-black/[.08] px-3 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:border-white/[.145] dark:text-red-400 dark:hover:bg-red-950/30"
              >
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* Body or Edit Form */}
      {isEditing ? (
        <form
          onSubmit={handleSaveEdit}
          className="mt-4 flex flex-col gap-3"
          noValidate
        >
          <textarea
            rows={3}
            maxLength={2000}
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            disabled={isSaving}
            className="w-full resize-y rounded-xl border border-black/[.12] bg-white p-3 text-sm text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
          />

          <div className="flex flex-wrap items-center gap-2">
            {(["none", "image", "video"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setEditMediaMode(mode);
                  if (mode === "none") setEditMediaUrl("");
                }}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  editMediaMode === mode
                    ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                    : "border-black/[.08] text-zinc-600 dark:border-white/[.145] dark:text-zinc-400"
                }`}
              >
                {mode === "none"
                  ? "No media"
                  : mode === "image"
                  ? "Image URL"
                  : "Video URL"}
              </button>
            ))}
          </div>

          {editMediaMode !== "none" && (
            <input
              type="url"
              maxLength={500}
              value={editMediaUrl}
              onChange={(e) => setEditMediaUrl(e.target.value)}
              placeholder="https://..."
              disabled={isSaving}
              className="h-10 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <select
              value={editVisibility}
              onChange={(e) =>
                setEditVisibility(e.target.value as PostVisibility)
              }
              disabled={isSaving}
              className="h-9 rounded-full border border-black/[.1] bg-white px-3 text-xs font-medium text-zinc-800 outline-none dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-200"
            >
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Private</option>
            </select>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                disabled={isSaving}
                className="h-9 rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="h-9 rounded-full bg-foreground px-5 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {post.content && (
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-zinc-800 dark:text-zinc-200">
              {post.content}
            </p>
          )}

          {post.media?.type === "image" && !imageFailed && (
            <div className="overflow-hidden rounded-xl border border-black/[.06] bg-zinc-100 dark:border-white/[.08] dark:bg-zinc-900">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={post.media.url}
                alt="Post attachment"
                onError={() => setImageFailed(true)}
                className="max-h-[460px] w-full object-cover"
              />
            </div>
          )}

          {post.media?.type === "image" && imageFailed && (
            <div className="rounded-xl border border-black/[.08] bg-zinc-50 px-4 py-3 text-xs text-zinc-500 dark:border-white/[.12] dark:bg-zinc-900 dark:text-zinc-400">
              Unable to load image:{" "}
              <a
                href={post.media.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                {post.media.url}
              </a>
            </div>
          )}

          {post.media?.type === "video" && (
            <div className="overflow-hidden rounded-xl border border-black/[.06] bg-black dark:border-white/[.08]">
              <video
                src={post.media.url}
                controls
                playsInline
                preload="metadata"
                className="max-h-[460px] w-full"
              />
            </div>
          )}
        </div>
      )}

      {!isEditing && (
        <>
          <ReactionsBar
            summary={reactionSummary}
            commentCount={commentCount}
            isCommentsOpen={isCommentsOpen}
            isUpdating={isUpdatingReaction}
            onReact={handleReact}
            onToggleComments={handleToggleComments}
          />

          {isCommentsOpen && (
            <CommentsSection
              postId={post.id}
              currentUserId={user?.id || null}
              comments={comments}
              isLoading={isLoadingComments}
              error={commentsError}
              onRefreshComments={loadComments}
            />
          )}
        </>
      )}
    </article>
  );
}
