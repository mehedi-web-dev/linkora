"use client";

import { useState, type FormEvent } from "react";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { ApiError, postsApi } from "@/lib/api";
import type { Post, PostMediaType, PostVisibility } from "@/lib/auth-types";

interface PostComposerProps {
  onCreated: (post: Post) => void;
}

const MAX_CONTENT_LENGTH = 2000;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function PostComposer({ onCreated }: PostComposerProps) {
  const { user } = useAuth();
  const [content, setContent] = useState("");
  const [visibility, setVisibility] = useState<PostVisibility>("public");
  const [mediaMode, setMediaMode] = useState<"none" | PostMediaType>("none");
  const [mediaUrl, setMediaUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!user) {
    return null;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedContent = content.trim();
    const trimmedUrl = mediaUrl.trim();

    if (mediaMode !== "none") {
      if (!trimmedUrl) {
        setError(`Please enter a valid ${mediaMode} URL or choose None.`);
        return;
      }
      if (!isValidHttpUrl(trimmedUrl)) {
        setError("Media URL must start with http:// or https://.");
        return;
      }
    }

    if (!trimmedContent && mediaMode === "none") {
      setError("Write something or attach an image/video URL to post.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { post } = await postsApi.create({
        content: trimmedContent,
        visibility,
        media:
          mediaMode === "none"
            ? null
            : { type: mediaMode, url: trimmedUrl },
      });
      setContent("");
      setMediaMode("none");
      setMediaUrl("");
      setVisibility("public");
      onCreated(post);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to publish post."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const chipBase =
    "rounded-full px-3 py-1 text-xs font-medium transition-colors border";
  const chipActive =
    "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950";
  const chipIdle =
    "border-black/[.08] text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-400 dark:hover:bg-white/[.08]";

  return (
    <section className="rounded-2xl border border-black/[.08] bg-white p-5 shadow-sm sm:p-6 dark:border-white/[.145] dark:bg-zinc-950">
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
              className="w-full resize-y rounded-xl border border-black/[.1] bg-zinc-50/60 p-3 text-sm text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 focus:bg-white disabled:opacity-60 dark:border-white/[.14] dark:bg-zinc-900/60 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300 dark:focus:bg-zinc-900"
            />
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Share text, an image URL, or a video URL</span>
              <span>
                {content.length}/{MAX_CONTENT_LENGTH}
              </span>
            </div>
          </div>
        </div>

        {mediaMode !== "none" && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="composer-media-url"
              className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              {mediaMode === "image" ? "Image URL" : "Video URL"}
            </label>
            <input
              id="composer-media-url"
              type="url"
              maxLength={500}
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder={
                mediaMode === "image"
                  ? "https://example.com/photo.jpg"
                  : "https://example.com/video.mp4"
              }
              disabled={isSubmitting}
              className="h-10 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300"
            />
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[.06] pt-3 dark:border-white/[.08]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMediaMode(mediaMode === "image" ? "none" : "image");
                if (mediaMode === "image") setMediaUrl("");
              }}
              className={`${chipBase} ${
                mediaMode === "image" ? chipActive : chipIdle
              }`}
            >
              Image URL
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaMode(mediaMode === "video" ? "none" : "video");
                if (mediaMode === "video") setMediaUrl("");
              }}
              className={`${chipBase} ${
                mediaMode === "video" ? chipActive : chipIdle
              }`}
            >
              Video URL
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <label htmlFor="composer-visibility" className="sr-only">
              Post visibility
            </label>
            <select
              id="composer-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PostVisibility)}
              disabled={isSubmitting}
              className="h-9 rounded-full border border-black/[.1] bg-white px-3 text-xs font-medium text-zinc-800 outline-none transition-colors focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-200 dark:focus:border-zinc-300"
            >
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Private</option>
            </select>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex h-9 items-center justify-center rounded-full bg-foreground px-5 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isSubmitting ? "Posting..." : "Post"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
