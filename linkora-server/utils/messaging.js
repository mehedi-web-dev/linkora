const { ObjectId } = require('mongodb');
const {
  getUsersCollection,
  getConversationsCollection,
  toUserObjectId,
  formatUser,
} = require('./users');

const MAX_MESSAGE_LENGTH = 2000;
const MIN_GROUP_NAME_LENGTH = 2;
const MAX_GROUP_NAME_LENGTH = 100;

function buildDirectKey(idA, idB) {
  return [String(idA), String(idB)].sort().join(':');
}

function formatConversation(doc, { participants = [], unreadCount = 0 } = {}) {
  return {
    id: String(doc._id),
    type: doc.type,
    name: doc.name || '',
    participantIds: Array.isArray(doc.participants)
      ? doc.participants.map(String)
      : [],
    participants,
    createdBy: String(doc.createdBy),
    lastMessage: doc.lastMessage || null,
    unreadCount,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
  };
}

function formatMessage(doc, { sender = null, replyTo = null } = {}) {
  return {
    id: String(doc._id),
    conversationId: String(doc.conversationId),
    senderId: String(doc.senderId),
    sender,
    content: doc.content,
    replyToId: doc.replyToId ? String(doc.replyToId) : null,
    replyTo,
    status: doc.status || 'sent',
    deliveredTo: Array.isArray(doc.deliveredTo) ? doc.deliveredTo.map(String) : [],
    readBy: Array.isArray(doc.readBy) ? doc.readBy.map(String) : [],
    isEdited: Boolean(doc.isEdited),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
  };
}

async function getUsersMap(ids) {
  if (!ids || ids.length === 0) {
    return new Map();
  }
  const usersCol = await getUsersCollection();
  const uniqueIds = Array.from(new Set(ids.map(String))).map((id) =>
    toUserObjectId(id)
  );
  const docs = await usersCol
    .find({ _id: { $in: uniqueIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

async function findConversationForParticipant(conversationId, meId) {
  if (!ObjectId.isValid(conversationId)) {
    return { status: 400, error: 'Invalid conversation ID' };
  }

  const conversationsCol = await getConversationsCollection();
  const conversation = await conversationsCol.findOne({
    _id: toUserObjectId(conversationId),
  });

  if (!conversation) {
    return { status: 404, error: 'Conversation not found' };
  }

  const isParticipant =
    Array.isArray(conversation.participants) &&
    conversation.participants.some((id) => String(id) === String(meId));

  if (!isParticipant) {
    return {
      status: 403,
      error: 'Forbidden: you are not a participant in this conversation',
    };
  }

  return { conversation, conversationsCol };
}

function validateMessageContent(rawContent) {
  if (typeof rawContent !== 'string' || rawContent.trim() === '') {
    return { error: 'Message content is required' };
  }
  const trimmed = rawContent.trim();
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return {
      error: `Message content must be at most ${MAX_MESSAGE_LENGTH} characters`,
    };
  }
  return { content: trimmed };
}

module.exports = {
  MIN_GROUP_NAME_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  buildDirectKey,
  formatConversation,
  formatMessage,
  getUsersMap,
  findConversationForParticipant,
  validateMessageContent,
};
