const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getFriendshipsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const { NOTIFICATION_TYPES, createNotification } = require('../utils/notifications');

const router = express.Router();

function buildPairKey(idA, idB) {
  return [String(idA), String(idB)].sort().join(':');
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getUsersMap(usersCollection, ids) {
  if (ids.length === 0) {
    return new Map();
  }
  const objectIds = ids.map((id) => toUserObjectId(id));
  const docs = await usersCollection
    .find(
      { _id: { $in: objectIds } },
      { projection: { passwordHash: 0 } }
    )
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

function getRelationshipInfo(meId, targetId, friendships) {
  const pairKey = buildPairKey(meId, targetId);
  const rel = friendships.find((f) => f.pairKey === pairKey);
  if (!rel) {
    return { relationshipStatus: 'none', requestId: null };
  }
  if (rel.status === 'accepted') {
    return { relationshipStatus: 'friends', requestId: String(rel._id) };
  }
  if (String(rel.requesterId) === String(meId)) {
    return {
      relationshipStatus: 'outgoing_pending',
      requestId: String(rel._id),
    };
  }
  return {
    relationshipStatus: 'incoming_pending',
    requestId: String(rel._id),
  };
}

router.use(authenticate);

/**
 * GET /api/friends
 * Returns accepted friends, incoming pending requests, and outgoing pending requests.
 */
router.get('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const friendshipsCol = await getFriendshipsCollection();
    const usersCol = await getUsersCollection();

    const docs = await friendshipsCol
      .find({
        $or: [{ requesterId: meId }, { recipientId: meId }],
      })
      .toArray();

    const otherIds = Array.from(
      new Set(
        docs.map((doc) =>
          String(doc.requesterId) === meId
            ? String(doc.recipientId)
            : String(doc.requesterId)
        )
      )
    );
    const usersMap = await getUsersMap(usersCol, otherIds);

    const friends = [];
    const incomingRequests = [];
    const outgoingRequests = [];

    for (const doc of docs) {
      const isRequester = String(doc.requesterId) === meId;
      const otherId = isRequester
        ? String(doc.recipientId)
        : String(doc.requesterId);
      const otherUser = usersMap.get(otherId);
      if (!otherUser) continue;

      if (doc.status === 'accepted') {
        friends.push({
          friendshipId: String(doc._id),
          user: otherUser,
          connectedAt: doc.updatedAt || doc.createdAt,
        });
      } else if (doc.status === 'pending') {
        const item = {
          requestId: String(doc._id),
          user: otherUser,
          createdAt: doc.createdAt,
        };
        if (isRequester) {
          outgoingRequests.push(item);
        } else {
          incomingRequests.push(item);
        }
      }
    }

    return res.json({ friends, incomingRequests, outgoingRequests });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/friends/search?q=...
 * Search users by name, email, or headline, annotated with relationship status.
 */
router.get('/search', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (!rawQuery) {
      return res.json({ users: [] });
    }

    const usersCol = await getUsersCollection();
    const friendshipsCol = await getFriendshipsCollection();
    const regex = new RegExp(escapeRegex(rawQuery), 'i');

    const matchedUsers = await usersCol
      .find(
        {
          _id: { $ne: toUserObjectId(meId) },
          $or: [{ name: regex }, { email: regex }, { headline: regex }],
        },
        { projection: { passwordHash: 0 } }
      )
      .limit(20)
      .toArray();

    const myFriendships = await friendshipsCol
      .find({
        $or: [{ requesterId: meId }, { recipientId: meId }],
      })
      .toArray();

    const users = matchedUsers.map((doc) => {
      const formatted = formatUser(doc);
      const { relationshipStatus, requestId } = getRelationshipInfo(
        meId,
        formatted.id,
        myFriendships
      );
      return {
        user: formatted,
        relationshipStatus,
        requestId,
      };
    });

    return res.json({ users });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/friends/suggestions
 * People You May Know: users with no existing friendship or pending request,
 * ranked by mutual friends count and recency.
 */
router.get('/suggestions', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const usersCol = await getUsersCollection();
    const friendshipsCol = await getFriendshipsCollection();

    const myFriendships = await friendshipsCol
      .find({
        $or: [{ requesterId: meId }, { recipientId: meId }],
      })
      .toArray();

    const excludedIds = new Set([meId]);
    const myFriendIds = new Set();

    for (const rel of myFriendships) {
      const otherId =
        String(rel.requesterId) === meId
          ? String(rel.recipientId)
          : String(rel.requesterId);
      excludedIds.add(otherId);
      if (rel.status === 'accepted') {
        myFriendIds.add(otherId);
      }
    }

    const candidates = await usersCol
      .find(
        {
          _id: {
            $nin: Array.from(excludedIds).map((id) => toUserObjectId(id)),
          },
        },
        { projection: { passwordHash: 0 } }
      )
      .limit(25)
      .toArray();

    // Compute mutual friends if the user has any accepted friends
    const mutualCounts = new Map();
    if (myFriendIds.size > 0 && candidates.length > 0) {
      const myFriendArray = Array.from(myFriendIds);
      const secondDegree = await friendshipsCol
        .find({
          status: 'accepted',
          $or: [
            { requesterId: { $in: myFriendArray } },
            { recipientId: { $in: myFriendArray } },
          ],
        })
        .toArray();

      for (const rel of secondDegree) {
        const reqId = String(rel.requesterId);
        const recId = String(rel.recipientId);
        if (myFriendIds.has(reqId) && !excludedIds.has(recId)) {
          mutualCounts.set(recId, (mutualCounts.get(recId) || 0) + 1);
        }
        if (myFriendIds.has(recId) && !excludedIds.has(reqId)) {
          mutualCounts.set(reqId, (mutualCounts.get(reqId) || 0) + 1);
        }
      }
    }

    const suggestions = candidates
      .map((doc) => {
        const user = formatUser(doc);
        return {
          user,
          mutualFriendsCount: mutualCounts.get(user.id) || 0,
        };
      })
      .sort((a, b) => b.mutualFriendsCount - a.mutualFriendsCount)
      .slice(0, 10);

    return res.json({ suggestions });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/friends/requests
 * Send a friend request to another user.
 */
router.post('/requests', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { recipientId } = req.body || {};

    if (typeof recipientId !== 'string' || !ObjectId.isValid(recipientId)) {
      return res.status(400).json({ error: 'Valid recipientId is required' });
    }

    if (meId === recipientId) {
      return res
        .status(400)
        .json({ error: 'You cannot send a friend request to yourself' });
    }

    const usersCol = await getUsersCollection();
    const recipient = await usersCol.findOne(
      { _id: toUserObjectId(recipientId) },
      { projection: { passwordHash: 0 } }
    );

    if (!recipient) {
      return res.status(404).json({ error: 'Recipient user not found' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const pairKey = buildPairKey(meId, recipientId);
    const existing = await friendshipsCol.findOne({ pairKey });

    if (existing) {
      const msg =
        existing.status === 'accepted'
          ? 'You are already friends with this user'
          : 'A friend request already exists between you and this user';
      return res.status(409).json({ error: msg });
    }

    const now = new Date();
    const doc = {
      requesterId: meId,
      recipientId,
      pairKey,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    const result = await friendshipsCol.insertOne(doc);

    await createNotification({
      recipientId,
      actorId: meId,
      type: NOTIFICATION_TYPES.FRIEND_REQUEST,
      entityId: result.insertedId,
      message: 'sent you a friend request',
    });

    return res.status(201).json({
      request: {
        requestId: String(result.insertedId),
        user: formatUser(recipient),
        createdAt: now,
      },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({
        error: 'A friend request already exists between you and this user',
      });
    }
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/friends/requests/:id/accept
 * Accept an incoming pending friend request (recipient only).
 */
router.post('/requests/:id/accept', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid request ID' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const requestDoc = await friendshipsCol.findOne({ _id: toUserObjectId(id) });

    if (!requestDoc) {
      return res.status(404).json({ error: 'Friend request not found' });
    }

    if (String(requestDoc.recipientId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: only the recipient can accept this request',
      });
    }

    if (requestDoc.status !== 'pending') {
      return res.status(409).json({ error: 'Friend request is already accepted' });
    }

    const updatedAt = new Date();
    await friendshipsCol.updateOne(
      { _id: toUserObjectId(id) },
      { $set: { status: 'accepted', updatedAt } }
    );

    await createNotification({
      recipientId: requestDoc.requesterId,
      actorId: meId,
      type: NOTIFICATION_TYPES.FRIEND_REQUEST_ACCEPTED,
      entityId: requestDoc._id,
      message: 'accepted your friend request',
    });

    const usersCol = await getUsersCollection();
    const requester = await usersCol.findOne(
      { _id: toUserObjectId(requestDoc.requesterId) },
      { projection: { passwordHash: 0 } }
    );

    return res.json({
      message: 'Friend request accepted',
      friend: requester
        ? {
            friendshipId: String(requestDoc._id),
            user: formatUser(requester),
            connectedAt: updatedAt,
          }
        : null,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/friends/requests/:id/reject
 * Reject an incoming pending friend request (recipient only).
 */
router.post('/requests/:id/reject', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid request ID' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const requestDoc = await friendshipsCol.findOne({ _id: toUserObjectId(id) });

    if (!requestDoc) {
      return res.status(404).json({ error: 'Friend request not found' });
    }

    if (String(requestDoc.recipientId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: only the recipient can reject this request',
      });
    }

    if (requestDoc.status !== 'pending') {
      return res
        .status(409)
        .json({ error: 'Cannot reject an already accepted friendship' });
    }

    await friendshipsCol.deleteOne({ _id: toUserObjectId(id) });

    await createNotification({
      recipientId: requestDoc.requesterId,
      actorId: meId,
      type: NOTIFICATION_TYPES.FRIEND_REQUEST_REJECTED,
      entityId: requestDoc._id,
      message: 'declined your friend request',
    });

    return res.json({ message: 'Friend request rejected' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/friends/requests/:id
 * Cancel an outgoing pending friend request (requester only).
 */
router.delete('/requests/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid request ID' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const requestDoc = await friendshipsCol.findOne({ _id: toUserObjectId(id) });

    if (!requestDoc) {
      return res.status(404).json({ error: 'Friend request not found' });
    }

    if (String(requestDoc.requesterId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: only the sender can cancel this request',
      });
    }

    if (requestDoc.status !== 'pending') {
      return res
        .status(409)
        .json({ error: 'Cannot cancel an already accepted friendship' });
    }

    await friendshipsCol.deleteOne({ _id: toUserObjectId(id) });
    return res.json({ message: 'Friend request cancelled' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/friends/:friendUserId
 * Unfriend an existing friend.
 */
router.delete('/:friendUserId', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { friendUserId } = req.params;

    if (!ObjectId.isValid(friendUserId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    if (meId === friendUserId) {
      return res.status(400).json({ error: 'Cannot unfriend yourself' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const pairKey = buildPairKey(meId, friendUserId);
    const friendship = await friendshipsCol.findOne({
      pairKey,
      status: 'accepted',
    });

    if (!friendship) {
      return res.status(404).json({ error: 'Friendship not found' });
    }

    await friendshipsCol.deleteOne({ _id: friendship._id });
    return res.json({ message: 'Unfriended successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
