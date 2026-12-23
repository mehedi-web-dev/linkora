const { getNotificationsCollection } = require('./users');

const NOTIFICATION_TYPES = {
  FRIEND_REQUEST: 'friend_request',
  FRIEND_REQUEST_ACCEPTED: 'friend_request_accepted',
  FRIEND_REQUEST_REJECTED: 'friend_request_rejected',
  POST_REACTION: 'post_reaction',
  POST_COMMENT: 'post_comment',
  COMMENT_REPLY: 'comment_reply',
  GROUP_JOIN_REQUEST: 'group_join_request',
  GROUP_REQUEST_APPROVED: 'group_request_approved',
  GROUP_REQUEST_REJECTED: 'group_request_rejected',
  GROUP_ROLE_CHANGED: 'group_role_changed',
  GROUP_MEMBER_REMOVED: 'group_member_removed',
  NEW_MESSAGE: 'new_message',
};

/**
 * Persist a notification for a recipient.
 * Skips self-notifications and never throws so primary API actions remain resilient.
 */
async function createNotification({
  recipientId,
  actorId,
  type,
  entityId,
  message,
}) {
  if (!recipientId || !actorId || String(recipientId) === String(actorId)) {
    return null;
  }

  try {
    const notificationsCol = await getNotificationsCollection();
    const doc = {
      recipientId: String(recipientId),
      actorId: String(actorId),
      type,
      entityId: entityId !== undefined && entityId !== null ? String(entityId) : '',
      message,
      isRead: false,
      createdAt: new Date(),
    };
    const result = await notificationsCol.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch {
    return null;
  }
}

/**
 * Notify multiple recipients for the same event.
 */
async function notifyUsers(recipientIds, payload) {
  const uniqueIds = Array.from(new Set(recipientIds.map(String)));
  await Promise.all(
    uniqueIds.map((recipientId) =>
      createNotification({ ...payload, recipientId })
    )
  );
}

module.exports = {
  NOTIFICATION_TYPES,
  createNotification,
  notifyUsers,
};
