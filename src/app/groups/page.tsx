"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { GroupCreateModal } from "@/components/GroupCreateModal";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { ApiError, groupsApi } from "@/lib/api";
import type { Group } from "@/lib/auth-types";

function GroupAvatarBadge({ group }: { group: Group }) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(group.avatar) && !failed;
  const initials = group.name.trim().slice(0, 2).toUpperCase() || "G";

  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-black/[.08] bg-zinc-900 text-sm font-semibold text-white dark:border-white/[.145] dark:bg-zinc-100 dark:text-zinc-950">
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

function GroupCard({
  group,
  isJoining,
  onJoin,
}: {
  group: Group;
  isJoining: boolean;
  onJoin: (group: Group) => void;
}) {
  return (
    <article className="flex flex-col justify-between gap-4 rounded-2xl border border-black/[.08] bg-white p-5 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
      <div className="flex items-start gap-3.5">
        <GroupAvatarBadge group={group} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/groups/${group.id}`}
              className="truncate text-base font-semibold text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
            >
              {group.name}
            </Link>
            <span className="rounded-full border border-black/[.08] px-2 py-0.5 text-[11px] font-medium capitalize text-zinc-600 dark:border-white/[.145] dark:text-zinc-400">
              {group.privacy}
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {group.memberCount} {group.memberCount === 1 ? "member" : "members"}
            {group.myRole ? ` · ${group.myRole}` : ""}
          </p>
          {group.description && (
            <p className="mt-2 line-clamp-2 text-xs leading-5 text-zinc-600 dark:text-zinc-400">
              {group.description}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-black/[.06] pt-3 dark:border-white/[.08]">
        <Link
          href={`/groups/${group.id}`}
          className="text-xs font-medium text-zinc-700 underline-offset-4 hover:underline dark:text-zinc-300"
        >
          View details
        </Link>

        {group.membershipStatus === "accepted" ? (
          <Link
            href={`/groups/${group.id}`}
            className="rounded-full border border-black/[.08] px-3.5 py-1 text-xs font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
          >
            Joined
          </Link>
        ) : group.membershipStatus === "pending" ? (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
            Pending approval
          </span>
        ) : (
          <button
            type="button"
            disabled={isJoining}
            onClick={() => onJoin(group)}
            className="flex h-8 items-center justify-center rounded-full bg-foreground px-4 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
          >
            {isJoining
              ? "Submitting..."
              : group.privacy === "public"
              ? "Join group"
              : "Request to join"}
          </button>
        )}
      </div>
    </article>
  );
}

function GroupsContent() {
  const [myGroups, setMyGroups] = useState<Group[]>([]);
  const [discoverGroups, setDiscoverGroups] = useState<Group[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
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
    try {
      const res = await groupsApi.search(searchQuery);
      setDiscoverGroups(res.groups);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Group search failed.");
    } finally {
      setIsSearching(false);
    }
  }

  async function handleJoin(group: Group) {
    setJoiningId(group.id);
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
      setJoiningId(null);
    }
  }

  async function handleGroupCreated(group: Group) {
    setIsCreateOpen(false);
    setStatusMessage(`Group "${group.name}" created.`);
    try {
      await refreshLists(searchQuery);
    } catch {
      setMyGroups((prev) => [group, ...prev]);
    }
  }

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              Groups & Communities
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Discover communities, join discussions, or start your own group.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="flex h-10 w-fit items-center justify-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-[#383838] dark:hover:bg-[#ccc]"
          >
            + Create group
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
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
          <div className="flex items-center justify-center rounded-2xl border border-black/[.08] bg-white py-16 dark:border-white/[.145] dark:bg-zinc-950">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Loading groups...
            </p>
          </div>
        ) : (
          <>
            {/* My Groups */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  My Groups ({myGroups.length})
                </h2>
              </div>

              {myGroups.length === 0 ? (
                <div className="rounded-2xl border border-black/[.08] bg-white p-6 text-sm text-zinc-500 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-400">
                  You haven&apos;t joined any groups yet.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {myGroups.map((group) => (
                    <GroupCard
                      key={group.id}
                      group={group}
                      isJoining={joiningId === group.id}
                      onJoin={handleJoin}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Discover Groups */}
            <section className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Discover Groups
                </h2>

                <form
                  onSubmit={handleSearch}
                  className="flex w-full gap-2 sm:w-80"
                >
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search groups..."
                    className="h-10 flex-1 rounded-full border border-black/[.12] bg-white px-4 text-xs text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
                  />
                  <button
                    type="submit"
                    disabled={isSearching}
                    className="h-10 rounded-full bg-foreground px-4 text-xs font-medium text-background disabled:opacity-60"
                  >
                    {isSearching ? "..." : "Search"}
                  </button>
                </form>
              </div>

              {discoverGroups.length === 0 ? (
                <div className="rounded-2xl border border-black/[.08] bg-white p-6 text-sm text-zinc-500 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-400">
                  No groups found matching your search.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {discoverGroups.map((group) => (
                    <GroupCard
                      key={group.id}
                      group={group}
                      isJoining={joiningId === group.id}
                      onJoin={handleJoin}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {isCreateOpen && (
        <GroupCreateModal
          onCreated={handleGroupCreated}
          onClose={() => setIsCreateOpen(false)}
        />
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
