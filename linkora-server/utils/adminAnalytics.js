const {
  getUsersCollection,
  getPostsCollection,
  getCommentsCollection,
  getReactionsCollection,
  getGroupsCollection,
  getGroupMembersCollection,
  getMessagesCollection,
  getConversationsCollection,
  toUserObjectId,
} = require('./users');

const PERIOD_DAYS = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '12m': 365,
};

const MAX_RANGE_DAYS = 730;
const TOP_ACTIVE_LIMIT = 5;

function toUtcDayStart(date) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0)
  );
}

function toUtcDayEnd(date) {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      23,
      59,
      59,
      999
    )
  );
}

function parseAnalyticsPeriod(query = {}) {
  const hasStart = typeof query.startDate === 'string' && query.startDate.trim() !== '';
  const hasEnd = typeof query.endDate === 'string' && query.endDate.trim() !== '';

  if (hasStart !== hasEnd) {
    return {
      error: 'Both startDate and endDate are required for custom date ranges',
    };
  }

  if (hasStart && hasEnd) {
    const parsedStart = new Date(query.startDate.trim());
    const parsedEnd = new Date(query.endDate.trim());
    if (
      Number.isNaN(parsedStart.getTime()) ||
      Number.isNaN(parsedEnd.getTime())
    ) {
      return { error: 'Invalid startDate or endDate' };
    }

    const startDate = toUtcDayStart(parsedStart);
    const endDate = toUtcDayEnd(parsedEnd);

    if (startDate > endDate) {
      return { error: 'startDate must be before or equal to endDate' };
    }

    const days = Math.round(
      (toUtcDayStart(endDate).getTime() - startDate.getTime()) / 86400000
    ) + 1;

    if (days > MAX_RANGE_DAYS) {
      return { error: `Date range cannot exceed ${MAX_RANGE_DAYS} days` };
    }

    return {
      key: 'custom',
      startDate,
      endDate,
      days,
      isCustom: true,
    };
  }

  const rawPeriod =
    typeof query.period === 'string' && query.period.trim() !== ''
      ? query.period.trim()
      : '30d';

  if (!Object.prototype.hasOwnProperty.call(PERIOD_DAYS, rawPeriod)) {
    return {
      error: 'Invalid period. Allowed values: 7d, 30d, 90d, 12m',
    };
  }

  const days = PERIOD_DAYS[rawPeriod];
  const now = new Date();
  const endDate = toUtcDayEnd(now);
  const startDate = toUtcDayStart(
    new Date(endDate.getTime() - (days - 1) * 86400000)
  );

  return {
    key: rawPeriod,
    startDate,
    endDate,
    days,
    isCustom: false,
  };
}

function getIsoWeekKey(date) {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function getDailyCounts(collection, dateField, startDate, endDate, extraMatch = {}) {
  const match = {
    ...extraMatch,
    [dateField]: { $gte: startDate, $lte: endDate },
  };

  if (typeof collection.aggregate === 'function') {
    const rows = await collection
      .aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: `$${dateField}` },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray();

    const map = new Map();
    for (const r of rows) {
      if (r && r._id) map.set(r._id, r.count);
    }
    return map;
  }

  const docs = await collection.find(match).toArray();
  const map = new Map();
  for (const doc of docs) {
    const raw = doc[dateField];
    const dt = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(dt.getTime())) {
      const key = dt.toISOString().slice(0, 10);
      map.set(key, (map.get(key) || 0) + 1);
    }
  }
  return map;
}

function buildDailySeriesFromMap(startDate, days, countsMap) {
  const series = [];
  for (let i = 0; i < days; i += 1) {
    const dt = new Date(startDate.getTime() + i * 86400000);
    const key = dt.toISOString().slice(0, 10);
    series.push({
      date: key,
      count: countsMap.get(key) || 0,
    });
  }
  return series;
}

function aggregateSeriesByBucket(dailySeries, bucketFn) {
  const map = new Map();
  for (const item of dailySeries) {
    const dt = new Date(`${item.date}T00:00:00.000Z`);
    const key = bucketFn(dt);
    map.set(key, (map.get(key) || 0) + item.count);
  }
  return Array.from(map.entries()).map(([bucket, count]) => ({
    bucket,
    count,
  }));
}

async function getTopAuthorsInPeriod(collection, authorField, startDate, endDate) {
  const match = {
    createdAt: { $gte: startDate, $lte: endDate },
  };

  if (typeof collection.aggregate === 'function') {
    const rows = await collection
      .aggregate([
        { $match: match },
        { $group: { _id: `$${authorField}`, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 25 },
      ])
      .toArray();
    const map = new Map();
    for (const r of rows) {
      if (r && r._id) map.set(String(r._id), r.count);
    }
    return map;
  }

  const docs = await collection.find(match).toArray();
  const map = new Map();
  for (const doc of docs) {
    const id = doc[authorField];
    if (id !== undefined && id !== null) {
      const key = String(id);
      map.set(key, (map.get(key) || 0) + 1);
    }
  }
  return map;
}

async function computeAdminAnalytics(periodInfo) {
  const { key, startDate, endDate, days, isCustom } = periodInfo;
  const durationMs = endDate.getTime() - startDate.getTime() + 1;
  const prevEnd = new Date(startDate.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - durationMs + 1);

  const [
    usersCol,
    postsCol,
    commentsCol,
    reactionsCol,
    groupsCol,
    groupMembersCol,
    messagesCol,
    conversationsCol,
  ] = await Promise.all([
    getUsersCollection(),
    getPostsCollection(),
    getCommentsCollection(),
    getReactionsCollection(),
    getGroupsCollection(),
    getGroupMembersCollection(),
    getMessagesCollection(),
    getConversationsCollection(),
  ]);

  const [
    totalUsers,
    suspendedUsers,
    newUsersInPeriod,
    previousPeriodNewUsers,
    totalPosts,
    postsInPeriod,
    totalComments,
    commentsInPeriod,
    totalReactions,
    reactionsInPeriod,
    totalGroups,
    publicGroups,
    privateGroups,
    newGroupsInPeriod,
    newMembershipsInPeriod,
    totalMessages,
    messagesInPeriod,
    totalConversations,
    activeConversationsInPeriod,
    usersDailyMap,
    postsDailyMap,
    commentsDailyMap,
    reactionsDailyMap,
    groupsDailyMap,
    membershipsDailyMap,
    messagesDailyMap,
    postAuthorsMap,
    commentAuthorsMap,
  ] = await Promise.all([
    usersCol.countDocuments({}),
    usersCol.countDocuments({ status: 'suspended' }),
    usersCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    usersCol.countDocuments({ createdAt: { $gte: prevStart, $lte: prevEnd } }),
    postsCol.countDocuments({}),
    postsCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    commentsCol.countDocuments({}),
    commentsCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    reactionsCol.countDocuments({}),
    reactionsCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    groupsCol.countDocuments({}),
    groupsCol.countDocuments({ privacy: 'public' }),
    groupsCol.countDocuments({ privacy: 'private' }),
    groupsCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    groupMembersCol.countDocuments({
      status: 'approved',
      createdAt: { $gte: startDate, $lte: endDate },
    }),
    messagesCol.countDocuments({}),
    messagesCol.countDocuments({ createdAt: { $gte: startDate, $lte: endDate } }),
    conversationsCol.countDocuments({}),
    conversationsCol.countDocuments({
      updatedAt: { $gte: startDate, $lte: endDate },
    }),
    getDailyCounts(usersCol, 'createdAt', startDate, endDate),
    getDailyCounts(postsCol, 'createdAt', startDate, endDate),
    getDailyCounts(commentsCol, 'createdAt', startDate, endDate),
    getDailyCounts(reactionsCol, 'createdAt', startDate, endDate),
    getDailyCounts(groupsCol, 'createdAt', startDate, endDate),
    getDailyCounts(groupMembersCol, 'createdAt', startDate, endDate, {
      status: 'approved',
    }),
    getDailyCounts(messagesCol, 'createdAt', startDate, endDate),
    getTopAuthorsInPeriod(postsCol, 'authorId', startDate, endDate),
    getTopAuthorsInPeriod(commentsCol, 'authorId', startDate, endDate),
  ]);

  const activeUsers = Math.max(0, totalUsers - suspendedUsers);
  const growthPercent =
    previousPeriodNewUsers === 0
      ? newUsersInPeriod > 0
        ? 100
        : 0
      : Math.round(
          ((newUsersInPeriod - previousPeriodNewUsers) / previousPeriodNewUsers) *
            1000
        ) / 10;

  const dailyUsersSeries = buildDailySeriesFromMap(startDate, days, usersDailyMap);
  const dailyPostsSeries = buildDailySeriesFromMap(startDate, days, postsDailyMap);
  const dailyCommentsSeries = buildDailySeriesFromMap(
    startDate,
    days,
    commentsDailyMap
  );
  const dailyReactionsSeries = buildDailySeriesFromMap(
    startDate,
    days,
    reactionsDailyMap
  );
  const dailyGroupsSeries = buildDailySeriesFromMap(startDate, days, groupsDailyMap);
  const dailyMembershipsSeries = buildDailySeriesFromMap(
    startDate,
    days,
    membershipsDailyMap
  );

  // Most active users (without exposing emails or passwordHash)
  const activityByUserId = new Map();
  for (const [uid, count] of postAuthorsMap.entries()) {
    activityByUserId.set(uid, { postsCount: count, commentsCount: 0 });
  }
  for (const [uid, count] of commentAuthorsMap.entries()) {
    const entry = activityByUserId.get(uid) || {
      postsCount: 0,
      commentsCount: 0,
    };
    entry.commentsCount += count;
    activityByUserId.set(uid, entry);
  }

  const rankedUserEntries = Array.from(activityByUserId.entries())
    .map(([uid, counts]) => ({
      id: uid,
      postsCount: counts.postsCount,
      commentsCount: counts.commentsCount,
      totalActivity: counts.postsCount + counts.commentsCount,
    }))
    .sort((a, b) => b.totalActivity - a.totalActivity)
    .slice(0, TOP_ACTIVE_LIMIT);

  const activeUserDocs =
    rankedUserEntries.length > 0
      ? await usersCol
          .find(
            {
              _id: {
                $in: rankedUserEntries.map((u) => toUserObjectId(u.id)),
              },
            },
            { projection: { name: 1, avatarUrl: 1 } }
          )
          .toArray()
      : [];

  const activeUserProfileMap = new Map();
  for (const doc of activeUserDocs) {
    activeUserProfileMap.set(String(doc._id), {
      name: doc.name || 'Linkora Member',
      avatarUrl: doc.avatarUrl || '',
    });
  }

  const mostActiveUsers = rankedUserEntries.map((entry) => {
    const profile = activeUserProfileMap.get(entry.id);
    return {
      id: entry.id,
      name: profile ? profile.name : 'Linkora Member',
      avatarUrl: profile ? profile.avatarUrl : '',
      postsCount: entry.postsCount,
      commentsCount: entry.commentsCount,
      totalActivity: entry.totalActivity,
    };
  });

  // Most active groups by approved member count
  let rankedGroupIds = [];
  if (typeof groupMembersCol.aggregate === 'function') {
    const aggRows = await groupMembersCol
      .aggregate([
        { $match: { status: 'approved' } },
        { $group: { _id: '$groupId', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: TOP_ACTIVE_LIMIT * 4 },
      ])
      .toArray();
    rankedGroupIds = aggRows
      .filter((r) => r && r._id)
      .map((r) => [String(r._id), r.count]);
  } else {
    const approvedMembersDocs = await groupMembersCol
      .find({ status: 'approved' })
      .toArray();
    const groupMemberCounts = new Map();
    for (const m of approvedMembersDocs) {
      const gid = String(m.groupId);
      groupMemberCounts.set(gid, (groupMemberCounts.get(gid) || 0) + 1);
    }
    rankedGroupIds = Array.from(groupMemberCounts.entries()).sort(
      (a, b) => b[1] - a[1]
    );
  }

  const topGroupDocs =
    rankedGroupIds.length > 0
      ? await groupsCol
          .find({
            _id: { $in: rankedGroupIds.map(([gid]) => toUserObjectId(gid)) },
          })
          .toArray()
      : [];

  const topGroupMap = new Map();
  for (const g of topGroupDocs) {
    topGroupMap.set(String(g._id), g);
  }

  const mostActiveGroups = rankedGroupIds
    .map(([gid, memberCount]) => {
      const g = topGroupMap.get(gid);
      if (!g) return null;
      return {
        id: gid,
        name: g.name || 'Unnamed Group',
        privacy: g.privacy || 'public',
        memberCount,
      };
    })
    .filter(Boolean)
    .slice(0, TOP_ACTIVE_LIMIT);

  const timeSeries = dailyUsersSeries.map((uPoint) => {
    const dateKey = uPoint.date;
    return {
      date: dateKey,
      users: uPoint.count,
      posts: postsDailyMap.get(dateKey) || 0,
      comments: commentsDailyMap.get(dateKey) || 0,
      reactions: reactionsDailyMap.get(dateKey) || 0,
      groups: groupsDailyMap.get(dateKey) || 0,
      messages: messagesDailyMap.get(dateKey) || 0,
    };
  });

  return {
    period: {
      key,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      days,
      isCustom,
    },
    overview: {
      totalUsers,
      activeUsers,
      suspendedUsers,
      totalPosts,
      totalComments,
      totalReactions,
      totalGroups,
      totalMessages,
      totalConversations,
    },
    users: {
      total: totalUsers,
      active: activeUsers,
      suspended: suspendedUsers,
      newInPeriod: newUsersInPeriod,
      previousPeriodNew: previousPeriodNewUsers,
      growthPercent,
      dailyTrend: dailyUsersSeries,
      weeklyTrend: aggregateSeriesByBucket(dailyUsersSeries, getIsoWeekKey).map(
        ({ bucket, count }) => ({ week: bucket, count })
      ),
      monthlyTrend: aggregateSeriesByBucket(dailyUsersSeries, (dt) =>
        dt.toISOString().slice(0, 7)
      ).map(({ bucket, count }) => ({ month: bucket, count })),
    },
    content: {
      totalPosts,
      totalComments,
      totalReactions,
      postsInPeriod,
      commentsInPeriod,
      reactionsInPeriod,
      dailyPostsTrend: dailyPostsSeries,
      dailyCommentsTrend: dailyCommentsSeries,
      dailyReactionsTrend: dailyReactionsSeries,
    },
    engagement: {
      totalMessages,
      messagesInPeriod,
      totalConversations,
      activeConversationsInPeriod,
      averageReactionsPerPost:
        totalPosts > 0
          ? Math.round((totalReactions / totalPosts) * 100) / 100
          : 0,
      averageCommentsPerPost:
        totalPosts > 0
          ? Math.round((totalComments / totalPosts) * 100) / 100
          : 0,
      mostActiveUsers,
      mostActiveGroups,
    },
    groups: {
      total: totalGroups,
      publicCount: publicGroups,
      privateCount: privateGroups,
      newInPeriod: newGroupsInPeriod,
      newMembershipsInPeriod,
      creationTrend: dailyGroupsSeries,
      membershipGrowthTrend: dailyMembershipsSeries,
    },
    timeSeries,
  };
}

module.exports = {
  PERIOD_DAYS,
  MAX_RANGE_DAYS,
  parseAnalyticsPeriod,
  computeAdminAnalytics,
};
