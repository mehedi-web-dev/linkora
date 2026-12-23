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
  const displayName =
    profile.name || profile.email.split("@")[0] || "Linkora User";
  const initials = getInitials(profile.name, profile.email);
  const joinedDate = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

  return (
    <div className="flex flex-col gap-6">
      {/* Hero Cover + Identity Card */}
      <article className="lk-card overflow-hidden">
        <div className="relative h-44 w-full bg-surface-muted sm:h-56">
          {showCover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.coverUrl}
              alt={`${displayName} cover`}
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center border-b border-border bg-gradient-to-br from-surface-muted to-background">
              {isOwner && (
                <span className="lk-badge">No cover photo set</span>
              )}
            </div>
          )}
        </div>

        <div className="px-6 pb-7">
          <div className="relative -mt-14 mb-4 flex flex-col gap-4 sm:-mt-16 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-surface bg-accent text-2xl font-semibold text-accent-foreground shadow-sm sm:h-28 sm:w-28">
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
                className="lk-btn lk-btn-secondary h-9 px-4 text-xs"
              >
                Permalink
              </Link>
              {isOwner && onEditClick && (
                <button
                  type="button"
                  onClick={onEditClick}
                  className="lk-btn lk-btn-primary h-9 px-5 text-xs"
                >
                  Edit profile
                </button>
              )}
              {!isOwner && onMessageClick && (
                <button
                  type="button"
                  onClick={onMessageClick}
                  disabled={isMessaging}
                  className="lk-btn lk-btn-primary h-9 px-5 text-xs"
                >
                  {isMessaging ? "Opening chat..." : "Message"}
                </button>
              )}
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {displayName}
              </h1>
              {isOwner && <span className="lk-badge">You</span>}
            </div>
            {profile.headline && (
              <p className="mt-1 text-base text-muted">{profile.headline}</p>
            )}
          </div>
        </div>
      </article>

      {/* About & Basic Information Cards */}
      <div className="grid gap-6 md:grid-cols-3">
        <section className="lk-card p-6 md:col-span-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
            About
          </h2>
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-foreground">
            {profile.bio || "No bio added yet."}
          </p>
        </section>

        <section className="lk-card p-6">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Details
          </h2>
          <dl className="mt-4 flex flex-col gap-3.5 text-sm">
            <div>
              <dt className="text-xs text-muted">Email</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {profile.email}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Location</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {profile.location || "Not specified"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Website</dt>
              <dd className="mt-0.5 truncate">
                {profile.website ? (
                  <a
                    href={profile.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {profile.website}
                  </a>
                ) : (
                  <span className="text-muted">Not specified</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Member since</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {joinedDate}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
