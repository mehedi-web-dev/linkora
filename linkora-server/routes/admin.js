const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requireSuperAdmin } = require('../middleware/admin');
const { deleteUserAccount } = require('../utils/accountDeletion');
const {
  getUsersCollection,
  getPostsCollection,
  getCommentsCollection,
  getGroupsCollection,
  getMessagesCollection,
  getAdminAuditLogsCollection,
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

router.use(authenticate);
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

module.exports = router;
module.exports.recordAdminAuditLog = recordAdminAuditLog;
