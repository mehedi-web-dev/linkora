"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, commentsApi } from "@/lib/api";
import type { CommentItem } from "@/lib/auth-types";

interface CommentsSectionProps {
  postId: string;
  currentUserId: string | null;
  comments: CommentItem[];
  isLoading: boolean;
  error: string | null;
  onRefreshComments: () => Promise<void>;
}

function formatCommentTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CommentNode({
  postId,
  comment,
  currentUserId,
  onRefreshComments,
  depth = 0,
}: {
  postId: string;
  comment: CommentItem;
  currentUserId: string | null;
  onRefreshComments: () => Promise<void>;
  depth?: number;
}) {
  const [isReplying, setIsReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(comment.content);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isOwner = Boolean(
    currentUserId && currentUserId === comment.authorId
  );
  const authorName =
    comment.author?.name ||
    comment.author?.email?.split("@")[0] ||
    "Linkora User";
  const isEdited =
    Boolean(comment.updatedAt) && comment.updatedAt !== comment.createdAt;

  async function handleReplySubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed) return;

    setIsSubmittingReply(true);
    setLocalError(null);
    try {
      await commentsApi.create(postId, trimmed, comment.id);
      setReplyText("");
      setIsReplying(false);
      await onRefreshComments();
    } catch (err) {
      setLocalError(
        err instanceof ApiError ? err.message : "Failed to post reply."
      );
    } finally {
      setIsSubmittingReply(false);
    }
  }

  async function handleSaveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = editText.trim();
    if (!trimmed) {
      setLocalError("Comment cannot be empty.");
      return;
    }

    setIsSavingEdit(true);
    setLocalError(null);
    try {
      await commentsApi.update(postId, comment.id, trimmed);
      setIsEditing(false);
      await onRefreshComments();
    } catch (err) {
      setLocalError(
        err instanceof ApiError ? err.message : "Failed to update comment."
      );
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    setLocalError(null);
    try {
      await commentsApi.remove(postId, comment.id);
      await onRefreshComments();
    } catch (err) {
      setLocalError(
        err instanceof ApiError ? err.message : "Failed to delete comment."
      );
      setIsDeleting(false);
    }
  }

  return (
    <div
      className={
        depth > 0
          ? "mt-3 border-l border-black/[.08] pl-3.5 dark:border-white/[.12]"
          : ""
      }
    >
      <div className="flex items-start gap-2.5">
        <UserAvatar
          user={
            comment.author || { name: authorName, email: "", avatarUrl: "" }
          }
          size="sm"
        />

        <div className="min-w-0 flex-1 rounded-xl bg-zinc-50 px-3.5 py-2.5 dark:bg-zinc-900/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/profile/${comment.authorId}`}
                className="text-xs font-semibold text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
              >
                {authorName}
              </Link>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {formatCommentTime(comment.createdAt)}
                {isEdited ? " · Edited" : ""}
              </span>
            </div>
          </div>

          {isEditing ? (
            <form onSubmit={handleSaveEdit} className="mt-2 flex flex-col gap-2">
              <textarea
                rows={2}
                maxLength={1000}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                disabled={isSavingEdit}
                className="w-full rounded-lg border border-black/[.12] bg-white p-2 text-xs text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-950 dark:text-zinc-50"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="rounded-full bg-foreground px-3 py-1 text-[11px] font-medium text-background disabled:opacity-60"
                >
                  {isSavingEdit ? "Saving..." : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  disabled={isSavingEdit}
                  className="rounded-full border border-black/[.08] px-3 py-1 text-[11px] font-medium text-zinc-600 dark:border-white/[.145] dark:text-zinc-300"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-zinc-800 dark:text-zinc-200">
              {comment.content}
            </p>
          )}
        </div>
      </div>

      {localError && (
        <p className="mt-1.5 pl-12 text-xs text-red-600 dark:text-red-400">
          {localError}
        </p>
      )}

      {!isEditing && (
        <div className="mt-1.5 flex flex-wrap items-center gap-3 pl-12 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
          <button
            type="button"
            onClick={() => {
              setIsReplying((prev) => !prev);
              setLocalError(null);
            }}
            className="hover:text-zinc-900 dark:hover:text-zinc-200"
          >
            Reply
          </button>

          {isOwner && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditText(comment.content);
                  setIsEditing(true);
                  setConfirmDelete(false);
                  setLocalError(null);
                }}
                className="hover:text-zinc-900 dark:hover:text-zinc-200"
              >
                Edit
              </button>

              {confirmDelete ? (
                <span className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleDelete}
                    className="text-red-600 hover:underline dark:text-red-400"
                  >
                    {isDeleting ? "Deleting..." : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setConfirmDelete(false)}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="text-red-600 hover:underline dark:text-red-400"
                >
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      )}

      {isReplying && (
        <form
          onSubmit={handleReplySubmit}
          className="mt-2.5 flex gap-2 pl-12"
        >
          <input
            type="text"
            maxLength={1000}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={`Reply to ${authorName}...`}
            disabled={isSubmittingReply}
            className="h-9 flex-1 rounded-full border border-black/[.12] bg-white px-3.5 text-xs text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50"
          />
          <button
            type="submit"
            disabled={isSubmittingReply || !replyText.trim()}
            className="h-9 rounded-full bg-foreground px-4 text-xs font-medium text-background disabled:opacity-60"
          >
            {isSubmittingReply ? "Sending..." : "Reply"}
          </button>
        </form>
      )}

      {comment.replies && comment.replies.length > 0 && (
        <div className="pl-6">
          {comment.replies.map((reply) => (
            <CommentNode
              key={reply.id}
              postId={postId}
              comment={reply}
              currentUserId={currentUserId}
              onRefreshComments={onRefreshComments}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function CommentsSection({
  postId,
  currentUserId,
  comments,
  isLoading,
  error,
  onRefreshComments,
}: CommentsSectionProps) {
  const [newComment, setNewComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleAddComment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = newComment.trim();
    if (!trimmed) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await commentsApi.create(postId, trimmed);
      setNewComment("");
      await onRefreshComments();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : "Failed to add comment."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-4 border-t border-black/[.06] pt-4 dark:border-white/[.08]">
      <form onSubmit={handleAddComment} className="flex gap-2">
        <input
          type="text"
          maxLength={1000}
          value={newComment}
          onChange={(e) => setNewComment(e.target.value)}
          placeholder="Write a comment..."
          disabled={isSubmitting}
          aria-label="Write a comment"
          className="h-10 flex-1 rounded-full border border-black/[.12] bg-zinc-50/70 px-4 text-xs text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 focus:bg-white disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300"
        />
        <button
          type="submit"
          disabled={isSubmitting || !newComment.trim()}
          className="h-10 rounded-full bg-foreground px-4 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
        >
          {isSubmitting ? "Posting..." : "Comment"}
        </button>
      </form>

      {(submitError || error) && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {submitError || error}
        </div>
      )}

      {isLoading ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Loading comments...
        </p>
      ) : comments.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          No comments yet. Be the first to comment.
        </p>
      ) : (
        <div className="flex flex-col gap-3.5">
          {comments.map((comment) => (
            <CommentNode
              key={comment.id}
              postId={postId}
              comment={comment}
              currentUserId={currentUserId}
              onRefreshComments={onRefreshComments}
            />
          ))}
        </div>
      )}
    </div>
  );
}
