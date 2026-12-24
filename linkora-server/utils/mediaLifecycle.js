const {
  getUsersCollection,
  getPostsCollection,
  getStoriesCollection,
  getUploadsCollection,
} = require('./users');
const {
  getCloudinaryConfig,
  extractCloudinaryAssetFromUrl,
  destroyCloudinaryAsset,
} = require('./cloudinary');

const MAX_CLEANUP_ATTEMPTS = 5;

async function safeGetCollection(getter) {
  try {
    return await getter();
  } catch {
    return null;
  }
}

function matchesUrlOrPublicId(storedUrl, targetUrl, targetPublicId, cloudName) {
  if (!storedUrl) return false;
  if (targetUrl && storedUrl === targetUrl) return true;
  if (!targetPublicId) return false;
  const parsed = extractCloudinaryAssetFromUrl(storedUrl, cloudName);
  return Boolean(parsed && parsed.publicId === targetPublicId);
}

/**
 * Check if a media URL or publicId is still referenced by any user profile, post, or story
 * (excluding the record currently being updated or deleted).
 */
async function isAssetReferencedElsewhere(url, exclude = {}) {
  if (!url) return false;

  const config = getCloudinaryConfig();
  const parsedTarget = extractCloudinaryAssetFromUrl(url, config?.cloudName);
  const targetPublicId = exclude.publicId || parsedTarget?.publicId || null;

  const [usersCol, postsCol, storiesCol] = await Promise.all([
    safeGetCollection(getUsersCollection),
    safeGetCollection(getPostsCollection),
    safeGetCollection(getStoriesCollection),
  ]);

  if (usersCol && typeof usersCol.find === 'function') {
    const allUsers = await usersCol.find({}).toArray();
    for (const u of allUsers) {
      const avatarMatch = matchesUrlOrPublicId(
        u.avatarUrl,
        url,
        targetPublicId,
        config?.cloudName
      );
      const coverMatch = matchesUrlOrPublicId(
        u.coverUrl,
        url,
        targetPublicId,
        config?.cloudName
      );
      if (!avatarMatch && !coverMatch) continue;

      if (!exclude.userId || String(u._id) !== String(exclude.userId)) {
        return true;
      }
      if (exclude.profileField === 'avatarUrl' && coverMatch) {
        return true;
      }
      if (exclude.profileField === 'coverUrl' && avatarMatch) {
        return true;
      }
    }
  }

  if (postsCol && typeof postsCol.find === 'function') {
    const allPosts = await postsCol.find({}).toArray();
    for (const p of allPosts) {
      if (
        p.media &&
        matchesUrlOrPublicId(
          p.media.url,
          url,
          targetPublicId,
          config?.cloudName
        )
      ) {
        if (!exclude.postId || String(p._id) !== String(exclude.postId)) {
          return true;
        }
      }
    }
  }

  if (storiesCol && typeof storiesCol.find === 'function') {
    const allStories = await storiesCol.find({}).toArray();
    for (const s of allStories) {
      if (
        matchesUrlOrPublicId(
          s.mediaUrl,
          url,
          targetPublicId,
          config?.cloudName
        )
      ) {
        if (!exclude.storyId || String(s._id) !== String(exclude.storyId)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Safely clean up a replaced or deleted Cloudinary media asset.
 * Enforces owner + purpose isolation, shared-reference protection, and failure retry tracking.
 */
async function cleanupMediaAsset({
  url,
  ownerId,
  expectedPurpose,
  exclude = {},
}) {
  const config = getCloudinaryConfig();
  const parsed = extractCloudinaryAssetFromUrl(url, config?.cloudName);
  if (!parsed) {
    return { skipped: true, reason: 'not_cloudinary_asset' };
  }

  if (String(parsed.ownerId) !== String(ownerId)) {
    return { skipped: true, reason: 'ownership_mismatch' };
  }

  if (expectedPurpose && parsed.purpose !== expectedPurpose) {
    return { skipped: true, reason: 'purpose_mismatch' };
  }

  const uploadsCol = await safeGetCollection(getUploadsCollection);
  let trackedRecord = null;
  if (uploadsCol) {
    trackedRecord = await uploadsCol.findOne({ publicId: parsed.publicId });
    if (
      trackedRecord &&
      String(trackedRecord.ownerId) !== String(ownerId)
    ) {
      return { skipped: true, reason: 'ownership_mismatch' };
    }
  }

  const stillReferenced = await isAssetReferencedElsewhere(url, exclude);
  if (stillReferenced) {
    return { skipped: true, reason: 'shared_reference' };
  }

  const destroyResult = await destroyCloudinaryAsset({
    publicId: parsed.publicId,
    resourceType: parsed.resourceType,
  });

  const now = new Date();
  if (uploadsCol) {
    if (destroyResult.ok) {
      if (trackedRecord) {
        await uploadsCol.updateOne(
          { _id: trackedRecord._id },
          {
            $set: {
              status: 'deleted',
              deletedAt: now,
              lastCleanupError: null,
            },
          }
        );
      }
    } else {
      const nextAttempts = (trackedRecord?.cleanupAttempts || 0) + 1;
      if (trackedRecord) {
        await uploadsCol.updateOne(
          { _id: trackedRecord._id },
          {
            $set: {
              status: 'cleanup_failed',
              cleanupAttempts: nextAttempts,
              lastCleanupError: destroyResult.error,
              lastCleanupAttemptAt: now,
            },
          }
        );
      } else {
        await uploadsCol.insertOne({
          ownerId: String(ownerId),
          purpose: parsed.purpose,
          resourceType: parsed.resourceType,
          folder: `linkora/users/${parsed.ownerId}/${parsed.purpose}`,
          publicId: parsed.publicId,
          status: 'cleanup_failed',
          cleanupAttempts: 1,
          lastCleanupError: destroyResult.error,
          lastCleanupAttemptAt: now,
          createdAt: now,
        });
      }
    }
  }

  return destroyResult.ok
    ? { cleaned: true, publicId: parsed.publicId }
    : {
        cleaned: false,
        reason: 'cloudinary_destroy_failed',
        error: destroyResult.error,
      };
}

/**
 * Identify unreferenced 'signed' uploads owned by a user (orphaned uploads).
 */
async function findOrphanedUploads(ownerId, { minAgeMs = 0 } = {}) {
  const uploadsCol = await getUploadsCollection();
  const docs = await uploadsCol
    .find({ ownerId: String(ownerId), status: 'signed' })
    .toArray();

  const cutoff = Date.now() - minAgeMs;
  const config = getCloudinaryConfig();
  const cloudName = config?.cloudName || 'demo-cloud';
  const orphans = [];

  for (const doc of docs) {
    const createdMs = new Date(doc.createdAt).getTime();
    if (minAgeMs > 0 && createdMs > cutoff) {
      continue;
    }
    const candidateUrl = `https://res.cloudinary.com/${cloudName}/${doc.resourceType}/upload/${doc.publicId}`;
    const referenced = await isAssetReferencedElsewhere(candidateUrl);
    if (!referenced) {
      orphans.push(doc);
    }
  }

  return orphans;
}

/**
 * Retry failed cleanup records for a specific owner.
 */
async function retryFailedCleanups(ownerId) {
  const uploadsCol = await getUploadsCollection();
  const failedDocs = await uploadsCol
    .find({ ownerId: String(ownerId), status: 'cleanup_failed' })
    .toArray();

  const results = [];
  for (const doc of failedDocs) {
    if ((doc.cleanupAttempts || 0) >= MAX_CLEANUP_ATTEMPTS) {
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'max_attempts_reached',
      });
      continue;
    }

    const config = getCloudinaryConfig();
    const cloudName = config?.cloudName || 'demo-cloud';
    const candidateUrl = `https://res.cloudinary.com/${cloudName}/${doc.resourceType}/upload/${doc.publicId}`;
    const stillReferenced = await isAssetReferencedElsewhere(candidateUrl);
    if (stillReferenced) {
      await uploadsCol.updateOne(
        { _id: doc._id },
        { $set: { status: 'active', lastCleanupError: null } }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'skipped_shared_reference',
      });
      continue;
    }

    const destroyRes = await destroyCloudinaryAsset({
      publicId: doc.publicId,
      resourceType: doc.resourceType,
    });

    const now = new Date();
    if (destroyRes.ok) {
      await uploadsCol.updateOne(
        { _id: doc._id },
        {
          $set: {
            status: 'deleted',
            deletedAt: now,
            lastCleanupError: null,
          },
        }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'deleted',
      });
    } else {
      await uploadsCol.updateOne(
        { _id: doc._id },
        {
          $set: {
            cleanupAttempts: (doc.cleanupAttempts || 0) + 1,
            lastCleanupError: destroyRes.error,
            lastCleanupAttemptAt: now,
          },
        }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'cleanup_failed',
        error: destroyRes.error,
      });
    }
  }

  return results;
}

module.exports = {
  MAX_CLEANUP_ATTEMPTS,
  isAssetReferencedElsewhere,
  cleanupMediaAsset,
  findOrphanedUploads,
  retryFailedCleanups,
};
