"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { GroupCreateModal } from "@/components/GroupCreateModal";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { Badge, Button, Card, Input, Modal } from "@/components/ui";
import { ApiError, groupsApi } from "@/lib/api";
import type { Group, GroupPrivacy } from "@/lib/auth-types";

type GroupsTab = "my" | "discover";
type PrivacyFilter = "all" | GroupPrivacy;

function GroupAvatarBadge({ group }: { group: Group }) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(group.avatar) && !failed;
  const initials = group.name.trim().slice(0, 2).toUpperCase() || "G";

  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-accent text-sm font-semibold text-accent-foreground shadow-sm">
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={group.avatar}
          alt={group.name}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}

function GroupCoverBanner({ group }: { group: Group }) {
  const [failed, setFailed] = useState(false);
  const showCover = Boolean(group.cover) && !failed;

  return (
    <div className="relative h-24 w-full overflow-hidden border-b border-border bg-surface-muted">
      {showCover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={group.cover}
          alt={`${group.name} cover`}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-end px-4">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted/60">
            {group.privacy} community
          </span>
        </div>
      )}
    </div>
  );
}

function GroupCard({
  group,
  isPending,
  onJoin,
  onRequestLeave,
}: {
  group: Group;
  isPending: boolean;
  onJoin: (group: Group) => void;
  onRequestLeave: (group: Group) => void;
}) {
  const canManage = group.myRole === "owner" || group.myRole === "admin";
  const canLeave =
    group.membershipStatus === "accepted" && group.myRole !== "owner";

  return (
    <Card className="flex flex-col justify-between overflow-hidden transition-shadow hover:shadow-md">
      <div>
        <GroupCoverBanner group={group} />

        <div className="p-5">
          <div className="flex items-start gap-3.5">
            <GroupAvatarBadge group={group} />

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/groups/${group.id}`}
                  className="truncate text-base font-semibold text-foreground underline-offset-4 hover:underline"
                >
                  {group.name}
                </Link>
                <Badge tone="neutral" className="capitalize">
                  {group.privacy}
                </Badge>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>
                  {group.memberCount}{" "}
                  {group.memberCount === 1 ? "member" : "members"}
                </span>
                {group.myRole && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{group.myRole}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {group.description ? (
            <p className="mt-3 line-clamp-2 text-xs leading-5 text-muted">
              {group.description}
            </p>
          ) : (
            <p className="mt-3 text-xs italic text-muted/75">
              No description provided.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          {group.membershipStatus === "accepted" ? (
            <Badge tone="success">Joined</Badge>
          ) : group.membershipStatus === "pending" ? (
            <Badge tone="warning">Pending approval</Badge>
          ) : (
            <Badge tone="neutral">Not a member</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/groups/${group.id}`}
            className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
          >
            View Group
          </Link>

          {canManage && (
            <Link
              href={`/groups/${group.id}`}
              className="lk-btn lk-btn-primary h-8 px-3.5 text-xs"
            >
              Manage
            </Link>
          )}

          {canLeave && (
            <Button
              size="sm"
              variant="secondary"
              disabled={isPending}
              onClick={() => onRequestLeave(group)}
            >
              Leave
            </Button>
          )}

          {group.membershipStatus === "none" && (
            <Button
              size="sm"
              variant="primary"
              disabled={isPending}
              onClick={() => onJoin(group)}
            >
              {isPending
                ? "Submitting..."
                : group.privacy === "public"
                ? "Join"
                : "Request to Join"}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

function GroupsSkeletonGrid() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2"
      aria-label="Loading groups"
      aria-busy="true"
    >
      {[0, 1, 2, 3].map((idx) => (
        <Card key={idx} className="overflow-hidden">
          <div className="h-24 w-full animate-pulse bg-surface-muted" />
          <div className="space-y-3 p-5">
            <div className="flex items-center gap-3.5">
              <div className="h-12 w-12 shrink-0 animate-pulse rounded-xl bg-surface-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-36 animate-pulse rounded bg-surface-muted" />
                <div className="h-3 w-24 animate-pulse rounded bg-surface-muted" />
              </div>
            </div>
            <div className="h-3 w-full animate-pulse rounded bg-surface-muted" />
          </div>
          <div className="flex justify-between border-t border-border px-5 py-3.5">
            <div className="h-6 w-16 animate-pulse rounded-full bg-surface-muted" />
            <div className="h-8 w-24 animate-pulse rounded-full bg-surface-muted" />
          </div>
        </Card>
      ))}
    </div>
  );
}

function GroupsEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface-muted text-muted">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          className="h-5 w-5"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z"
          />
        </svg>
      </div>
      <h3 className="mt-4 text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}

function GroupsContent() {
  const [myGroups, setMyGroups] = useState<Group[]>([]);
  const [discoverGroups, setDiscoverGroups] = useState<Group[]>([]);
  const [activeTab, setActiveTab] = useState<GroupsTab>("my");
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<Group | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const refreshLists = useCallback(async (query = "") => {
    const [mineRes, searchRes] = await Promise.all([
      groupsApi.getMyGroups(),
      groupsApi.search(query),
    ]);
    setMyGroups(mineRes.groups);
    setDiscoverGroups(searchRes.groups);
  }, []);

  useEffect(() => {
    let active = true;

    async function loadInitial() {
      try {
        const [mineRes, searchRes] = await Promise.all([
          groupsApi.getMyGroups(),
          groupsApi.search(""),
        ]);
        if (!active) return;
        setMyGroups(mineRes.groups);
        setDiscoverGroups(searchRes.groups);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load groups."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    loadInitial();
    return () => {
      active = false;
    };
  }, []);

  async function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSearching(true);
    setError(null);
    setActiveTab("discover");
    try {
      const res = await groupsApi.search(searchQuery);
      setDiscoverGroups(res.groups);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Group search failed.");
    } finally {
      setIsSearching(false);
    }
  }

  async function handleResetSearch() {
    setSearchQuery("");
    setPrivacyFilter("all");
    setIsSearching(true);
    setError(null);
    try {
      const res = await groupsApi.search("");
      setDiscoverGroups(res.groups);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to reload groups.");
    } finally {
      setIsSearching(false);
    }
  }

  async function handleJoin(group: Group) {
    setPendingGroupId(group.id);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await groupsApi.join(group.id);
      setStatusMessage(res.message);
      await refreshLists(searchQuery);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to join group."
      );
    } finally {
      setPendingGroupId(null);
    }
  }

  async function handleConfirmLeave() {
    if (!leaveTarget) return;
    const target = leaveTarget;
    setPendingGroupId(target.id);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await groupsApi.leave(target.id);
      setLeaveTarget(null);
      setStatusMessage(res.message || `Left "${target.name}".`);
      await refreshLists(searchQuery);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to leave group."
      );
    } finally {
      setPendingGroupId(null);
    }
  }

  async function handleGroupCreated(group: Group) {
    setIsCreateOpen(false);
    setActiveTab("my");
    setStatusMessage(`Group "${group.name}" created.`);
    setMyGroups((prev) =>
      prev.some((g) => g.id === group.id) ? prev : [group, ...prev]
    );
    setDiscoverGroups((prev) =>
      prev.some((g) => g.id === group.id) ? prev : [group, ...prev]
    );
    try {
      await refreshLists(searchQuery);
    } catch {
      // Optimistic state already updated
    }
  }

  const managedCount = useMemo(
    () =>
      myGroups.filter((g) => g.myRole === "owner" || g.myRole === "admin")
        .length,
    [myGroups]
  );

  const filteredMyGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return myGroups.filter((group) => {
      if (privacyFilter !== "all" && group.privacy !== privacyFilter) {
        return false;
      }
      if (!q) return true;
      return (
        group.name.toLowerCase().includes(q) ||
        group.description.toLowerCase().includes(q)
      );
    });
  }, [myGroups, privacyFilter, searchQuery]);

  const filteredDiscoverGroups = useMemo(() => {
    if (privacyFilter === "all") return discoverGroups;
    return discoverGroups.filter((group) => group.privacy === privacyFilter);
  }, [discoverGroups, privacyFilter]);

  const tabs: { id: GroupsTab; label: string; count: number }[] = [
    { id: "my", label: "My Groups", count: myGroups.length },
    { id: "discover", label: "Discover Groups", count: discoverGroups.length },
  ];

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Groups &amp; Communities
            </h1>
            <p className="mt-1 text-sm text-muted">
              Discover communities, join discussions, or create your own group.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{myGroups.length} Joined</Badge>
              <Badge tone="neutral">{managedCount} Managed</Badge>
              <Badge tone="neutral">{discoverGroups.length} Discoverable</Badge>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={() => setIsCreateOpen(true)}
            className="w-full sm:w-fit"
          >
            + Create Group
          </Button>
        </header>

        {/* Feedback Banners */}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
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
              aria-label="Dismiss status message"
              className="text-xs font-medium underline-offset-2 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Search & Privacy Filter */}
        <Card className="p-5">
          <form
            onSubmit={handleSearch}
            className="flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search groups..."
              aria-label="Search groups"
              className="flex-1"
            />

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Filter by privacy"
                className="flex items-center gap-1 rounded-xl border border-border bg-surface-muted/60 p-1"
              >
                {(["all", "public", "private"] as const).map((privacy) => (
                  <button
                    key={privacy}
                    type="button"
                    onClick={() => setPrivacyFilter(privacy)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                      privacyFilter === privacy
                        ? "bg-surface text-foreground shadow-sm"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    {privacy}
                  </button>
                ))}
              </div>

              {(searchQuery.trim() || privacyFilter !== "all") && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleResetSearch}
                  disabled={isSearching}
                >
                  Reset
                </Button>
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={isSearching}
              >
                {isSearching ? "Searching..." : "Search"}
              </Button>
            </div>
          </form>
        </Card>

        {/* Tabs */}
        <section className="flex flex-col gap-4">
          <div
            role="tablist"
            aria-label="Groups sections"
            className="flex w-fit max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-border bg-surface p-1.5"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-selected={isActive}
                  aria-controls={`panel-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-accent text-accent-foreground shadow-sm"
                      : "text-muted hover:bg-surface-muted hover:text-foreground"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                      isActive
                        ? "bg-accent-foreground/15 text-accent-foreground"
                        : "bg-surface-muted text-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {isLoading ? (
            <GroupsSkeletonGrid />
          ) : (
            <div
              role="tabpanel"
              id={`panel-${activeTab}`}
              aria-labelledby={`tab-${activeTab}`}
            >
              {activeTab === "my" &&
                (myGroups.length === 0 ? (
                  <GroupsEmptyState
                    title="You haven't joined any groups yet"
                    description="Explore public communities or create a new group to bring people together."
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => setActiveTab("discover")}
                        >
                          Discover Groups
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setIsCreateOpen(true)}
                        >
                          Create Group
                        </Button>
                      </div>
                    }
                  />
                ) : filteredMyGroups.length === 0 ? (
                  <GroupsEmptyState
                    title="No matching groups"
                    description="Try clearing your search or privacy filter to see all your groups."
                    action={
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={handleResetSearch}
                      >
                        Reset Filters
                      </Button>
                    }
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredMyGroups.map((group) => (
                      <GroupCard
                        key={group.id}
                        group={group}
                        isPending={pendingGroupId === group.id}
                        onJoin={handleJoin}
                        onRequestLeave={setLeaveTarget}
                      />
                    ))}
                  </div>
                ))}

              {activeTab === "discover" &&
                (filteredDiscoverGroups.length === 0 ? (
                  <GroupsEmptyState
                    title="No groups found"
                    description="No communities matched your current search or privacy filter."
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={handleResetSearch}
                        >
                          Reset Search
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => setIsCreateOpen(true)}
                        >
                          Create Group
                        </Button>
                      </div>
                    }
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredDiscoverGroups.map((group) => (
                      <GroupCard
                        key={group.id}
                        group={group}
                        isPending={pendingGroupId === group.id}
                        onJoin={handleJoin}
                        onRequestLeave={setLeaveTarget}
                      />
                    ))}
                  </div>
                ))}
            </div>
          )}
        </section>
      </main>

      {isCreateOpen && (
        <GroupCreateModal
          onCreated={handleGroupCreated}
          onClose={() => setIsCreateOpen(false)}
        />
      )}

      {leaveTarget && (
        <Modal
          title="Leave group?"
          subtitle={`Are you sure you want to leave "${leaveTarget.name}"?`}
          onClose={() => {
            if (!pendingGroupId) setLeaveTarget(null);
          }}
          className="max-w-md"
        >
          <p className="text-xs leading-5 text-muted">
            {leaveTarget.privacy === "private"
              ? "Because this is a private group, you will need to request approval again if you decide to rejoin."
              : "You can rejoin this public group at any time from Discover Groups."}
          </p>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              size="sm"
              variant="secondary"
              disabled={pendingGroupId === leaveTarget.id}
              onClick={() => setLeaveTarget(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={pendingGroupId === leaveTarget.id}
              onClick={handleConfirmLeave}
            >
              {pendingGroupId === leaveTarget.id ? "Leaving..." : "Leave Group"}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function GroupsPage() {
  return (
    <ProtectedRoute>
      <GroupsContent />
    </ProtectedRoute>
  );
}
