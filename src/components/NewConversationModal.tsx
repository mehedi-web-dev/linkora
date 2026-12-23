"use client";

import { useEffect, useState, type FormEvent } from "react";
import { UserAvatar } from "@/components/UserAvatar";
import { ApiError, conversationsApi, friendsApi } from "@/lib/api";
import type { Conversation, ConversationType, User } from "@/lib/auth-types";

interface NewConversationModalProps {
  onConversationReady: (conversation: Conversation) => void;
  onClose: () => void;
}

export function NewConversationModal({
  onConversationReady,
  onClose,
}: NewConversationModalProps) {
  const [chatType, setChatType] = useState<ConversationType>("direct");
  const [groupName, setGroupName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [candidates, setCandidates] = useState<User[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadFriends() {
      try {
        const overview = await friendsApi.getOverview();
        if (active) {
          setCandidates(overview.friends.map((f) => f.user));
        }
      } catch {
        // User can still search
      } finally {
        if (active) {
          setIsLoadingUsers(false);
        }
      }
    }

    loadFriends();
    return () => {
      active = false;
    };
  }, []);

  async function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    setIsLoadingUsers(true);
    setError(null);
    try {
      const res = await friendsApi.searchUsers(trimmed);
      setCandidates(res.users.map((item) => item.user));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "User search failed.");
    } finally {
      setIsLoadingUsers(false);
    }
  }

  function toggleUserSelection(userId: string) {
    if (chatType === "direct") {
      setSelectedIds([userId]);
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  }

  async function handleCreate() {
    setError(null);

    if (chatType === "direct") {
      if (selectedIds.length !== 1) {
        setError("Select a user to start a direct conversation.");
        return;
      }
    } else {
      const trimmedName = groupName.trim();
      if (trimmedName.length < 2) {
        setError("Group chat name must be at least 2 characters.");
        return;
      }
      if (selectedIds.length === 0) {
        setError("Select at least one participant for the group chat.");
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const res =
        chatType === "direct"
          ? await conversationsApi.create({
              type: "direct",
              participantId: selectedIds[0],
            })
          : await conversationsApi.create({
              type: "group",
              name: groupName.trim(),
              participantIds: selectedIds,
            });

      onConversationReady(res.conversation);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to start conversation."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-chat-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-black/[.08] bg-white p-6 shadow-xl dark:border-white/[.145] dark:bg-zinc-950">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="new-chat-title"
              className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            >
              New Conversation
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Start a 1:1 direct message or a group chat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full border border-black/[.08] px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-400 dark:hover:bg-white/[.08]"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 flex gap-2">
          {(["direct", "group"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setChatType(mode);
                setSelectedIds([]);
                setError(null);
              }}
              className={`flex-1 rounded-full border py-1.5 text-xs font-medium transition-colors ${
                chatType === mode
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                  : "border-black/[.08] text-zinc-600 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300 dark:hover:bg-white/[.08]"
              }`}
            >
              {mode === "direct" ? "Direct Chat" : "Group Chat"}
            </button>
          ))}
        </div>

        {chatType === "group" && (
          <div className="mt-4 flex flex-col gap-1.5">
            <label
              htmlFor="new-chat-group-name"
              className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
            >
              Group Name
            </label>
            <input
              id="new-chat-group-name"
              type="text"
              maxLength={100}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Project Sync"
              className="h-10 rounded-xl border border-black/[.12] bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
            />
          </div>
        )}

        <form onSubmit={handleSearch} className="mt-4 flex gap-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search people by name or email..."
            className="h-9 flex-1 rounded-full border border-black/[.12] bg-white px-3.5 text-xs text-zinc-950 outline-none focus:border-zinc-950 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:focus:border-zinc-300"
          />
          <button
            type="submit"
            disabled={!searchQuery.trim()}
            className="h-9 rounded-full bg-foreground px-4 text-xs font-medium text-background disabled:opacity-60"
          >
            Find
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="mt-3 max-h-56 flex-1 overflow-y-auto rounded-xl border border-black/[.06] dark:border-white/[.08]">
          {isLoadingUsers ? (
            <p className="px-4 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Loading people...
            </p>
          ) : candidates.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No users found. Try searching by name or email.
            </p>
          ) : (
            <ul className="divide-y divide-black/[.05] dark:divide-white/[.06]">
              {candidates.map((person) => {
                const isSelected = selectedIds.includes(person.id);
                const label = person.name || person.email;
                return (
                  <li key={person.id}>
                    <button
                      type="button"
                      onClick={() => toggleUserSelection(person.id)}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-black/[.03] dark:hover:bg-white/[.04] ${
                        isSelected ? "bg-zinc-100 dark:bg-zinc-900" : ""
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <UserAvatar user={person} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                            {label}
                          </p>
                          <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                            {person.email}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`h-4 w-4 shrink-0 rounded-full border ${
                          isSelected
                            ? "border-zinc-900 bg-zinc-900 dark:border-zinc-100 dark:bg-zinc-100"
                            : "border-zinc-300 dark:border-zinc-700"
                        }`}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-9 rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-700 hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={isSubmitting || selectedIds.length === 0}
            className="h-9 rounded-full bg-foreground px-5 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]"
          >
            {isSubmitting
              ? "Starting..."
              : chatType === "direct"
              ? "Start chat"
              : "Create group chat"}
          </button>
        </div>
      </div>
    </div>
  );
}
