"use client";

import { useCallback, useState, type FormEvent } from "react";
import { CloudinaryUpload } from "@/components/CloudinaryUpload";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { ApiError, postsApi } from "@/lib/api";
import type {
  Post,
  PostMedia,
  PostVisibility,
  UploadedMediaResult,
} from "@/lib/auth-types";

interface PostComposerProps {
  onCreated: (post: Post) => void;
}

const MAX_CONTENT_LENGTH = 2000;

export function PostComposer({ onCreated }: PostComposerProps) {
  const { user } = useAuth();
  const [content, setContent] = useState("");
  const [visibility, setVisibility] = useState<PostVisibility>("public");
  const [showMediaUpload, setShowMediaUpload] = useState(false);
  const [uploadedMedia, setUploadedMedia] = useState<PostMedia | null>(null);
  const [uploadStatus, setUploadStatus] = useState({
    isUploading: false,
    hasError: false,
  });
  const [uploadKey, setUploadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleUploaded = useCallback((result: UploadedMediaResult) => {
    setUploadedMedia({
      type: result.resourceType,
      url: result.url,
      ...(result.width !== undefined ? { width: result.width } : {}),
      ...(result.height !== undefined ? { height: result.height } : {}),
    });
    setError(null);
  }, []);

  const handleClearMedia = useCallback(() => {
    setUploadedMedia(null);
  }, []);

  const handleStatusChange = useCallback(
    (status: { isUploading: boolean; hasError: boolean }) => {
      setUploadStatus(status);
    },
    []
  );

  if (!user) {
    return null;
  }

  const isPublishBlocked =
    isSubmitting || uploadStatus.isUploading || uploadStatus.hasError;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (uploadStatus.isUploading) {
      setError("Please wait for the media upload to finish before posting.");
      return;
    }
    if (uploadStatus.hasError) {
      setError("Resolve or clear the failed media upload before posting.");
      return;
    }

    const trimmedContent = content.trim();
    if (!trimmedContent && !uploadedMedia) {
      setError("Write something or upload an image/video to post.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { post } = await postsApi.create({
        content: trimmedContent,
        visibility,
        media: uploadedMedia,
      });
      setContent("");
      setUploadedMedia(null);
      setShowMediaUpload(false);
      setVisibility("public");
      setUploadStatus({ isUploading: false, hasError: false });
      setUploadKey((k) => k + 1);
      onCreated(post);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to publish post."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="lk-card p-5 sm:p-6">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="flex items-start gap-3.5">
          <UserAvatar user={user} />
          <div className="flex flex-1 flex-col gap-2">
            <textarea
              rows={3}
              maxLength={MAX_CONTENT_LENGTH}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={`What's on your mind, ${
                user.name || user.email.split("@")[0]
              }?`}
              disabled={isSubmitting}
              aria-label="Post content"
              className="lk-textarea resize-y bg-surface-muted/60 focus:bg-surface"
            />
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Share text, an image, or a video</span>
              <span>
                {content.length}/{MAX_CONTENT_LENGTH}
              </span>
            </div>
          </div>
        </div>

        {showMediaUpload && (
          <CloudinaryUpload
            key={uploadKey}
            purpose="post"
            acceptResourceType="both"
            onUploaded={handleUploaded}
            onClear={handleClearMedia}
            onStatusChange={handleStatusChange}
          />
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <button
            type="button"
            disabled={isSubmitting || uploadStatus.isUploading}
            onClick={() => {
              if (showMediaUpload) {
                setShowMediaUpload(false);
                setUploadedMedia(null);
                setUploadStatus({ isUploading: false, hasError: false });
              } else {
                setShowMediaUpload(true);
              }
            }}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${
              showMediaUpload
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border text-muted hover:bg-surface-muted hover:text-foreground"
            }`}
          >
            {showMediaUpload ? "Remove media" : "+ Photo / Video"}
          </button>

          <div className="flex items-center gap-2.5">
            <label htmlFor="composer-visibility" className="sr-only">
              Post visibility
            </label>
            <select
              id="composer-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PostVisibility)}
              disabled={isSubmitting}
              className="lk-select w-auto min-h-9 rounded-full px-3 py-1.5 text-xs font-medium"
            >
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Private</option>
            </select>

            <button
              type="submit"
              disabled={isPublishBlocked}
              className="lk-btn lk-btn-primary h-9 px-5 text-xs"
            >
              {isSubmitting
                ? "Posting..."
                : uploadStatus.isUploading
                ? "Uploading..."
                : "Post"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
