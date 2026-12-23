const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getReactionsCollection,
  getCommentsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const {
  REACTION_TYPE_SET,
  checkPostAccess,
  getEngagementMap,
  emptyEngagement,
} = require('../utils/engagement');
const { NOTIFICATION_TYPES, createNotification } = require('../utils/notifications');

const router = express.Router();

const MAX_COMMENT_LENGTH = 1000;

function formatComment(comment, author, replies = []) {
  return {
    id: String(comment._id),
    postId: String(comment.postId),
    authorId: String(comment.authorId),
    author: author || null,
    parentId: comment.parentId ? String(comment.parentId) : null,
    content: comment.content,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt || comment.createdAt,
    replies,
  };
}

async function getAuthorsMap(usersCol, authorIds) {
  if (authorIds.length === 0) {
    return new Map();
  }
  const uniqueIds = Array.from(new Set(authorIds)).map((id) => toUserObjectId(id));
  const docs = await usersCol
    .find({ _id: { $in: uniqueIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

router.use(authenticate);

/**
 * GET /api/posts/:postId/reactions
 * Get reaction summary for a visible post.
 */
router.get('/:postId/reactions', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { postId } = req.params;
    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const engagementMap = await getEngagementMap([postId], meId);
    const summary = engagementMap.get(String(postId)) || emptyEngagement();

    return res.json({
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
      userReaction: summary.userReaction,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PUT /api/posts/:postId/reactions and POST /api/posts/:postId/reactions
 * Add or update the current user's reaction on a visible post (one reaction per user per post).
 */
async function handleUpsertReaction(req, res) {
  try {
    const meId = String(req.user.id);
    const { postId } = req.params;
    const rawType = req.body && req.body.type;

    if (typeof rawType !== 'string' || !REACTION_TYPE_SET.has(rawType.trim().toLowerCase())) {
      return res.status(400).json({
        error: 'Reaction type must be one of: Like, Love, Haha, Wow, Sad, Angry',
      });
    }

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const type = rawType.trim().toLowerCase();
    const reactionsCol = await getReactionsCollection();
    const existing = await reactionsCol.findOne({
      postId: String(postId),
      userId: meId,
    });

    const now = new Date();
    let statusCode = 200;

    if (existing) {
      await reactionsCol.updateOne(
        { _id: existing._id },
        { $set: { type, updatedAt: now } }
      );
    } else {
      await reactionsCol.insertOne({
        postId: String(postId),
        userId: meId,
        type,
        createdAt: now,
        updatedAt: now,
      });
      statusCode = 201;
    }

    const engagementMap = await getEngagementMap([postId], meId);
    const summary = engagementMap.get(String(postId)) || emptyEngagement();

    await createNotification({
      recipientId: access.post.authorId,
      actorId: meId,
      type: NOTIFICATION_TYPES.POST_REACTION,
      entityId: postId,
      message: `reacted (${type}) to your post`,
    });

    return res.status(statusCode).json({
      reaction: {
        postId: String(postId),
        userId: meId,
        type,
      },
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
      userReaction: summary.userReaction,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({ error: 'Duplicate reaction conflict' });
    }
    return handleRouteError(res, err);
  }
}

router.put('/:postId/reactions', handleUpsertReaction);
router.post('/:postId/reactions', handleUpsertReaction);

/**
 * DELETE /api/posts/:postId/reactions
 * Remove the current user's reaction from a visible post.
 */
router.delete('/:postId/reactions', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { postId } = req.params;

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const reactionsCol = await getReactionsCollection();
    const result = await reactionsCol.deleteOne({
      postId: String(postId),
      userId: meId,
    });

    if (!result || result.deletedCount === 0) {
      return res.status(404).json({ error: 'Reaction not found' });
    }

    const engagementMap = await getEngagementMap([postId], meId);
    const summary = engagementMap.get(String(postId)) || emptyEngagement();

    return res.json({
      message: 'Reaction removed',
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
      userReaction: summary.userReaction,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/posts/:postId/comments
 * List comments and nested replies for a visible post.
 */
router.get('/:postId/comments', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { postId } = req.params;

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const commentsCol = await getCommentsCollection();
    const usersCol = await getUsersCollection();

    const docs = await commentsCol
      .find({ postId: String(postId) })
      .sort({ createdAt: 1 })
      .toArray();

    const authorsMap = await getAuthorsMap(
      usersCol,
      docs.map((doc) => String(doc.authorId))
    );

    const formattedById = new Map();
    for (const doc of docs) {
      formattedById.set(
        String(doc._id),
        formatComment(doc, authorsMap.get(String(doc.authorId)) || null, [])
      );
    }

    const topLevel = [];
    for (const doc of docs) {
      const node = formattedById.get(String(doc._id));
      if (doc.parentId && formattedById.has(String(doc.parentId))) {
        formattedById.get(String(doc.parentId)).replies.push(node);
      } else {
        topLevel.push(node);
      }
    }

    return res.json({
      comments: topLevel,
      commentCount: docs.length,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/posts/:postId/comments
 * Add a top-level comment or nested reply on a visible post.
 */
router.post('/:postId/comments', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { postId } = req.params;
    const { content, parentId } = req.body || {};

    if (typeof content !== 'string' || content.trim() === '') {
      return res.status(400).json({ error: 'Comment content is required' });
    }
    const trimmedContent = content.trim();
    if (trimmedContent.length > MAX_COMMENT_LENGTH) {
      return res
        .status(400)
        .json({ error: `Comment must be at most ${MAX_COMMENT_LENGTH} characters` });
    }

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const commentsCol = await getCommentsCollection();
    let normalizedParentId = null;
    let parentDoc = null;

    if (parentId !== undefined && parentId !== null && parentId !== '') {
      if (typeof parentId !== 'string' || !ObjectId.isValid(parentId)) {
        return res.status(400).json({ error: 'Invalid parentId' });
      }
      parentDoc = await commentsCol.findOne({
        _id: toUserObjectId(parentId),
        postId: String(postId),
      });
      if (!parentDoc) {
        return res.status(404).json({ error: 'Parent comment not found' });
      }
      normalizedParentId = String(parentDoc._id);
    }

    const now = new Date();
    const doc = {
      postId: String(postId),
      authorId: meId,
      parentId: normalizedParentId,
      content: trimmedContent,
      createdAt: now,
      updatedAt: now,
    };

    const result = await commentsCol.insertOne(doc);

    if (parentDoc) {
      await createNotification({
        recipientId: parentDoc.authorId,
        actorId: meId,
        type: NOTIFICATION_TYPES.COMMENT_REPLY,
        entityId: result.insertedId,
        message: 'replied to your comment',
      });
      if (String(access.post.authorId) !== String(parentDoc.authorId)) {
        await createNotification({
          recipientId: access.post.authorId,
          actorId: meId,
          type: NOTIFICATION_TYPES.POST_COMMENT,
          entityId: result.insertedId,
          message: 'commented on your post',
        });
      }
    } else {
      await createNotification({
        recipientId: access.post.authorId,
        actorId: meId,
        type: NOTIFICATION_TYPES.POST_COMMENT,
        entityId: result.insertedId,
        message: 'commented on your post',
      });
    }
    const usersCol = await getUsersCollection();
    const authorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );

    return res.status(201).json({
      comment: formatComment(
        { ...doc, _id: result.insertedId },
        authorDoc ? formatUser(authorDoc) : null,
        []
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/posts/:postId/comments/:commentId (and PUT)
 * Edit a comment (owner only).
 */
async function handleUpdateComment(req, res) {
  try {
    const meId = String(req.user.id);
    const { postId, commentId } = req.params;

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    if (!ObjectId.isValid(commentId)) {
      return res.status(400).json({ error: 'Invalid comment ID' });
    }

    const commentsCol = await getCommentsCollection();
    const comment = await commentsCol.findOne({
      _id: toUserObjectId(commentId),
      postId: String(postId),
    });
    if (!comment) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    if (String(comment.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only edit your own comments' });
    }

    const { content } = req.body || {};
    if (typeof content !== 'string' || content.trim() === '') {
      return res.status(400).json({ error: 'Comment content is required' });
    }
    const trimmedContent = content.trim();
    if (trimmedContent.length > MAX_COMMENT_LENGTH) {
      return res
        .status(400)
        .json({ error: `Comment must be at most ${MAX_COMMENT_LENGTH} characters` });
    }

    const updatedAt = new Date();
    await commentsCol.updateOne(
      { _id: comment._id },
      { $set: { content: trimmedContent, updatedAt } }
    );

    const usersCol = await getUsersCollection();
    const authorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );

    return res.json({
      comment: formatComment(
        { ...comment, content: trimmedContent, updatedAt },
        authorDoc ? formatUser(authorDoc) : null,
        []
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.patch('/:postId/comments/:commentId', handleUpdateComment);
router.put('/:postId/comments/:commentId', handleUpdateComment);

/**
 * DELETE /api/posts/:postId/comments/:commentId
 * Delete a comment and its nested replies (owner only).
 */
router.delete('/:postId/comments/:commentId', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { postId, commentId } = req.params;

    const access = await checkPostAccess(postId, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    if (!ObjectId.isValid(commentId)) {
      return res.status(400).json({ error: 'Invalid comment ID' });
    }

    const commentsCol = await getCommentsCollection();
    const comment = await commentsCol.findOne({
      _id: toUserObjectId(commentId),
      postId: String(postId),
    });
    if (!comment) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    if (String(comment.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only delete your own comments' });
    }

    const allPostComments = await commentsCol
      .find({ postId: String(postId) })
      .toArray();

    const toDeleteIds = new Set([String(comment._id)]);
    let added = true;
    while (added) {
      added = false;
      for (const c of allPostComments) {
        if (c.parentId && toDeleteIds.has(String(c.parentId)) && !toDeleteIds.has(String(c._id))) {
          toDeleteIds.add(String(c._id));
          added = true;
        }
      }
    }

    const objectIdsToDelete = Array.from(toDeleteIds).map((id) => toUserObjectId(id));
    if (typeof commentsCol.deleteMany === 'function') {
      await commentsCol.deleteMany({ _id: { $in: objectIdsToDelete } });
    } else {
      for (const objId of objectIdsToDelete) {
        await commentsCol.deleteOne({ _id: objId });
      }
    }

    return res.json({
      message: 'Comment deleted successfully',
      deletedCount: objectIdsToDelete.length,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
