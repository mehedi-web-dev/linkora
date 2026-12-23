"use client";

import { useState } from "react";
import Link from "next/link";
import type { User } from "@/lib/auth-types";

interface ProfileViewProps {
  profile: User;
  isOwner: boolean;
  onEditClick?: () => void;
  onMessageClick?: () => void;
  isMessaging?: boolean;
}

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  if (!source) return "L";
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function ProfileView({
  profile,
  isOwner,
  onEditClick,
  onMessageClick,
  isMessaging = false,
}: ProfileViewProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const showCover = Boolean(profile.coverUrl) && !coverFailed;
  const showAvatar = Boolean(profile.avatarUrl) && !avatarFailed;
  const displayName = profile.name || profile.email.split("@")[0] || "Linkora User";
  const initials = getInitials(profile.name, profile.email);
  const joinedDate = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

  return (
    <article className="overflow-hidden rounded-2xl border border-black/[.08] bg-white shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
      {/* Cover Photo */}
      <div className="relative h-40 w-full bg-gradient-to-r from-zinc-200 via-zinc-100 to-zinc-300 sm:h-52 dark:from-zinc-900 dark:via-zinc-800 dark:to-zinc-900">
        {showCover && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.coverUrl}
            alt={`${displayName} cover`}
            onError={() => setCoverFailed(true)}
            className="h-full w-full object-cover"
          />
        )}
      </div>

      {/* Header & Avatar */}
      <div className="px-6 pb-8">
        <div className="relative -mt-12 mb-4 flex flex-col gap-4 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-zinc-900 text-xl font-semibold text-white shadow-sm sm:h-28 sm:w-28 dark:border-zinc-950 dark:bg-zinc-100 dark:text-zinc-950">
            {showAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.avatarUrl}
                alt={`${displayName} avatar`}
                onError={() => setAvatarFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <span>{initials}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href={`/profile/${profile.id}`}
              className="flex h-9 items-center justify-center rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-700 transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-[#1a1a1a]"
            >
              Permalink
            </Link>
            {isOwner && onEditClick && (
              <button
                type="button"
                onClick={onEditClick}
                className="flex h-9 items-center justify-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-[#383838] dark:hover:bg-[#ccc]"
              >
                Edit profile
              </button>
            )}
            {!isOwner && onMessageClick && (
              <button
                type="button"
                onClick={onMessageClick}
                disabled={isMessaging}
                className="flex h-9 items-center justify-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
              >
                {isMessaging ? "Opening chat..." : "Message"}
              </button>
            )}
          </div>
        </div>

        {/* Name & Headline */}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            {displayName}
          </h1>
          {profile.headline && (
            <p className="mt-1 text-base text-zinc-600 dark:text-zinc-400">
              {profile.headline}
            </p>
          )}
        </div>

        {/* Bio */}
        <div className="mt-5">
          <h2 className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            About
          </h2>
          <p className="mt-1.5 whitespace-pre-line text-sm leading-6 text-zinc-700 dark:text-zinc-300">
            {profile.bio || "No bio added yet."}
          </p>
        </div>

        {/* Basic Info Grid */}
        <dl className="mt-6 grid gap-4 border-t border-black/[.06] pt-6 text-sm sm:grid-cols-2 dark:border-white/[.08]">
          <div>
            <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Email
            </dt>
            <dd className="mt-1 font-medium text-zinc-950 dark:text-zinc-50">
              {profile.email}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Location
            </dt>
            <dd className="mt-1 font-medium text-zinc-950 dark:text-zinc-50">
              {profile.location || "Not specified"}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Website
            </dt>
            <dd className="mt-1">
              {profile.website ? (
                <a
                  href={profile.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
                >
                  {profile.website}
                </a>
              ) : (
                <span className="text-zinc-500 dark:text-zinc-400">
                  Not specified
                </span>
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Member since
            </dt>
            <dd className="mt-1 font-medium text-zinc-950 dark:text-zinc-50">
              {joinedDate}
            </dd>
          </div>
        </dl>
      </div>
    </article>
  );
}
