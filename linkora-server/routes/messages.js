const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getConversationsCollection,
  getMessagesCollection,
  toUserObjectId,
  handleRouteError,
} = require('../utils/users');
const {
  formatMessage,
  getUsersMap,
  validateMessageContent,
} = require('../utils/messaging');

const router = express.Router();

router.use(authenticate);

/**
 * PATCH /api/messages/:id
 * Edit own message.
 */
router.patch('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid message ID' });
    }

    const messagesCol = await getMessagesCollection();
    const message = await messagesCol.findOne({ _id: toUserObjectId(id) });
    if (!message) {
      return res.status(404).json({ error: 'Message not found' });
    }

    if (String(message.senderId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only edit your own messages' });
    }

    const { content, error } = validateMessageContent(req.body?.content);
    if (error) {
      return res.status(400).json({ error });
    }

    const updatedAt = new Date();
    await messagesCol.updateOne(
      { _id: message._id },
      { $set: { content, isEdited: true, updatedAt } }
    );

    // Sync conversation lastMessage if this was the latest message
    const conversationsCol = await getConversationsCollection();
    const conversation = await conversationsCol.findOne({
      _id: toUserObjectId(message.conversationId),
    });
    if (
      conversation &&
      conversation.lastMessage &&
      String(conversation.lastMessage.messageId) === String(message._id)
    ) {
      await conversationsCol.updateOne(
        { _id: conversation._id },
        {
          $set: {
            lastMessage: {
              ...conversation.lastMessage,
              content,
            },
          },
        }
      );
    }

    const usersMap = await getUsersMap([meId]);
    return res.json({
      message: formatMessage(
        { ...message, content, isEdited: true, updatedAt },
        { sender: usersMap.get(meId) || null }
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/messages/:id
 * Delete own message.
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid message ID' });
    }

    const messagesCol = await getMessagesCollection();
    const message = await messagesCol.findOne({ _id: toUserObjectId(id) });
    if (!message) {
      return res.status(404).json({ error: 'Message not found' });
    }

    if (String(message.senderId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only delete your own messages' });
    }

    await messagesCol.deleteOne({ _id: message._id });

    // Refresh conversation lastMessage if deleted message was the latest
    const conversationsCol = await getConversationsCollection();
    const conversation = await conversationsCol.findOne({
      _id: toUserObjectId(message.conversationId),
    });
    if (
      conversation &&
      conversation.lastMessage &&
      String(conversation.lastMessage.messageId) === String(message._id)
    ) {
      const latestRemaining = await messagesCol
        .find({ conversationId: String(conversation._id) })
        .sort({ createdAt: -1 })
        .limit(1)
        .toArray();

      const nextLast = latestRemaining[0]
        ? {
            messageId: String(latestRemaining[0]._id),
            senderId: String(latestRemaining[0].senderId),
            content: latestRemaining[0].content,
            createdAt: latestRemaining[0].createdAt,
          }
        : null;

      await conversationsCol.updateOne(
        { _id: conversation._id },
        { $set: { lastMessage: nextLast } }
      );
    }

    return res.json({ message: 'Message deleted successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
