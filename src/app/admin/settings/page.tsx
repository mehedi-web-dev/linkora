"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAdminAuth } from "@/context/AdminAuthContext";
import { useAdminUnsavedChanges } from "@/components/admin/AdminShell";
import { adminApi, ApiError } from "@/lib/api";
import type {
  PlatformSettings,
  PlatformSettingsPatch,
  PostVisibility,
} from "@/lib/auth-types";
import { Badge, Button, Card, Input, Select, Textarea } from "@/components/ui";

interface SettingsFormState {
  platformName: string;
  brandingTagline: string;
  registrationEnabled: boolean;
  maintenanceMode: boolean;
  announcementEnabled: boolean;
  announcementTitle: string;
  announcementMessage: string;
  defaultPostVisibility: PostVisibility;
  maxPostLength: string;
  maxUploadSizeMb: string;
}

function toFormState(s: PlatformSettings): SettingsFormState {
  return {
    platformName: s.platformName,
    brandingTagline: s.brandingTagline,
    registrationEnabled: s.registrationEnabled,
    maintenanceMode: s.maintenanceMode,
    announcementEnabled: s.announcement.enabled,
    announcementTitle: s.announcement.title,
    announcementMessage: s.announcement.message,
    defaultPostVisibility: s.defaultPostVisibility,
    maxPostLength: String(s.limits.maxPostLength),
    maxUploadSizeMb: String(s.limits.maxUploadSizeMb),
  };
}

function formatDateTime(isoDate?: string | null): string {
  if (!isoDate) return "Default configuration";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminSettingsPage() {
  const router = useRouter();
  const { admin: currentUser } = useAdminAuth();
  const { setHasUnsavedChanges } = useAdminUnsavedChanges();
  const isSuperAdmin = currentUser?.role === "super_admin";

  const [savedSettings, setSavedSettings] = useState<PlatformSettings | null>(
    null
  );
  const [form, setForm] = useState<SettingsFormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          router.replace("/admin/login");
          return null;
        }
        if (err.status === 403) {
          return err.message || "You do not have permission to modify these settings.";
        }
        if (err.status === 503) {
          return err.message || "Service temporarily unavailable.";
        }
        return err.message;
      }
      return fallbackMessage;
    },
    [router]
  );

  const reloadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getSettings();
      setSavedSettings(res.settings);
      setForm(toFormState(res.settings));
    } catch (err) {
      const msg = handleApiError(err, "Failed to load platform settings.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getSettings()
      .then((res) => {
        if (!active) return;
        setSavedSettings(res.settings);
        setForm(toFormState(res.settings));
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load platform settings.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [handleApiError]);

  const isDirty = Boolean(
    savedSettings &&
      form &&
      (form.platformName !== savedSettings.platformName ||
        form.brandingTagline !== savedSettings.brandingTagline ||
        form.defaultPostVisibility !== savedSettings.defaultPostVisibility ||
        form.announcementEnabled !== savedSettings.announcement.enabled ||
        form.announcementTitle !== savedSettings.announcement.title ||
        form.announcementMessage !== savedSettings.announcement.message ||
        (isSuperAdmin &&
          (form.registrationEnabled !== savedSettings.registrationEnabled ||
            form.maintenanceMode !== savedSettings.maintenanceMode ||
            form.maxPostLength !==
              String(savedSettings.limits.maxPostLength) ||
            form.maxUploadSizeMb !==
              String(savedSettings.limits.maxUploadSizeMb))))
  );

  useEffect(() => {
    setHasUnsavedChanges(isDirty);
    return () => setHasUnsavedChanges(false);
  }, [isDirty, setHasUnsavedChanges]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleDiscard = () => {
    if (!savedSettings) return;
    setForm(toFormState(savedSettings));
    setSaveError(null);
    setSuccessMessage(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || !savedSettings || saving) return;

    setSaveError(null);
    setSuccessMessage(null);

    const trimmedName = form.platformName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 60) {
      setSaveError("Platform name must be between 2 and 60 characters.");
      return;
    }

    const trimmedTagline = form.brandingTagline.trim();
    if (trimmedTagline.length > 160) {
      setSaveError("Branding tagline must be at most 160 characters.");
      return;
    }

    const trimmedAnnouncementTitle = form.announcementTitle.trim();
    if (trimmedAnnouncementTitle.length > 120) {
      setSaveError("Announcement title must be at most 120 characters.");
      return;
    }

    const trimmedAnnouncementMessage = form.announcementMessage.trim();
    if (trimmedAnnouncementMessage.length > 500) {
      setSaveError("Announcement message must be at most 500 characters.");
      return;
    }

    const payload: PlatformSettingsPatch = {};

    if (trimmedName !== savedSettings.platformName) {
      payload.platformName = trimmedName;
    }
    if (trimmedTagline !== savedSettings.brandingTagline) {
      payload.brandingTagline = trimmedTagline;
    }
    if (form.defaultPostVisibility !== savedSettings.defaultPostVisibility) {
      payload.defaultPostVisibility = form.defaultPostVisibility;
    }

    if (
      form.announcementEnabled !== savedSettings.announcement.enabled ||
      trimmedAnnouncementTitle !== savedSettings.announcement.title ||
      trimmedAnnouncementMessage !== savedSettings.announcement.message
    ) {
      payload.announcement = {
        enabled: form.announcementEnabled,
        title: trimmedAnnouncementTitle,
        message: trimmedAnnouncementMessage,
      };
    }

    if (isSuperAdmin) {
      if (form.registrationEnabled !== savedSettings.registrationEnabled) {
        payload.registrationEnabled = form.registrationEnabled;
      }
      if (form.maintenanceMode !== savedSettings.maintenanceMode) {
        payload.maintenanceMode = form.maintenanceMode;
      }

      const parsedPostLen = Number(form.maxPostLength);
      if (
        !Number.isInteger(parsedPostLen) ||
        parsedPostLen < 100 ||
        parsedPostLen > 10000
      ) {
        setSaveError(
          "Maximum post length must be an integer between 100 and 10,000."
        );
        return;
      }

      const parsedUploadMb = Number(form.maxUploadSizeMb);
      if (
        !Number.isInteger(parsedUploadMb) ||
        parsedUploadMb < 1 ||
        parsedUploadMb > 100
      ) {
        setSaveError(
          "Maximum upload size must be an integer between 1 and 100 MB."
        );
        return;
      }

      if (
        parsedPostLen !== savedSettings.limits.maxPostLength ||
        parsedUploadMb !== savedSettings.limits.maxUploadSizeMb
      ) {
        payload.limits = {
          maxPostLength: parsedPostLen,
          maxUploadSizeMb: parsedUploadMb,
        };
      }
    }

    if (Object.keys(payload).length === 0) {
      setSuccessMessage("No changes to save.");
      return;
    }

    setSaving(true);
    try {
      const res = await adminApi.updateSettings(payload);
      setSavedSettings(res.settings);
      setForm(toFormState(res.settings));
      setSuccessMessage("Platform settings saved.");
    } catch (err) {
      const msg = handleApiError(err, "Failed to update platform settings.");
      if (msg) setSaveError(msg);
    } finally {
      setSaving(false);
    }
  };

  if (loading && !form) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="h-8 w-52 animate-pulse rounded bg-surface-muted" />
        {Array.from({ length: 4 }).map((_, idx) => (
          <Card key={idx} className="p-6 space-y-3">
            <div className="h-5 w-40 animate-pulse rounded bg-surface-muted" />
            <div className="h-10 w-full animate-pulse rounded bg-surface-muted" />
          </Card>
        ))}
      </div>
    );
  }

  if (error && !form) {
    return (
      <Card className="p-6 text-center">
        <h1 className="text-lg font-semibold text-foreground">
          Unable to load settings
        </h1>
        <p className="mt-1 text-sm text-muted">{error}</p>
        <Button onClick={reloadSettings} size="sm" className="mt-4">
          Retry
        </Button>
      </Card>
    );
  }

  if (!form || !savedSettings) return null;

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Platform Settings
          </h1>
          <p className="mt-1 text-sm text-muted">
            Last updated: {formatDateTime(savedSettings.updatedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge tone={isSuperAdmin ? "warning" : "neutral"}>
            {isSuperAdmin ? "Super Admin" : "Admin (Restricted)"}
          </Badge>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={reloadSettings}
            disabled={loading || saving}
          >
            Refresh
          </Button>
        </div>
      </div>

      {!isSuperAdmin && (
        <div
          role="note"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          You are signed in as an ordinary <strong>Admin</strong>. You can
          update branding, announcements, and default post visibility.
          Registration, maintenance mode, and content/upload limits require{" "}
          <strong>Super Admin</strong> privileges.
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <span>{successMessage}</span>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {saveError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {saveError}
        </div>
      )}

      {/* 1. Branding */}
      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Platform Branding
          </h2>
          <p className="text-xs text-muted">
            Public name and tagline shown for the Linkora workspace.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="setting-platform-name"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Platform Name
            </label>
            <Input
              id="setting-platform-name"
              value={form.platformName}
              onChange={(e) =>
                setForm({ ...form, platformName: e.target.value })
              }
              minLength={2}
              maxLength={60}
              required
            />
          </div>

          <div>
            <label
              htmlFor="setting-branding-tagline"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Branding Tagline
            </label>
            <Input
              id="setting-branding-tagline"
              value={form.brandingTagline}
              onChange={(e) =>
                setForm({ ...form, brandingTagline: e.target.value })
              }
              maxLength={160}
            />
          </div>
        </div>
      </Card>

      {/* 2. Access & Availability (Super Admin Only) */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Access & Availability
            </h2>
            <p className="text-xs text-muted">
              Control new account sign-ups and platform-wide maintenance mode.
            </p>
          </div>
          {!isSuperAdmin && <Badge tone="warning">Super Admin Only</Badge>}
        </div>

        <div className="divide-y divide-border">
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">
                User Registration
              </p>
              <p className="text-xs text-muted">
                Allow new visitors to create accounts on /api/auth/register.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.registrationEnabled}
                disabled={!isSuperAdmin}
                onChange={(e) =>
                  setForm({ ...form, registrationEnabled: e.target.checked })
                }
                aria-label="Enable user registration"
                className="h-4 w-4 rounded border-border accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span className="text-xs font-medium text-muted">
                {form.registrationEnabled ? "Enabled" : "Disabled"}
              </span>
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">
                Maintenance Mode
              </p>
              <p className="text-xs text-muted">
                Returns 503 to regular users while keeping health, cron, and
                admin APIs available.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.maintenanceMode}
                disabled={!isSuperAdmin}
                onChange={(e) =>
                  setForm({ ...form, maintenanceMode: e.target.checked })
                }
                aria-label="Enable maintenance mode"
                className="h-4 w-4 rounded border-border accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span className="text-xs font-medium text-muted">
                {form.maintenanceMode ? "Enabled" : "Disabled"}
              </span>
            </label>
          </div>
        </div>
      </Card>

      {/* 3. Platform Announcement */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Platform Announcement
            </h2>
            <p className="text-xs text-muted">
              Broadcast a system-wide banner title and message.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.announcementEnabled}
              onChange={(e) =>
                setForm({ ...form, announcementEnabled: e.target.checked })
              }
              aria-label="Enable platform announcement"
              className="h-4 w-4 rounded border-border accent-foreground"
            />
            <span className="text-xs font-medium text-muted">
              {form.announcementEnabled ? "Enabled" : "Disabled"}
            </span>
          </label>
        </div>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="setting-announcement-title"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Announcement Title
            </label>
            <Input
              id="setting-announcement-title"
              value={form.announcementTitle}
              onChange={(e) =>
                setForm({ ...form, announcementTitle: e.target.value })
              }
              maxLength={120}
              placeholder="Scheduled maintenance, feature release, etc."
            />
          </div>

          <div>
            <label
              htmlFor="setting-announcement-message"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Announcement Message
            </label>
            <Textarea
              id="setting-announcement-message"
              value={form.announcementMessage}
              onChange={(e) =>
                setForm({ ...form, announcementMessage: e.target.value })
              }
              maxLength={500}
              rows={3}
              placeholder="Provide details for Linkora members..."
            />
          </div>
        </div>
      </Card>

      {/* 4. Content & Limits */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Content & Upload Limits
            </h2>
            <p className="text-xs text-muted">
              Default post privacy and server-enforced post/media constraints.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="setting-default-visibility"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Default Post Visibility
            </label>
            <Select
              id="setting-default-visibility"
              value={form.defaultPostVisibility}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultPostVisibility: e.target.value as PostVisibility,
                })
              }
            >
              <option value="public">Public</option>
              <option value="friends">Friends</option>
              <option value="private">Private</option>
            </Select>
          </div>

          <div>
            <label
              htmlFor="setting-max-post-length"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Max Post Length (chars)
              {!isSuperAdmin && " · Super Admin"}
            </label>
            <Input
              id="setting-max-post-length"
              type="number"
              min={100}
              max={10000}
              step={1}
              disabled={!isSuperAdmin}
              value={form.maxPostLength}
              onChange={(e) =>
                setForm({ ...form, maxPostLength: e.target.value })
              }
            />
          </div>

          <div>
            <label
              htmlFor="setting-max-upload-mb"
              className="block text-xs font-medium text-foreground mb-1.5"
            >
              Max Upload Size (MB)
              {!isSuperAdmin && " · Super Admin"}
            </label>
            <Input
              id="setting-max-upload-mb"
              type="number"
              min={1}
              max={100}
              step={1}
              disabled={!isSuperAdmin}
              value={form.maxUploadSizeMb}
              onChange={(e) =>
                setForm({ ...form, maxUploadSizeMb: e.target.value })
              }
            />
          </div>
        </div>
      </Card>

      {/* Save / Discard Bar */}
      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted">
          {isDirty
            ? "You have unsaved changes."
            : "All platform settings are up to date."}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!isDirty || saving}
            onClick={handleDiscard}
          >
            Discard
          </Button>
          <Button type="submit" size="sm" disabled={!isDirty || saving}>
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>
    </form>
  );
}
