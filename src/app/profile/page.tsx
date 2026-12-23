"use client";

import { useState } from "react";
import { Navbar } from "@/components/Navbar";
import { ProfileEditForm } from "@/components/ProfileEditForm";
import { ProfileView } from "@/components/ProfileView";
import { ProtectedRoute } from "@/components/RouteGuards";
import { useAuth } from "@/context/AuthContext";
import type { User } from "@/lib/auth-types";

function MyProfileContent() {
  const { user, setCurrentUser } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!user) {
    return null;
  }

  function handleSaved(updated: User) {
    setCurrentUser(updated);
    setIsEditing(false);
    setStatusMessage("Profile updated successfully.");
  }

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        {statusMessage && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            {statusMessage}
          </div>
        )}

        {isEditing ? (
          <ProfileEditForm
            profile={user}
            onSaved={handleSaved}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          <ProfileView
            profile={user}
            isOwner
            onEditClick={() => {
              setStatusMessage(null);
              setIsEditing(true);
            }}
          />
        )}
      </main>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <MyProfileContent />
    </ProtectedRoute>
  );
}
