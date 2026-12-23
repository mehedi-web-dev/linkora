"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { ApiError, uploadsApi } from "@/lib/api";
import type {
  PostMediaType,
  UploadedMediaResult,
  UploadPurpose,
} from "@/lib/auth-types";

interface CloudinaryUploadProps {
  purpose: UploadPurpose;
  acceptResourceType?: "image" | "video" | "both";
  initialUrl?: string;
  label?: string;
  onUploaded: (result: UploadedMediaResult) => void;
  onClear?: () => void;
  onStatusChange?: (status: { isUploading: boolean; hasError: boolean }) => void;
}

const IMAGE_FORMATS_STRICT = new Set(["jpg", "jpeg", "png", "webp"]);
const IMAGE_FORMATS_FEED = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
const VIDEO_FORMATS = new Set(["mp4", "webm", "mov"]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

function resolveFileDetails(
  file: File,
  purpose: UploadPurpose,
  acceptResourceType: "image" | "video" | "both"
): { resourceType: PostMediaType; format: string } | { error: string } {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const isImageMime = file.type.startsWith("image/");
  const isVideoMime = file.type.startsWith("video/");

  const allowImage =
    acceptResourceType === "image" || acceptResourceType === "both";
  const allowVideo =
    (acceptResourceType === "video" || acceptResourceType === "both") &&
    (purpose === "post" || purpose === "story");

  const allowedImageSet =
    purpose === "avatar" || purpose === "cover"
      ? IMAGE_FORMATS_STRICT
      : IMAGE_FORMATS_FEED;

  if ((isImageMime || allowedImageSet.has(ext)) && allowImage) {
    const normalizedExt = ext === "jpeg" ? "jpeg" : ext;
    if (!allowedImageSet.has(normalizedExt)) {
      return {
        error: `Unsupported image format. Allowed: ${Array.from(
          allowedImageSet
        ).join(", ")}.`,
      };
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return { error: "Image must be 10 MB or smaller." };
    }
    return { resourceType: "image", format: normalizedExt };
  }

  if ((isVideoMime || VIDEO_FORMATS.has(ext)) && allowVideo) {
    if (!VIDEO_FORMATS.has(ext)) {
      return {
        error: `Unsupported video format. Allowed: ${Array.from(
          VIDEO_FORMATS
        ).join(", ")}.`,
      };
    }
    if (file.size > MAX_VIDEO_BYTES) {
      return { error: "Video must be 50 MB or smaller." };
    }
    return { resourceType: "video", format: ext };
  }

  return {
    error: allowVideo
      ? "Please select a supported image (jpg, png, webp, gif) or video (mp4, webm, mov)."
      : "Please select a supported image (jpg, png, webp).",
  };
}

export function CloudinaryUpload({
  purpose,
  acceptResourceType,
  initialUrl = "",
  label,
  onUploaded,
  onClear,
  onStatusChange,
}: CloudinaryUploadProps) {
  const effectiveAccept =
    acceptResourceType ||
    (purpose === "avatar" || purpose === "cover" ? "image" : "both");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>(initialUrl);
  const [previewType, setPreviewType] = useState<PostMediaType>("image");
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isComplete, setIsComplete] = useState(Boolean(initialUrl));

  useEffect(() => {
    onStatusChange?.({ isUploading, hasError: Boolean(error) });
  }, [isUploading, error, onStatusChange]);

  useEffect(() => {
    return () => {
      if (xhrRef.current) {
        xhrRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    if (!previewUrl.startsWith("blob:")) return;
    return () => {
      URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function startUpload(file: File) {
    setError(null);
    setIsComplete(false);

    const resolved = resolveFileDetails(file, purpose, effectiveAccept);
    if ("error" in resolved) {
      setError(resolved.error);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objectUrl);
    setPreviewType(resolved.resourceType);
    setProgress(0);
    setIsUploading(true);

    try {
      const sig = await uploadsApi.getSignature({
        purpose,
        resourceType: resolved.resourceType,
        format: resolved.format,
      });

      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", sig.apiKey);
      formData.append("timestamp", String(sig.timestamp));
      formData.append("signature", sig.signature);
      formData.append("folder", sig.folder);
      formData.append("public_id", sig.publicId);
      formData.append("allowed_formats", sig.allowedFormats.join(","));

      const uploaded = await new Promise<UploadedMediaResult>(
        (resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhrRef.current = xhr;

          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              setProgress(Math.round((event.loaded / event.total) * 100));
            }
          };

          xhr.onload = () => {
            xhrRef.current = null;
            try {
              const json = JSON.parse(xhr.responseText || "{}");
              if (xhr.status >= 200 && xhr.status < 300 && json.secure_url) {
                resolve({
                  url: json.secure_url,
                  publicId: json.public_id || sig.fullPublicId,
                  resourceType: resolved.resourceType,
                  format: json.format || resolved.format,
                  width: typeof json.width === "number" ? json.width : undefined,
                  height:
                    typeof json.height === "number" ? json.height : undefined,
                  bytes: typeof json.bytes === "number" ? json.bytes : undefined,
                  purpose,
                });
              } else {
                const msg =
                  json?.error?.message ||
                  `Upload failed with status ${xhr.status}`;
                reject(new Error(msg));
              }
            } catch {
              reject(new Error("Invalid response from upload service."));
            }
          };

          xhr.onerror = () => {
            xhrRef.current = null;
            reject(new Error("Network error while uploading media."));
          };

          xhr.onabort = () => {
            xhrRef.current = null;
            reject(new Error("Upload cancelled."));
          };

          xhr.open("POST", sig.uploadUrl);
          xhr.send(formData);
        }
      );

      setPreviewUrl(uploaded.url);
      setProgress(100);
      setIsComplete(true);
      onUploaded(uploaded);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to upload file.");
      }
    } finally {
      setIsUploading(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      startUpload(file);
    }
    e.target.value = "";
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      startUpload(file);
    }
  }

  function handleCancel() {
    if (xhrRef.current) {
      xhrRef.current.abort();
    }
  }

  function handleReset() {
    handleCancel();
    setSelectedFile(null);
    setPreviewUrl("");
    setProgress(0);
    setError(null);
    setIsComplete(false);
    onClear?.();
  }

  const acceptAttr =
    effectiveAccept === "image"
      ? "image/jpeg,image/png,image/webp" +
        (purpose === "post" || purpose === "story" ? ",image/gif" : "")
      : effectiveAccept === "video"
      ? "video/mp4,video/webm,video/quicktime"
      : "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime";

  return (
    <div className="flex flex-col gap-3">
      {label && (
        <span className="text-xs font-medium text-foreground">{label}</span>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-5 text-center transition-colors ${
          isDragging
            ? "border-ring bg-surface-muted"
            : "border-border-strong bg-surface-muted/40 hover:bg-surface-muted/70"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={acceptAttr}
          onChange={handleFileChange}
          disabled={isUploading}
          className="sr-only"
          aria-label={label || `Upload ${purpose} media`}
        />

        {previewUrl && (
          <div className="w-full max-w-xs overflow-hidden rounded-xl border border-border bg-black/5 dark:bg-black/30">
            {previewType === "video" ? (
              <video
                src={previewUrl}
                controls
                playsInline
                className="max-h-48 w-full object-contain"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt="Upload preview"
                className="max-h-48 w-full object-cover"
              />
            )}
          </div>
        )}

        <div className="flex flex-col items-center gap-1">
          <p className="text-xs font-medium text-foreground">
            {isUploading
              ? `Uploading... ${progress}%`
              : isComplete
              ? "Upload complete"
              : "Drag and drop a file here, or browse"}
          </p>
          <p className="text-[11px] text-muted">
            {effectiveAccept === "image"
              ? "PNG, JPG, WEBP up to 10 MB"
              : "Images up to 10 MB or MP4/WEBM/MOV up to 50 MB"}
          </p>
        </div>

        {isUploading && (
          <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full bg-accent transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          {!isUploading && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="lk-btn lk-btn-secondary h-8 px-4 text-xs"
            >
              {previewUrl ? "Replace file" : "Choose file"}
            </button>
          )}

          {isUploading && (
            <button
              type="button"
              onClick={handleCancel}
              className="lk-btn lk-btn-danger h-8 px-4 text-xs"
            >
              Cancel
            </button>
          )}

          {!isUploading && error && selectedFile && (
            <button
              type="button"
              onClick={() => startUpload(selectedFile)}
              className="lk-btn lk-btn-primary h-8 px-4 text-xs"
            >
              Retry
            </button>
          )}

          {!isUploading && previewUrl && (
            <button
              type="button"
              onClick={handleReset}
              className="lk-btn lk-btn-secondary h-8 px-3 text-xs"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}
    </div>
  );
}
