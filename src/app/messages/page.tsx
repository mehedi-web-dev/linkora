"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { NewConversationModal } from "@/components/NewConversationModal";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { Badge, Button, Card, Input } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { ApiError, conversationsApi, messagesApi } from "@/lib/api";
import type {
  ChatMessage,
  Conversation,
  PostPagination,
  User,
} from "@/lib/auth-types";

const MESSAGES_LIMIT = 30;
const POLL_INTERVAL_MS = 4000;

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function getConversationDisplay(
  conv: Conversation,
  meId: string | null
): {
  title: string;
  otherUserId: string | null;
  avatarUser: Pick<User, "name" | "email" | "avatarUrl">;
} {
  if (conv.type === "group") {
    return {
      title: conv.name || "Group Chat",
      otherUserId: null,
      avatarUser: { name: conv.name || "Group", email: "", avatarUrl: "" },
    };
  }
  const other =
    conv.participants.find((p) => p.id !== meId) || conv.participants[0];
  return {
    title: other?.name || other?.email || "Direct Chat",
    otherUserId: other?.id || null,
    avatarUser: other || { name: "Direct", email: "", avatarUrl: "" },
  };
}

function ConversationListSkeleton() {
  return (
    <div className="space-y-1 p-3" aria-label="Loading conversations" aria-busy="true">
      {[0, 1, 2, 3, 4].map((idx) => (
        <div key={idx} className="flex items-center gap-3 rounded-xl p-2.5">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-muted" />
          <div className="flex-1 space-y-2">
            <div className="flex justify-between">
              <div className="h-3.5 w-24 animate-pulse rounded bg-surface-muted" />
              <div className="h-3 w-10 animate-pulse rounded bg-surface-muted" />
            </div>
            <div className="h-3 w-40 animate-pulse rounded bg-surface-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

function MessagesThreadSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-3 p-4" aria-label="Loading messages" aria-busy="true">
      <div className="flex justify-start">
        <div className="h-12 w-52 animate-pulse rounded-2xl bg-surface-muted" />
      </div>
      <div className="flex justify-end">
        <div className="h-14 w-60 animate-pulse rounded-2xl bg-surface-muted" />
      </div>
      <div className="flex justify-start">
        <div className="h-10 w-44 animate-pulse rounded-2xl bg-surface-muted" />
      </div>
    </div>
  );
}

function MessagesContent() {
  const { user } = useAuth();
  const meId = user?.id || null;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoadingConvs, setIsLoadingConvs] = useState(true);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [msgPagination, setMsgPagination] = useState<PostPagination | null>(
    null
  );
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isPollingConvsRef = useRef(false);
  const isPollingMessagesRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const isNearBottom = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 100;
  }, []);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const loadConversations = useCallback(async () => {
    const res = await conversationsApi.list();
    setConversations(res.conversations);
    return res.conversations;
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const res = await conversationsApi.list();
        if (!active) return;
        setConversations(res.conversations);

        const params = new URLSearchParams(window.location.search);
        const requestedConv = params.get("conversation");
        if (
          requestedConv &&
          res.conversations.some((c) => c.id === requestedConv)
        ) {
          setSelectedId(requestedConv);
          const msgRes = await conversationsApi.getMessages(
            requestedConv,
            1,
            MESSAGES_LIMIT,
            "newest"
          );
          if (!active) return;
          setMessages([...msgRes.messages].reverse());
          setMsgPagination(msgRes.pagination);
          await conversationsApi.markRead(requestedConv);
          if (!active) return;
          setConversations((prev) =>
            prev.map((c) =>
              c.id === requestedConv ? { ...c, unreadCount: 0 } : c
            )
          );
          setTimeout(scrollToBottom, 50);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load conversations."
          );
        }
      } finally {
        if (active) {
          setIsLoadingConvs(false);
        }
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [scrollToBottom]);

  // Periodic background polling for conversation list & active conversation messages
  useEffect(() => {
    if (isLoadingConvs) return;

    let cancelled = false;

    async function pollUpdates() {
      if (cancelled || document.visibilityState === "hidden") return;

      if (!isPollingConvsRef.current) {
        isPollingConvsRef.current = true;
        try {
          const convRes = await conversationsApi.list();
          if (!cancelled) {
            setConversations(convRes.conversations);
          }
        } catch {
          // Handle transient network errors silently during background poll
        } finally {
          isPollingConvsRef.current = false;
        }
      }

      const activeConvId = selectedIdRef.current;
      if (activeConvId && !isPollingMessagesRef.current) {
        isPollingMessagesRef.current = true;
        try {
          const msgRes = await conversationsApi.getMessages(
            activeConvId,
            1,
            MESSAGES_LIMIT,
            "newest"
          );
          if (cancelled || selectedIdRef.current !== activeConvId) return;

          const latestChronological = [...msgRes.messages].reverse();
          const shouldScroll = isNearBottom();
          let addedNew = false;

          setMessages((prev) => {
            const latestById = new Map(
              latestChronological.map((m) => [m.id, m])
            );
            const existingIds = new Set(prev.map((m) => m.id));

            const updatedExisting = prev.map((m) => latestById.get(m.id) || m);
            const brandNew = latestChronological.filter(
              (m) => !existingIds.has(m.id)
            );
            if (brandNew.length > 0) {
              addedNew = true;
            }
            return brandNew.length > 0
              ? [...updatedExisting, ...brandNew]
              : updatedExisting;
          });

          if (addedNew && shouldScroll) {
            setTimeout(scrollToBottom, 50);
          }

          const hasUnreadIncoming = latestChronological.some(
            (m) =>
              m.senderId !== meId &&
              !(meId && Array.isArray(m.readBy) && m.readBy.includes(meId))
          );

          if (hasUnreadIncoming) {
            await conversationsApi.markRead(activeConvId);
            if (!cancelled) {
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === activeConvId ? { ...c, unreadCount: 0 } : c
                )
              );
            }
          }
        } catch {
          // Handle transient network errors silently during background poll
        } finally {
          isPollingMessagesRef.current = false;
        }
      }
    }

    const intervalId = setInterval(pollUpdates, POLL_INTERVAL_MS);

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        pollUpdates();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isLoadingConvs, meId, isNearBottom, scrollToBottom]);

  const openConversation = useCallback(
    async (convId: string) => {
      setSelectedId(convId);
      setIsLoadingMessages(true);
      setError(null);
      setReplyingTo(null);
      setEditingMsgId(null);
      setConfirmDeleteId(null);

      try {
        const res = await conversationsApi.getMessages(
          convId,
          1,
          MESSAGES_LIMIT,
          "newest"
        );
        setMessages([...res.messages].reverse());
        setMsgPagination(res.pagination);

        await conversationsApi.markRead(convId);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
        );
        setTimeout(scrollToBottom, 50);
      } catch (err) {
        setError(
          err instanceof ApiError ? err.message : "Failed to load messages."
        );
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [scrollToBottom]
  );

  async function handleLoadOlder() {
    if (!selectedId || !msgPagination?.hasMore || isLoadingOlder) return;
    setIsLoadingOlder(true);
    setError(null);
    try {
      const res = await conversationsApi.getMessages(
        selectedId,
        msgPagination.page + 1,
        MESSAGES_LIMIT,
        "newest"
      );
      const olderChronological = [...res.messages].reverse();
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = olderChronological.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setMsgPagination(res.pagination);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load older messages."
      );
    } finally {
      setIsLoadingOlder(false);
    }
  }

  async function handleSend() {
    if (!selectedId || isSending) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    setIsSending(true);
    setError(null);
    try {
      const { message } = await conversationsApi.sendMessage(
        selectedId,
        trimmed,
        replyingTo?.id || null
      );
      setMessages((prev) =>
        prev.some((m) => m.id === message.id) ? prev : [...prev, message]
      );
      setDraft("");
      setReplyingTo(null);
      await loadConversations();
      setTimeout(scrollToBottom, 50);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to send message."
      );
    } finally {
      setIsSending(false);
    }
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  async function handleSaveEdit(msgId: string) {
    const trimmed = editText.trim();
    if (!trimmed) {
      setError("Message content cannot be empty.");
      return;
    }
    setIsSavingEdit(true);
    setError(null);
    try {
      const { message: updated } = await messagesApi.update(msgId, trimmed);
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? updated : m))
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.lastMessage?.messageId === msgId
            ? {
                ...c,
                lastMessage: {
                  ...c.lastMessage,
                  content: updated.content,
                },
              }
            : c
        )
      );
      setEditingMsgId(null);
      await loadConversations();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update message."
      );
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleDeleteMessage(msgId: string) {
    setDeletingId(msgId);
    setError(null);
    try {
      await messagesApi.remove(msgId);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      setConfirmDeleteId(null);
      await loadConversations();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete message."
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function handleConversationCreated(conv: Conversation) {
    setIsNewModalOpen(false);
    await loadConversations();
    await openConversation(conv.id);
  }

  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => {
      const { title } = getConversationDisplay(conv, meId);
      const lastText = conv.lastMessage?.content || "";
      const participantMatch = conv.participants.some(
        (p) =>
          p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)
      );
      return (
        title.toLowerCase().includes(q) ||
        lastText.toLowerCase().includes(q) ||
        participantMatch
      );
    });
  }, [conversations, searchQuery, meId]);

  const activeConversation =
    conversations.find((c) => c.id === selectedId) || null;
  const activeDisplay = activeConversation
    ? getConversationDisplay(activeConversation, meId)
    : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background font-sans">
      <Navbar />

      <main className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 gap-4 p-3 sm:p-6">
        {/* Conversation List Panel */}
        <aside
          aria-label="Conversations"
          className={`${
            selectedId ? "hidden md:flex" : "flex"
          } min-w-0 w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm md:w-80 md:shrink-0 lg:w-96`}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-foreground">
                Messages
              </h1>
              {totalUnread > 0 && (
                <Badge tone="success">{totalUnread} unread</Badge>
              )}
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={() => setIsNewModalOpen(true)}
            >
              + New
            </Button>
          </div>

          <div className="border-b border-border p-3">
            <div className="relative flex items-center gap-2">
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search conversations"
                className="h-9 text-xs"
              />
              {searchQuery && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear conversation search"
                  className="shrink-0"
                >
                  Clear
                </Button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {isLoadingConvs ? (
              <ConversationListSkeleton />
            ) : filteredConversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface-muted text-muted">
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
                      d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z"
                    />
                  </svg>
                </div>
                <p className="mt-3 text-xs font-semibold text-foreground">
                  {searchQuery.trim()
                    ? "No matching conversations"
                    : "No conversations yet"}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  {searchQuery.trim()
                    ? "Try a different name or keyword."
                    : "Start a new direct or group chat."}
                </p>
                {!searchQuery.trim() && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setIsNewModalOpen(true)}
                    className="mt-3"
                  >
                    Start Chat
                  </Button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-border p-1.5">
                {filteredConversations.map((conv) => {
                  const { title, avatarUser } = getConversationDisplay(
                    conv,
                    meId
                  );
                  const isActive = conv.id === selectedId;
                  const hasUnread = conv.unreadCount > 0;

                  return (
                    <li key={conv.id}>
                      <button
                        type="button"
                        onClick={() => openConversation(conv.id)}
                        aria-current={isActive ? "true" : undefined}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                          isActive
                            ? "bg-surface-muted text-foreground"
                            : "hover:bg-surface-muted/60"
                        }`}
                      >
                        <div className="relative shrink-0">
                          <UserAvatar user={avatarUser} size="sm" />
                          {hasUnread && (
                            <span
                              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-emerald-500"
                              aria-hidden="true"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p
                              className={`truncate text-xs ${
                                hasUnread
                                  ? "font-bold text-foreground"
                                  : "font-semibold text-foreground"
                              }`}
                            >
                              {title}
                            </p>
                            {conv.lastMessage && (
                              <span className="shrink-0 text-[10px] text-muted">
                                {formatShortTime(conv.lastMessage.createdAt)}
                              </span>
                            )}
                          </div>

                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p
                              className={`truncate text-[11px] ${
                                hasUnread
                                  ? "font-medium text-foreground"
                                  : "text-muted"
                              }`}
                            >
                              {conv.lastMessage?.content || "No messages yet"}
                            </p>
                            {hasUnread && (
                              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[10px] font-semibold text-white">
                                {conv.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Active Chat Panel */}
        <Card
          className={`${
            selectedId ? "flex" : "hidden md:flex"
          } min-w-0 flex-1 flex-col overflow-hidden`}
        >
          {!activeConversation || !activeDisplay ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-surface-muted text-muted">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  className="h-6 w-6"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"
                  />
                </svg>
              </div>
              <h2 className="mt-4 text-sm font-semibold text-foreground">
                Select a conversation
              </h2>
              <p className="mt-1 max-w-xs text-xs text-muted">
                Choose an existing chat on the left or start a new conversation.
              </p>
              <Button
                size="sm"
                variant="primary"
                onClick={() => setIsNewModalOpen(true)}
                className="mt-4"
              >
                + New Conversation
              </Button>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedId(null)}
                    aria-label="Back to conversation list"
                    className="md:hidden"
                  >
                    ← Back
                  </Button>
                  <UserAvatar user={activeDisplay.avatarUser} size="sm" />
                  <div className="min-w-0">
                    {activeDisplay.otherUserId ? (
                      <Link
                        href={`/profile/${activeDisplay.otherUserId}`}
                        className="block truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                      >
                        {activeDisplay.title}
                      </Link>
                    ) : (
                      <h2 className="truncate text-sm font-semibold text-foreground">
                        {activeDisplay.title}
                      </h2>
                    )}
                    <p className="text-[11px] text-muted">
                      {activeConversation.type === "group"
                        ? `${activeConversation.participants.length} participants`
                        : "Direct message"}
                    </p>
                  </div>
                </div>

                {activeDisplay.otherUserId && (
                  <Link
                    href={`/profile/${activeDisplay.otherUserId}`}
                    className="lk-btn lk-btn-secondary hidden h-8 px-3 text-xs sm:inline-flex"
                  >
                    View Profile
                  </Link>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 border-b border-border bg-red-50 px-4 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300"
                >
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Messages Thread */}
              {isLoadingMessages ? (
                <MessagesThreadSkeleton />
              ) : (
                <div
                  ref={messagesContainerRef}
                  className="flex flex-1 flex-col gap-3 overflow-y-auto p-4"
                >
                  {msgPagination?.hasMore && (
                    <div className="flex justify-center pb-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isLoadingOlder}
                        onClick={handleLoadOlder}
                      >
                        {isLoadingOlder
                          ? "Loading older..."
                          : "Load older messages"}
                      </Button>
                    </div>
                  )}

                  {messages.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                      <p className="text-sm font-medium text-foreground">
                        No messages yet
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Send the first message to start the conversation.
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = Boolean(meId && msg.senderId === meId);
                      const senderName =
                        msg.sender?.name ||
                        msg.sender?.email?.split("@")[0] ||
                        "User";
                      const isEditing = editingMsgId === msg.id;

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            isMine ? "items-end" : "items-start"
                          }`}
                        >
                          <div
                            className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-sm sm:max-w-[70%] ${
                              isMine
                                ? "rounded-br-sm bg-accent text-accent-foreground"
                                : "rounded-bl-sm border border-border bg-surface-muted text-foreground"
                            }`}
                          >
                            {!isMine && activeConversation.type === "group" && (
                              <p className="mb-1 text-[11px] font-semibold opacity-75">
                                {senderName}
                              </p>
                            )}

                            {msg.replyTo && (
                              <div
                                className={`mb-2 rounded-lg border-l-2 px-2.5 py-1 text-[11px] ${
                                  isMine
                                    ? "border-accent-foreground/50 bg-accent-foreground/10"
                                    : "border-border-strong bg-surface/70"
                                }`}
                              >
                                <p className="line-clamp-2 opacity-85">
                                  {msg.replyTo.content}
                                </p>
                              </div>
                            )}

                            {isEditing ? (
                              <div className="flex flex-col gap-2">
                                <input
                                  type="text"
                                  value={editText}
                                  onChange={(e) => setEditText(e.target.value)}
                                  disabled={isSavingEdit}
                                  aria-label="Edit message"
                                  className="rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs text-foreground outline-none"
                                />
                                <div className="flex gap-2 text-[11px]">
                                  <button
                                    type="button"
                                    disabled={isSavingEdit}
                                    onClick={() => handleSaveEdit(msg.id)}
                                    className="font-medium underline"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingMsgId(null)}
                                    className="opacity-75"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <p className="whitespace-pre-wrap break-words text-xs leading-5 sm:text-sm">
                                {msg.content}
                              </p>
                            )}

                            <div
                              className={`mt-1 flex items-center gap-1.5 text-[10px] ${
                                isMine ? "opacity-75" : "text-muted"
                              }`}
                            >
                              <span>{formatShortTime(msg.createdAt)}</span>
                              {msg.isEdited && <span>· Edited</span>}
                              {isMine && (
                                <span className="capitalize">
                                  · {msg.status}
                                </span>
                              )}
                            </div>
                          </div>

                          {!isEditing && (
                            <div className="mt-1 flex items-center gap-2.5 px-1 text-[11px] text-muted">
                              <button
                                type="button"
                                onClick={() => setReplyingTo(msg)}
                                className="hover:text-foreground"
                              >
                                Reply
                              </button>
                              {isMine && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsgId(msg.id);
                                      setEditText(msg.content);
                                      setConfirmDeleteId(null);
                                    }}
                                    className="hover:text-foreground"
                                  >
                                    Edit
                                  </button>
                                  {confirmDeleteId === msg.id ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={deletingId === msg.id}
                                        onClick={() =>
                                          handleDeleteMessage(msg.id)
                                        }
                                        className="font-medium text-danger hover:underline"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="hover:text-foreground"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(msg.id)}
                                      className="text-danger hover:underline"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}

              {/* Composer */}
              <div className="border-t border-border bg-surface p-3 sm:p-4">
                {replyingTo && (
                  <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted px-3 py-1.5 text-xs">
                    <p className="truncate text-muted">
                      <span className="font-medium text-foreground">
                        Replying to:
                      </span>{" "}
                      {replyingTo.content}
                    </p>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      aria-label="Cancel reply"
                      className="text-[11px] font-medium text-muted hover:text-foreground"
                    >
                      ✕
                    </button>
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <textarea
                    rows={1}
                    maxLength={2000}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Write a message... (Enter to send, Shift+Enter for new line)"
                    disabled={isSending}
                    aria-label="Message input"
                    className="lk-textarea max-h-32 min-h-10 flex-1 resize-y rounded-2xl bg-surface-muted/70 py-2.5 focus:bg-surface"
                  />
                  <Button
                    size="md"
                    variant="primary"
                    onClick={handleSend}
                    disabled={isSending || !draft.trim()}
                    className="shrink-0"
                  >
                    {isSending ? "Sending..." : "Send"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </main>

      {isNewModalOpen && (
        <NewConversationModal
          onConversationReady={handleConversationCreated}
          onClose={() => setIsNewModalOpen(false)}
        />
      )}
    </div>
  );
}

export default function MessagesPage() {
  return (
    <ProtectedRoute>
      <MessagesContent />
    </ProtectedRoute>
  );
}
