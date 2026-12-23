const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getConversationsCollection,
  getMessagesCollection,
  toUserObjectId,
  handleRouteError,
} = require('../utils/users');
const { NOTIFICATION_TYPES, notifyUsers } = require('../utils/notifications');
const {
  MIN_GROUP_NAME_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  buildDirectKey,
  formatConversation,
  formatMessage,
  getUsersMap,
  findConversationForParticipant,
  validateMessageContent,
} = require('../utils/messaging');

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

router.use(authenticate);

/**
 * GET /api/conversations
 * List current user's conversations sorted by most recent activity.
 */
router.get('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const conversationsCol = await getConversationsCollection();
    const messagesCol = await getMessagesCollection();

    const docs = await conversationsCol
      .find({ participants: meId })
      .sort({ updatedAt: -1 })
      .toArray();

    const allParticipantIds = [];
    const conversationIds = [];
    for (const doc of docs) {
      conversationIds.push(String(doc._id));
      if (Array.isArray(doc.participants)) {
        for (const p of doc.participants) {
          allParticipantIds.push(String(p));
        }
      }
    }

    const [usersMap, allMessages] = await Promise.all([
      getUsersMap(allParticipantIds),
      conversationIds.length > 0
        ? messagesCol
            .find({ conversationId: { $in: conversationIds } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const unreadByConv = new Map();
    for (const msg of allMessages) {
      const cId = String(msg.conversationId);
      const readBy = Array.isArray(msg.readBy) ? msg.readBy.map(String) : [];
      if (String(msg.senderId) !== meId && !readBy.includes(meId)) {
        unreadByConv.set(cId, (unreadByConv.get(cId) || 0) + 1);
      }
    }

    const conversations = docs.map((doc) => {
      const participants = (doc.participants || [])
        .map((id) => usersMap.get(String(id)))
        .filter(Boolean);
      return formatConversation(doc, {
        participants,
        unreadCount: unreadByConv.get(String(doc._id)) || 0,
      });
    });

    return res.json({ conversations });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/conversations
 * Create or retrieve a direct conversation, or create a group conversation.
 */
router.post('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const body = req.body || {};
    const type = body.type || (Array.isArray(body.participantIds) && body.participantIds.length > 1 ? 'group' : 'direct');

    if (type !== 'direct' && type !== 'group') {
      return res.status(400).json({ error: 'type must be "direct" or "group"' });
    }

    const usersCol = await getUsersCollection();
    const conversationsCol = await getConversationsCollection();

    if (type === 'direct') {
      const otherId =
        body.participantId ||
        body.recipientId ||
        (Array.isArray(body.participantIds) ? body.participantIds[0] : null);

      if (typeof otherId !== 'string' || !ObjectId.isValid(otherId)) {
        return res
          .status(400)
          .json({ error: 'Valid participantId is required for direct conversation' });
      }

      if (String(otherId) === meId) {
        return res
          .status(400)
          .json({ error: 'Cannot create a direct conversation with yourself' });
      }

      const otherUser = await usersCol.findOne(
        { _id: toUserObjectId(otherId) },
        { projection: { passwordHash: 0 } }
      );
      if (!otherUser) {
        return res.status(404).json({ error: 'Participant user not found' });
      }

      const directKey = buildDirectKey(meId, otherId);
      const existing = await conversationsCol.findOne({ directKey });
      if (existing) {
        const usersMap = await getUsersMap(existing.participants || []);
        const participants = (existing.participants || [])
          .map((id) => usersMap.get(String(id)))
          .filter(Boolean);
        return res.json({
          conversation: formatConversation(existing, { participants }),
          created: false,
        });
      }

      const now = new Date();
      const participantsList = [meId, String(otherId)].sort();
      const doc = {
        type: 'direct',
        name: '',
        participants: participantsList,
        directKey,
        createdBy: meId,
        lastMessage: null,
        createdAt: now,
        updatedAt: now,
      };

      const result = await conversationsCol.insertOne(doc);
      const usersMap = await getUsersMap(participantsList);
      const participants = participantsList
        .map((id) => usersMap.get(id))
        .filter(Boolean);

      return res.status(201).json({
        conversation: formatConversation(
          { ...doc, _id: result.insertedId },
          { participants }
        ),
        created: true,
      });
    }

    // Group conversation
    if (typeof body.name !== 'string') {
      return res.status(400).json({ error: 'Group conversation name is required' });
    }
    const trimmedName = body.name.trim();
    if (
      trimmedName.length < MIN_GROUP_NAME_LENGTH ||
      trimmedName.length > MAX_GROUP_NAME_LENGTH
    ) {
      return res.status(400).json({
        error: `name must be between ${MIN_GROUP_NAME_LENGTH} and ${MAX_GROUP_NAME_LENGTH} characters`,
      });
    }

    const rawIds = Array.isArray(body.participantIds) ? body.participantIds : [];
    const uniqueOtherIds = Array.from(
      new Set(rawIds.map(String).filter((id) => id !== meId))
    );

    if (uniqueOtherIds.length === 0) {
      return res.status(400).json({
        error: 'Group conversation requires at least one other participant',
      });
    }

    for (const id of uniqueOtherIds) {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ error: `Invalid participant ID: ${id}` });
      }
    }

    const foundOthers = await usersCol
      .find(
        { _id: { $in: uniqueOtherIds.map((id) => toUserObjectId(id)) } },
        { projection: { passwordHash: 0 } }
      )
      .toArray();

    if (foundOthers.length !== uniqueOtherIds.length) {
      return res.status(404).json({ error: 'One or more participants not found' });
    }

    const participantsList = [meId, ...uniqueOtherIds].sort();
    const now = new Date();
    const doc = {
      type: 'group',
      name: trimmedName,
      participants: participantsList,
      createdBy: meId,
      lastMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    const result = await conversationsCol.insertOne(doc);
    const usersMap = await getUsersMap(participantsList);
    const participants = participantsList
      .map((id) => usersMap.get(id))
      .filter(Boolean);

    return res.status(201).json({
      conversation: formatConversation(
        { ...doc, _id: result.insertedId },
        { participants }
      ),
      created: true,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({ error: 'Direct conversation already exists' });
    }
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/conversations/:id
 * Retrieve a conversation by ID (participants only).
 */
router.get('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findConversationForParticipant(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { conversation } = found;
    const usersMap = await getUsersMap(conversation.participants || []);
    const participants = (conversation.participants || [])
      .map((id) => usersMap.get(String(id)))
      .filter(Boolean);

    return res.json({
      conversation: formatConversation(conversation, { participants }),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/conversations/:id/messages
 * Retrieve paginated messages for a conversation (newest or oldest order).
 */
router.get('/:id/messages', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findConversationForParticipant(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { conversation } = found;
    const convId = String(conversation._id);
    const { page, limit, skip } = parsePagination(req.query);
    const sortDir = req.query.order === 'oldest' ? 1 : -1;

    const messagesCol = await getMessagesCollection();
    const query = { conversationId: convId };

    const [total, docs] = await Promise.all([
      messagesCol.countDocuments(query),
      messagesCol
        .find(query)
        .sort({ createdAt: sortDir })
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    // Mark fetched messages from other users as delivered
    for (const msg of docs) {
      const deliveredTo = Array.isArray(msg.deliveredTo)
        ? msg.deliveredTo.map(String)
        : [];
      if (String(msg.senderId) !== meId && !deliveredTo.includes(meId)) {
        const nextDelivered = [...deliveredTo, meId];
        const nextStatus = msg.status === 'sent' ? 'delivered' : msg.status;
        await messagesCol.updateOne(
          { _id: msg._id },
          { $set: { deliveredTo: nextDelivered, status: nextStatus } }
        );
        msg.deliveredTo = nextDelivered;
        msg.status = nextStatus;
      }
    }

    const senderIds = docs.map((m) => String(m.senderId));
    const replyIds = docs.map((m) => m.replyToId).filter(Boolean);

    const [usersMap, replyDocs] = await Promise.all([
      getUsersMap(senderIds),
      replyIds.length > 0
        ? messagesCol
            .find({ _id: { $in: replyIds.map((id) => toUserObjectId(id)) } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const replyMap = new Map(
      replyDocs.map((r) => [
        String(r._id),
        {
          id: String(r._id),
          senderId: String(r.senderId),
          content: r.content,
        },
      ])
    );

    const messages = docs.map((doc) =>
      formatMessage(doc, {
        sender: usersMap.get(String(doc.senderId)) || null,
        replyTo: doc.replyToId ? replyMap.get(String(doc.replyToId)) || null : null,
      })
    );

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.json({
      messages,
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
 * POST /api/conversations/:id/messages
 * Send a text message (with optional replyToId) in a conversation.
 */
router.post('/:id/messages', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findConversationForParticipant(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { conversation, conversationsCol } = found;
    const convId = String(conversation._id);
    const body = req.body || {};

    const { content, error } = validateMessageContent(body.content);
    if (error) {
      return res.status(400).json({ error });
    }

    const messagesCol = await getMessagesCollection();
    let replyToDoc = null;
    if (body.replyToId !== undefined && body.replyToId !== null && body.replyToId !== '') {
      if (typeof body.replyToId !== 'string' || !ObjectId.isValid(body.replyToId)) {
        return res.status(400).json({ error: 'Invalid replyToId' });
      }
      replyToDoc = await messagesCol.findOne({
        _id: toUserObjectId(body.replyToId),
        conversationId: convId,
      });
      if (!replyToDoc) {
        return res
          .status(404)
          .json({ error: 'Referenced reply message not found in this conversation' });
      }
    }

    const now = new Date();
    const doc = {
      conversationId: convId,
      senderId: meId,
      content,
      replyToId: replyToDoc ? String(replyToDoc._id) : null,
      status: 'sent',
      deliveredTo: [],
      readBy: [meId],
      isEdited: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await messagesCol.insertOne(doc);
    const messageId = String(result.insertedId);

    const lastMessage = {
      messageId,
      senderId: meId,
      content,
      createdAt: now,
    };
    await conversationsCol.updateOne(
      { _id: conversation._id },
      { $set: { lastMessage, updatedAt: now } }
    );

    const usersMap = await getUsersMap([meId]);
    const sender = usersMap.get(meId) || null;
    const senderName = sender?.name || sender?.email || 'Someone';

    const otherParticipants = (conversation.participants || [])
      .map(String)
      .filter((id) => id !== meId);

    await notifyUsers(otherParticipants, {
      actorId: meId,
      type: NOTIFICATION_TYPES.NEW_MESSAGE,
      entityId: convId,
      message: `${senderName} sent you a message`,
    });

    return res.status(201).json({
      message: formatMessage(
        { ...doc, _id: result.insertedId },
        {
          sender,
          replyTo: replyToDoc
            ? {
                id: String(replyToDoc._id),
                senderId: String(replyToDoc.senderId),
                content: replyToDoc.content,
              }
            : null,
        }
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/conversations/:id/read
 * Mark all messages in the conversation as read for the current user.
 */
router.patch('/:id/read', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findConversationForParticipant(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const convId = String(found.conversation._id);
    const messagesCol = await getMessagesCollection();
    const convMessages = await messagesCol
      .find({ conversationId: convId })
      .toArray();

    let modifiedCount = 0;
    for (const msg of convMessages) {
      const readBy = Array.isArray(msg.readBy) ? msg.readBy.map(String) : [];
      const deliveredTo = Array.isArray(msg.deliveredTo)
        ? msg.deliveredTo.map(String)
        : [];

      if (String(msg.senderId) !== meId && !readBy.includes(meId)) {
        const nextReadBy = [...readBy, meId];
        const nextDeliveredTo = deliveredTo.includes(meId)
          ? deliveredTo
          : [...deliveredTo, meId];

        await messagesCol.updateOne(
          { _id: msg._id },
          {
            $set: {
              readBy: nextReadBy,
              deliveredTo: nextDeliveredTo,
              status: 'read',
            },
          }
        );
        modifiedCount += 1;
      }
    }

    return res.json({
      message: 'Conversation marked as read',
      modifiedCount,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
