const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticateAdmin } = require('../middleware/adminAuth');
const { requireAdmin, requireSuperAdmin } = require('../middleware/admin');
const adminAuthRoutes = require('./adminAuth');
const { deleteUserAccount } = require('../utils/accountDeletion');
const {
  parseAnalyticsPeriod,
  computeAdminAnalytics,
} = require('../utils/adminAnalytics');
const {
  SETTINGS_DOC_ID,
  getPlatformSettings,
  validateSettingsPatch,
} = require('../utils/platformSettings');
const { cleanupMediaAsset } = require('../utils/mediaLifecycle');
const { formatReport } = require('./reports');
const {
  getUsersCollection,
  getPostsCollection,
  getReactionsCollection,
  getCommentsCollection,
  getGroupsCollection,
  getGroupMembersCollection,
  getMessagesCollection,
  getAdminAuditLogsCollection,
  getReportsCollection,
  getPlatformSettingsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');

const router = express.Router();

const ALLOWED_ASSIGNABLE_ROLES = ['user', 'admin'];
const ALLOWED_USER_ROLES = ['user', 'admin', 'super_admin'];
const ALLOWED_USER_STATUSES = ['active', 'suspended'];
const SENSITIVE_LOG_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePagination(query) {
  const rawPage = Number.parseInt(query.page, 10);
  const rawLimit = Number.parseInt(query.limit, 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 20;
  return { page, limit, skip: (page - 1) * limit };
}

function sanitizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }
  const clean = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!SENSITIVE_LOG_KEYS.has(key) && value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

async function recordAdminAuditLog({
  adminId,
  action,
  targetId = null,
  metadata = {},
}) {
  const logs = await getAdminAuditLogsCollection();
  const doc = {
    adminId: toUserObjectId(adminId),
    action,
    targetId: targetId ? toUserObjectId(targetId) : null,
    metadata: sanitizeMetadata(metadata),
    createdAt: new Date(),
  };
  await logs.insertOne(doc);
  return doc;
}

function buildDailySeries(startDate, days, dateCountsMap) {
  const series = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(startDate.getTime() + i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    series.push({
      date: key,
      count: dateCountsMap.get(key) || 0,
    });
  }
  return series;
}

router.use('/auth', adminAuthRoutes);

router.use(authenticateAdmin);
router.use(requireAdmin);

router.get('/dashboard/stats', async (req, res) => {
  try {
    const [users, posts, comments, groups, messages] = await Promise.all([
      getUsersCollection(),
      getPostsCollection(),
      getCommentsCollection(),
      getGroupsCollection(),
      getMessagesCollection(),
    ]);

    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const sevenDayStart = new Date(
      Date.UTC(
        sevenDaysAgo.getUTCFullYear(),
        sevenDaysAgo.getUTCMonth(),
        sevenDaysAgo.getUTCDate()
      )
    );

    let totalUsers = 0;
    let activeUsers = 0;
    let suspendedUsers = 0;
    let newUsersLast7Days = 0;
    let newUsersLast30Days = 0;
    const dailyUserMap = new Map();

    if (typeof users.aggregate === 'function') {
      const [userAgg] = await users
        .aggregate([
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalUsers: { $sum: 1 },
                    suspendedUsers: {
                      $sum: {
                        $cond: [{ $eq: ['$status', 'suspended'] }, 1, 0],
                      },
                    },
                    newUsersLast7Days: {
                      $sum: {
                        $cond: [{ $gte: ['$createdAt', sevenDaysAgo] }, 1, 0],
                      },
                    },
                    newUsersLast30Days: {
                      $sum: {
                        $cond: [{ $gte: ['$createdAt', thirtyDaysAgo] }, 1, 0],
                      },
                    },
                  },
                },
              ],
              daily: [
                { $match: { createdAt: { $gte: sevenDayStart } } },
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: '%Y-%m-%d',
                        date: '$createdAt',
                      },
                    },
                    count: { $sum: 1 },
                  },
                },
              ],
            },
          },
        ])
        .toArray();

      const summary = userAgg && userAgg.totals && userAgg.totals[0];
      totalUsers = summary ? summary.totalUsers : 0;
      suspendedUsers = summary ? summary.suspendedUsers : 0;
      activeUsers = Math.max(0, totalUsers - suspendedUsers);
      newUsersLast7Days = summary ? summary.newUsersLast7Days : 0;
      newUsersLast30Days = summary ? summary.newUsersLast30Days : 0;

      for (const entry of (userAgg && userAgg.daily) || []) {
        if (entry && entry._id) {
          dailyUserMap.set(entry._id, entry.count);
        }
      }
    } else {
      const allUsers = await users
        .find({}, { projection: { passwordHash: 0 } })
        .toArray();
      totalUsers = allUsers.length;
      for (const u of allUsers) {
        if (u.status === 'suspended') {
          suspendedUsers += 1;
        } else {
          activeUsers += 1;
        }
        const createdAt = u.createdAt ? new Date(u.createdAt) : null;
        if (createdAt && !Number.isNaN(createdAt.getTime())) {
          if (createdAt >= sevenDaysAgo) newUsersLast7Days += 1;
          if (createdAt >= thirtyDaysAgo) newUsersLast30Days += 1;
          if (createdAt >= sevenDayStart) {
            const key = createdAt.toISOString().slice(0, 10);
            dailyUserMap.set(key, (dailyUserMap.get(key) || 0) + 1);
          }
        }
      }
    }

    const [
      totalPosts,
      newPostsLast7Days,
      totalComments,
      totalGroups,
      totalMessages,
      recentUserDocs,
    ] = await Promise.all([
      posts.countDocuments({}),
      posts.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
      comments.countDocuments({}),
      groups.countDocuments({}),
      messages.countDocuments({}),
      users
        .find({}, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    return res.json({
      stats: {
        totalUsers,
        activeUsers,
        suspendedUsers,
        totalPosts,
        totalComments,
        totalGroups,
        totalMessages,
      },
      growth: {
        newUsersLast7Days,
        newUsersLast30Days,
        newPostsLast7Days,
        dailyRegistrations: buildDailySeries(sevenDayStart, 8, dailyUserMap),
      },
      recentRegistrations: recentUserDocs.map(formatUser),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/users', async (req, res) => {
  try {
    const users = await getUsersCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const roleFilter =
      typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const statusFilter =
      typeof req.query.status === 'string' ? req.query.status.trim() : '';

    if (roleFilter && !ALLOWED_USER_ROLES.includes(roleFilter)) {
      return res.status(400).json({ error: 'Invalid role filter' });
    }
    if (statusFilter && !ALLOWED_USER_STATUSES.includes(statusFilter)) {
      return res.status(400).json({ error: 'Invalid status filter' });
    }

    const query = {};
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      query.$or = [{ name: regex }, { email: regex }];
    }
    if (roleFilter) {
      if (roleFilter === 'user') {
        query.$and = [
          ...(query.$and || []),
          { $or: [{ role: 'user' }, { role: { $exists: false } }] },
        ];
      } else {
        query.role = roleFilter;
      }
    }
    if (statusFilter) {
      if (statusFilter === 'active') {
        query.$and = [
          ...(query.$and || []),
          { $or: [{ status: 'active' }, { status: { $exists: false } }] },
        ];
      } else {
        query.status = statusFilter;
      }
    }

    const [total, docs] = await Promise.all([
      users.countDocuments(query),
      users
        .find(query, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      users: docs.map(formatUser),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/users/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const users = await getUsersCollection();
    const user = await users.findOne(
      { _id: toUserObjectId(req.params.id) },
      { projection: { passwordHash: 0 } }
    );

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({ user: formatUser(user) });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/users/:id/suspend', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const users = await getUsersCollection();
    const targetId = toUserObjectId(req.params.id);
    const targetUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (String(targetUser._id) === String(req.adminUser.id)) {
      return res
        .status(400)
        .json({ error: 'You cannot suspend your own account' });
    }

    const targetRole = targetUser.role || 'user';
    if (targetRole === 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Cannot suspend a super admin account' });
    }

    if (targetRole === 'admin' && req.adminUser.role !== 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Only super admins can suspend admin accounts' });
    }

    const reason =
      req.body && typeof req.body.reason === 'string'
        ? req.body.reason.trim().slice(0, 300)
        : '';
    const now = new Date();

    await users.updateOne(
      { _id: targetId },
      {
        $set: {
          status: 'suspended',
          suspendedAt: now,
          suspendedBy: toUserObjectId(req.adminUser.id),
          updatedAt: now,
        },
      }
    );

    const updatedUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'user.suspend',
      targetId: targetUser._id,
      metadata: {
        targetEmail: targetUser.email,
        reason: reason || undefined,
      },
    });

    return res.json({ user: formatUser(updatedUser) });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/users/:id/reactivate', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const users = await getUsersCollection();
    const targetId = toUserObjectId(req.params.id);
    const targetUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const targetRole = targetUser.role || 'user';
    if (targetRole === 'super_admin' && req.adminUser.role !== 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Cannot modify a super admin account' });
    }

    const now = new Date();
    await users.updateOne(
      { _id: targetId },
      {
        $set: {
          status: 'active',
          updatedAt: now,
        },
        $unset: {
          suspendedAt: '',
          suspendedBy: '',
        },
      }
    );

    const updatedUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'user.reactivate',
      targetId: targetUser._id,
      metadata: { targetEmail: targetUser.email },
    });

    return res.json({ user: formatUser(updatedUser) });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/users/:id/role', requireSuperAdmin, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const nextRole =
      req.body && typeof req.body.role === 'string' ? req.body.role.trim() : '';
    if (!ALLOWED_ASSIGNABLE_ROLES.includes(nextRole)) {
      return res
        .status(400)
        .json({ error: 'Role must be either "user" or "admin"' });
    }

    const users = await getUsersCollection();
    const targetId = toUserObjectId(req.params.id);
    const targetUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (String(targetUser._id) === String(req.adminUser.id)) {
      return res
        .status(400)
        .json({ error: 'You cannot modify your own role' });
    }

    const previousRole = targetUser.role || 'user';
    if (previousRole === 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Cannot modify a super admin role' });
    }

    await users.updateOne(
      { _id: targetId },
      {
        $set: {
          role: nextRole,
          updatedAt: new Date(),
        },
      }
    );

    const updatedUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'user.role_updated',
      targetId: targetUser._id,
      metadata: {
        targetEmail: targetUser.email,
        previousRole,
        newRole: nextRole,
      },
    });

    return res.json({ user: formatUser(updatedUser) });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.delete('/users/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const users = await getUsersCollection();
    const targetId = toUserObjectId(req.params.id);
    const targetUser = await users.findOne(
      { _id: targetId },
      { projection: { passwordHash: 0 } }
    );

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (String(targetUser._id) === String(req.adminUser.id)) {
      return res
        .status(400)
        .json({ error: 'Use /api/users/me to delete your own account' });
    }

    const targetRole = targetUser.role || 'user';
    if (targetRole === 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Cannot delete a super admin account' });
    }

    if (targetRole === 'admin' && req.adminUser.role !== 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Only super admins can delete admin accounts' });
    }

    const summary = await deleteUserAccount(targetUser);

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'user.delete',
      targetId: targetUser._id,
      metadata: {
        targetEmail: targetUser.email,
        targetRole,
      },
    });

    return res.json({
      message: 'User account permanently deleted',
      summary,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/audit-logs', async (req, res) => {
  try {
    const logs = await getAdminAuditLogsCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const query = {};

    if (typeof req.query.action === 'string' && req.query.action.trim()) {
      query.action = req.query.action.trim();
    }
    if (typeof req.query.adminId === 'string' && req.query.adminId.trim()) {
      if (!ObjectId.isValid(req.query.adminId.trim())) {
        return res.status(400).json({ error: 'Invalid adminId filter' });
      }
      query.adminId = toUserObjectId(req.query.adminId.trim());
    }
    if (typeof req.query.targetId === 'string' && req.query.targetId.trim()) {
      if (!ObjectId.isValid(req.query.targetId.trim())) {
        return res.status(400).json({ error: 'Invalid targetId filter' });
      }
      query.targetId = toUserObjectId(req.query.targetId.trim());
    }

    const [total, docs] = await Promise.all([
      logs.countDocuments(query),
      logs
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      logs: docs.map((doc) => ({
        id: String(doc._id),
        adminId: String(doc.adminId),
        action: doc.action,
        targetId: doc.targetId ? String(doc.targetId) : null,
        metadata: doc.metadata || {},
        createdAt: doc.createdAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

// ============================================================================
// Content Moderation: Posts
// ============================================================================

async function loadUsersMapByIds(ids) {
  const uniqueIds = Array.from(
    new Set(ids.filter((id) => id !== null && id !== undefined).map(String))
  );
  if (uniqueIds.length === 0) return new Map();

  const users = await getUsersCollection();
  const objectIds = uniqueIds.map((id) => toUserObjectId(id));
  const docs = await users
    .find({ _id: { $in: objectIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  const map = new Map();
  for (const doc of docs) {
    map.set(String(doc._id), formatUser(doc));
  }
  return map;
}

function formatAdminPost(doc, authorMap) {
  return {
    id: String(doc._id),
    authorId: String(doc.authorId),
    author: authorMap.get(String(doc.authorId)) || null,
    content: doc.content || '',
    media: doc.media || null,
    visibility: doc.visibility || 'public',
    postType: doc.postType || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
  };
}

router.get('/posts', async (req, res) => {
  try {
    const posts = await getPostsCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const query = {};

    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      query.content = new RegExp(escapeRegex(search), 'i');
    }

    if (typeof req.query.authorId === 'string' && req.query.authorId.trim()) {
      const authorId = req.query.authorId.trim();
      if (!ObjectId.isValid(authorId)) {
        return res.status(400).json({ error: 'Invalid authorId filter' });
      }
      query.authorId = authorId;
    }

    if (typeof req.query.visibility === 'string' && req.query.visibility.trim()) {
      const visibility = req.query.visibility.trim();
      if (!['public', 'friends', 'private'].includes(visibility)) {
        return res.status(400).json({ error: 'Invalid visibility filter' });
      }
      query.visibility = visibility;
    }

    const sortDir = req.query.sort === 'oldest' ? 1 : -1;

    const [total, docs] = await Promise.all([
      posts.countDocuments(query),
      posts
        .find(query)
        .sort({ createdAt: sortDir })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const authorMap = await loadUsersMapByIds(docs.map((p) => p.authorId));
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.json({
      posts: docs.map((doc) => formatAdminPost(doc, authorMap)),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/posts/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid post ID' });
    }

    const posts = await getPostsCollection();
    const post = await posts.findOne({ _id: toUserObjectId(req.params.id) });
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const [authorMap, reactionsCol, commentsCol] = await Promise.all([
      loadUsersMapByIds([post.authorId]),
      getReactionsCollection(),
      getCommentsCollection(),
    ]);

    const [reactionCount, commentCount] = await Promise.all([
      reactionsCol.countDocuments({ postId: String(post._id) }),
      commentsCol.countDocuments({ postId: String(post._id) }),
    ]);

    return res.json({
      post: {
        ...formatAdminPost(post, authorMap),
        reactionCount,
        commentCount,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.delete('/posts/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid post ID' });
    }

    const posts = await getPostsCollection();
    const postId = toUserObjectId(req.params.id);
    const post = await posts.findOne({ _id: postId });
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    await posts.deleteOne({ _id: postId });

    if (post.media && post.media.url) {
      await cleanupMediaAsset({
        url: post.media.url,
        ownerId: String(post.authorId),
        expectedPurpose: 'post',
        exclude: { postId: String(post._id) },
      });
    }

    const [reactionsCol, commentsCol] = await Promise.all([
      getReactionsCollection(),
      getCommentsCollection(),
    ]);
    if (typeof reactionsCol.deleteMany === 'function') {
      await reactionsCol.deleteMany({ postId: String(post._id) });
    }
    if (typeof commentsCol.deleteMany === 'function') {
      await commentsCol.deleteMany({ postId: String(post._id) });
    }

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'post.delete',
      targetId: post._id,
      metadata: {
        authorId: String(post.authorId),
      },
    });

    return res.json({ message: 'Post deleted by moderator' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

// ============================================================================
// Content Moderation: Comments
// ============================================================================

router.get('/comments', async (req, res) => {
  try {
    const commentsCol = await getCommentsCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const query = {};

    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      query.content = new RegExp(escapeRegex(search), 'i');
    }

    if (typeof req.query.postId === 'string' && req.query.postId.trim()) {
      const postId = req.query.postId.trim();
      if (!ObjectId.isValid(postId)) {
        return res.status(400).json({ error: 'Invalid postId filter' });
      }
      query.postId = postId;
    }

    if (typeof req.query.authorId === 'string' && req.query.authorId.trim()) {
      const authorId = req.query.authorId.trim();
      if (!ObjectId.isValid(authorId)) {
        return res.status(400).json({ error: 'Invalid authorId filter' });
      }
      query.authorId = authorId;
    }

    const [total, docs] = await Promise.all([
      commentsCol.countDocuments(query),
      commentsCol
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const postsCol = await getPostsCollection();
    const postIds = Array.from(
      new Set(
        docs
          .map((c) => c.postId)
          .filter((id) => typeof id === 'string' && ObjectId.isValid(id))
      )
    );

    const [authorMap, postDocs] = await Promise.all([
      loadUsersMapByIds(docs.map((c) => c.authorId)),
      postIds.length > 0
        ? postsCol
            .find({ _id: { $in: postIds.map((id) => toUserObjectId(id)) } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const postMap = new Map();
    for (const p of postDocs) {
      postMap.set(String(p._id), {
        id: String(p._id),
        authorId: String(p.authorId),
        content: (p.content || '').slice(0, 140),
        visibility: p.visibility || 'public',
      });
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      comments: docs.map((c) => ({
        id: String(c._id),
        postId: String(c.postId),
        authorId: String(c.authorId),
        author: authorMap.get(String(c.authorId)) || null,
        post: postMap.get(String(c.postId)) || null,
        parentId: c.parentId ? String(c.parentId) : null,
        content: c.content || '',
        createdAt: c.createdAt,
        updatedAt: c.updatedAt || c.createdAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.delete('/comments/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid comment ID' });
    }

    const commentsCol = await getCommentsCollection();
    const commentId = toUserObjectId(req.params.id);
    const comment = await commentsCol.findOne({ _id: commentId });
    if (!comment) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    const allPostComments = await commentsCol
      .find({ postId: String(comment.postId) })
      .toArray();

    const toDeleteIds = new Set([String(comment._id)]);
    let added = true;
    while (added) {
      added = false;
      for (const c of allPostComments) {
        if (
          c.parentId &&
          toDeleteIds.has(String(c.parentId)) &&
          !toDeleteIds.has(String(c._id))
        ) {
          toDeleteIds.add(String(c._id));
          added = true;
        }
      }
    }

    const objectIdsToDelete = Array.from(toDeleteIds).map((id) =>
      toUserObjectId(id)
    );
    if (typeof commentsCol.deleteMany === 'function') {
      await commentsCol.deleteMany({ _id: { $in: objectIdsToDelete } });
    } else {
      for (const objId of objectIdsToDelete) {
        await commentsCol.deleteOne({ _id: objId });
      }
    }

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'comment.delete',
      targetId: comment._id,
      metadata: {
        postId: String(comment.postId),
        authorId: String(comment.authorId),
        deletedCount: objectIdsToDelete.length,
      },
    });

    return res.json({
      message: 'Comment deleted by moderator',
      deletedCount: objectIdsToDelete.length,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

// ============================================================================
// Content Moderation: Groups (Read-Only)
// ============================================================================

router.get('/groups', async (req, res) => {
  try {
    const groupsCol = await getGroupsCollection();
    const membersCol = await getGroupMembersCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const query = {};

    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      query.$or = [{ name: regex }, { description: regex }];
    }

    if (typeof req.query.privacy === 'string' && req.query.privacy.trim()) {
      const privacy = req.query.privacy.trim();
      if (!['public', 'private'].includes(privacy)) {
        return res.status(400).json({ error: 'Invalid privacy filter' });
      }
      query.privacy = privacy;
    }

    const [total, docs] = await Promise.all([
      groupsCol.countDocuments(query),
      groupsCol
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const creatorMap = await loadUsersMapByIds(docs.map((g) => g.creatorId));
    const groupIdStrings = docs.map((g) => String(g._id));
    const memberDocs =
      groupIdStrings.length > 0
        ? await membersCol
            .find({
              groupId: { $in: groupIdStrings },
              status: 'approved',
            })
            .toArray()
        : [];

    const memberCountMap = new Map();
    for (const m of memberDocs) {
      const gid = String(m.groupId);
      memberCountMap.set(gid, (memberCountMap.get(gid) || 0) + 1);
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      groups: docs.map((g) => ({
        id: String(g._id),
        name: g.name || '',
        description: g.description || '',
        privacy: g.privacy || 'public',
        status: g.status || 'active',
        creatorId: String(g.creatorId),
        creator: creatorMap.get(String(g.creatorId)) || null,
        memberCount: memberCountMap.has(String(g._id))
          ? memberCountMap.get(String(g._id))
          : g.memberCount || 0,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt || g.createdAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/groups/:id', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid group ID' });
    }

    const groupsCol = await getGroupsCollection();
    const membersCol = await getGroupMembersCollection();
    const group = await groupsCol.findOne({
      _id: toUserObjectId(req.params.id),
    });
    if (!group) {
      return res.status(404).json({ error: 'Group not found' });
    }

    const [creatorMap, approvedMembers, pendingRequests] = await Promise.all([
      loadUsersMapByIds([group.creatorId]),
      membersCol.countDocuments({
        groupId: String(group._id),
        status: 'approved',
      }),
      membersCol.countDocuments({
        groupId: String(group._id),
        status: 'pending',
      }),
    ]);

    return res.json({
      group: {
        id: String(group._id),
        name: group.name || '',
        description: group.description || '',
        avatarUrl: group.avatarUrl || '',
        coverUrl: group.coverUrl || '',
        privacy: group.privacy || 'public',
        status: group.status || 'active',
        creatorId: String(group.creatorId),
        creator: creatorMap.get(String(group.creatorId)) || null,
        memberCount: approvedMembers || group.memberCount || 0,
        pendingRequestCount: pendingRequests,
        createdAt: group.createdAt,
        updatedAt: group.updatedAt || group.createdAt,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

// ============================================================================
// Content Moderation: Reports
// ============================================================================

router.get('/reports', async (req, res) => {
  try {
    const reportsCol = await getReportsCollection();
    const { page, limit, skip } = parsePagination(req.query);
    const query = {};

    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      const status = req.query.status.trim();
      if (!['pending', 'resolved', 'dismissed'].includes(status)) {
        return res.status(400).json({ error: 'Invalid report status filter' });
      }
      query.status = status;
    }

    if (
      typeof req.query.targetType === 'string' &&
      req.query.targetType.trim()
    ) {
      const targetType = req.query.targetType.trim();
      if (!['post', 'user'].includes(targetType)) {
        return res.status(400).json({ error: 'Invalid targetType filter' });
      }
      query.targetType = targetType;
    }

    const [total, docs] = await Promise.all([
      reportsCol.countDocuments(query),
      reportsCol
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const userIdsToLoad = docs.map((r) => r.reporterId);
    const postTargetIds = [];
    for (const r of docs) {
      if (r.targetType === 'user') userIdsToLoad.push(r.targetId);
      if (r.targetType === 'post') postTargetIds.push(r.targetId);
    }

    const postsCol = await getPostsCollection();
    const [userMap, postDocs] = await Promise.all([
      loadUsersMapByIds(userIdsToLoad),
      postTargetIds.length > 0
        ? postsCol
            .find({ _id: { $in: postTargetIds.map((id) => toUserObjectId(id)) } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const postMap = new Map();
    for (const p of postDocs) {
      postMap.set(String(p._id), {
        id: String(p._id),
        authorId: String(p.authorId),
        content: (p.content || '').slice(0, 140),
      });
    }

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      reports: docs.map((doc) => ({
        ...formatReport(doc),
        reporter: userMap.get(String(doc.reporterId)) || null,
        target:
          doc.targetType === 'user'
            ? userMap.get(String(doc.targetId)) || null
            : postMap.get(String(doc.targetId)) || null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

async function handleReportDecision(req, res, nextStatus) {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid report ID' });
    }

    const reportsCol = await getReportsCollection();
    const reportId = toUserObjectId(req.params.id);
    const report = await reportsCol.findOne({ _id: reportId });
    if (!report) {
      return res.status(404).json({ error: 'Report not found' });
    }

    if (report.status && report.status !== 'pending') {
      return res
        .status(400)
        .json({ error: 'Report has already been reviewed' });
    }

    const resolutionNote =
      req.body && typeof req.body.resolutionNote === 'string'
        ? req.body.resolutionNote.trim().slice(0, 300)
        : '';
    const now = new Date();

    await reportsCol.updateOne(
      { _id: reportId },
      {
        $set: {
          status: nextStatus,
          reviewedBy: toUserObjectId(req.adminUser.id),
          reviewedAt: now,
          resolutionNote,
          updatedAt: now,
        },
      }
    );

    const updated = await reportsCol.findOne({ _id: reportId });
    const auditAction =
      nextStatus === 'resolved' ? 'report.resolve' : 'report.dismiss';

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: auditAction,
      targetId: report._id,
      metadata: {
        targetType: report.targetType,
        targetId: String(report.targetId),
        resolutionNote: resolutionNote || undefined,
      },
    });

    return res.json({ report: formatReport(updated) });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.patch('/reports/:id/resolve', (req, res) =>
  handleReportDecision(req, res, 'resolved')
);

router.patch('/reports/:id/dismiss', (req, res) =>
  handleReportDecision(req, res, 'dismissed')
);

// ============================================================================
// Platform Analytics & Insights
// ============================================================================

router.get('/analytics', async (req, res) => {
  try {
    const periodInfo = parseAnalyticsPeriod(req.query);
    if (periodInfo.error) {
      return res.status(400).json({ error: periodInfo.error });
    }

    const analytics = await computeAdminAnalytics(periodInfo);
    return res.json(analytics);
  } catch (err) {
    return handleRouteError(res, err);
  }
});

// ============================================================================
// Platform Settings & Configuration
// ============================================================================

router.get('/settings', async (req, res) => {
  try {
    const settings = await getPlatformSettings({ throwOnDbError: true });
    return res.json({ settings });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/settings', async (req, res) => {
  try {
    const isSuperAdmin = req.adminUser.role === 'super_admin';
    const validation = validateSettingsPatch(req.body, { isSuperAdmin });
    if (validation.error) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const current = await getPlatformSettings({ throwOnDbError: true });
    const { patch, changedFields } = validation;
    const now = new Date();

    const nextDoc = {
      platformName:
        patch.platformName !== undefined
          ? patch.platformName
          : current.platformName,
      brandingTagline:
        patch.brandingTagline !== undefined
          ? patch.brandingTagline
          : current.brandingTagline,
      registrationEnabled:
        patch.registrationEnabled !== undefined
          ? patch.registrationEnabled
          : current.registrationEnabled,
      maintenanceMode:
        patch.maintenanceMode !== undefined
          ? patch.maintenanceMode
          : current.maintenanceMode,
      announcement: {
        ...current.announcement,
        ...(patch.announcement || {}),
      },
      defaultPostVisibility:
        patch.defaultPostVisibility !== undefined
          ? patch.defaultPostVisibility
          : current.defaultPostVisibility,
      limits: {
        ...current.limits,
        ...(patch.limits || {}),
      },
      updatedAt: now,
      updatedBy: toUserObjectId(req.adminUser.id),
    };

    const col = getPlatformSettingsCollection();
    await col.updateOne(
      { _id: SETTINGS_DOC_ID },
      { $set: nextDoc },
      { upsert: true }
    );

    await recordAdminAuditLog({
      adminId: req.adminUser.id,
      action: 'settings.update',
      targetId: null,
      metadata: {
        changedFields,
      },
    });

    const settings = await getPlatformSettings();
    return res.json({ settings });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
module.exports.recordAdminAuditLog = recordAdminAuditLog;
