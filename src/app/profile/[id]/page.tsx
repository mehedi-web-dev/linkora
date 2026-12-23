"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { ProfileEditForm } from "@/components/ProfileEditForm";
import { ProfileView } from "@/components/ProfileView";
import { ProtectedRoute } from "@/components/RouteGuards";
import { useAuth } from "@/context/AuthContext";
import { ApiError, conversationsApi, profileApi } from "@/lib/api";
import type { User } from "@/lib/auth-types";

function UserProfileByIdContent() {
  const params = useParams<{ id: string }>();
  const profileId = params?.id;
  const router = useRouter();
  const { user, setCurrentUser } = useAuth();

  const [profile, setProfile] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isStartingChat, setIsStartingChat] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!profileId) return;
    let active = true;

    async function loadProfile() {
      setIsLoading(true);
      setError(null);
      try {
        const { user: fetched } = await profileApi.getById(profileId);
        if (active) {
          setProfile(fetched);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load profile."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    loadProfile();
    return () => {
      active = false;
    };
  }, [profileId]);

  const isOwner = Boolean(user && profile && user.id === profile.id);

  function handleSaved(updated: User) {
    setProfile(updated);
    if (isOwner) {
      setCurrentUser(updated);
    }
    setIsEditing(false);
    setStatusMessage("Profile updated successfully.");
  }

  async function handleMessage() {
    if (!profile || !user || user.id === profile.id || isStartingChat) {
      return;
    }
    setIsStartingChat(true);
    setActionError(null);
    try {
      const { conversation } = await conversationsApi.create({
        type: "direct",
        participantId: profile.id,
      });
      router.push(
        `/messages?conversation=${encodeURIComponent(conversation.id)}`
      );
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Unable to open direct conversation."
      );
      setIsStartingChat(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {actionError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {actionError}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            {statusMessage}
          </div>
        )}

        {isLoading ? (
          <div className="lk-card flex items-center justify-center py-20">
            <p className="text-sm text-muted">Loading profile...</p>
          </div>
        ) : error ? (
          <div className="lk-card flex flex-col items-start gap-4 p-8">
            <p className="text-sm font-medium text-danger">{error}</p>
            <Link
              href="/dashboard"
              className="lk-btn lk-btn-secondary h-9 px-4 text-xs"
            >
              Back to Dashboard
            </Link>
          </div>
        ) : profile ? (
          <ProfileView
            profile={profile}
            isOwner={isOwner}
            onEditClick={() => {
              setStatusMessage(null);
              setIsEditing(true);
            }}
            onMessageClick={!isOwner ? handleMessage : undefined}
            isMessaging={isStartingChat}
          />
        ) : null}
      </main>

      {isEditing && isOwner && profile && (
        <ProfileEditForm
          profile={profile}
          onSaved={handleSaved}
          onCancel={() => setIsEditing(false)}
        />
      )}
    </div>
  );
}

export default function UserProfileByIdPage() {
  return (
    <ProtectedRoute>
      <UserProfileByIdContent />
    </ProtectedRoute>
  );
}
