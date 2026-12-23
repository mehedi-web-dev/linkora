"use client";

import { useCallback, useState, type FormEvent } from "react";
import { CloudinaryUpload } from "@/components/CloudinaryUpload";
import { Modal } from "@/components/ui";
import { ApiError, storiesApi } from "@/lib/api";
import type {
  PostMediaType,
  Story,
  StoryVisibility,
  UploadedMediaResult,
} from "@/lib/auth-types";

interface StoryCreatorModalProps {
  onCreated: (story: Story) => void;
  onClose: () => void;
}

const MAX_CAPTION_LENGTH = 300;

export function StoryCreatorModal({
  onCreated,
  onClose,
}: StoryCreatorModalProps) {
  const [mediaType, setMediaType] = useState<PostMediaType>("image");
  const [mediaUrl, setMediaUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<StoryVisibility>("friends");
  const [uploadStatus, setUploadStatus] = useState({
    isUploading: false,
    hasError: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleUploaded = useCallback((result: UploadedMediaResult) => {
    setMediaType(result.resourceType);
    setMediaUrl(result.url);
    setError(null);
  }, []);

  const handleClear = useCallback(() => {
    setMediaUrl("");
  }, []);

  const handleStatusChange = useCallback(
    (status: { isUploading: boolean; hasError: boolean }) => {
      setUploadStatus(status);
    },
    []
  );

  const isSubmitBlocked =
    isSubmitting ||
    uploadStatus.isUploading ||
    uploadStatus.hasError ||
    !mediaUrl;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (uploadStatus.isUploading) {
      setError("Please wait for the media upload to finish.");
      return;
    }
    if (uploadStatus.hasError) {
      setError("Resolve or clear the failed upload before sharing.");
      return;
    }
    if (!mediaUrl) {
      setError("Please upload an image or video for your story.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { story } = await storiesApi.create({
        mediaType,
        mediaUrl,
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
    <Modal
      title="Add to your story"
      subtitle="Stories automatically expire after 24 hours."
      onClose={onClose}
      className="max-w-md"
    >
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <CloudinaryUpload
          purpose="story"
          acceptResourceType="both"
          label="Story Photo or Video"
          onUploaded={handleUploaded}
          onClear={handleClear}
          onStatusChange={handleStatusChange}
        />

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="story-caption"
              className="text-xs font-medium text-foreground"
            >
              Caption{" "}
              <span className="font-normal text-muted">(optional)</span>
            </label>
            <span className="text-[11px] text-muted">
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
            className="lk-textarea"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="story-visibility"
            className="text-xs font-medium text-foreground"
          >
            Visibility
          </label>
          <select
            id="story-visibility"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as StoryVisibility)}
            disabled={isSubmitting}
            className="lk-select"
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
            className="lk-btn lk-btn-secondary h-10 px-5 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitBlocked}
            className="lk-btn lk-btn-primary h-10 px-6 text-xs"
          >
            {isSubmitting
              ? "Sharing..."
              : uploadStatus.isUploading
              ? "Uploading..."
              : "Share story"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
