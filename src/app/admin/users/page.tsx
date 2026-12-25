"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAdminAuth } from "@/context/AdminAuthContext";
import { adminApi, ApiError } from "@/lib/api";
import type { PostPagination, User } from "@/lib/auth-types";
import { Badge, Button, Card, Input, Modal, Select } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";

function formatDate(isoDate?: string): string {
  if (!isoDate) return "—";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function AdminUsersPage() {
  const router = useRouter();
  const { admin: currentUser } = useAdminAuth();
  const isSuperAdmin = currentUser?.role === "super_admin";

  const [users, setUsers] = useState<User[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modals
  const [detailUser, setDetailUser] = useState<User | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [statusTarget, setStatusTarget] = useState<User | null>(null);
  const [suspendReason, setSuspendReason] = useState("");

  const [roleTarget, setRoleTarget] = useState<User | null>(null);
  const [nextRole, setNextRole] = useState<"user" | "admin">("user");

  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          router.replace("/admin/login");
          return null;
        }
        if (err.status === 403) {
          router.replace("/dashboard");
          return null;
        }
        return err.message;
      }
      return fallbackMessage;
    },
    [router]
  );

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getUsers({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        role: roleFilter || undefined,
        status: statusFilter || undefined,
      });
      setUsers(res.users);
      setPagination(res.pagination);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load users.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, roleFilter, statusFilter, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getUsers({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        role: roleFilter || undefined,
        status: statusFilter || undefined,
      })
      .then((res) => {
        if (!active) return;
        setUsers(res.users);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load users.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, appliedSearch, roleFilter, statusFilter, handleApiError]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleOpenDetails = async (target: User) => {
    setDetailUser(target);
    setDetailLoading(true);
    setActionError(null);
    try {
      const res = await adminApi.getUserById(target.id);
      setDetailUser(res.user);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load user details.");
      if (msg) setActionError(msg);
    } finally {
      setDetailLoading(false);
    }
  };

  const canModifyStatusOrDelete = (target: User) => {
    if (!currentUser) return false;
    if (target.id === currentUser.id) return false;
    const targetRole = target.role || "user";
    if (targetRole === "super_admin") return false;
    if (targetRole === "admin" && !isSuperAdmin) return false;
    return true;
  };

  const canModifyRole = (target: User) => {
    if (!isSuperAdmin || !currentUser) return false;
    if (target.id === currentUser.id) return false;
    return (target.role || "user") !== "super_admin";
  };

  const handleStatusAction = async () => {
    if (!statusTarget) return;
    setActionLoading(true);
    setActionError(null);
    try {
      if (statusTarget.status === "suspended") {
        await adminApi.reactivateUser(statusTarget.id);
        setFeedback(`Reactivated ${statusTarget.name || statusTarget.email}.`);
      } else {
        await adminApi.suspendUser(statusTarget.id, suspendReason.trim() || undefined);
        setFeedback(`Suspended ${statusTarget.name || statusTarget.email}.`);
      }
      setStatusTarget(null);
      setSuspendReason("");
      await loadUsers();
    } catch (err) {
      const msg = handleApiError(err, "Failed to update user status.");
      if (msg) setActionError(msg);
    } finally {
      setActionLoading(false);
    }
  };

  const handleRoleAction = async () => {
    if (!roleTarget) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await adminApi.updateUserRole(roleTarget.id, nextRole);
      setFeedback(
        `Updated ${roleTarget.name || roleTarget.email} role to ${nextRole}.`
      );
      setRoleTarget(null);
      await loadUsers();
    } catch (err) {
      const msg = handleApiError(err, "Failed to update user role.");
      if (msg) setActionError(msg);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteAction = async () => {
    if (!deleteTarget || deleteConfirmText !== "DELETE") return;
    setActionLoading(true);
    setActionError(null);
    try {
      await adminApi.deleteUser(deleteTarget.id);
      setFeedback(
        `Permanently deleted ${deleteTarget.name || deleteTarget.email}.`
      );
      setDeleteTarget(null);
      setDeleteConfirmText("");
      await loadUsers();
    } catch (err) {
      const msg = handleApiError(err, "Failed to delete user account.");
      if (msg) setActionError(msg);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            User Management
          </h1>
          <p className="mt-1 text-sm text-muted">
            Search, inspect, suspend, and manage Linkora accounts.
          </p>
        </div>
        <div className="text-xs font-medium text-muted">
          {pagination.total.toLocaleString()} total account(s)
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search and Filters */}
      <Card className="p-4">
        <form
          onSubmit={handleSearchSubmit}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="sm:col-span-2">
            <label htmlFor="admin-user-search" className="sr-only">
              Search users by name or email
            </label>
            <Input
              id="admin-user-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name or email..."
            />
          </div>

          <div>
            <label htmlFor="admin-role-filter" className="sr-only">
              Filter by role
            </label>
            <Select
              id="admin-role-filter"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All roles</option>
              <option value="user">User</option>
              <option value="admin">Admin</option>
              <option value="super_admin">Super Admin</option>
            </Select>
          </div>

          <div>
            <label htmlFor="admin-status-filter" className="sr-only">
              Filter by status
            </label>
            <Select
              id="admin-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" size="md" className="flex-1">
              Search
            </Button>
            {(appliedSearch || roleFilter || statusFilter) && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => {
                  setSearchInput("");
                  setAppliedSearch("");
                  setRoleFilter("");
                  setStatusFilter("");
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        </form>
      </Card>

      {/* Users List */}
      {loading ? (
        <Card className="p-6 space-y-4" aria-busy="true">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-12 animate-pulse rounded-lg bg-surface-muted"
            />
          ))}
        </Card>
      ) : error ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-danger">{error}</p>
          <Button onClick={loadUsers} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : users.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No matching users
          </h2>
          <p className="mt-1 text-sm text-muted">
            Try adjusting your search query or filters.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Joined</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((member) => {
                  const memberRole = member.role || "user";
                  const memberStatus = member.status || "active";
                  const canManage = canModifyStatusOrDelete(member);
                  const canRole = canModifyRole(member);

                  return (
                    <tr
                      key={member.id}
                      className="hover:bg-surface-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar
                            user={member}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">
                              {member.name || "Unnamed User"}
                            </p>
                            <p className="truncate text-xs text-muted">
                              {member.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            memberRole === "super_admin" ? "warning" : "neutral"
                          }
                        >
                          {memberRole}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            memberStatus === "suspended" ? "danger" : "success"
                          }
                        >
                          {memberStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {formatDate(member.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleOpenDetails(member)}
                          >
                            Details
                          </Button>
                          {canRole && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setActionError(null);
                                setRoleTarget(member);
                                setNextRole(
                                  memberRole === "admin" ? "user" : "admin"
                                );
                              }}
                            >
                              Role
                            </Button>
                          )}
                          {canManage && (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setActionError(null);
                                  setSuspendReason("");
                                  setStatusTarget(member);
                                }}
                              >
                                {memberStatus === "suspended"
                                  ? "Reactivate"
                                  : "Suspend"}
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  setActionError(null);
                                  setDeleteConfirmText("");
                                  setDeleteTarget(member);
                                }}
                              >
                                Delete
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="divide-y divide-border md:hidden">
            {users.map((member) => {
              const memberRole = member.role || "user";
              const memberStatus = member.status || "active";
              const canManage = canModifyStatusOrDelete(member);
              const canRole = canModifyRole(member);

              return (
                <div key={member.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar
                        user={member}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {member.name || "Unnamed User"}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {member.email}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        memberRole === "super_admin" ? "warning" : "neutral"
                      }
                    >
                      {memberRole}
                    </Badge>
                    <Badge
                      tone={memberStatus === "suspended" ? "danger" : "success"}
                    >
                      {memberStatus}
                    </Badge>
                    <span className="text-xs text-muted">
                      Joined {formatDate(member.createdAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenDetails(member)}
                    >
                      Details
                    </Button>
                    {canRole && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setActionError(null);
                          setRoleTarget(member);
                          setNextRole(
                            memberRole === "admin" ? "user" : "admin"
                          );
                        }}
                      >
                        Role
                      </Button>
                    )}
                    {canManage && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setActionError(null);
                            setSuspendReason("");
                            setStatusTarget(member);
                          }}
                        >
                          {memberStatus === "suspended"
                            ? "Reactivate"
                            : "Suspend"}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setActionError(null);
                            setDeleteConfirmText("");
                            setDeleteTarget(member);
                          }}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Pagination */}
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-muted">
            Page {pagination.page} of {pagination.totalPages}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!pagination.hasMore || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* User Details Modal */}
      {detailUser && (
        <Modal
          title="User Details"
          subtitle={detailUser.email}
          onClose={() => setDetailUser(null)}
        >
          {detailLoading ? (
            <div className="py-6 text-center text-sm text-muted">
              Loading account details...
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="flex items-center gap-3">
                <UserAvatar
                  user={detailUser}
                  size="md"
                />
                <div>
                  <p className="font-semibold text-foreground">
                    {detailUser.name || "Unnamed User"}
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    <Badge>{detailUser.role || "user"}</Badge>
                    <Badge
                      tone={
                        detailUser.status === "suspended" ? "danger" : "success"
                      }
                    >
                      {detailUser.status || "active"}
                    </Badge>
                  </div>
                </div>
              </div>

              <dl className="divide-y divide-border border-t border-border">
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">User ID</dt>
                  <dd className="font-mono text-xs text-foreground break-all">
                    {detailUser.id}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Headline</dt>
                  <dd className="text-right text-foreground">
                    {detailUser.headline || "—"}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Location</dt>
                  <dd className="text-right text-foreground">
                    {detailUser.location || "—"}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Joined</dt>
                  <dd className="text-right text-foreground">
                    {formatDate(detailUser.createdAt)}
                  </dd>
                </div>
              </dl>

              {detailUser.bio && (
                <div>
                  <p className="text-xs font-medium text-muted">Bio</p>
                  <p className="mt-1 text-sm text-foreground">{detailUser.bio}</p>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDetailUser(null)}
                >
                  Close
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Suspend / Reactivate Confirmation Modal */}
      {statusTarget && (
        <Modal
          title={
            statusTarget.status === "suspended"
              ? "Reactivate Account"
              : "Suspend Account"
          }
          subtitle={statusTarget.email}
          onClose={() => setStatusTarget(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-muted">
              {statusTarget.status === "suspended"
                ? `Restore active access for ${statusTarget.name || statusTarget.email}?`
                : `Suspending ${statusTarget.name || statusTarget.email} will block sign-in and token refresh immediately.`}
            </p>

            {statusTarget.status !== "suspended" && (
              <div>
                <label
                  htmlFor="suspend-reason"
                  className="block text-xs font-medium text-foreground mb-1.5"
                >
                  Reason (optional)
                </label>
                <Input
                  id="suspend-reason"
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="Policy violation, spam, etc."
                  maxLength={300}
                />
              </div>
            )}

            {actionError && (
              <p role="alert" className="text-xs text-danger">
                {actionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStatusTarget(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                variant={
                  statusTarget.status === "suspended" ? "primary" : "danger"
                }
                size="sm"
                onClick={handleStatusAction}
                disabled={actionLoading}
              >
                {actionLoading
                  ? "Saving..."
                  : statusTarget.status === "suspended"
                  ? "Confirm Reactivate"
                  : "Confirm Suspend"}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Role Management Modal (Super Admin Only) */}
      {roleTarget && isSuperAdmin && (
        <Modal
          title="Update User Role"
          subtitle={roleTarget.email}
          onClose={() => setRoleTarget(null)}
        >
          <div className="space-y-4">
            <div>
              <label
                htmlFor="update-user-role"
                className="block text-xs font-medium text-foreground mb-1.5"
              >
                Assigned Role
              </label>
              <Select
                id="update-user-role"
                value={nextRole}
                onChange={(e) =>
                  setNextRole(e.target.value === "admin" ? "admin" : "user")
                }
              >
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </Select>
            </div>

            {actionError && (
              <p role="alert" className="text-xs text-danger">
                {actionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setRoleTarget(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleRoleAction}
                disabled={actionLoading}
              >
                {actionLoading ? "Updating..." : "Save Role"}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Account Confirmation Modal */}
      {deleteTarget && (
        <Modal
          title="Delete User Account"
          subtitle={deleteTarget.email}
          onClose={() => setDeleteTarget(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-muted">
              This permanently deletes{" "}
              <strong className="text-foreground">
                {deleteTarget.name || deleteTarget.email}
              </strong>{" "}
              and cleans up their authored posts, stories, friendships, and
              personal media. This cannot be undone.
            </p>

            <div>
              <label
                htmlFor="admin-delete-confirm"
                className="block text-xs font-medium text-foreground mb-1.5"
              >
                Type <span className="font-mono font-semibold">DELETE</span> to
                confirm
              </label>
              <Input
                id="admin-delete-confirm"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                autoComplete="off"
              />
            </div>

            {actionError && (
              <p role="alert" className="text-xs text-danger">
                {actionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTarget(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeleteAction}
                disabled={actionLoading || deleteConfirmText !== "DELETE"}
              >
                {actionLoading ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
