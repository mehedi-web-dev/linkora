"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type {
  AdminGroupDetail,
  AdminGroupItem,
  PostPagination,
} from "@/lib/auth-types";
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

export default function AdminGroupsPage() {
  const router = useRouter();
  const [groups, setGroups] = useState<AdminGroupItem[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });

  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [privacyFilter, setPrivacyFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detailGroup, setDetailGroup] = useState<AdminGroupDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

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

  const loadGroups = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getGroups({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        privacy: privacyFilter || undefined,
      });
      setGroups(res.groups);
      setPagination(res.pagination);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load groups.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, privacyFilter, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getGroups({
        page,
        limit: 15,
        search: appliedSearch || undefined,
        privacy: privacyFilter || undefined,
      })
      .then((res) => {
        if (!active) return;
        setGroups(res.groups);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load groups.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, appliedSearch, privacyFilter, handleApiError]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleOpenDetails = async (group: AdminGroupItem) => {
    setDetailError(null);
    setDetailLoading(true);
    setDetailGroup({
      ...group,
      avatarUrl: "",
      coverUrl: "",
      pendingRequestCount: 0,
    });
    try {
      const res = await adminApi.getGroupById(group.id);
      setDetailGroup(res.group);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load group details.");
      if (msg) setDetailError(msg);
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Groups Directory
          </h1>
          <p className="mt-1 text-sm text-muted">
            Read-only overview of Linkora groups, creators, and membership counts.
          </p>
        </div>
        <div className="text-xs font-medium text-muted">
          {pagination.total.toLocaleString()} group(s)
        </div>
      </div>

      <Card className="p-4">
        <form
          onSubmit={handleSearchSubmit}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="lg:col-span-2">
            <label htmlFor="admin-groups-search" className="sr-only">
              Search groups
            </label>
            <Input
              id="admin-groups-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by group name or description..."
            />
          </div>

          <div>
            <label htmlFor="admin-groups-privacy" className="sr-only">
              Filter by privacy
            </label>
            <Select
              id="admin-groups-privacy"
              value={privacyFilter}
              onChange={(e) => {
                setPrivacyFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All privacy levels</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" className="flex-1">
              Search
            </Button>
            {(appliedSearch || privacyFilter) && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSearchInput("");
                  setAppliedSearch("");
                  setPrivacyFilter("");
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        </form>
      </Card>

      {loading ? (
        <Card className="p-6 space-y-3" aria-busy="true">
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
          <Button onClick={loadGroups} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : groups.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No groups found
          </h2>
          <p className="mt-1 text-sm text-muted">
            Try adjusting your search or privacy filter.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Group</th>
                  <th className="px-4 py-3 font-medium">Creator</th>
                  <th className="px-4 py-3 font-medium">Privacy</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Members</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 font-medium text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {groups.map((group) => (
                  <tr
                    key={group.id}
                    className="hover:bg-surface-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3 max-w-xs">
                      <p className="truncate font-medium text-foreground">
                        {group.name}
                      </p>
                      {group.description && (
                        <p className="line-clamp-1 text-xs text-muted">
                          {group.description}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <UserAvatar
                          user={
                            group.creator || {
                              name: "Unknown",
                              email: group.creatorId,
                              avatarUrl: "",
                            }
                          }
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">
                            {group.creator?.name || "Unknown User"}
                          </p>
                          <p className="truncate text-[11px] text-muted">
                            {group.creator?.email || group.creatorId}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge>{group.privacy}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone="success">{group.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-foreground">
                      {group.memberCount.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {formatDate(group.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleOpenDetails(group)}
                      >
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-border md:hidden">
            {groups.map((group) => (
              <div key={group.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {group.name}
                    </p>
                    <p className="text-xs text-muted">
                      Creator: {group.creator?.name || group.creatorId}
                    </p>
                  </div>
                  <Badge>{group.privacy}</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Badge tone="success">{group.status}</Badge>
                  <span>{group.memberCount} member(s)</span>
                  <span>Created {formatDate(group.createdAt)}</span>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenDetails(group)}
                >
                  View Details
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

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

      {detailGroup && (
        <Modal
          title={detailGroup.name}
          subtitle={`Group ID: ${detailGroup.id}`}
          onClose={() => setDetailGroup(null)}
        >
          {detailLoading ? (
            <div className="py-6 text-center text-sm text-muted">
              Loading group details...
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{detailGroup.privacy}</Badge>
                <Badge tone="success">{detailGroup.status}</Badge>
              </div>

              {detailGroup.description && (
                <p className="text-sm text-foreground">
                  {detailGroup.description}
                </p>
              )}

              <dl className="divide-y divide-border border-t border-border">
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Creator</dt>
                  <dd className="text-right text-foreground">
                    {detailGroup.creator?.name || detailGroup.creatorId}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Approved Members</dt>
                  <dd className="font-semibold text-foreground">
                    {detailGroup.memberCount.toLocaleString()}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Pending Requests</dt>
                  <dd className="font-semibold text-foreground">
                    {detailGroup.pendingRequestCount.toLocaleString()}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <dt className="text-muted">Created</dt>
                  <dd className="text-foreground">
                    {formatDate(detailGroup.createdAt)}
                  </dd>
                </div>
              </dl>

              {detailError && (
                <p role="alert" className="text-xs text-danger">
                  {detailError}
                </p>
              )}

              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDetailGroup(null)}
                >
                  Close
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
