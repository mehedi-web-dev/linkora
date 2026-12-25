"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type { AdminReportItem, PostPagination } from "@/lib/auth-types";
import { Badge, Button, Card, Input, Modal, Select } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";

function formatDateTime(isoDate?: string | null): string {
  if (!isoDate) return "—";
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

function getStatusTone(status: string): "warning" | "success" | "neutral" {
  if (status === "pending") return "warning";
  if (status === "resolved") return "success";
  return "neutral";
}

function isUserTarget(
  target: AdminReportItem["target"],
  targetType: string
): target is NonNullable<AdminReportItem["reporter"]> {
  return targetType === "user" && target !== null && "email" in target;
}

export default function AdminReportsPage() {
  const router = useRouter();
  const [reports, setReports] = useState<AdminReportItem[]>([]);
  const [pagination, setPagination] = useState<PostPagination>({
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
    hasMore: false,
  });

  const [statusFilter, setStatusFilter] = useState("");
  const [targetTypeFilter, setTargetTypeFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [decisionModal, setDecisionModal] = useState<{
    report: AdminReportItem;
    action: "resolve" | "dismiss";
  } | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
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

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getReports({
        page,
        limit: 15,
        status: statusFilter || undefined,
        targetType: targetTypeFilter || undefined,
      });
      setReports(res.reports);
      setPagination(res.pagination);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load content reports.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, targetTypeFilter, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getReports({
        page,
        limit: 15,
        status: statusFilter || undefined,
        targetType: targetTypeFilter || undefined,
      })
      .then((res) => {
        if (!active) return;
        setReports(res.reports);
        setPagination(res.pagination);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load content reports.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, statusFilter, targetTypeFilter, handleApiError]);

  const handleConfirmDecision = async () => {
    if (!decisionModal || actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    const note = resolutionNote.trim() || undefined;
    try {
      if (decisionModal.action === "resolve") {
        await adminApi.resolveReport(decisionModal.report.id, note);
        setFeedback("Report marked as resolved.");
      } else {
        await adminApi.dismissReport(decisionModal.report.id, note);
        setFeedback("Report dismissed.");
      }
      setDecisionModal(null);
      setResolutionNote("");
      await loadReports();
    } catch (err) {
      const msg = handleApiError(err, "Failed to update report status.");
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
            Reports Queue
          </h1>
          <p className="mt-1 text-sm text-muted">
            Review user-submitted reports against posts and accounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="admin-reports-status" className="sr-only">
            Filter by report status
          </label>
          <Select
            id="admin-reports-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="w-36"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </Select>

          <label htmlFor="admin-reports-target" className="sr-only">
            Filter by target type
          </label>
          <Select
            id="admin-reports-target"
            value={targetTypeFilter}
            onChange={(e) => {
              setTargetTypeFilter(e.target.value);
              setPage(1);
            }}
            className="w-36"
          >
            <option value="">All targets</option>
            <option value="post">Post</option>
            <option value="user">User</option>
          </Select>

          <Button variant="secondary" size="md" onClick={loadReports}>
            Refresh
          </Button>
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

      {loading ? (
        <Card className="p-6 space-y-3" aria-busy="true">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-14 animate-pulse rounded-lg bg-surface-muted"
            />
          ))}
        </Card>
      ) : error ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-danger">{error}</p>
          <Button onClick={loadReports} size="sm" className="mt-3">
            Retry
          </Button>
        </Card>
      ) : reports.length === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-base font-semibold text-foreground">
            No reports found
          </h2>
          <p className="mt-1 text-sm text-muted">
            There are no reports matching the current filters.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => {
            const userTarget = isUserTarget(report.target, report.targetType)
              ? report.target
              : null;
            const postTarget =
              report.targetType === "post" &&
              report.target &&
              "content" in report.target
                ? report.target
                : null;

            return (
              <Card key={report.id} className="p-5 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={getStatusTone(report.status)}>
                      {report.status}
                    </Badge>
                    <Badge>{report.targetType}</Badge>
                    <Badge tone="neutral">{report.reason}</Badge>
                  </div>
                  <span className="text-xs text-muted">
                    {formatDateTime(report.createdAt)}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-border p-3 space-y-1.5">
                    <p className="text-xs font-medium uppercase tracking-wider text-muted">
                      Reporter
                    </p>
                    <div className="flex items-center gap-2.5">
                      <UserAvatar
                        user={
                          report.reporter || {
                            name: "Unknown",
                            email: report.reporterId,
                            avatarUrl: "",
                          }
                        }
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {report.reporter?.name || "Unknown User"}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {report.reporter?.email || report.reporterId}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border p-3 space-y-1.5">
                    <p className="text-xs font-medium uppercase tracking-wider text-muted">
                      Reported {report.targetType === "user" ? "Account" : "Post"}
                    </p>
                    {userTarget ? (
                      <div>
                        <p className="truncate text-sm font-medium text-foreground">
                          {userTarget.name || "Unnamed User"}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {userTarget.email}
                        </p>
                      </div>
                    ) : postTarget ? (
                      <div>
                        <p className="line-clamp-2 text-sm text-foreground">
                          {postTarget.content || "[Media post]"}
                        </p>
                        <p className="font-mono text-[11px] text-muted">
                          Post ID: {postTarget.id}
                        </p>
                      </div>
                    ) : (
                      <p className="font-mono text-xs text-muted">
                        Target ID: {report.targetId} (no longer available)
                      </p>
                    )}
                  </div>
                </div>

                {report.details && (
                  <p className="text-sm text-foreground">
                    <span className="font-medium text-muted">Details: </span>
                    {report.details}
                  </p>
                )}

                {report.resolutionNote && (
                  <p className="text-xs text-muted">
                    <span className="font-medium">Resolution note: </span>
                    {report.resolutionNote}
                  </p>
                )}

                {report.status === "pending" && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setActionError(null);
                        setResolutionNote("");
                        setDecisionModal({ report, action: "dismiss" });
                      }}
                    >
                      Dismiss
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setActionError(null);
                        setResolutionNote("");
                        setDecisionModal({ report, action: "resolve" });
                      }}
                    >
                      Resolve
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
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

      {decisionModal && (
        <Modal
          title={
            decisionModal.action === "resolve"
              ? "Resolve Report"
              : "Dismiss Report"
          }
          subtitle={`Report ID: ${decisionModal.report.id}`}
          onClose={() => setDecisionModal(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-muted">
              {decisionModal.action === "resolve"
                ? "Confirm marking this report as resolved. This action will be recorded in the admin audit log."
                : "Confirm dismissing this report as no action needed. This action will be recorded in the admin audit log."}
            </p>

            <div>
              <label
                htmlFor="report-resolution-note"
                className="block text-xs font-medium text-foreground mb-1.5"
              >
                Resolution note (optional)
              </label>
              <Input
                id="report-resolution-note"
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Add context for the audit log..."
                maxLength={300}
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
                onClick={() => setDecisionModal(null)}
                disabled={actionLoading}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleConfirmDecision}
                disabled={actionLoading}
              >
                {actionLoading
                  ? "Saving..."
                  : decisionModal.action === "resolve"
                  ? "Confirm Resolve"
                  : "Confirm Dismiss"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
