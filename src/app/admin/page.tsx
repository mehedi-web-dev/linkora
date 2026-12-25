"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type { AdminDashboardStatsResponse } from "@/lib/auth-types";
import { Badge, Button, Card } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";

function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatDateTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function AdminOverviewPage() {
  const router = useRouter();
  const [data, setData] = useState<AdminDashboardStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    try {
      const response = await adminApi.getDashboardStats();
      setData(response);
      setError(null);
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
        setError("Failed to load admin dashboard statistics.");
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadStats = () => {
    setLoading(true);
    setError(null);
    void fetchStats();
  };

  useEffect(() => {
    let active = true;
    adminApi
      .getDashboardStats()
      .then((response) => {
        if (!active) return;
        setData(response);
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
          setError("Failed to load admin dashboard statistics.");
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div>
          <div className="h-7 w-48 animate-pulse rounded bg-surface-muted" />
          <div className="mt-2 h-4 w-72 animate-pulse rounded bg-surface-muted" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 7 }).map((_, idx) => (
            <Card key={idx} className="p-5">
              <div className="h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <div className="mt-3 h-8 w-16 animate-pulse rounded bg-surface-muted" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="p-6 text-center">
        <h1 className="text-lg font-semibold text-foreground">
          Unable to load dashboard
        </h1>
        <p className="mt-1 text-sm text-muted">
          {error || "An unexpected error occurred."}
        </p>
        <Button onClick={loadStats} className="mt-4" size="sm">
          Try again
        </Button>
      </Card>
    );
  }

  const { stats, growth, recentRegistrations } = data;
  const maxDailyCount = Math.max(
    1,
    ...growth.dailyRegistrations.map((point) => point.count)
  );

  const metricCards = [
    { label: "Total Users", value: stats.totalUsers },
    { label: "Active Users", value: stats.activeUsers },
    { label: "Suspended Users", value: stats.suspendedUsers },
    { label: "Total Posts", value: stats.totalPosts },
    { label: "Total Comments", value: stats.totalComments },
    { label: "Total Groups", value: stats.totalGroups },
    { label: "Total Messages", value: stats.totalMessages },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Admin Overview
          </h1>
          <p className="mt-1 text-sm text-muted">
            Platform health, user growth, and content activity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={loadStats}>
            Refresh
          </Button>
          <Link href="/admin/users" className="lk-btn lk-btn-primary h-8 px-3.5 text-xs">
            Manage Users
          </Link>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <section aria-label="Platform statistics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {metricCards.map((item) => (
            <Card key={item.label} className="p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted">
                {item.label}
              </p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                {item.value.toLocaleString()}
              </p>
            </Card>
          ))}
        </div>
      </section>

      {/* Growth & Daily Registration Chart */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Daily Registrations
              </h2>
              <p className="text-xs text-muted">
                New accounts created over the last {growth.dailyRegistrations.length} days
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success">
                +{growth.newUsersLast7Days} in 7d
              </Badge>
              <Badge tone="neutral">
                +{growth.newUsersLast30Days} in 30d
              </Badge>
            </div>
          </div>

          <div
            className="mt-6 flex h-44 items-end gap-2 sm:gap-3"
            role="img"
            aria-label="Daily user registrations bar chart"
          >
            {growth.dailyRegistrations.map((point) => {
              const heightPercent = Math.max(
                point.count > 0 ? 12 : 4,
                Math.round((point.count / maxDailyCount) * 100)
              );
              return (
                <div
                  key={point.date}
                  className="flex flex-1 flex-col items-center gap-2 min-w-0"
                >
                  <span className="text-xs font-medium text-muted">
                    {point.count}
                  </span>
                  <div className="flex h-32 w-full items-end">
                    <div
                      title={`${point.date}: ${point.count} registration(s)`}
                      style={{ height: `${heightPercent}%` }}
                      className={`w-full rounded-t-md transition-all ${
                        point.count > 0
                          ? "bg-foreground"
                          : "bg-surface-muted"
                      }`}
                    />
                  </div>
                  <span className="truncate text-[11px] text-muted">
                    {formatShortDate(point.date)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Growth Summary
            </h2>
            <p className="text-xs text-muted">
              Recent platform momentum
            </p>
          </div>

          <dl className="mt-4 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <dt className="text-sm text-muted">7-Day Registrations</dt>
              <dd className="text-sm font-semibold text-foreground">
                {growth.newUsersLast7Days.toLocaleString()}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <dt className="text-sm text-muted">30-Day Registrations</dt>
              <dd className="text-sm font-semibold text-foreground">
                {growth.newUsersLast30Days.toLocaleString()}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-sm text-muted">7-Day New Posts</dt>
              <dd className="text-sm font-semibold text-foreground">
                {growth.newPostsLast7Days.toLocaleString()}
              </dd>
            </div>
          </dl>

          <Link
            href="/admin/audit-logs"
            className="mt-6 lk-btn lk-btn-secondary h-9 w-full text-xs"
          >
            View Audit Logs
          </Link>
        </Card>
      </div>

      {/* Recent Registrations */}
      <Card className="p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Recent Registrations
            </h2>
            <p className="text-xs text-muted">
              Latest accounts created on Linkora
            </p>
          </div>
          <Link
            href="/admin/users"
            className="text-xs font-medium text-muted hover:text-foreground transition-colors"
          >
            All users →
          </Link>
        </div>

        {recentRegistrations.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No users registered yet.</p>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {recentRegistrations.map((member) => (
              <div
                key={member.id}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    user={member}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {member.name || "Unnamed User"}
                    </p>
                    <p className="truncate text-xs text-muted">{member.email}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      member.role === "super_admin"
                        ? "warning"
                        : member.role === "admin"
                        ? "neutral"
                        : "neutral"
                    }
                  >
                    {member.role || "user"}
                  </Badge>
                  <Badge
                    tone={member.status === "suspended" ? "danger" : "success"}
                  >
                    {member.status || "active"}
                  </Badge>
                  <span className="text-xs text-muted">
                    {formatDateTime(member.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
