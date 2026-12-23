"use client";

import { useState, type FormEvent } from "react";
import { ApiError, groupsApi } from "@/lib/api";
import type { Group, GroupPrivacy } from "@/lib/auth-types";

interface GroupEditModalProps {
  group: Group;
  onUpdated: (updated: Group) => void;
  onClose: () => void;
}

function isValidOptionalHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function GroupEditModal({
  group,
  onUpdated,
  onClose,
}: GroupEditModalProps) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description || "");
  const [avatar, setAvatar] = useState(group.avatar || "");
  const [cover, setCover] = useState(group.cover || "");
  const [privacy, setPrivacy] = useState<GroupPrivacy>(group.privacy);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      setError("Group name must be between 2 and 100 characters.");
      return;
    }
    if (!isValidOptionalHttpUrl(avatar)) {
      setError("Avatar URL must be a valid http:// or https:// URL.");
      return;
    }
    if (!isValidOptionalHttpUrl(cover)) {
      setError("Cover URL must be a valid http:// or https:// URL.");
      return;
    }

    setIsSaving(true);
    try {
      const { group: updated } = await groupsApi.update(group.id, {
        name: trimmedName,
        description: description.trim(),
        avatar: avatar.trim(),
        cover: cover.trim(),
        privacy,
      });
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update group."
      );
    } finally {
      setIsSaving(false);
    }
  }

  const inputClass =
    "h-10 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-group-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-black/[.08] bg-white p-6 shadow-xl dark:border-white/[.145] dark:bg-zinc-950">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="edit-group-title"
              className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            >
              Edit Group Settings
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Update your community details, media URLs, and privacy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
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
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-group-name"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              Group Name
            </label>
            <input
              id="edit-group-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={isSaving}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-group-description"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              Description
            </label>
            <textarea
              id="edit-group-description"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this community about?"
              disabled={isSaving}
              className="rounded-xl border border-black/[.12] bg-white p-3 text-sm text-zinc-950 outline-none focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="edit-group-avatar"
                className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Avatar URL{" "}
                <span className="font-normal text-zinc-500">(optional)</span>
              </label>
              <input
                id="edit-group-avatar"
                type="url"
                maxLength={500}
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
                placeholder="https://example.com/avatar.png"
                disabled={isSaving}
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="edit-group-cover"
                className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Cover URL{" "}
                <span className="font-normal text-zinc-500">(optional)</span>
              </label>
              <input
                id="edit-group-cover"
                type="url"
                maxLength={500}
                value={cover}
                onChange={(e) => setCover(e.target.value)}
                placeholder="https://example.com/cover.jpg"
                disabled={isSaving}
                className={inputClass}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-group-privacy"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              Privacy
            </label>
            <select
              id="edit-group-privacy"
              value={privacy}
              onChange={(e) => setPrivacy(e.target.value as GroupPrivacy)}
              disabled={isSaving}
              className={inputClass}
            >
              <option value="public">Public — Anyone can join</option>
              <option value="private">Private — Requires approval</option>
            </select>
          </div>

          <div className="mt-2 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="h-10 rounded-full border border-black/[.08] px-5 text-xs font-medium text-zinc-700 hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="h-10 rounded-full bg-foreground px-6 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isSaving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
