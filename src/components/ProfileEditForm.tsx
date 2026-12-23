"use client";

import { useState, type FormEvent } from "react";
import { Modal } from "@/components/ui";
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

  return (
    <Modal
      title="Edit Profile"
      subtitle="Update your public profile details, bio, and media URLs."
      onClose={onCancel}
      className="max-w-2xl"
    >
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        {/* Preview-ready Cover & Avatar Upload Placeholders */}
        <div className="overflow-hidden rounded-xl border border-border bg-surface-muted/50">
          <div className="relative h-28 w-full bg-surface-muted">
            {coverUrl.trim() && isValidOptionalHttpUrl(coverUrl) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={coverUrl.trim()}
                alt="Cover preview"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-muted">
                Cover photo preview (file upload coming soon)
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-accent text-sm font-semibold text-accent-foreground">
                {avatarUrl.trim() && isValidOptionalHttpUrl(avatarUrl) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarUrl.trim()}
                    alt="Avatar preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span>{(name || profile.email || "L").slice(0, 2).toUpperCase()}</span>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-foreground">
                  Profile & Cover Media
                </p>
                <p className="text-[11px] text-muted">
                  Direct image upload coming soon — paste image URLs below.
                </p>
              </div>
            </div>
            <span className="lk-badge hidden sm:inline-flex">Preview ready</span>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-name"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-headline"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="profile-bio"
              className="text-xs font-medium text-foreground"
            >
              Bio
            </label>
            <span className="text-[11px] text-muted">{bio.length}/500</span>
          </div>
          <textarea
            id="profile-bio"
            rows={3}
            maxLength={500}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell others a bit about yourself..."
            disabled={isSaving}
            className="lk-textarea"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-location"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-website"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-avatar-url"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="profile-cover-url"
              className="text-xs font-medium text-foreground"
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
              className="lk-input"
            />
          </div>
        </div>

        <div className="mt-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="lk-btn lk-btn-secondary h-10 px-5 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="lk-btn lk-btn-primary h-10 px-6 text-xs"
          >
            {isSaving ? "Saving..." : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
