"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { GroupEditModal } from "@/components/GroupEditModal";
import { Navbar } from "@/components/Navbar";
import { ProtectedRoute } from "@/components/RouteGuards";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { ApiError, groupsApi } from "@/lib/api";
import type {
  Group,
  GroupJoinRequest,
  GroupMember,
  GroupRole,
} from "@/lib/auth-types";

const ROLE_RANK: Record<GroupRole, number> = {
  owner: 4,
  admin: 3,
  moderator: 2,
  member: 1,
};

function GroupDetailsContent() {
  const params = useParams<{ id: string }>();
  const groupId = params?.id;
  const router = useRouter();
  const { user } = useAuth();

  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [requests, setRequests] = useState<GroupJoinRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadGroupData = useCallback(async () => {
    if (!groupId) return;
    const { group: g } = await groupsApi.getById(groupId);
    setGroup(g);

    const canViewMembers =
      g.privacy === "public" || g.membershipStatus === "accepted";
    const canManageRequests =
      g.membershipStatus === "accepted" &&
      g.myRole !== null &&
      ["owner", "admin", "moderator"].includes(g.myRole);

    const [membersRes, requestsRes] = await Promise.all([
      canViewMembers ? groupsApi.getMembers(groupId) : Promise.resolve(null),
      canManageRequests ? groupsApi.getRequests(groupId) : Promise.resolve(null),
    ]);

    setMembers(membersRes ? membersRes.members : []);
    setRequests(requestsRes ? requestsRes.requests : []);
  }, [groupId]);

  useEffect(() => {
    if (!groupId) return;
    let active = true;

    async function fetchInitial() {
      try {
        const { group: g } = await groupsApi.getById(groupId);
        if (!active) return;
        setGroup(g);

        const canViewMembers =
          g.privacy === "public" || g.membershipStatus === "accepted";
        const canManageRequests =
          g.membershipStatus === "accepted" &&
          g.myRole !== null &&
          ["owner", "admin", "moderator"].includes(g.myRole);

        const [membersRes, requestsRes] = await Promise.all([
          canViewMembers
            ? groupsApi.getMembers(groupId)
            : Promise.resolve(null),
          canManageRequests
            ? groupsApi.getRequests(groupId)
            : Promise.resolve(null),
        ]);

        if (!active) return;
        setMembers(membersRes ? membersRes.members : []);
        setRequests(requestsRes ? requestsRes.requests : []);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load group."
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
  }, [groupId]);

  async function runAction(
    key: string,
    fn: () => Promise<string | void>
  ) {
    setPendingActionKey(key);
    setError(null);
    setStatusMessage(null);
    try {
      const msg = await fn();
      if (msg) setStatusMessage(msg);
      await loadGroupData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setPendingActionKey(null);
    }
  }

  async function handleDeleteGroup() {
    if (!group) return;
    setPendingActionKey("delete-group");
    setError(null);
    try {
      await groupsApi.remove(group.id);
      router.replace("/groups");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete group."
      );
      setPendingActionKey(null);
    }
  }

  const myRole = group?.myRole || null;
  const canEditGroup = Boolean(
    group?.membershipStatus === "accepted" &&
      myRole &&
      ["owner", "admin"].includes(myRole)
  );
  const canManageRequests = Boolean(
    group?.membershipStatus === "accepted" &&
      myRole &&
      ["owner", "admin", "moderator"].includes(myRole)
  );

  const primaryBtn =
    "flex h-9 items-center justify-center rounded-full bg-foreground px-4 text-xs font-medium text-background transition-colors hover:bg-[#383838] disabled:opacity-60 dark:hover:bg-[#ccc]";
  const secondaryBtn =
    "flex h-9 items-center justify-center rounded-full border border-black/[.08] px-4 text-xs font-medium text-zinc-900 transition-colors hover:bg-black/[.04] disabled:opacity-60 dark:border-white/[.145] dark:text-zinc-100 dark:hover:bg-[#1a1a1a]";

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 font-sans dark:bg-black">
      <Navbar />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
        <div>
          <Link
            href="/groups"
            className="text-xs font-medium text-zinc-600 underline-offset-4 hover:underline dark:text-zinc-400"
          >
            ← Back to Groups
          </Link>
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
          <div className="flex items-center justify-center rounded-2xl border border-black/[.08] bg-white py-20 dark:border-white/[.145] dark:bg-zinc-950">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Loading group...
            </p>
          </div>
        ) : !group ? (
          <div className="rounded-2xl border border-black/[.08] bg-white p-8 text-sm text-zinc-600 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-400">
            Group not found.
          </div>
        ) : (
          <>
            {/* Group Header Card */}
            <article className="overflow-hidden rounded-2xl border border-black/[.08] bg-white shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
              <div className="relative h-36 w-full bg-gradient-to-r from-zinc-200 via-zinc-100 to-zinc-300 sm:h-48 dark:from-zinc-900 dark:via-zinc-800 dark:to-zinc-900">
                {Boolean(group.cover) && !coverFailed && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={group.cover}
                    alt={`${group.name} cover`}
                    onError={() => setCoverFailed(true)}
                    className="h-full w-full object-cover"
                  />
                )}
              </div>

              <div className="px-6 pb-6">
                <div className="relative -mt-10 mb-4 flex flex-col gap-4 sm:-mt-12 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-zinc-900 text-lg font-semibold text-white shadow-sm sm:h-24 sm:w-24 dark:border-zinc-950 dark:bg-zinc-100 dark:text-zinc-950">
                    {Boolean(group.avatar) && !avatarFailed ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={group.avatar}
                        alt={group.name}
                        onError={() => setAvatarFailed(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{group.name.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {canEditGroup && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusMessage(null);
                          setIsEditOpen(true);
                        }}
                        className={secondaryBtn}
                      >
                        Edit group
                      </button>
                    )}

                    {group.membershipStatus === "none" ? (
                      <button
                        type="button"
                        disabled={pendingActionKey === "join"}
                        onClick={() =>
                          runAction("join", async () => {
                            const res = await groupsApi.join(group.id);
                            return res.message;
                          })
                        }
                        className={primaryBtn}
                      >
                        {pendingActionKey === "join"
                          ? "Submitting..."
                          : group.privacy === "public"
                          ? "Join group"
                          : "Request to join"}
                      </button>
                    ) : group.membershipStatus === "pending" ? (
                      <span className="rounded-full border border-amber-300 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                        Pending approval
                      </span>
                    ) : myRole === "owner" ? (
                      confirmDeleteGroup ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={pendingActionKey === "delete-group"}
                            onClick={handleDeleteGroup}
                            className="h-9 rounded-full bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                          >
                            {pendingActionKey === "delete-group"
                              ? "Deleting..."
                              : "Confirm delete"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteGroup(false)}
                            className={secondaryBtn}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGroup(true)}
                          className="flex h-9 items-center justify-center rounded-full border border-red-200 px-4 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          Delete group
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled={pendingActionKey === "leave"}
                        onClick={() =>
                          runAction("leave", async () => {
                            const res = await groupsApi.leave(group.id);
                            return res.message;
                          })
                        }
                        className={secondaryBtn}
                      >
                        {pendingActionKey === "leave"
                          ? "Leaving..."
                          : "Leave group"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    {group.name}
                  </h1>
                  <span className="rounded-full border border-black/[.08] px-2.5 py-0.5 text-xs font-medium capitalize text-zinc-600 dark:border-white/[.145] dark:text-zinc-400">
                    {group.privacy}
                  </span>
                  {myRole && (
                    <span className="rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs font-medium capitalize text-white dark:bg-zinc-100 dark:text-zinc-950">
                      {myRole}
                    </span>
                  )}
                </div>

                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {group.memberCount}{" "}
                  {group.memberCount === 1 ? "member" : "members"}
                  {group.creator
                    ? ` · Created by ${
                        group.creator.name || group.creator.email
                      }`
                    : ""}
                  {myRole === "owner"
                    ? " · Owners cannot leave; delete the group to close it."
                    : ""}
                </p>

                {group.description && (
                  <p className="mt-4 whitespace-pre-line text-sm leading-6 text-zinc-700 dark:text-zinc-300">
                    {group.description}
                  </p>
                )}
              </div>
            </article>

            {/* Pending Join Requests (Owner / Admin / Moderator) */}
            {canManageRequests && (
              <section className="flex flex-col gap-4 rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    Pending Join Requests ({requests.length})
                  </h2>
                </div>

                {requests.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    No pending membership requests.
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {requests.map((req) => {
                      const reqName =
                        req.user?.name || req.user?.email || req.userId;
                      return (
                        <div
                          key={req.requestId}
                          className="flex flex-col gap-3 rounded-xl border border-black/[.06] bg-zinc-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-white/[.08] dark:bg-zinc-900/50"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <UserAvatar
                              user={
                                req.user || {
                                  name: reqName,
                                  email: "",
                                  avatarUrl: "",
                                }
                              }
                              size="sm"
                            />
                            <div className="min-w-0">
                              <Link
                                href={`/profile/${req.userId}`}
                                className="block truncate text-sm font-semibold text-zinc-950 hover:underline dark:text-zinc-50"
                              >
                                {reqName}
                              </Link>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                Requested{" "}
                                {new Date(req.requestedAt).toLocaleDateString()}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={
                                pendingActionKey === `approve-${req.userId}`
                              }
                              onClick={() =>
                                runAction(
                                  `approve-${req.userId}`,
                                  async () => {
                                    const res =
                                      await groupsApi.approveRequest(
                                        group.id,
                                        req.userId
                                      );
                                    return res.message;
                                  }
                                )
                              }
                              className={primaryBtn}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={
                                pendingActionKey === `reject-${req.userId}`
                              }
                              onClick={() =>
                                runAction(
                                  `reject-${req.userId}`,
                                  async () => {
                                    const res = await groupsApi.rejectRequest(
                                      group.id,
                                      req.userId
                                    );
                                    return res.message;
                                  }
                                )
                              }
                              className={secondaryBtn}
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Members Section */}
            <section className="flex flex-col gap-4 rounded-2xl border border-black/[.08] bg-white p-6 shadow-sm dark:border-white/[.145] dark:bg-zinc-950">
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Members ({group.memberCount})
              </h2>

              {group.privacy === "private" &&
              group.membershipStatus !== "accepted" ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  This is a private group. Your membership must be approved to
                  view the member list.
                </p>
              ) : members.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No members found.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {members.map((member) => {
                    const memberName =
                      member.user?.name ||
                      member.user?.email ||
                      member.userId;
                    const isSelf = Boolean(user && user.id === member.userId);

                    const canChangeRole =
                      !isSelf &&
                      member.role !== "owner" &&
                      (myRole === "owner" ||
                        (myRole === "admin" && member.role !== "admin"));

                    const canRemoveMember =
                      !isSelf &&
                      member.role !== "owner" &&
                      myRole !== null &&
                      ["owner", "admin", "moderator"].includes(myRole) &&
                      ROLE_RANK[myRole] > ROLE_RANK[member.role];

                    return (
                      <div
                        key={member.userId}
                        className="flex flex-col gap-3 rounded-xl border border-black/[.06] bg-zinc-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-white/[.08] dark:bg-zinc-900/50"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <UserAvatar
                            user={
                              member.user || {
                                name: memberName,
                                email: "",
                                avatarUrl: "",
                              }
                            }
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/profile/${member.userId}`}
                                className="truncate text-sm font-semibold text-zinc-950 hover:underline dark:text-zinc-50"
                              >
                                {memberName}
                              </Link>
                              <span className="rounded-full border border-black/[.08] px-2 py-0.5 text-[11px] font-medium capitalize text-zinc-600 dark:border-white/[.145] dark:text-zinc-400">
                                {member.role}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">
                              Joined{" "}
                              {new Date(member.joinedAt).toLocaleDateString()}
                            </p>
                          </div>
                        </div>

                        {(canChangeRole || canRemoveMember) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {canChangeRole && (
                              <select
                                aria-label={`Role for ${memberName}`}
                                value={member.role}
                                disabled={
                                  pendingActionKey === `role-${member.userId}`
                                }
                                onChange={(e) => {
                                  const nextRole = e.target.value as Exclude<
                                    GroupRole,
                                    "owner"
                                  >;
                                  runAction(
                                    `role-${member.userId}`,
                                    async () => {
                                      const res =
                                        await groupsApi.updateMemberRole(
                                          group.id,
                                          member.userId,
                                          nextRole
                                        );
                                      return res.message;
                                    }
                                  );
                                }}
                                className="h-9 rounded-full border border-black/[.1] bg-white px-3 text-xs font-medium text-zinc-800 outline-none dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-200"
                              >
                                {myRole === "owner" && (
                                  <option value="admin">Admin</option>
                                )}
                                <option value="moderator">Moderator</option>
                                <option value="member">Member</option>
                              </select>
                            )}

                            {canRemoveMember && (
                              <button
                                type="button"
                                disabled={
                                  pendingActionKey ===
                                  `remove-${member.userId}`
                                }
                                onClick={() =>
                                  runAction(
                                    `remove-${member.userId}`,
                                    async () => {
                                      const res =
                                        await groupsApi.removeMember(
                                          group.id,
                                          member.userId
                                        );
                                      return res.message;
                                    }
                                  )
                                }
                                className="h-9 rounded-full border border-red-200 px-3.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {isEditOpen && group && (
        <GroupEditModal
          group={group}
          onUpdated={async (updated) => {
            setIsEditOpen(false);
            setCoverFailed(false);
            setAvatarFailed(false);
            setGroup(updated);
            setStatusMessage("Group settings updated.");
            try {
              await loadGroupData();
            } catch {
              // Keep optimistic updated group
            }
          }}
          onClose={() => setIsEditOpen(false)}
        />
      )}
    </div>
  );
}

export default function GroupDetailsPage() {
  return (
    <ProtectedRoute>
      <GroupDetailsContent />
    </ProtectedRoute>
  );
}
