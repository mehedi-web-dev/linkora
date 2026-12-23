const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getNotificationsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');

const router = express.Router();

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function parsePagination(query) {
  const rawPage = query.page !== undefined ? Number(query.page) : DEFAULT_PAGE;
  const rawLimit = query.limit !== undefined ? Number(query.limit) : DEFAULT_LIMIT;

  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : DEFAULT_PAGE;
  const limit =
    Number.isInteger(rawLimit) && rawLimit >= 1
      ? Math.min(rawLimit, MAX_LIMIT)
      : DEFAULT_LIMIT;

  return { page, limit, skip: (page - 1) * limit };
}

function formatNotification(doc, actor = null) {
  return {
    id: String(doc._id),
    recipientId: String(doc.recipientId),
    actorId: String(doc.actorId),
    actor,
    type: doc.type,
    entityId: doc.entityId || '',
    message: doc.message,
    isRead: Boolean(doc.isRead),
    createdAt: doc.createdAt,
  };
}

async function getActorsMap(usersCol, actorIds) {
  if (actorIds.length === 0) {
    return new Map();
  }
  const uniqueIds = Array.from(new Set(actorIds)).map((id) => toUserObjectId(id));
  const docs = await usersCol
    .find({ _id: { $in: uniqueIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

router.use(authenticate);

/**
 * GET /api/notifications
 * List notifications for the authenticated user with pagination.
 */
router.get('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { page, limit, skip } = parsePagination(req.query);

    const notificationsCol = await getNotificationsCollection();
    const usersCol = await getUsersCollection();

    const query = { recipientId: meId };
    const [total, unreadCount, docs] = await Promise.all([
      notificationsCol.countDocuments(query),
      notificationsCol.countDocuments({ recipientId: meId, isRead: false }),
      notificationsCol
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    const actorsMap = await getActorsMap(
      usersCol,
      docs.map((doc) => String(doc.actorId))
    );

    const notifications = docs.map((doc) =>
      formatNotification(doc, actorsMap.get(String(doc.actorId)) || null)
    );

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.json({
      notifications,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: page * limit < total,
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/notifications/unread-count
 * Return the unread notification count for the authenticated user.
 */
router.get('/unread-count', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const notificationsCol = await getNotificationsCollection();
    const unreadCount = await notificationsCol.countDocuments({
      recipientId: meId,
      isRead: false,
    });

    return res.json({ unreadCount });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/notifications/read-all
 * Mark all notifications for the authenticated user as read.
 */
router.patch('/read-all', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const notificationsCol = await getNotificationsCollection();
    const result = await notificationsCol.updateMany(
      { recipientId: meId, isRead: false },
      { $set: { isRead: true } }
    );

    return res.json({
      message: 'All notifications marked as read',
      modifiedCount: result ? result.modifiedCount || 0 : 0,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a single notification as read (recipient only).
 */
router.patch('/:id/read', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid notification ID' });
    }

    const notificationsCol = await getNotificationsCollection();
    const notif = await notificationsCol.findOne({ _id: toUserObjectId(id) });

    if (!notif) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    if (String(notif.recipientId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: you can only modify your own notifications',
      });
    }

    if (!notif.isRead) {
      await notificationsCol.updateOne(
        { _id: notif._id },
        { $set: { isRead: true } }
      );
    }

    const usersCol = await getUsersCollection();
    const actorDoc = await usersCol.findOne(
      { _id: toUserObjectId(notif.actorId) },
      { projection: { passwordHash: 0 } }
    );

    return res.json({
      notification: formatNotification(
        { ...notif, isRead: true },
        actorDoc ? formatUser(actorDoc) : null
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/notifications/:id
 * Delete a notification (recipient only).
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid notification ID' });
    }

    const notificationsCol = await getNotificationsCollection();
    const notif = await notificationsCol.findOne({ _id: toUserObjectId(id) });

    if (!notif) {
      return res.status(404).json({ error: 'Notification not found' });
    }

    if (String(notif.recipientId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: you can only delete your own notifications',
      });
    }

    await notificationsCol.deleteOne({ _id: notif._id });
    return res.json({ message: 'Notification deleted successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
