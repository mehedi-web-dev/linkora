const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getFriendshipsCollection,
  getPostsCollection,
  getReactionsCollection,
  getCommentsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const { getEngagementMap, emptyEngagement } = require('../utils/engagement');
const { cleanupMediaAsset } = require('../utils/mediaLifecycle');
const { getPlatformSettings } = require('../utils/platformSettings');

const router = express.Router();

const VALID_VISIBILITIES = new Set(['public', 'friends', 'private']);
const VALID_MEDIA_TYPES = new Set(['image', 'video']);
const MAX_CONTENT_LENGTH = 2000;
const MAX_URL_LENGTH = 500;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildPairKey(idA, idB) {
  return [String(idA), String(idB)].sort().join(':');
}

function validateMedia(rawMedia) {
  if (rawMedia === null) {
    return { media: null };
  }
  if (!rawMedia || typeof rawMedia !== 'object' || Array.isArray(rawMedia)) {
    return { error: 'media must be an object or null' };
  }

  const { type, url, thumbnailUrl, mimeType, width, height, duration } = rawMedia;

  if (typeof type !== 'string' || !VALID_MEDIA_TYPES.has(type)) {
    return { error: 'media.type must be "image" or "video"' };
  }
  if (typeof url !== 'string' || url.trim() === '') {
    return { error: 'media.url must be a non-empty string' };
  }

  const trimmedUrl = url.trim();
  if (trimmedUrl.length > MAX_URL_LENGTH || !isValidHttpUrl(trimmedUrl)) {
    return { error: 'media.url must be a valid http or https URL' };
  }

  const normalized = { type, url: trimmedUrl };

  if (thumbnailUrl !== undefined && thumbnailUrl !== '') {
    if (typeof thumbnailUrl !== 'string') {
      return { error: 'media.thumbnailUrl must be a string' };
    }
    const trimmedThumb = thumbnailUrl.trim();
    if (trimmedThumb.length > MAX_URL_LENGTH || !isValidHttpUrl(trimmedThumb)) {
      return { error: 'media.thumbnailUrl must be a valid http or https URL' };
    }
    normalized.thumbnailUrl = trimmedThumb;
  }

  if (mimeType !== undefined) {
    if (typeof mimeType !== 'string' || mimeType.trim().length > 100) {
      return { error: 'media.mimeType must be a valid string' };
    }
    normalized.mimeType = mimeType.trim();
  }

  for (const [key, val] of Object.entries({ width, height, duration })) {
    if (val !== undefined) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return { error: `media.${key} must be a non-negative number` };
      }
      normalized[key] = val;
    }
  }

  return { media: normalized };
}

function extractMediaInput(body) {
  if (body.media !== undefined) {
    return validateMedia(body.media);
  }
  if (body.imageUrl !== undefined) {
    if (body.imageUrl === '' || body.imageUrl === null) {
      return { media: null };
    }
    return validateMedia({ type: 'image', url: body.imageUrl });
  }
  if (body.videoUrl !== undefined) {
    if (body.videoUrl === '' || body.videoUrl === null) {
      return { media: null };
    }
    return validateMedia({ type: 'video', url: body.videoUrl });
  }
  return { media: undefined };
}

function validatePostInput(
  body,
  {
    isUpdate = false,
    defaultVisibility = 'public',
    maxContentLength = MAX_CONTENT_LENGTH,
  } = {}
) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const parsed = {};

  if (body.content !== undefined) {
    if (typeof body.content !== 'string') {
      return { error: 'content must be a string' };
    }
    const trimmed = body.content.trim();
    if (trimmed.length > maxContentLength) {
      return { error: `content must be at most ${maxContentLength} characters` };
    }
    parsed.content = trimmed;
  } else if (!isUpdate) {
    parsed.content = '';
  }

  if (body.visibility !== undefined) {
    if (typeof body.visibility !== 'string' || !VALID_VISIBILITIES.has(body.visibility)) {
      return { error: 'visibility must be "public", "friends", or "private"' };
    }
    parsed.visibility = body.visibility;
  } else if (!isUpdate) {
    parsed.visibility = defaultVisibility;
  }

  const mediaResult = extractMediaInput(body);
  if (mediaResult.error) {
    return { error: mediaResult.error };
  }
  if (mediaResult.media !== undefined) {
    parsed.media = mediaResult.media;
  } else if (!isUpdate) {
    parsed.media = null;
  }

  if (!isUpdate && !parsed.content && !parsed.media) {
    return { error: 'Post must contain text content or media' };
  }

  return { parsed };
}

function formatPost(post, author, engagement = emptyEngagement()) {
  return {
    id: String(post._id),
    authorId: String(post.authorId),
    author: author || null,
    postType: post.postType || 'standard',
    content: post.content || '',
    media: post.media || null,
    visibility: post.visibility,
    reactionCount: engagement.reactionCount,
    reactionCounts: engagement.reactionCounts,
    userReaction: engagement.userReaction,
    commentCount: engagement.commentCount,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt || post.createdAt,
  };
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
 * POST /api/posts
 * Create a new text, image, or video post.
 */
router.post('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const settings = await getPlatformSettings();
    const { parsed, error } = validatePostInput(req.body, {
      defaultVisibility: settings.defaultPostVisibility,
      maxContentLength: settings.limits.maxPostLength,
    });
    if (error) {
      return res.status(400).json({ error });
    }

    const postsCol = await getPostsCollection();
    const usersCol = await getUsersCollection();
    const now = new Date();

    const doc = {
      authorId: meId,
      content: parsed.content,
      media: parsed.media,
      visibility: parsed.visibility,
      createdAt: now,
      updatedAt: now,
    };

    const result = await postsCol.insertOne(doc);
    const authorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );

    return res.status(201).json({
      post: formatPost(
        { ...doc, _id: result.insertedId },
        authorDoc ? formatUser(authorDoc) : null
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/posts/feed and GET /api/posts
 * Personalized feed sorted chronologically (newest first) with pagination.
 */
async function handleGetFeed(req, res) {
  try {
    const meId = String(req.user.id);
    const { page, limit, skip } = parsePagination(req.query);
    const { authorId } = req.query;

    if (authorId !== undefined && !ObjectId.isValid(authorId)) {
      return res.status(400).json({ error: 'Invalid authorId' });
    }

    const friendshipsCol = await getFriendshipsCollection();
    const postsCol = await getPostsCollection();
    const usersCol = await getUsersCollection();

    const friendIds = await getAcceptedFriendIds(friendshipsCol, meId);

    const visibilityFilter = {
      $or: [
        { authorId: meId },
        { visibility: 'public' },
        ...(friendIds.length > 0
          ? [{ visibility: 'friends', authorId: { $in: friendIds } }]
          : []),
      ],
    };

    const query = authorId
      ? { $and: [{ authorId: String(authorId) }, visibilityFilter] }
      : visibilityFilter;

    const total = await postsCol.countDocuments(query);
    const docs = await postsCol
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    const postIds = docs.map((doc) => String(doc._id));
    const [authorsMap, engagementMap] = await Promise.all([
      getAuthorsMap(
        usersCol,
        docs.map((doc) => String(doc.authorId))
      ),
      getEngagementMap(postIds, meId),
    ]);

    const posts = docs.map((doc) =>
      formatPost(
        doc,
        authorsMap.get(String(doc.authorId)) || null,
        engagementMap.get(String(doc._id))
      )
    );

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.json({
      posts,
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
}

router.get('/feed', handleGetFeed);
router.get('/', handleGetFeed);

/**
 * GET /api/posts/:id
 * Read a single post if authorized by visibility rules.
 */
router.get('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid post ID' });
    }

    const postsCol = await getPostsCollection();
    const post = await postsCol.findOne({ _id: toUserObjectId(id) });
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const isOwner = String(post.authorId) === meId;
    if (!isOwner) {
      if (post.visibility === 'private') {
        return res.status(403).json({ error: 'Forbidden: this post is private' });
      }
      if (post.visibility === 'friends') {
        const friendshipsCol = await getFriendshipsCollection();
        const friendship = await friendshipsCol.findOne({
          pairKey: buildPairKey(meId, post.authorId),
          status: 'accepted',
        });
        if (!friendship) {
          return res
            .status(403)
            .json({ error: 'Forbidden: this post is visible to friends only' });
        }
      }
    }

    const usersCol = await getUsersCollection();
    const [authorDoc, engagementMap] = await Promise.all([
      usersCol.findOne(
        { _id: toUserObjectId(post.authorId) },
        { projection: { passwordHash: 0 } }
      ),
      getEngagementMap([String(post._id)], meId),
    ]);

    return res.json({
      post: formatPost(
        post,
        authorDoc ? formatUser(authorDoc) : null,
        engagementMap.get(String(post._id))
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/posts/:id (and PUT /api/posts/:id)
 * Update a post (owner only).
 */
async function handleUpdatePost(req, res) {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid post ID' });
    }

    const postsCol = await getPostsCollection();
    const post = await postsCol.findOne({ _id: toUserObjectId(id) });
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    if (String(post.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only edit your own posts' });
    }

    const { parsed, error } = validatePostInput(req.body, { isUpdate: true });
    if (error) {
      return res.status(400).json({ error });
    }

    const nextContent = parsed.content !== undefined ? parsed.content : post.content;
    const nextMedia = parsed.media !== undefined ? parsed.media : post.media;
    if (!nextContent && !nextMedia) {
      return res.status(400).json({ error: 'Post must contain text content or media' });
    }

    const updates = {
      ...parsed,
      updatedAt: new Date(),
    };

    await postsCol.updateOne(
      { _id: toUserObjectId(id) },
      { $set: updates }
    );

    if (
      parsed.media !== undefined &&
      post.media &&
      post.media.url &&
      (!parsed.media || parsed.media.url !== post.media.url)
    ) {
      await cleanupMediaAsset({
        url: post.media.url,
        ownerId: meId,
        expectedPurpose: 'post',
        exclude: { postId: String(post._id) },
      });
    }

    const updated = { ...post, ...updates };
    const usersCol = await getUsersCollection();
    const authorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );
    const engagementMap = await getEngagementMap([String(post._id)], meId);

    return res.json({
      post: formatPost(
        updated,
        authorDoc ? formatUser(authorDoc) : null,
        engagementMap.get(String(post._id))
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.patch('/:id', handleUpdatePost);
router.put('/:id', handleUpdatePost);

/**
 * DELETE /api/posts/:id
 * Delete a post (owner only).
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid post ID' });
    }

    const postsCol = await getPostsCollection();
    const post = await postsCol.findOne({ _id: toUserObjectId(id) });
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    if (String(post.authorId) !== meId) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only delete your own posts' });
    }

    await postsCol.deleteOne({ _id: toUserObjectId(id) });

    if (post.media && post.media.url) {
      await cleanupMediaAsset({
        url: post.media.url,
        ownerId: meId,
        expectedPurpose: 'post',
        exclude: { postId: String(post._id) },
      });
    }

    const reactionsCol = await getReactionsCollection();
    const commentsCol = await getCommentsCollection();
    if (typeof reactionsCol.deleteMany === 'function') {
      await reactionsCol.deleteMany({ postId: String(id) });
    }
    if (typeof commentsCol.deleteMany === 'function') {
      await commentsCol.deleteMany({ postId: String(id) });
    }

    return res.json({ message: 'Post deleted successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
