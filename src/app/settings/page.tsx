"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Textarea,
} from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { ApiError, profileApi, setAccessToken, usersApi } from "@/lib/api";

type SettingsSection = "account" | "profile" | "appearance" | "security";

const SECTIONS: {
  id: SettingsSection;
  label: string;
  description: string;
}[] = [
  {
    id: "account",
    label: "Account Settings",
    description: "Display name and account details",
  },
  {
    id: "profile",
    label: "Profile Preferences",
    description: "Headline, bio, location, and website",
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "System light and dark mode behavior",
  },
  {
    id: "security",
    label: "Session & Account",
    description: "Active session refresh and sign out",
  },
];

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

function formatJoinedDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function SettingsContent() {
  const { user, setCurrentUser, refreshSession, logout } = useAuth();
  const router = useRouter();

  const [activeSection, setActiveSection] =
    useState<SettingsSection>("account");

  // Account & Profile form state backed by profileApi.updateById
  const [name, setName] = useState(user?.name || "");
  const [headline, setHeadline] = useState(user?.headline || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [location, setLocation] = useState(user?.location || "");
  const [website, setWebsite] = useState(user?.website || "");

  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSignOutOpen, setIsSignOutOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!user) {
    return null;
  }

  const currentUser = user;

  function resetFormToUser() {
    setName(currentUser.name || "");
    setHeadline(currentUser.headline || "");
    setBio(currentUser.bio || "");
    setLocation(currentUser.location || "");
    setWebsite(currentUser.website || "");
    setError(null);
    setStatusMessage(null);
  }

  async function handleSaveAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setError("Display name must be between 2 and 80 characters.");
      return;
    }

    setIsSaving(true);
    try {
      const { user: updated } = await profileApi.updateById(currentUser.id, {
        name: trimmedName,
      });
      setCurrentUser(updated);
      setName(updated.name || "");
      setStatusMessage("Account display name updated.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to save account settings."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSaveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (!isValidOptionalHttpUrl(website)) {
      setError("Website must be a valid http:// or https:// URL.");
      return;
    }

    setIsSaving(true);
    try {
      const { user: updated } = await profileApi.updateById(currentUser.id, {
        headline: headline.trim(),
        bio: bio.trim(),
        location: location.trim(),
        website: website.trim(),
      });
      setCurrentUser(updated);
      setHeadline(updated.headline || "");
      setBio(updated.bio || "");
      setLocation(updated.location || "");
      setWebsite(updated.website || "");
      setStatusMessage("Profile preferences updated.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to save profile preferences."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleRefreshSession() {
    setIsRefreshing(true);
    setError(null);
    setStatusMessage(null);
    try {
      const ok = await refreshSession();
      if (ok) {
        setStatusMessage("Session token refreshed successfully.");
      } else {
        setError("Session could not be refreshed. Please sign in again.");
      }
    } catch {
      setError("Failed to refresh session.");
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleConfirmSignOut() {
    setIsLoggingOut(true);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setIsLoggingOut(false);
    }
  }

  function openDeleteModal() {
    setDeletePassword("");
    setShowDeletePassword(false);
    setDeleteConfirmation("");
    setDeleteError(null);
    setIsDeleteOpen(true);
  }

  function closeDeleteModal() {
    if (isDeletingAccount) return;
    setIsDeleteOpen(false);
    setDeletePassword("");
    setShowDeletePassword(false);
    setDeleteConfirmation("");
    setDeleteError(null);
  }

  const canConfirmDelete =
    deletePassword.length > 0 &&
    deleteConfirmation === "DELETE" &&
    !isDeletingAccount;

  async function handleConfirmDeleteAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canConfirmDelete) return;

    setDeleteError(null);
    setIsDeletingAccount(true);
    try {
      await usersApi.deleteMe({
        password: deletePassword,
        confirmation: "DELETE",
      });
      setDeletePassword("");
      setDeleteConfirmation("");
      setIsDeleteOpen(false);
      setAccessToken(null);
      window.location.replace("/login?deleted=1");
    } catch (err) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : "Unable to delete account. Please try again."
      );
    } finally {
      setIsDeletingAccount(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Overview Header */}
        <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Settings
            </h1>
            <p className="mt-1 text-sm text-muted">
              Manage your account details, profile preferences, appearance, and active session.
            </p>
          </div>
          <Link
            href="/profile"
            className="lk-btn lk-btn-secondary h-9 w-fit shrink-0 whitespace-nowrap px-4 text-xs"
          >
            View Public Profile
          </Link>
        </header>

        {/* Mobile Section Navigation */}
        <nav
          aria-label="Settings sections"
          className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-border bg-surface p-1.5 lg:hidden"
        >
          {SECTIONS.map((sec) => {
            const isActive = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  setActiveSection(sec.id);
                  setError(null);
                  setStatusMessage(null);
                }}
                aria-current={isActive ? "page" : undefined}
                className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-accent text-accent-foreground shadow-sm"
                    : "text-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                {sec.label}
              </button>
            );
          })}
        </nav>

        {/* Desktop Sidebar + Content Panel */}
        <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
          <aside className="hidden lg:block" aria-label="Settings navigation">
            <Card className="p-2">
              <ul className="flex flex-col gap-1">
                {SECTIONS.map((sec) => {
                  const isActive = activeSection === sec.id;
                  return (
                    <li key={sec.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSection(sec.id);
                          setError(null);
                          setStatusMessage(null);
                        }}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex w-full flex-col rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                          isActive
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-surface-muted"
                        }`}
                      >
                        <span className="text-xs font-semibold">
                          {sec.label}
                        </span>
                        <span
                          className={`mt-0.5 text-[11px] ${
                            isActive
                              ? "text-accent-foreground/80"
                              : "text-muted"
                          }`}
                        >
                          {sec.description}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </aside>

          <div className="flex min-w-0 flex-col gap-4">
            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-xs font-medium underline-offset-2 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {statusMessage && (
              <div
                role="status"
                className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <span>{statusMessage}</span>
                <button
                  type="button"
                  onClick={() => setStatusMessage(null)}
                  className="text-xs font-medium underline-offset-2 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeSection === "account" && (
              <Card className="p-6">
                <div className="border-b border-border pb-4">
                  <h2 className="text-base font-semibold text-foreground">
                    Account Settings
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    Update your display name and review your account email and membership date.
                  </p>
                </div>

                <form
                  onSubmit={handleSaveAccount}
                  className="mt-5 flex flex-col gap-5"
                  noValidate
                >
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="settings-name"
                      className="text-xs font-medium text-foreground"
                    >
                      Display Name
                    </label>
                    <Input
                      id="settings-name"
                      type="text"
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your display name"
                      disabled={isSaving}
                    />
                    <p className="text-[11px] text-muted">
                      Shown across your profile, posts, comments, and messages.
                    </p>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="settings-email"
                        className="text-xs font-medium text-foreground"
                      >
                        Email Address
                      </label>
                      <Badge tone="neutral">Read-only</Badge>
                    </div>
                    <Input
                      id="settings-email"
                      type="email"
                      value={currentUser.email}
                      disabled
                      readOnly
                      className="opacity-75"
                    />
                    <p className="text-[11px] text-muted">
                      Used to sign in to your Linkora account.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted/50 px-4 py-3 text-xs">
                    <span className="text-muted">Member since</span>
                    <span className="font-medium text-foreground">
                      {formatJoinedDate(currentUser.createdAt)}
                    </span>
                  </div>

                  <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={isSaving}
                      onClick={resetFormToUser}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      disabled={isSaving}
                    >
                      {isSaving ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {activeSection === "profile" && (
              <Card className="p-6">
                <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-foreground">
                      Profile Preferences
                    </h2>
                    <p className="mt-1 text-xs text-muted">
                      Customize your public headline, bio, location, and website link.
                    </p>
                  </div>
                  <Link
                    href="/profile"
                    className="lk-btn lk-btn-secondary h-8 w-fit px-3.5 text-xs"
                  >
                    Edit Avatar &amp; Cover
                  </Link>
                </div>

                <form
                  onSubmit={handleSaveProfile}
                  className="mt-5 flex flex-col gap-5"
                  noValidate
                >
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="settings-headline"
                      className="text-xs font-medium text-foreground"
                    >
                      Headline
                    </label>
                    <Input
                      id="settings-headline"
                      type="text"
                      maxLength={120}
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      placeholder="Product Designer · Building for the web"
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="settings-bio"
                        className="text-xs font-medium text-foreground"
                      >
                        Bio
                      </label>
                      <span className="text-[11px] text-muted">
                        {bio.length}/300
                      </span>
                    </div>
                    <Textarea
                      id="settings-bio"
                      rows={3}
                      maxLength={300}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Tell people a little about yourself..."
                      disabled={isSaving}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="settings-location"
                        className="text-xs font-medium text-foreground"
                      >
                        Location
                      </label>
                      <Input
                        id="settings-location"
                        type="text"
                        maxLength={100}
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="San Francisco, CA"
                        disabled={isSaving}
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="settings-website"
                        className="text-xs font-medium text-foreground"
                      >
                        Website
                      </label>
                      <Input
                        id="settings-website"
                        type="url"
                        maxLength={500}
                        value={website}
                        onChange={(e) => setWebsite(e.target.value)}
                        placeholder="https://example.com"
                        disabled={isSaving}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={isSaving}
                      onClick={resetFormToUser}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      disabled={isSaving}
                    >
                      {isSaving ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {activeSection === "appearance" && (
              <Card className="p-6">
                <div className="border-b border-border pb-4">
                  <h2 className="text-base font-semibold text-foreground">
                    Appearance
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    How Linkora adapts to your device theme.
                  </p>
                </div>

                <div className="mt-5 flex flex-col gap-4">
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-4 sm:flex-row sm:items-center">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        System Theme Synchronization
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Linkora automatically switches between Light and Dark mode based on your operating system or browser preference.
                      </p>
                    </div>
                    <Badge tone="success" className="w-fit shrink-0">
                      Automatic (System)
                    </Badge>
                  </div>
                </div>
              </Card>
            )}

            {activeSection === "security" && (
              <Card className="p-6">
                <div className="border-b border-border pb-4">
                  <h2 className="text-base font-semibold text-foreground">
                    Session &amp; Account Management
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    Inspect your current authentication session, refresh tokens, or sign out.
                  </p>
                </div>

                <div className="mt-5 flex flex-col gap-5">
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-4 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-foreground">
                          Active Session
                        </p>
                        <Badge tone="success">Authenticated</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        Short-lived JWT stored in memory and backed by an HttpOnly refresh cookie.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isRefreshing}
                      onClick={handleRefreshSession}
                      className="w-fit shrink-0"
                    >
                      {isRefreshing ? "Refreshing..." : "Refresh Session"}
                    </Button>
                  </div>

                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 p-4 sm:flex-row sm:items-center">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        Sign Out
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        End your current session and clear your refresh cookie on this device.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setIsSignOutOpen(true)}
                      className="w-fit shrink-0"
                    >
                      Sign Out
                    </Button>
                  </div>

                  <div className="border-t border-border pt-5">
                    <div className="flex flex-col justify-between gap-4 rounded-xl border border-red-200 bg-red-50/50 p-4 sm:flex-row sm:items-center dark:border-red-900/50 dark:bg-red-950/20">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-danger">
                            Danger Zone — Delete Account
                          </h3>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-muted">
                          Permanently delete your account. This action cannot be undone and removes your profile, posts, stories, comments, reactions, friendships, notifications, messages, group memberships, and uploaded media.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={openDeleteModal}
                        className="w-fit shrink-0"
                      >
                        Delete Account
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            )}
          </div>
        </div>
      </main>

      {isSignOutOpen && (
        <Modal
          title="Sign out of Linkora?"
          subtitle="You will need to sign in again to access your feed, messages, and notifications."
          onClose={() => {
            if (!isLoggingOut) setIsSignOutOpen(false);
          }}
          className="max-w-md"
        >
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              size="sm"
              variant="secondary"
              disabled={isLoggingOut}
              onClick={() => setIsSignOutOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={isLoggingOut}
              onClick={handleConfirmSignOut}
            >
              {isLoggingOut ? "Signing out..." : "Sign Out"}
            </Button>
          </div>
        </Modal>
      )}

      {isDeleteOpen && (
        <Modal
          title="Delete Account"
          subtitle="This action is permanent and cannot be undone."
          onClose={closeDeleteModal}
          className="max-w-md"
        >
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50/60 px-3.5 py-2.5 text-xs leading-5 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            Your account, profile, posts, stories, messages, friendships, and uploaded media will be permanently deleted.
          </div>

          {deleteError && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
            >
              {deleteError}
            </div>
          )}

          <form
            onSubmit={handleConfirmDeleteAccount}
            className="mt-4 flex flex-col gap-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="delete-account-password"
                className="text-xs font-medium text-foreground"
              >
                Current Password
              </label>
              <div className="relative flex items-center">
                <Input
                  id="delete-account-password"
                  type={showDeletePassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter your password"
                  disabled={isDeletingAccount}
                  className="pr-14"
                />
                <button
                  type="button"
                  onClick={() => setShowDeletePassword((v) => !v)}
                  aria-label={showDeletePassword ? "Hide password" : "Show password"}
                  className="absolute right-3 text-xs font-medium text-muted hover:text-foreground"
                >
                  {showDeletePassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="delete-account-confirmation"
                className="text-xs font-medium text-foreground"
              >
                Type <span className="font-mono font-semibold">DELETE</span> to confirm
              </label>
              <Input
                id="delete-account-confirmation"
                type="text"
                value={deleteConfirmation}
                onChange={(e) => setDeleteConfirmation(e.target.value)}
                placeholder="DELETE"
                disabled={isDeletingAccount}
              />
            </div>

            <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                size="sm"
                variant="secondary"
                disabled={isDeletingAccount}
                onClick={closeDeleteModal}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="danger"
                disabled={!canConfirmDelete}
              >
                {isDeletingAccount
                  ? "Deleting..."
                  : "Permanently Delete Account"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <ProtectedRoute>
      <SettingsContent />
    </ProtectedRoute>
  );
}
