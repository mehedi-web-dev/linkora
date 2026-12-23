"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, friendsApi } from "@/lib/api";
import type {
  FriendConnection,
  FriendRequestItem,
  FriendSuggestion,
  User,
  UserSearchResult,
} from "@/lib/auth-types";

function UserSummaryRow({
  user,
  subtitle,
  actions,
}: {
  user: User;
  subtitle?: string;
  actions: React.ReactNode;
}) {
  const displayName = user.name || user.email.split("@")[0];
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-black/[.06] bg-zinc-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-white/[.08] dark:bg-zinc-900/50">
      <div className="flex min-w-0 items-center gap-3.5">
        <UserAvatar user={user} />
        <div className="min-w-0">
          <Link
            href={`/profile/${user.id}`}
            className="block truncate text-sm font-semibold text-zinc-950 underline-offset-4 hover:underline dark:text-zinc-50"
          >
            {displayName}
          </Link>
          <p className="truncate text-xs text-zinc-600 dark:text-zinc-400">
            {subtitle || user.headline || user.email}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

function FriendsContent() {
  const [friends, setFriends] = useState<FriendConnection[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [suggestions, setSuggestions] = useState<FriendSuggestion[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<UserSearchResult[] | null>(
    null
  );
  const [isSearching, setIsSearching] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadSocialData = useCallback(async () => {
    try {
      const [overview, sugg] = await Promise.all([
        friendsApi.getOverview(),
        friendsApi.getSuggestions(),
      ]);
      setFriends(overview.friends);
      setIncoming(overview.incomingRequests);
      setOutgoing(overview.outgoingRequests);
      setSuggestions(sugg.suggestions);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load connections."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function fetchInitial() {
      try {
        const [overview, sugg] = await Promise.all([
          friendsApi.getOverview(),
          friendsApi.getSuggestions(),
        ]);
        if (!active) return;
        setFriends(overview.friends);
        setIncoming(overview.incomingRequests);
        setOutgoing(overview.outgoingRequests);
        setSuggestions(sugg.suggestions);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load connections."
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    fetchInitial();
    return () => {
      active = false;
    };
  }, []);

  async function runSearch(query: string) {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults(null);
      return;
    }
    setIsSearching(true);
    setError(null);
    try {
      const { users } = await friendsApi.searchUsers(trimmed);
      setSearchResults(users);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Search failed.");
    } finally {
      setIsSearching(false);
    }
  }

  async function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await runSearch(searchQuery);
  }

  async function executeAction(
    actionKey: string,
    action: () => Promise<void>,
    successText: string
  ) {
    setPendingActionId(actionKey);
    setError(null);
    setStatusMessage(null);
    try {
      await action();
      setStatusMessage(successText);
      await loadSocialData();
      if (searchQuery.trim()) {
        await runSearch(searchQuery);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setPendingActionId(null);
    }
  }

  const primaryBtn =
    "flex h-9 items-center justify-center rounded-full bg-foreground px-4 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]";
  const secondaryBtn =
    "flex h-9 items-center justify-center rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]";

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Friends & Connections
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Find people on Linkora, manage friend requests, and grow your network.
          </p>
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

        {/* User Search */}
        <section className="rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Find People
          </h2>
          <form
            onSubmit={handleSearchSubmit}
            className="mt-3 flex flex-col gap-3 sm:flex-row"
          >
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setSearchResults(null);
                }
              }}
              placeholder="Search by name, email, or headline..."
              className="h-11 flex-1 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-300"
            />
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="flex h-11 items-center justify-center rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
            >
              {isSearching ? "Searching..." : "Search"}
            </button>
          </form>

          {searchResults !== null && (
            <div className="mt-4 flex flex-col gap-3">
              {searchResults.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No users matched &ldquo;{searchQuery}&rdquo;.
                </p>
              ) : (
                searchResults.map(({ user, relationshipStatus, requestId }) => (
                  <UserSummaryRow
                    key={user.id}
                    user={user}
                    actions={
                      relationshipStatus === "none" ? (
                        <button
                          type="button"
                          disabled={pendingActionId === `add-${user.id}`}
                          onClick={() =>
                            executeAction(
                              `add-${user.id}`,
                              async () => {
                                await friendsApi.sendRequest(user.id);
                              },
                              "Friend request sent."
                            )
                          }
                          className={primaryBtn}
                        >
                          Add friend
                        </button>
                      ) : relationshipStatus === "outgoing_pending" &&
                        requestId ? (
                        <button
                          type="button"
                          disabled={pendingActionId === `cancel-${requestId}`}
                          onClick={() =>
                            executeAction(
                              `cancel-${requestId}`,
                              async () => {
                                await friendsApi.cancelRequest(requestId);
                              },
                              "Friend request cancelled."
                            )
                          }
                          className={secondaryBtn}
                        >
                          Cancel request
                        </button>
                      ) : relationshipStatus === "incoming_pending" &&
                        requestId ? (
                        <>
                          <button
                            type="button"
                            disabled={pendingActionId === `accept-${requestId}`}
                            onClick={() =>
                              executeAction(
                                `accept-${requestId}`,
                                async () => {
                                  await friendsApi.acceptRequest(requestId);
                                },
                                "Friend request accepted."
                              )
                            }
                            className={primaryBtn}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={pendingActionId === `reject-${requestId}`}
                            onClick={() =>
                              executeAction(
                                `reject-${requestId}`,
                                async () => {
                                  await friendsApi.rejectRequest(requestId);
                                },
                                "Friend request rejected."
                              )
                            }
                            className={secondaryBtn}
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="rounded-full border border-black/[.08] px-3 py-1 text-xs font-medium text-zinc-600 dark:border-white/[.145] dark:text-zinc-300">
                          Friends
                        </span>
                      )
                    }
                  />
                ))
              )}
            </div>
          )}
        </section>

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-black/[.08] bg-white py-16 dark:border-white/[.145] dark:bg-zinc-950">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Loading connections...
            </p>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Pending Requests */}
            <section className="flex flex-col gap-4 rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                  Pending Requests
                </h2>
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {incoming.length + outgoing.length}
                </span>
              </div>

              {incoming.length === 0 && outgoing.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No pending friend requests.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {incoming.map((req) => (
                    <UserSummaryRow
                      key={req.requestId}
                      user={req.user}
                      subtitle="Sent you a friend request"
                      actions={
                        <>
                          <button
                            type="button"
                            disabled={
                              pendingActionId === `accept-${req.requestId}`
                            }
                            onClick={() =>
                              executeAction(
                                `accept-${req.requestId}`,
                                async () => {
                                  await friendsApi.acceptRequest(req.requestId);
                                },
                                "Friend request accepted."
                              )
                            }
                            className={primaryBtn}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={
                              pendingActionId === `reject-${req.requestId}`
                            }
                            onClick={() =>
                              executeAction(
                                `reject-${req.requestId}`,
                                async () => {
                                  await friendsApi.rejectRequest(req.requestId);
                                },
                                "Friend request rejected."
                              )
                            }
                            className={secondaryBtn}
                          >
                            Reject
                          </button>
                        </>
                      }
                    />
                  ))}

                  {outgoing.map((req) => (
                    <UserSummaryRow
                      key={req.requestId}
                      user={req.user}
                      subtitle="Request sent"
                      actions={
                        <button
                          type="button"
                          disabled={
                            pendingActionId === `cancel-${req.requestId}`
                          }
                          onClick={() =>
                            executeAction(
                              `cancel-${req.requestId}`,
                              async () => {
                                await friendsApi.cancelRequest(req.requestId);
                              },
                              "Friend request cancelled."
                            )
                          }
                          className={secondaryBtn}
                        >
                          Cancel
                        </button>
                      }
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Friends List */}
            <section className="flex flex-col gap-4 rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                  Your Friends
                </h2>
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {friends.length}
                </span>
              </div>

              {friends.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  You haven&apos;t connected with anyone yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {friends.map((conn) => (
                    <UserSummaryRow
                      key={conn.friendshipId}
                      user={conn.user}
                      actions={
                        <button
                          type="button"
                          disabled={
                            pendingActionId === `unfriend-${conn.user.id}`
                          }
                          onClick={() =>
                            executeAction(
                              `unfriend-${conn.user.id}`,
                              async () => {
                                await friendsApi.unfriend(conn.user.id);
                              },
                              "Unfriended successfully."
                            )
                          }
                          className={secondaryBtn}
                        >
                          Unfriend
                        </button>
                      }
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* People You May Know */}
        {!isLoading && (
          <section className="flex flex-col gap-4 rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
            <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
              People You May Know
            </h2>

            {suggestions.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                No new suggestions right now.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {suggestions.map(({ user, mutualFriendsCount }) => (
                  <UserSummaryRow
                    key={user.id}
                    user={user}
                    subtitle={
                      mutualFriendsCount > 0
                        ? `${mutualFriendsCount} mutual ${
                            mutualFriendsCount === 1 ? "friend" : "friends"
                          }`
                        : user.headline || user.email
                    }
                    actions={
                      <button
                        type="button"
                        disabled={pendingActionId === `add-${user.id}`}
                        onClick={() =>
                          executeAction(
                            `add-${user.id}`,
                            async () => {
                              await friendsApi.sendRequest(user.id);
                            },
                            "Friend request sent."
                          )
                        }
                        className={primaryBtn}
                      >
                        Add friend
                      </button>
                    }
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default function FriendsPage() {
  return (
    <ProtectedRoute>
      <FriendsContent />
    </ProtectedRoute>
  );
}
