"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Navbar } from "@/components/Navbar";
import { NewConversationModal } from "@/components/NewConversationModal";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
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
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function getConversationDisplay(
  conv: Conversation,
  meId: string | null
): { title: string; avatarUser: Pick<User, "name" | "email" | "avatarUrl"> } {
  if (conv.type === "group") {
    return {
      title: conv.name || "Group Chat",
      avatarUser: { name: conv.name || "Group", email: "", avatarUrl: "" },
    };
  }
  const other =
    conv.participants.find((p) => p.id !== meId) || conv.participants[0];
  return {
    title: other?.name || other?.email || "Direct Chat",
    avatarUser: other || { name: "Direct", email: "", avatarUrl: "" },
  };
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

      // 1. Refresh conversations list & unread counts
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

      // 2. Refresh active conversation's latest messages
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

            // Update existing messages in place (status, edits, replies)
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

          // Automatically mark incoming unread messages as read while open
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
        // API returns newest first; reverse for chronological chat display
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
      setMessages((prev) => [...prev, message]);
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
    <div className="flex h-screen flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 gap-4 p-4 sm:p-6">
        {/* Conversation Sidebar */}
        <aside
          className={`${
            selectedId ? "hidden md:flex" : "flex"
          } w-full flex-col overflow-hidden rounded-2xl border border-black/[.08] bg-white shadow-sm md:w-80 md:shrink-0 dark:border-white/[.145] dark:bg-zinc-950`}
        >
          <div className="flex items-center justify-between border-b border-black/[.06] px-4 py-3.5 dark:border-white/[.08]">
            <h1 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
              Messages
            </h1>
            <button
              type="button"
              onClick={() => setIsNewModalOpen(true)}
              className="flex h-8 items-center justify-center rounded-full bg-foreground px-3.5 text-xs font-medium text-background transition-colors hover:bg-[#383838] dark:hover:bg-[#ccc]"
            >
              + New
            </button>
          </div>

          <div className="border-b border-black/[.06] p-3 dark:border-white/[.08]">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search conversations..."
              className="h-9 w-full rounded-full border border-black/[.12] bg-zinc-50 px-3.5 text-xs text-zinc-950 outline-none focus:border-zinc-950 focus:bg-white dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          </div>

          <div className="flex-1 overflow-y-auto">
            {isLoadingConvs ? (
              <p className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                Loading conversations...
              </p>
            ) : filteredConversations.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  No conversations yet
                </p>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Start a new direct or group chat.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-black/[.05] dark:divide-white/[.06]">
                {filteredConversations.map((conv) => {
                  const { title, avatarUser } = getConversationDisplay(
                    conv,
                    meId
                  );
                  const isActive = conv.id === selectedId;
                  return (
                    <li key={conv.id}>
                      <button
                        type="button"
                        onClick={() => openConversation(conv.id)}
                        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[.03] dark:hover:bg-white/[.04] ${
                          isActive
                            ? "bg-zinc-100 dark:bg-zinc-900"
                            : ""
                        }`}
                      >
                        <UserAvatar user={avatarUser} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                              {title}
                            </p>
                            {conv.lastMessage && (
                              <span className="shrink-0 text-[10px] text-zinc-500 dark:text-zinc-400">
                                {formatShortTime(conv.lastMessage.createdAt)}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                              {conv.lastMessage?.content || "No messages yet"}
                            </p>
                            {conv.unreadCount > 0 && (
                              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-semibold text-white">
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

        {/* Chat Window */}
        <section
          className={`${
            selectedId ? "flex" : "hidden md:flex"
          } min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-black/[.08] bg-white shadow-sm dark:border-white/[.145] dark:bg-zinc-950`}
        >
          {!activeConversation || !activeDisplay ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Select a conversation
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Choose an existing chat on the left or start a new one.
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="flex items-center justify-between gap-3 border-b border-black/[.06] px-4 py-3 dark:border-white/[.08]">
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="rounded-full border border-black/[.08] px-2.5 py-1 text-xs font-medium text-zinc-700 md:hidden dark:border-white/[.145] dark:text-zinc-300"
                  >
                    ← Back
                  </button>
                  <UserAvatar user={activeDisplay.avatarUser} size="sm" />
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      {activeDisplay.title}
                    </h2>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {activeConversation.type === "group"
                        ? `${activeConversation.participants.length} participants`
                        : "Direct message"}
                    </p>
                  </div>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="border-b border-black/[.06] bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-white/[.08] dark:bg-red-950/40 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              {/* Messages List */}
              <div
                ref={messagesContainerRef}
                className="flex flex-1 flex-col gap-3 overflow-y-auto p-4"
              >
                {msgPagination?.hasMore && (
                  <div className="flex justify-center pb-2">
                    <button
                      type="button"
                      disabled={isLoadingOlder}
                      onClick={handleLoadOlder}
                      className="rounded-full border border-black/[.08] px-4 py-1 text-xs font-medium text-zinc-700 hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
                    >
                      {isLoadingOlder
                        ? "Loading older..."
                        : "Load older messages"}
                    </button>
                  </div>
                )}

                {isLoadingMessages ? (
                  <p className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    Loading messages...
                  </p>
                ) : messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    No messages yet. Say hello!
                  </p>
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
                          className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm sm:max-w-[70%] ${
                            isMine
                              ? "bg-foreground text-background"
                              : "border border-black/[.06] bg-zinc-100 text-zinc-900 dark:border-white/[.08] dark:bg-zinc-900 dark:text-zinc-100"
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
                                  ? "border-background/50 bg-background/10"
                                  : "border-zinc-400 bg-black/[.04] dark:border-zinc-600 dark:bg-white/[.06]"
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
                                className="rounded-lg border border-black/20 bg-white px-2.5 py-1 text-xs text-zinc-950 outline-none dark:bg-zinc-950 dark:text-zinc-50"
                              />
                              <div className="flex gap-2 text-[11px]">
                                <button
                                  type="button"
                                  disabled={isSavingEdit}
                                  onClick={() => handleSaveEdit(msg.id)}
                                  className="underline"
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
                            className={`mt-1 flex items-center gap-2 text-[10px] ${
                              isMine
                                ? "opacity-75"
                                : "text-zinc-500 dark:text-zinc-400"
                            }`}
                          >
                            <span>{formatShortTime(msg.createdAt)}</span>
                            {msg.isEdited && <span>· Edited</span>}
                            {isMine && (
                              <span className="capitalize">· {msg.status}</span>
                            )}
                          </div>
                        </div>

                        {!isEditing && (
                          <div className="mt-1 flex items-center gap-2.5 px-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                            <button
                              type="button"
                              onClick={() => setReplyingTo(msg)}
                              className="hover:text-zinc-900 dark:hover:text-zinc-200"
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
                                  className="hover:text-zinc-900 dark:hover:text-zinc-200"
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
                                      className="text-red-600 hover:underline dark:text-red-400"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(msg.id)}
                                    className="text-red-600 hover:underline dark:text-red-400"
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

              {/* Composer */}
              <div className="border-t border-black/[.06] p-3 dark:border-white/[.08]">
                {replyingTo && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-black/[.06] bg-zinc-50 px-3 py-1.5 text-xs dark:border-white/[.08] dark:bg-zinc-900">
                    <p className="truncate text-zinc-600 dark:text-zinc-300">
                      Replying to: {replyingTo.content}
                    </p>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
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
                    className="max-h-32 min-h-10 flex-1 resize-y rounded-2xl border border-black/[.12] bg-zinc-50 px-4 py-2.5 text-sm text-zinc-950 outline-none focus:border-zinc-950 focus:bg-white disabled:opacity-60 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
                  />
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={isSending || !draft.trim()}
                    className="flex h-10 shrink-0 items-center justify-center rounded-full bg-foreground px-5 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
                  >
                    {isSending ? "Sending..." : "Send"}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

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
