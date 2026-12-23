"use client";

import { useState, type FormEvent } from "react";
import { ApiError, profileApi } from "@/lib/api";
import type { User } from "@/lib/auth-types";

interface ProfileEditFormProps {
  profile: User;
  onSaved: (updated: User) => void;
  onCancel: () => void;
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

export function ProfileEditForm({
  profile,
  onSaved,
  onCancel,
}: ProfileEditFormProps) {
  const [name, setName] = useState(profile.name || "");
  const [headline, setHeadline] = useState(profile.headline || "");
  const [bio, setBio] = useState(profile.bio || "");
  const [location, setLocation] = useState(profile.location || "");
  const [website, setWebsite] = useState(profile.website || "");
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl || "");
  const [coverUrl, setCoverUrl] = useState(profile.coverUrl || "");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!isValidOptionalHttpUrl(website)) {
      setError("Website must be a valid http:// or https:// URL.");
      return;
    }
    if (!isValidOptionalHttpUrl(avatarUrl)) {
      setError("Profile photo URL must be a valid http:// or https:// URL.");
      return;
    }
    if (!isValidOptionalHttpUrl(coverUrl)) {
      setError("Cover photo URL must be a valid http:// or https:// URL.");
      return;
    }

    setIsSaving(true);
    try {
      const { user: updated } = await profileApi.updateById(profile.id, {
        name: name.trim(),
        headline: headline.trim(),
        bio: bio.trim(),
        location: location.trim(),
        website: website.trim(),
        avatarUrl: avatarUrl.trim(),
        coverUrl: coverUrl.trim(),
      });
      onSaved(updated);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to save profile changes. Please try again.");
      }
    } finally {
      setIsSaving(false);
    }
  }

  const inputClass =
    "h-11 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300";

  return (
    <section className="rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm sm:p-8 dark:border-white/[.145] dark:bg-zinc-950">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Edit Profile
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Update your public profile details and photo URLs.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-name"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Display Name
            </label>
            <input
              id="profile-name"
              type="text"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alex Rivera"
              disabled={isSaving}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-headline"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Headline
            </label>
            <input
              id="profile-headline"
              type="text"
              maxLength={120}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Product Designer & Builder"
              disabled={isSaving}
              className={inputClass}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="profile-bio"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Bio
            </label>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {bio.length}/500
            </span>
          </div>
          <textarea
            id="profile-bio"
            rows={4}
            maxLength={500}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell others a bit about yourself..."
            disabled={isSaving}
            className="rounded-xl border border-black/[.12] bg-white p-3.5 text-sm text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-location"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Location
            </label>
            <input
              id="profile-location"
              type="text"
              maxLength={100}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="San Francisco, CA"
              disabled={isSaving}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-website"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Website URL
            </label>
            <input
              id="profile-website"
              type="url"
              maxLength={500}
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://example.com"
              disabled={isSaving}
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-avatar-url"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Profile Photo URL
            </label>
            <input
              id="profile-avatar-url"
              type="url"
              maxLength={500}
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://example.com/avatar.jpg"
              disabled={isSaving}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-cover-url"
              className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
            >
              Cover Photo URL
            </label>
            <input
              id="profile-cover-url"
              type="url"
              maxLength={500}
              value={coverUrl}
              onChange={(e) => setCoverUrl(e.target.value)}
              placeholder="https://example.com/cover.jpg"
              disabled={isSaving}
              className={inputClass}
            />
          </div>
        </div>

        <div className="mt-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="flex h-10 items-center justify-center rounded-full border border-black/[.08] px-5 text-sm font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="flex h-10 items-center justify-center rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-[#ccc]"
          >
            {isSaving ? "Saving..." : "Save changes"}
          </button>
        </div>
      </form>
    </section>
  );
}
