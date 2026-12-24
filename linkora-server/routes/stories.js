const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getFriendshipsCollection,
  getStoriesCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const { buildPairKey } = require('../utils/engagement');
const { cleanupMediaAsset } = require('../utils/mediaLifecycle');

const router = express.Router();

const STORY_TTL_MS = 24 * 60 * 60 * 1000;
const VALID_MEDIA_TYPES = new Set(['image', 'video']);
const VALID_VISIBILITIES = new Set(['friends', 'public', 'private']);
const MAX_URL_LENGTH = 500;
const MAX_CAPTION_LENGTH = 300;

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateStoryInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  let mediaType = body.mediaType;
  let mediaUrl = body.mediaUrl;

  if (body.media && typeof body.media === 'object' && !Array.isArray(body.media)) {
    mediaType = body.media.type;
    mediaUrl = body.media.url;
  } else if (body.imageUrl !== undefined) {
    mediaType = 'image';
    mediaUrl = body.imageUrl;
  } else if (body.videoUrl !== undefined) {
    mediaType = 'video';
    mediaUrl = body.videoUrl;
  }

  if (typeof mediaType !== 'string' || !VALID_MEDIA_TYPES.has(mediaType)) {
    return { error: 'mediaType must be "image" or "video"' };
  }

  if (typeof mediaUrl !== 'string' || mediaUrl.trim() === '') {
    return { error: 'mediaUrl is required' };
  }

  const trimmedUrl = mediaUrl.trim();
  if (trimmedUrl.length > MAX_URL_LENGTH || !isValidHttpUrl(trimmedUrl)) {
    return { error: 'mediaUrl must be a valid http or https URL' };
  }

  let caption = '';
  if (body.caption !== undefined) {
    if (typeof body.caption !== 'string') {
      return { error: 'caption must be a string' };
    }
    caption = body.caption.trim();
    if (caption.length > MAX_CAPTION_LENGTH) {
      return { error: `caption must be at most ${MAX_CAPTION_LENGTH} characters` };
    }
  }

  let visibility = 'friends';
  if (body.visibility !== undefined) {
    if (typeof body.visibility !== 'string' || !VALID_VISIBILITIES.has(body.visibility)) {
      return { error: 'visibility must be "friends", "public", or "private"' };
    }
    visibility = body.visibility;
  }

  return {
    parsed: {
      mediaType,
      mediaUrl: trimmedUrl,
      caption,
      visibility,
    },
  };
}

function formatStory(story, author, meId, usersMap = new Map()) {
  const viewers = Array.isArray(story.viewers) ? story.viewers : [];
  const isOwner = String(story.authorId) === String(meId);
  const viewedByMe = viewers.some((v) => String(v.userId) === String(meId));

  const base = {
    id: String(story._id),
    authorId: String(story.authorId),
    author: author || null,
    mediaType: story.mediaType,
    mediaUrl: story.mediaUrl,
    caption: story.caption || '',
    visibility: story.visibility,
    viewerCount: viewers.length,
    viewedByMe,
    createdAt: story.createdAt,
    expiresAt: story.expiresAt,
  };

  if (isOwner) {
    base.viewers = viewers.map((v) => ({
      userId: String(v.userId),
      user: usersMap.get(String(v.userId)) || null,
      viewedAt: v.viewedAt,
    }));
  }

  return base;
}

async function getUsersMap(usersCol, ids) {
  if (ids.length === 0) {
    return new Map();
  }
  const uniqueIds = Array.from(new Set(ids)).map((id) => toUserObjectId(id));
  const docs = await usersCol
    .find({ _id: { $in: uniqueIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

async function getAcceptedFriendIds(friendshipsCol, meId) {
  const docs = await friendshipsCol
    .find({
      status: 'accepted',
      $or: [{ requesterId: meId }, { recipientId: meId }],
    })
    .toArray();

  return docs.map((doc) =>
    String(doc.requesterId) === meId
      ? String(doc.recipientId)
      : String(doc.requesterId)
  );
}

async function checkStoryAccess(storyId, meId) {
  if (!ObjectId.isValid(storyId)) {
    return { status: 400, error: 'Invalid story ID' };
  }

  const storiesCol = await getStoriesCollection();
  const now = new Date();
  const story = await storiesCol.findOne({
    _id: toUserObjectId(storyId),
    expiresAt: { $gt: now },
  });

  if (!story) {
    return { status: 404, error: 'Story not found or expired' };
  }

  const isOwner = String(story.authorId) === String(meId);
  if (!isOwner) {
    if (story.visibility === 'private') {
      return { status: 403, error: 'Forbidden: this story is private' };
    }
    if (story.visibility === 'friends') {
      const friendshipsCol = await getFriendshipsCollection();
      const friendship = await friendshipsCol.findOne({
        pairKey: buildPairKey(meId, story.authorId),
        status: 'accepted',
      });
      if (!friendship) {
        return {
          status: 403,
          error: 'Forbidden: this story is visible to friends only',
        };
      }
    }
  }

  return { story, now };
}

router.use(authenticate);

/**
 * POST /api/stories
 * Create a new story that expires after 24 hours.
 */
router.post('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { parsed, error } = validateStoryInput(req.body);
    if (error) {
      return res.status(400).json({ error });
    }

    const storiesCol = await getStoriesCollection();
    const usersCol = await getUsersCollection();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + STORY_TTL_MS);

    const doc = {
      authorId: meId,
      mediaType: parsed.mediaType,
      mediaUrl: parsed.mediaUrl,
      caption: parsed.caption,
      visibility: parsed.visibility,
      viewers: [],
      createdAt: now,
      expiresAt,
    };

    const result = await storiesCol.insertOne(doc);
    const authorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );

    return res.status(201).json({
      story: formatStory(
        { ...doc, _id: result.insertedId },
        authorDoc ? formatUser(authorDoc) : null,
        meId
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/stories/feed and GET /api/stories
 * Active (unexpired) stories from friends and self.
 */
async function handleGetStoriesFeed(req, res) {
  try {
    const meId = String(req.user.id);
    const friendshipsCol = await getFriendshipsCollection();
    const storiesCol = await getStoriesCollection();
    const usersCol = await getUsersCollection();

    const friendIds = await getAcceptedFriendIds(friendshipsCol, meId);
    const now = new Date();

    const query = {
      expiresAt: { $gt: now },
      $or: [
        { authorId: meId },
        { visibility: 'public' },
        ...(friendIds.length > 0
          ? [{ visibility: 'friends', authorId: { $in: friendIds } }]
          : []),
      ],
    };

    const docs = await storiesCol.find(query).sort({ createdAt: -1 }).toArray();

    const userIdsToFetch = [];
    for (const doc of docs) {
      userIdsToFetch.push(String(doc.authorId));
      if (String(doc.authorId) === meId && Array.isArray(doc.viewers)) {
        for (const v of doc.viewers) {
          userIdsToFetch.push(String(v.userId));
        }
      }
    }

    const usersMap = await getUsersMap(usersCol, userIdsToFetch);
    const stories = docs.map((doc) =>
      formatStory(doc, usersMap.get(String(doc.authorId)) || null, meId, usersMap)
    );

    return res.json({ stories });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.get('/feed', handleGetStoriesFeed);
router.get('/', handleGetStoriesFeed);

/**
 * GET /api/stories/:id and POST /api/stories/:id/view
 * View an active story and record viewer tracking.
 */
async function handleViewStory(req, res) {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    const access = await checkStoryAccess(id, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const { story, now } = access;
    const isOwner = String(story.authorId) === meId;
    const viewers = Array.isArray(story.viewers) ? [...story.viewers] : [];

    if (!isOwner && !viewers.some((v) => String(v.userId) === meId)) {
      const viewEntry = { userId: meId, viewedAt: now };
      const storiesCol = await getStoriesCollection();
      await storiesCol.updateOne(
        { _id: story._id },
        { $push: { viewers: viewEntry } }
      );
      viewers.push(viewEntry);
    }

    const updatedStory = { ...story, viewers };
    const usersCol = await getUsersCollection();
    const userIds = [
      String(story.authorId),
      ...(isOwner ? viewers.map((v) => String(v.userId)) : []),
    ];
    const usersMap = await getUsersMap(usersCol, userIds);

    return res.json({
      story: formatStory(
        updatedStory,
        usersMap.get(String(story.authorId)) || null,
        meId,
        usersMap
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.get('/:id', handleViewStory);
router.post('/:id/view', handleViewStory);

/**
 * GET /api/stories/:id/viewers
 * List viewers of a story (owner only).
 */
router.get('/:id/viewers', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    const access = await checkStoryAccess(id, meId);
    if (access.error) {
      return res.status(access.status).json({ error: access.error });
    }

    const { story } = access;
    if (String(story.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: only the story owner can view viewers' });
    }

    const viewers = Array.isArray(story.viewers) ? story.viewers : [];
    const usersCol = await getUsersCollection();
    const usersMap = await getUsersMap(
      usersCol,
      viewers.map((v) => String(v.userId))
    );

    return res.json({
      viewerCount: viewers.length,
      viewers: viewers.map((v) => ({
        userId: String(v.userId),
        user: usersMap.get(String(v.userId)) || null,
        viewedAt: v.viewedAt,
      })),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/stories/:id
 * Delete a story (owner only).
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid story ID' });
    }

    const storiesCol = await getStoriesCollection();
    const story = await storiesCol.findOne({ _id: toUserObjectId(id) });
    if (!story) {
      return res.status(404).json({ error: 'Story not found' });
    }

    if (String(story.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only delete your own stories' });
    }

    await storiesCol.deleteOne({ _id: toUserObjectId(id) });

    if (story.mediaUrl) {
      await cleanupMediaAsset({
        url: story.mediaUrl,
        ownerId: meId,
        expectedPurpose: 'story',
        exclude: { storyId: String(story._id) },
      });
    }

    return res.json({ message: 'Story deleted successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
