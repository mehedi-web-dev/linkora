"use client";

import { useState, type FormEvent } from "react";
import { ApiError, storiesApi } from "@/lib/api";
import type {
  PostMediaType,
  Story,
  StoryVisibility,
} from "@/lib/auth-types";

interface StoryCreatorModalProps {
  onCreated: (story: Story) => void;
  onClose: () => void;
}

const MAX_CAPTION_LENGTH = 300;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function StoryCreatorModal({
  onCreated,
  onClose,
}: StoryCreatorModalProps) {
  const [mediaType, setMediaType] = useState<PostMediaType>("image");
  const [mediaUrl, setMediaUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<StoryVisibility>("friends");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedUrl = mediaUrl.trim();
    if (!trimmedUrl || !isValidHttpUrl(trimmedUrl)) {
      setError("Please enter a valid http:// or https:// media URL.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { story } = await storiesApi.create({
        mediaType,
        mediaUrl: trimmedUrl,
        caption: caption.trim(),
        visibility,
      });
      onCreated(story);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create story."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-story-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-black/[.08] bg-white p-6 shadow-xl dark:border-white/[.145] dark:bg-zinc-950">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="create-story-title"
              className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            >
              Add to your story
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Stories automatically expire after 24 hours.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close"
            className="rounded-full border border-black/[.08] px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-400 dark:hover:bg-white/[.08]"
          >
            ✕
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4" noValidate>
          <div className="flex gap-2">
            {(["image", "video"] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setMediaType(type)}
                className={`flex-1 rounded-full border py-2 text-xs font-medium transition-colors ${
                  mediaType === type
                    ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                    : "border-black/[.08] text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
                }`}
              >
                {type === "image" ? "Image URL" : "Video URL"}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="story-media-url"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              {mediaType === "image" ? "Image URL" : "Video URL"}
            </label>
            <input
              id="story-media-url"
              type="url"
              maxLength={500}
              required
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder={
                mediaType === "image"
                  ? "https://example.com/story.jpg"
                  : "https://example.com/story.mp4"
              }
              disabled={isSubmitting}
              className="h-10 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="story-caption"
                className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Caption{" "}
                <span className="font-normal text-zinc-500">(optional)</span>
              </label>
              <span className="text-[11px] text-zinc-500">
                {caption.length}/{MAX_CAPTION_LENGTH}
              </span>
            </div>
            <textarea
              id="story-caption"
              rows={2}
              maxLength={MAX_CAPTION_LENGTH}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption..."
              disabled={isSubmitting}
              className="rounded-xl border border-black/[.12] bg-white p-3 text-sm text-zinc-950 outline-none focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="story-visibility"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              Visibility
            </label>
            <select
              id="story-visibility"
              value={visibility}
              onChange={(e) =>
                setVisibility(e.target.value as StoryVisibility)
              }
              disabled={isSubmitting}
              className="h-10 rounded-xl border border-black/[.12] bg-white px-3 text-sm text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            >
              <option value="friends">Friends</option>
              <option value="public">Public</option>
              <option value="private">Private (Only me)</option>
            </select>
          </div>

          <div className="mt-2 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="h-10 rounded-full border border-black/[.08] px-5 text-xs font-medium text-zinc-700 hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="h-10 rounded-full bg-foreground px-6 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isSubmitting ? "Sharing..." : "Share story"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
