"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type { AdminAuditLogItem, PostPagination } from "@/lib/auth-types";
import { Badge, Button, Card, Select } from "@/components/ui";

function formatTimestamp(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getActionTone(action: string): "neutral" | "success" | "warning" | "danger" {
  if (action === "user.delete" || action === "user.suspend") return "danger";
  if (action === "user.reactivate") return "success";
  if (action === "user.role_updated") return "warning";
  return "neutral";
}

function formatMetadataSummary(metadata: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof metadata.targetEmail === "string" && metadata.targetEmail) {
    parts.push(metadata.targetEmail);
  }
  if (
    typeof metadata.previousRole === "string" &&
    typeof metadata.newRole === "string"
  ) {
    parts.push(`${metadata.previousRole} → ${metadata.newRole}`);
  }
  if (typeof metadata.reason === "string" && metadata.reason) {
    parts.push(`Reason: ${metadata.reason}`);
  }
  return parts.join(" · ");
}

export default function AdminAuditLogsPage() {
  const router = useRouter();
  const [logs, setLogs] = useState<AdminAuditLogItem[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getAuditLogs({
        page,
        limit: 20,
        action: actionFilter || undefined,
      });
      setLogs(res.logs);
      setPagination(res.pagination);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          router.replace("/admin/login");
          return;
        }
        if (err.status === 403) {
          router.replace("/dashboard");
          return;
        }
        setError(err.message);
      } else {
        setError("Failed to load audit logs.");
      }
    } finally {
      setLoading(false);
    }
  }, [page, actionFilter, router]);

  useEffect(() => {
    let active = true;
    adminApi
      .getAuditLogs({
        page,
        limit: 20,
        action: actionFilter || undefined,
      })
      .then((res) => {
        if (!active) return;
        setLogs(res.logs);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError) {
          if (err.status === 401) {
            router.replace("/admin/login");
            return;
          }
          if (err.status === 403) {
            router.replace("/dashboard");
            return;
          }
          setError(err.message);
        } else {
          setError("Failed to load audit logs.");
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, actionFilter, router]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Audit Logs
          </h1>
          <p className="mt-1 text-sm text-muted">
            Chronological record of administrative actions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="audit-action-filter" className="sr-only">
            Filter by action type
          </label>
          <Select
            id="audit-action-filter"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="w-48"
          >
            <option value="">All actions</option>
            <option value="user.suspend">user.suspend</option>
            <option value="user.reactivate">user.reactivate</option>
            <option value="user.role_updated">user.role_updated</option>
            <option value="user.delete">user.delete</option>
          </Select>
          <Button variant="secondary" size="md" onClick={loadLogs}>
            Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <Card className="p-6 space-y-3" aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-11 animate-pulse rounded-lg bg-surface-muted"
            />
          ))}
        </Card>
      ) : error ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-danger">{error}</p>
          <Button onClick={loadLogs} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : logs.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No audit logs recorded
          </h2>
          <p className="mt-1 text-sm text-muted">
            Administrative actions will appear here once performed.
          </p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Admin ID</th>
                  <th className="px-4 py-3 font-medium">Target Resource</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.map((entry) => {
                  const summary = formatMetadataSummary(entry.metadata || {});
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-surface-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <Badge tone={getActionTone(entry.action)}>
                          {entry.action}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted">
                        {entry.adminId}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">
                        {entry.targetId || "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {summary || "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                        {formatTimestamp(entry.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-border md:hidden">
            {logs.map((entry) => {
              const summary = formatMetadataSummary(entry.metadata || {});
              return (
                <div key={entry.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={getActionTone(entry.action)}>
                      {entry.action}
                    </Badge>
                    <span className="text-xs text-muted">
                      {formatTimestamp(entry.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    Admin:{" "}
                    <span className="font-mono text-foreground">
                      {entry.adminId}
                    </span>
                  </p>
                  <p className="text-xs text-muted">
                    Target:{" "}
                    <span className="font-mono text-foreground">
                      {entry.targetId || "—"}
                    </span>
                  </p>
                  {summary && (
                    <p className="text-xs text-foreground">{summary}</p>
                  )}
                </div>
              );
            })}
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
    </div>
  );
}
