"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { Badge, Button, Card, Input } from "@/components/ui";
import { ApiError, friendsApi } from "@/lib/api";
import type {
  FriendConnection,
  FriendRequestItem,
  FriendSuggestion,
  PostPagination,
  User,
  UserSearchResult,
} from "@/lib/auth-types";

const SUGGESTIONS_LIMIT = 10;

type FriendsTab = "all" | "requests" | "sent" | "discover";

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function FriendCard({
  user,
  subtitle,
  meta,
  badge,
  actions,
}: {
  user: User;
  subtitle?: string;
  meta?: string;
  badge?: ReactNode;
  actions: ReactNode;
}) {
  const displayName = user.name || "Linkora User";
  const secondaryText = subtitle || user.headline || "Linkora member";

  return (
    <Card className="flex flex-col justify-between gap-4 p-4 transition-shadow hover:shadow-md sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <Link
            href={`/profile/${user.id}`}
            className="shrink-0 rounded-full transition-opacity hover:opacity-90"
            aria-label={`View ${displayName}'s profile`}
          >
            <UserAvatar user={user} />
          </Link>
          <div className="min-w-0">
            <Link
              href={`/profile/${user.id}`}
              className="block truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline"
            >
              {displayName}
            </Link>
            <p className="mt-0.5 truncate text-xs text-muted">{secondaryText}</p>
            {meta && (
              <p className="mt-1 truncate text-[11px] text-muted/80">{meta}</p>
            )}
          </div>
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
        {actions}
      </div>
    </Card>
  );
}

function FriendsSkeletonGrid() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2"
      aria-label="Loading connections"
      aria-busy="true"
    >
      {[0, 1, 2, 3].map((idx) => (
        <Card key={idx} className="flex flex-col gap-4 p-5">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 shrink-0 animate-pulse rounded-full bg-surface-muted" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 animate-pulse rounded bg-surface-muted" />
              <div className="h-3 w-48 animate-pulse rounded bg-surface-muted" />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <div className="h-8 w-20 animate-pulse rounded-full bg-surface-muted" />
            <div className="h-8 w-20 animate-pulse rounded-full bg-surface-muted" />
          </div>
        </Card>
      ))}
    </div>
  );
}

function EmptyStateCard({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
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
            d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z"
          />
        </svg>
      </div>
      <h3 className="mt-4 text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}

function FriendsContent() {
  const [friends, setFriends] = useState<FriendConnection[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [suggestions, setSuggestions] = useState<FriendSuggestion[]>([]);
  const [suggestionsPagination, setSuggestionsPagination] =
    useState<PostPagination | null>(null);
  const [isLoadingMoreSuggestions, setIsLoadingMoreSuggestions] =
    useState(false);

  const [activeTab, setActiveTab] = useState<FriendsTab>("all");
  const [filterText, setFilterText] = useState("");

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
        friendsApi.getSuggestions(1, SUGGESTIONS_LIMIT),
      ]);
      setFriends(overview.friends);
      setIncoming(overview.incomingRequests);
      setOutgoing(overview.outgoingRequests);
      setSuggestions(sugg.suggestions);
      setSuggestionsPagination(sugg.pagination || null);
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
          friendsApi.getSuggestions(1, SUGGESTIONS_LIMIT),
        ]);
        if (!active) return;
        setFriends(overview.friends);
        setIncoming(overview.incomingRequests);
        setOutgoing(overview.outgoingRequests);
        setSuggestions(sugg.suggestions);
        setSuggestionsPagination(sugg.pagination || null);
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

  function clearSearch() {
    setSearchQuery("");
    setSearchResults(null);
  }

  async function handleLoadMoreSuggestions() {
    if (!suggestionsPagination?.hasMore || isLoadingMoreSuggestions) return;
    setIsLoadingMoreSuggestions(true);
    setError(null);
    try {
      const nextPage = suggestionsPagination.page + 1;
      const res = await friendsApi.getSuggestions(nextPage, SUGGESTIONS_LIMIT);
      setSuggestions((prev) => {
        const seen = new Set(prev.map((item) => item.user.id));
        const incomingUnique = res.suggestions.filter(
          (item) => !seen.has(item.user.id)
        );
        return [...prev, ...incomingUnique];
      });
      setSuggestionsPagination(res.pagination || null);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load more suggestions."
      );
    } finally {
      setIsLoadingMoreSuggestions(false);
    }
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

  const normalizedFilter = filterText.trim().toLowerCase();

  const filteredFriends = useMemo(() => {
    if (!normalizedFilter) return friends;
    return friends.filter(({ user }) => {
      const haystack = `${user.name} ${user.email} ${user.headline}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [friends, normalizedFilter]);

  const filteredIncoming = useMemo(() => {
    if (!normalizedFilter) return incoming;
    return incoming.filter(({ user }) => {
      const haystack = `${user.name} ${user.email} ${user.headline}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [incoming, normalizedFilter]);

  const filteredOutgoing = useMemo(() => {
    if (!normalizedFilter) return outgoing;
    return outgoing.filter(({ user }) => {
      const haystack = `${user.name} ${user.email} ${user.headline}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [outgoing, normalizedFilter]);

  const filteredSuggestions = useMemo(() => {
    if (!normalizedFilter) return suggestions;
    return suggestions.filter(({ user }) => {
      const haystack = `${user.name} ${user.email} ${user.headline}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [suggestions, normalizedFilter]);

  const tabs: { id: FriendsTab; label: string; count: number }[] = [
    { id: "all", label: "All Friends", count: friends.length },
    { id: "requests", label: "Friend Requests", count: incoming.length },
    { id: "sent", label: "Sent Requests", count: outgoing.length },
    {
      id: "discover",
      label: "Discover People",
      count: suggestionsPagination?.total ?? suggestions.length,
    },
  ];

  return (
    <div className="flex flex-1 flex-col bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {/* Page Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Friends &amp; Connections
            </h1>
            <p className="mt-1 text-sm text-muted">
              Manage your connections, respond to requests, and discover people on Linkora.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{friends.length} Friends</Badge>
            <Badge tone={incoming.length > 0 ? "success" : "neutral"}>
              {incoming.length} Incoming
            </Badge>
            <Badge tone="neutral">{outgoing.length} Sent</Badge>
          </div>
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

        {/* Global People Search */}
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Search People
            </h2>
            <p className="text-xs text-muted">
              Find Linkora members by name, email, or headline
            </p>
          </div>

          <form
            onSubmit={handleSearchSubmit}
            className="mt-3 flex flex-col gap-2.5 sm:flex-row"
          >
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setSearchResults(null);
                }
              }}
              placeholder="Search by name, email, or headline..."
              aria-label="Search people on Linkora"
              className="flex-1"
            />
            <div className="flex items-center gap-2">
              {searchResults !== null && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={clearSearch}
                  className="flex-1 sm:flex-none"
                >
                  Clear
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={isSearching || !searchQuery.trim()}
                className="flex-1 sm:flex-none"
              >
                {isSearching ? "Searching..." : "Search"}
              </Button>
            </div>
          </form>

          {searchResults !== null && (
            <div className="mt-5 border-t border-border pt-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Search Results ({searchResults.length})
                </h3>
              </div>

              {searchResults.length === 0 ? (
                <p className="rounded-xl bg-surface-muted/60 px-4 py-6 text-center text-sm text-muted">
                  No users matched &ldquo;{searchQuery}&rdquo;.
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {searchResults.map(({ user, relationshipStatus, requestId }) => (
                    <FriendCard
                      key={user.id}
                      user={user}
                      badge={
                        relationshipStatus === "friends" ? (
                          <Badge tone="success">Friends</Badge>
                        ) : relationshipStatus === "outgoing_pending" ? (
                          <Badge tone="warning">Sent</Badge>
                        ) : relationshipStatus === "incoming_pending" ? (
                          <Badge tone="warning">Incoming</Badge>
                        ) : undefined
                      }
                      actions={
                        relationshipStatus === "none" ? (
                          <Button
                            size="sm"
                            variant="primary"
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
                          >
                            {pendingActionId === `add-${user.id}`
                              ? "Sending..."
                              : "Add Friend"}
                          </Button>
                        ) : relationshipStatus === "outgoing_pending" &&
                          requestId ? (
                          <Button
                            size="sm"
                            variant="secondary"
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
                          >
                            {pendingActionId === `cancel-${requestId}`
                              ? "Cancelling..."
                              : "Cancel Request"}
                          </Button>
                        ) : relationshipStatus === "incoming_pending" &&
                          requestId ? (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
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
                            >
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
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
                            >
                              Reject
                            </Button>
                          </>
                        ) : (
                          <Link
                            href={`/profile/${user.id}`}
                            className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
                          >
                            View Profile
                          </Link>
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>

        {/* Tabs & Local Filter Bar */}
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="Friends sections"
              className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-border bg-surface p-1.5 sm:flex-wrap sm:overflow-visible"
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

            <div className="w-full sm:w-64">
              <Input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter current list..."
                aria-label="Filter current list"
                className="h-9 text-xs"
              />
            </div>
          </div>

          {isLoading ? (
            <FriendsSkeletonGrid />
          ) : (
            <div
              role="tabpanel"
              id={`panel-${activeTab}`}
              aria-labelledby={`tab-${activeTab}`}
            >
              {activeTab === "all" &&
                (friends.length === 0 ? (
                  <EmptyStateCard
                    title="No friends yet"
                    description="Start building your network by discovering people or searching for someone you know."
                    action={
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => setActiveTab("discover")}
                      >
                        Discover People
                      </Button>
                    }
                  />
                ) : filteredFriends.length === 0 ? (
                  <EmptyStateCard
                    title="No matching friends"
                    description={`No friends matched "${filterText}".`}
                    action={
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setFilterText("")}
                      >
                        Clear Filter
                      </Button>
                    }
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredFriends.map((conn) => (
                      <FriendCard
                        key={conn.friendshipId}
                        user={conn.user}
                        meta={
                          conn.connectedAt
                            ? `Connected ${formatShortDate(conn.connectedAt)}`
                            : undefined
                        }
                        actions={
                          <>
                            <Link
                              href={`/profile/${conn.user.id}`}
                              className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
                            >
                              View Profile
                            </Link>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={
                                pendingActionId === `unfriend-${conn.user.id}`
                              }
                              onClick={() =>
                                executeAction(
                                  `unfriend-${conn.user.id}`,
                                  async () => {
                                    await friendsApi.unfriend(conn.user.id);
                                  },
                                  "Removed from friends."
                                )
                              }
                            >
                              {pendingActionId === `unfriend-${conn.user.id}`
                                ? "Removing..."
                                : "Remove Friend"}
                            </Button>
                          </>
                        }
                      />
                    ))}
                  </div>
                ))}

              {activeTab === "requests" &&
                (incoming.length === 0 ? (
                  <EmptyStateCard
                    title="No incoming friend requests"
                    description="When someone sends you a friend request, it will appear here."
                  />
                ) : filteredIncoming.length === 0 ? (
                  <EmptyStateCard
                    title="No matching requests"
                    description={`No incoming requests matched "${filterText}".`}
                    action={
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setFilterText("")}
                      >
                        Clear Filter
                      </Button>
                    }
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredIncoming.map((req) => (
                      <FriendCard
                        key={req.requestId}
                        user={req.user}
                        meta={
                          req.createdAt
                            ? `Requested ${formatShortDate(req.createdAt)}`
                            : undefined
                        }
                        badge={<Badge tone="success">Incoming</Badge>}
                        actions={
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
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
                            >
                              {pendingActionId === `reject-${req.requestId}`
                                ? "Rejecting..."
                                : "Reject"}
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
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
                            >
                              {pendingActionId === `accept-${req.requestId}`
                                ? "Accepting..."
                                : "Accept"}
                            </Button>
                          </>
                        }
                      />
                    ))}
                  </div>
                ))}

              {activeTab === "sent" &&
                (outgoing.length === 0 ? (
                  <EmptyStateCard
                    title="No sent requests"
                    description="Friend requests you send to other members will show up here until accepted."
                    action={
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => setActiveTab("discover")}
                      >
                        Discover People
                      </Button>
                    }
                  />
                ) : filteredOutgoing.length === 0 ? (
                  <EmptyStateCard
                    title="No matching sent requests"
                    description={`No sent requests matched "${filterText}".`}
                    action={
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setFilterText("")}
                      >
                        Clear Filter
                      </Button>
                    }
                  />
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredOutgoing.map((req) => (
                      <FriendCard
                        key={req.requestId}
                        user={req.user}
                        meta={
                          req.createdAt
                            ? `Sent ${formatShortDate(req.createdAt)}`
                            : undefined
                        }
                        badge={<Badge tone="warning">Pending</Badge>}
                        actions={
                          <>
                            <Link
                              href={`/profile/${req.user.id}`}
                              className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
                            >
                              View Profile
                            </Link>
                            <Button
                              size="sm"
                              variant="secondary"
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
                            >
                              {pendingActionId === `cancel-${req.requestId}`
                                ? "Cancelling..."
                                : "Cancel Request"}
                            </Button>
                          </>
                        }
                      />
                    ))}
                  </div>
                ))}

              {activeTab === "discover" &&
                (suggestions.length === 0 ? (
                  <EmptyStateCard
                    title="No new suggestions right now"
                    description="Try using the search bar above to find someone specific on Linkora."
                  />
                ) : filteredSuggestions.length === 0 ? (
                  <EmptyStateCard
                    title="No matching suggestions"
                    description={`No suggestions matched "${filterText}".`}
                    action={
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setFilterText("")}
                      >
                        Clear Filter
                      </Button>
                    }
                  />
                ) : (
                  <div className="flex flex-col gap-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                      {filteredSuggestions.map(({ user, mutualFriendsCount }) => (
                        <FriendCard
                          key={user.id}
                          user={user}
                          meta={
                            mutualFriendsCount > 0
                              ? `${mutualFriendsCount} mutual ${
                                  mutualFriendsCount === 1 ? "friend" : "friends"
                                }`
                              : undefined
                          }
                          actions={
                            <>
                              <Link
                                href={`/profile/${user.id}`}
                                className="lk-btn lk-btn-secondary h-8 px-3.5 text-xs"
                              >
                                View Profile
                              </Link>
                              <Button
                                size="sm"
                                variant="primary"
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
                              >
                                {pendingActionId === `add-${user.id}`
                                  ? "Sending..."
                                  : "Add Friend"}
                              </Button>
                            </>
                          }
                        />
                      ))}
                    </div>

                    {suggestionsPagination?.hasMore && (
                      <div className="flex justify-center pt-1">
                        <Button
                          variant="secondary"
                          size="md"
                          disabled={isLoadingMoreSuggestions}
                          onClick={handleLoadMoreSuggestions}
                        >
                          {isLoadingMoreSuggestions
                            ? "Loading more..."
                            : "Load More"}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          )}
        </section>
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
