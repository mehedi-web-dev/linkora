"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { adminApi, ApiError } from "@/lib/api";
import type {
  AdminAnalyticsResponse,
  AnalyticsPeriodPreset,
} from "@/lib/auth-types";
import { Badge, Button, Card, Input } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";

const PRESET_OPTIONS: Array<{ key: AnalyticsPeriodPreset; label: string }> = [
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "12m", label: "Last 12 months" },
];

interface ChartPoint {
  label: string;
  count: number;
}

function TrendBarChart({
  points,
  ariaLabel,
  emptyLabel = "No activity recorded in this period.",
}: {
  points: ChartPoint[];
  ariaLabel: string;
  emptyLabel?: string;
}) {
  if (points.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted">
        {emptyLabel}
      </div>
    );
  }

  const maxCount = Math.max(1, ...points.map((p) => p.count));
  const totalCount = points.reduce((acc, p) => acc + p.count, 0);
  const compact = points.length > 35;

  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={ariaLabel}
        className={`flex h-40 items-end ${compact ? "gap-[2px]" : "gap-1.5"}`}
      >
        {points.map((pt) => {
          const heightPct = Math.max(
            pt.count > 0 ? 10 : 3,
            Math.round((pt.count / maxCount) * 100)
          );
          return (
            <div
              key={pt.label}
              className="flex h-full flex-1 flex-col items-center justify-end min-w-0"
            >
              {!compact && points.length <= 14 && (
                <span className="mb-1 text-[10px] font-medium text-muted">
                  {pt.count}
                </span>
              )}
              <div
                title={`${pt.label}: ${pt.count}`}
                style={{ height: `${heightPct}%` }}
                className={`w-full rounded-t transition-colors ${
                  pt.count > 0
                    ? "bg-foreground hover:opacity-80"
                    : "bg-surface-muted"
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{points[0]?.label}</span>
        <span>Total: {totalCount.toLocaleString()}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const router = useRouter();
  const [data, setData] = useState<AdminAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [period, setPeriod] = useState<AnalyticsPeriodPreset>("30d");
  const [useCustomRange, setUseCustomRange] = useState(false);
  const [startDateInput, setStartDateInput] = useState("");
  const [endDateInput, setEndDateInput] = useState("");
  const [appliedCustomRange, setAppliedCustomRange] = useState<{
    startDate: string;
    endDate: string;
  } | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [userTrendGranularity, setUserTrendGranularity] = useState<
    "daily" | "weekly" | "monthly"
  >("daily");
  const [contentMetric, setContentMetric] = useState<
    "posts" | "comments" | "reactions"
  >("posts");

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

  const reloadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getAnalytics(
        useCustomRange && appliedCustomRange
          ? appliedCustomRange
          : { period }
      );
      setData(res);
    } catch (err) {
      const msg = handleApiError(err, "Failed to load platform analytics.");
      if (msg) setError(msg);
    } finally {
      setLoading(false);
    }
  }, [period, useCustomRange, appliedCustomRange, handleApiError]);

  useEffect(() => {
    let active = true;
    adminApi
      .getAnalytics(
        useCustomRange && appliedCustomRange
          ? appliedCustomRange
          : { period }
      )
      .then((res) => {
        if (!active) return;
        setData(res);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        const msg = handleApiError(err, "Failed to load platform analytics.");
        if (msg) setError(msg);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period, useCustomRange, appliedCustomRange, handleApiError]);

  const handleSelectPreset = (nextPreset: AnalyticsPeriodPreset) => {
    setRangeError(null);
    setUseCustomRange(false);
    setAppliedCustomRange(null);
    setPeriod(nextPreset);
    setLoading(true);
  };

  const handleCustomRangeSubmit = (e: FormEvent) => {
    e.preventDefault();
    setRangeError(null);
    if (!startDateInput || !endDateInput) {
      setRangeError("Select both start and end dates.");
      return;
    }
    if (startDateInput > endDateInput) {
      setRangeError("Start date must be before or equal to end date.");
      return;
    }
    setUseCustomRange(true);
    setAppliedCustomRange({
      startDate: startDateInput,
      endDate: endDateInput,
    });
    setLoading(true);
  };

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="h-8 w-56 animate-pulse rounded bg-surface-muted" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 9 }).map((_, idx) => (
            <Card key={idx} className="p-4">
              <div className="h-3 w-20 animate-pulse rounded bg-surface-muted" />
              <div className="mt-3 h-7 w-14 animate-pulse rounded bg-surface-muted" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="p-6 text-center">
        <h1 className="text-lg font-semibold text-foreground">
          Unable to load analytics
        </h1>
        <p className="mt-1 text-sm text-muted">{error}</p>
        <Button onClick={reloadAnalytics} size="sm" className="mt-4">
          Retry
        </Button>
      </Card>
    );
  }

  if (!data) return null;

  const { overview, users, content, engagement, groups } = data;

  const overviewCards = [
    { label: "Total Users", value: overview.totalUsers },
    { label: "Active Users", value: overview.activeUsers },
    { label: "Suspended Users", value: overview.suspendedUsers },
    { label: "Total Posts", value: overview.totalPosts },
    { label: "Total Comments", value: overview.totalComments },
    { label: "Total Reactions", value: overview.totalReactions },
    { label: "Total Groups", value: overview.totalGroups },
    { label: "Total Messages", value: overview.totalMessages },
    { label: "Conversations", value: overview.totalConversations },
  ];

  const userTrendPoints: ChartPoint[] =
    userTrendGranularity === "daily"
      ? users.dailyTrend.map((d) => ({ label: d.date, count: d.count }))
      : userTrendGranularity === "weekly"
      ? users.weeklyTrend.map((w) => ({ label: w.week, count: w.count }))
      : users.monthlyTrend.map((m) => ({ label: m.month, count: m.count }));

  const contentTrendPoints: ChartPoint[] =
    contentMetric === "posts"
      ? content.dailyPostsTrend.map((d) => ({ label: d.date, count: d.count }))
      : contentMetric === "comments"
      ? content.dailyCommentsTrend.map((d) => ({
          label: d.date,
          count: d.count,
        }))
      : content.dailyReactionsTrend.map((d) => ({
          label: d.date,
          count: d.count,
        }));

  const activePct =
    users.total > 0 ? Math.round((users.active / users.total) * 100) : 0;
  const publicPct =
    groups.total > 0 ? Math.round((groups.publicCount / groups.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Platform Analytics
          </h1>
          <p className="mt-1 text-sm text-muted">
            Insights for {data.period.startDate.slice(0, 10)} to{" "}
            {data.period.endDate.slice(0, 10)} ({data.period.days} day
            {data.period.days === 1 ? "" : "s"}).
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={reloadAnalytics}
          disabled={loading}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      </div>

      {/* Date Filter Bar */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {PRESET_OPTIONS.map((opt) => {
            const active = !useCustomRange && period === opt.key;
            return (
              <Button
                key={opt.key}
                size="sm"
                variant={active ? "primary" : "secondary"}
                onClick={() => handleSelectPreset(opt.key)}
              >
                {opt.label}
              </Button>
            );
          })}
        </div>

        <form
          onSubmit={handleCustomRangeSubmit}
          className="flex flex-col gap-2 sm:flex-row sm:items-end border-t border-border pt-3"
        >
          <div className="flex-1">
            <label
              htmlFor="analytics-start-date"
              className="block text-xs font-medium text-muted mb-1"
            >
              Start Date
            </label>
            <Input
              id="analytics-start-date"
              type="date"
              value={startDateInput}
              onChange={(e) => setStartDateInput(e.target.value)}
            />
          </div>
          <div className="flex-1">
            <label
              htmlFor="analytics-end-date"
              className="block text-xs font-medium text-muted mb-1"
            >
              End Date
            </label>
            <Input
              id="analytics-end-date"
              type="date"
              value={endDateInput}
              onChange={(e) => setEndDateInput(e.target.value)}
            />
          </div>
          <Button type="submit" size="md">
            Apply Range
          </Button>
        </form>

        {rangeError && (
          <p role="alert" className="text-xs text-danger">
            {rangeError}
          </p>
        )}
      </Card>

      {/* Overview KPI Grid */}
      <section aria-label="Platform overview metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {overviewCards.map((item) => (
            <Card key={item.label} className="p-4">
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

      {/* User Analytics & Content Analytics */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                User Registrations
              </h2>
              <p className="text-xs text-muted">
                {users.newInPeriod.toLocaleString()} new in period (prev:{" "}
                {users.previousPeriodNew.toLocaleString()})
              </p>
            </div>
            <Badge
              tone={
                users.growthPercent > 0
                  ? "success"
                  : users.growthPercent < 0
                  ? "danger"
                  : "neutral"
              }
            >
              {users.growthPercent > 0 ? "+" : ""}
              {users.growthPercent}% growth
            </Badge>
          </div>

          <div className="flex items-center gap-2">
            {(["daily", "weekly", "monthly"] as const).map((granularity) => (
              <Button
                key={granularity}
                size="sm"
                variant={
                  userTrendGranularity === granularity ? "primary" : "secondary"
                }
                onClick={() => setUserTrendGranularity(granularity)}
              >
                {granularity.charAt(0).toUpperCase() + granularity.slice(1)}
              </Button>
            ))}
          </div>

          <TrendBarChart
            points={userTrendPoints}
            ariaLabel={`User registration ${userTrendGranularity} trend`}
          />

          <div className="border-t border-border pt-3 space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-muted">
                Active: {users.active.toLocaleString()} ({activePct}%)
              </span>
              <span className="text-muted">
                Suspended: {users.suspended.toLocaleString()}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                style={{ width: `${activePct}%` }}
                className="h-full bg-emerald-500"
              />
            </div>
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Content Activity
              </h2>
              <p className="text-xs text-muted">
                Avg {engagement.averageReactionsPerPost} reactions &{" "}
                {engagement.averageCommentsPerPost} comments per post
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge>{content.postsInPeriod} posts</Badge>
              <Badge>{content.commentsInPeriod} comments</Badge>
              <Badge>{content.reactionsInPeriod} reactions</Badge>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(["posts", "comments", "reactions"] as const).map((metric) => (
              <Button
                key={metric}
                size="sm"
                variant={contentMetric === metric ? "primary" : "secondary"}
                onClick={() => setContentMetric(metric)}
              >
                {metric.charAt(0).toUpperCase() + metric.slice(1)}
              </Button>
            ))}
          </div>

          <TrendBarChart
            points={contentTrendPoints}
            ariaLabel={`Daily ${contentMetric} activity trend`}
          />
        </Card>
      </div>

      {/* Group Analytics & Messaging Engagement */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Groups & Membership Growth
              </h2>
              <p className="text-xs text-muted">
                {groups.newInPeriod} new group(s) ·{" "}
                {groups.newMembershipsInPeriod} new membership(s) in period
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge>{groups.publicCount} public</Badge>
              <Badge>{groups.privateCount} private</Badge>
            </div>
          </div>

          <TrendBarChart
            points={groups.membershipGrowthTrend.map((d) => ({
              label: d.date,
              count: d.count,
            }))}
            ariaLabel="Daily group membership growth trend"
          />

          <div className="border-t border-border pt-3 space-y-1.5">
            <div className="flex justify-between text-xs text-muted">
              <span>Public ({publicPct}%)</span>
              <span>Private ({groups.total > 0 ? 100 - publicPct : 0}%)</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                style={{ width: `${publicPct}%` }}
                className="h-full bg-foreground"
              />
            </div>
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Messaging & Engagement
            </h2>
            <p className="text-xs text-muted">
              Real-time messaging and community activity in period
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-4">
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted">Messages in Period</dt>
              <dd className="mt-1 text-xl font-semibold text-foreground">
                {engagement.messagesInPeriod.toLocaleString()}
              </dd>
            </div>
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted">Active Conversations</dt>
              <dd className="mt-1 text-xl font-semibold text-foreground">
                {engagement.activeConversationsInPeriod.toLocaleString()}
              </dd>
            </div>
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted">Avg Reactions / Post</dt>
              <dd className="mt-1 text-xl font-semibold text-foreground">
                {engagement.averageReactionsPerPost}
              </dd>
            </div>
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted">Avg Comments / Post</dt>
              <dd className="mt-1 text-xl font-semibold text-foreground">
                {engagement.averageCommentsPerPost}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Most Active Users & Most Active Groups */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Most Active Users
            </h2>
            <p className="text-xs text-muted">
              Ranked by posts and comments in the selected period
            </p>
          </div>

          {engagement.mostActiveUsers.length === 0 ? (
            <p className="text-sm text-muted">
              No user content activity recorded in this period.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {engagement.mostActiveUsers.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      user={{
                        name: member.name,
                        email: "",
                        avatarUrl: member.avatarUrl,
                      }}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {member.name}
                      </p>
                      <p className="text-xs text-muted">
                        {member.postsCount} post(s) · {member.commentsCount}{" "}
                        comment(s)
                      </p>
                    </div>
                  </div>
                  <Badge>{member.totalActivity} total</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Most Active Groups
            </h2>
            <p className="text-xs text-muted">
              Top groups by approved membership
            </p>
          </div>

          {engagement.mostActiveGroups.length === 0 ? (
            <p className="text-sm text-muted">No active groups found.</p>
          ) : (
            <div className="divide-y divide-border">
              {engagement.mostActiveGroups.map((group) => (
                <div
                  key={group.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {group.name}
                    </p>
                    <p className="text-xs text-muted">{group.privacy}</p>
                  </div>
                  <Badge>{group.memberCount} member(s)</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
