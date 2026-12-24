const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getPostsCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const { cleanupMediaAsset } = require('../utils/mediaLifecycle');

const router = express.Router();

const STRING_LIMITS = {
  name: 80,
  headline: 120,
  bio: 500,
  location: 100,
};

const URL_FIELDS = ['website', 'avatarUrl', 'coverUrl'];
const MAX_URL_LENGTH = 500;

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateProfileUpdates(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const updates = {};

  for (const [field, maxLen] of Object.entries(STRING_LIMITS)) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        return { error: `${field} must be a string` };
      }
      const trimmed = body[field].trim();
      if (trimmed.length > maxLen) {
        return { error: `${field} must be at most ${maxLen} characters` };
      }
      updates[field] = trimmed;
    }
  }

  for (const field of URL_FIELDS) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        return { error: `${field} must be a string` };
      }
      const trimmed = body[field].trim();
      if (trimmed.length > MAX_URL_LENGTH) {
        return { error: `${field} must be at most ${MAX_URL_LENGTH} characters` };
      }
      if (trimmed !== '' && !isValidHttpUrl(trimmed)) {
        return { error: `${field} must be a valid http or https URL` };
      }
      updates[field] = trimmed;
    }
  }

  return { updates };
}

async function fetchUserById(res, rawId) {
  if (!ObjectId.isValid(rawId)) {
    return res.status(400).json({ error: 'Invalid user ID' });
  }

  const users = await getUsersCollection();
  const user = await users.findOne(
    { _id: toUserObjectId(rawId) },
    { projection: { passwordHash: 0 } }
  );

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  return res.json({ user: formatUser(user) });
}

async function createProfileMediaPost({ authorId, postType, content, imageUrl }) {
  if (!imageUrl) return null;
  const postsCol = await getPostsCollection();
  if (
    !postsCol ||
    typeof postsCol.findOne !== 'function' ||
    typeof postsCol.insertOne !== 'function'
  ) {
    return null;
  }

  const existing = await postsCol.findOne({
    authorId: String(authorId),
    postType,
    'media.url': imageUrl,
  });
  if (existing) {
    return existing;
  }

  const now = new Date();
  const doc = {
    authorId: String(authorId),
    postType,
    content,
    media: { type: 'image', url: imageUrl },
    visibility: 'public',
    createdAt: now,
    updatedAt: now,
  };
  const res = await postsCol.insertOne(doc);
  return { ...doc, _id: res.insertedId };
}

async function updateOwnProfile(req, res, targetId) {
  if (!ObjectId.isValid(targetId)) {
    return res.status(400).json({ error: 'Invalid user ID' });
  }

  if (String(req.user.id) !== String(targetId)) {
    return res
      .status(403)
      .json({ error: 'Forbidden: you can only edit your own profile' });
  }

  const { updates, error } = validateProfileUpdates(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const users = await getUsersCollection();
  const userId = toUserObjectId(targetId);

  const existingUser = await users.findOne(
    { _id: userId },
    { projection: { passwordHash: 0 } }
  );
  if (!existingUser) {
    return res.status(404).json({ error: 'User not found' });
  }

  if (Object.keys(updates).length > 0) {
    updates.updatedAt = new Date();
    const result = await users.updateOne({ _id: userId }, { $set: updates });
    if (result.matchedCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (
      updates.avatarUrl !== undefined &&
      existingUser.avatarUrl &&
      updates.avatarUrl !== existingUser.avatarUrl
    ) {
      await cleanupMediaAsset({
        url: existingUser.avatarUrl,
        ownerId: targetId,
        expectedPurpose: 'avatar',
        exclude: { userId: targetId, profileField: 'avatarUrl' },
      });
    }

    if (
      updates.coverUrl !== undefined &&
      existingUser.coverUrl &&
      updates.coverUrl !== existingUser.coverUrl
    ) {
      await cleanupMediaAsset({
        url: existingUser.coverUrl,
        ownerId: targetId,
        expectedPurpose: 'cover',
        exclude: { userId: targetId, profileField: 'coverUrl' },
      });
    }

    if (updates.avatarUrl && updates.avatarUrl !== existingUser.avatarUrl) {
      await createProfileMediaPost({
        authorId: targetId,
        postType: 'profile_picture_update',
        content: 'Updated their profile picture.',
        imageUrl: updates.avatarUrl,
      });
    }

    if (updates.coverUrl && updates.coverUrl !== existingUser.coverUrl) {
      await createProfileMediaPost({
        authorId: targetId,
        postType: 'cover_photo_update',
        content: 'Updated their cover photo.',
        imageUrl: updates.coverUrl,
      });
    }
  }

  const updated = await users.findOne(
    { _id: userId },
    { projection: { passwordHash: 0 } }
  );

  if (!updated) {
    return res.status(404).json({ error: 'User not found' });
  }

  return res.json({ user: formatUser(updated) });
}

router.get('/me', authenticate, async (req, res) => {
  try {
    return await fetchUserById(res, req.user.id);
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/me', authenticate, async (req, res) => {
  try {
    return await updateOwnProfile(req, res, req.user.id);
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.get('/:id', authenticate, async (req, res) => {
  try {
    return await fetchUserById(res, req.params.id);
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.patch('/:id', authenticate, async (req, res) => {
  try {
    return await updateOwnProfile(req, res, req.params.id);
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
